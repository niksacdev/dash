import assert from "node:assert/strict";
import * as http from "node:http";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import {present} from "./runtime-fixtures.cjs";

// The isolated service observes JSON on the wire, after the official SDK has serialized it.
const str = z.string(), fields = z.record(str,z.unknown());
const datasetWire = z.looseObject({id:str,name:str,tags:z.array(str).optional(),project_id:str.optional(),project_name:str.optional()});
const wireRow = z.looseObject({data:fields}), editedRow = wireRow.extend({id:str});
const deltaWire = z.looseObject({base_version:str.nullable(),tags:z.array(str),metadata:fields.optional(),
  deleted_ids:z.array(str).default([]),added_items:z.array(wireRow).default([]),edited_items:z.array(editedRow).default([])});
const experimentWire = z.looseObject({id:str,name:str,status:str,dataset_version_id:str,
  metadata:z.looseObject({token_budget:z.looseObject({outputCap:z.number().nullable().optional()}).nullable().optional()}),
  experiment_scores:z.array(z.unknown()).optional(),prompt_versions:z.array(z.object({id:str})).optional()});
const updatedExperiment = z.looseObject({status:str,experiment_scores:z.array(z.unknown())});
const linkWire = z.looseObject({id:str,experiment_id:str,dataset_item_id:str,trace_id:str});
const traceWire = z.looseObject({id:str,start_time:str,end_time:str.optional(),
  input:z.looseObject({messages:z.array(z.object({role:str,content:str}))}),
  output:z.looseObject({partial:z.boolean().optional(),response:str.nullable()}),
  metadata:z.looseObject({actual_usage:z.looseObject({latency_ms:z.number().optional()}),input_provenance:str,dispatch_state:str.optional()})});
const spanWire = z.looseObject({id:str,type:str,usage:z.looseObject({total_tokens:z.number().optional()}).optional(),end_time:str.optional()});
const scoreWire = z.looseObject({id:str,name:str,value:z.number()});
const promptRequest = z.looseObject({name:str,version:z.looseObject({id:str,template:str})});
interface MockVersion {id:string;version_hash:string;version_name:string;tags:string[];metadata?:Record<string,unknown>;items_total:number}

interface FixtureFaults {
  conflictName?:boolean;interrupt?:boolean;loseNextVersion?:boolean;losePrompt?:boolean;competingInitializer?:boolean;
}
export async function startOpikWireFixture(initialFaults:FixtureFaults={}) {
  const datasets=new Map<string,z.infer<typeof datasetWire>>(), experiments=new Map<string,z.infer<typeof experimentWire>>();
  const projects=new Map<string,string>();
  const links=new Map<string,z.infer<typeof linkWire>>(), traces=new Map<string,z.infer<typeof traceWire>>();
  const spans=new Map<string,z.infer<typeof spanWire>>(), scores=new Map<string,z.infer<typeof scoreWire>>();
  const requests: [string,string][] = [], failures: string[] = [];
  const prompts=new Map<string,string>(), promptVersions=new Map<string,z.infer<typeof promptRequest>["version"]>();
  const versions=new Map<string,MockVersion[]>(), snapshots=new Map<string,Map<string,z.infer<typeof editedRow>>>();
  const changes: z.infer<typeof deltaWire>[] = [];
  const lastTrace = () => present([...traces.values()].at(-1));
  const historyFor = (datasetId:string) => present(versions.get(datasetId));
  const rowsFor = (datasetId:string) => present(snapshots.get(historyFor(datasetId)[0].version_hash));
  const faults={conflictName:false,interrupt:false,loseNextVersion:false,losePrompt:false,competingInitializer:false,...initialFaults};
  const reads=new Map<string,number>();
  const countRead=(id:string)=>reads.set(id,(reads.get(id) ?? 0)+1);
  const server=http.createServer(async(req,res)=>{
    try{
      assert.doesNotMatch(JSON.stringify(req.headers),/isolated-cloud-key/);
      const chunks: Buffer[]=[];
      for await(const chunk of req){assert.ok(Buffer.isBuffer(chunk));chunks.push(chunk);}
      const payload:unknown=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):{};
      assert.doesNotMatch(JSON.stringify(payload),/dash-synthetic-private|localhost:8181|Private grading instructions|PRIVATE_CUSTOMER_CATALOG|PRIVATE_CAMERA_TAG|RC-938177|owner-private-run|native-private-call|ambiguous-handle|local-only-evidence-plan|data:image/);
      assert.ok(req.url && req.method);
      const url=new URL(req.url,"http://localhost"), [group,sub,leaf]=url.pathname.replace("/api/v1/private/","").split("/");
      requests.push([req.method,url.pathname]);res.setHeader("Content-Type","application/json");
      function send(status:number,value?:unknown){res.writeHead(status);res.end(value===undefined?undefined:JSON.stringify(value));}
      if(group==="prompts" && sub==="versions"){
        if(req.method==="GET")return promptVersions.has(leaf)?send(200,promptVersions.get(leaf)):send(404,{message:"unknown prompt version"});
        if(req.method==="POST"){
          const body=promptRequest.parse(payload);
          if(!prompts.has(body.name))prompts.set(body.name,randomUUID());
          assert.ok(!promptVersions.has(body.version.id));assert.ok(!JSON.stringify(body).includes("PRIVATE_BLUEPRINT"));
          const version={...body.version,prompt_id:prompts.get(body.name),commit:randomUUID().slice(0,8),version_number:"v"+(promptVersions.size+1)};
          promptVersions.set(version.id,version);
          if(faults.losePrompt){faults.losePrompt=false;return send(503,{message:"write committed"});}
          return send(201,version);
        }
      }
      if(group==="projects"){
        const content=[...projects.entries()].map(([name,id])=>({id,name}));
        if(sub){const found=content.find(p=>p.id===sub);return found?send(200,found):send(404);}
        return send(200,{content:content.filter(p=>p.name===url.searchParams.get("name"))});
      }
      if(group==="datasets"){
        if(req.method==="GET"&&!sub)return send(200,{content:[...datasets.values()].filter(d=>d.project_id===url.searchParams.get("project_id"))});
        if(sub==="retrieve"){
          const body=z.object({dataset_name:str}).parse(payload);
          const found=[...datasets.values()].find(d=>d.name===body.dataset_name);
          return found?send(200,found):send(404);
        }
        if(req.method==="POST"&&!sub){
          const body=datasetWire.parse(payload),project=present(body.project_name);
          if(faults.conflictName){
            faults.conflictName=false;
            const id=randomUUID();datasets.set(id,{id,name:body.name,tags:["Unrelated"],project_id:projects.get("QA Second")});versions.set(id,[]);
          }
          if([...datasets.values()].some(d=>d.name===body.name))return send(409,{message:"Dataset name is already taken"});
          if(!projects.has(project))projects.set(project,randomUUID());
          datasets.set(body.id,{...body,project_id:projects.get(project)});versions.set(body.id,[]);return send(201);
        }
        if(!datasets.has(sub))return send(404,{message:"missing"});
        const history=historyFor(sub), head=history[0];
        if(!leaf)return send(200,datasets.get(sub));
        if(leaf==="versions")return send(200,{content:history,total:history.length});
        if(req.method==="POST"&&url.pathname.endsWith("items/changes")){
          const body=deltaWire.parse(payload);
          if(!head && url.searchParams.get("override")!=="true")return send(400,{message:"Use override=true to create the first version without a base."});
          if(head && body.base_version==null)return send(400,{message:"baseVersion is required when the dataset already has versions."});
          if(head)assert.notEqual(url.searchParams.get("override"),"true","Every case-changing delta needs an explicit matching base version");
          if((head?.id ?? null)!==body.base_version)return send(409,{message:"stale version"});
          const rows=new Map(head ? present(snapshots.get(head.version_hash)) : []);
          if(!head && body.added_items?.length)return send(400,{message:"First delta requires an empty base"});
          for(const id of body.deleted_ids || [])rows.delete(id);
          for(const item of body.added_items || []){const id=randomUUID();rows.set(id,{...item,id});}
          for(const item of body.edited_items || []){
            const was=rows.get(item.id);assert.ok(was);rows.set(item.id,{...was,data:{...was.data,...item.data}});
          }
          const version={id:randomUUID(),version_hash:randomUUID(),version_name:"v"+(history.length+1),tags:body.tags,
            metadata:body.metadata,items_total:rows.size};
          history.unshift(version);snapshots.set(version.version_hash,rows);if(head)changes.push(body);
          if(!head && faults.competingInitializer){
            // Another publisher established the empty base after DASH listed the family.
            faults.competingInitializer=false;
            return send(400,{message:"baseVersion is required when the dataset already has versions."});
          }
          // The server can accept the atomic version write and lose its response.
          if(faults.loseNextVersion){faults.loseNextVersion=false;return send(503,{message:"version stored"});}
          return send(201,version);
        }
        if(leaf==="items" && url.pathname.endsWith("experiments/items") && url.searchParams.has("experiment_ids") && url.searchParams.has("dataset_version"))return send(400,{message:"dataset_version can only be used when experiment_ids is omitted"});
        if(leaf==="items"&&url.pathname.endsWith("experiments/items"))return send(200,{content:[...rowsFor(sub).values()].map(item=>({...item,experiment_items:[...links.values()].filter(link=>link.dataset_item_id===item.id)}))});
        if(leaf==="items"){
          const rows=snapshots.get(present(url.searchParams.get("version")));assert.ok(rows,"read by immutable hash");
          return send(200,{content:[...rows.values()],total:rows.size});
        }
      }
      if(group==="experiments"){
        if(req.method==="POST"&&!sub){const body=experimentWire.parse(payload);experiments.set(body.id,body);return send(201);}
        if(req.method==="POST"&&sub==="items"){
          const body=z.object({experiment_items:z.array(linkWire)}).parse(payload);
          if(body.experiment_items.every(item=>links.has(item.id)))return send(409,{message:"existing stable item ID"});
          for(const item of body.experiment_items)links.set(item.id,item);
          if(faults.interrupt){faults.interrupt=false;return send(503,{message:"write committed, response lost"});}
          return send(204);
        }
        if(!experiments.has(sub)) return send(404,{message:"missing"});
        if(req.method==="GET")return send(200,experiments.get(sub));
        if(req.method==="PATCH"){Object.assign(present(experiments.get(sub)),updatedExperiment.parse(payload));return send(204);}
      }
      // Serve readback from the persisted SDK writes, so foreign trace IDs or missing spans cannot be fabricated.
      if(req.method==="GET" && group==="traces" && sub){
        const trace=traces.get(sub);
        if(!trace)return send(404);
        countRead(sub);
        return send(200,{...trace,project_id:projects.get(str.parse(trace.project_name)),
          feedback_scores:[...scores.values()].filter(score=>score.id===trace.id)});
      }
      if(req.method==="GET" && group==="spans" && !sub){
        const traceId=url.searchParams.get("trace_id"),projectId=url.searchParams.get("project_id");
        assert.ok(traceId && projectId,"Native span reads must select the recorded case and project");
        const size=Number(url.searchParams.get("size")),page=Number(url.searchParams.get("page"));
        assert.ok(page>=1 && size>=1 && size<=100);
        const selected=[...spans.values()].filter(s=>s.trace_id===traceId && projects.get(str.parse(s.project_name))===projectId);
        return send(200,{page,size,total:selected.length,content:selected.slice((page-1)*size,page*size).map(s=>({...s,project_id:projectId}))});
      }
      if(group==="traces"&&sub==="batch"){for(const item of z.object({traces:z.array(traceWire)}).parse(payload).traces)traces.set(item.id,item);return send(204);}
      if(group==="spans"&&sub==="batch"){for(const item of z.object({spans:z.array(spanWire)}).parse(payload).spans)spans.set(item.id,item);return send(204);}
      if(group==="traces"&&sub==="feedback-scores"){for(const score of z.object({scores:z.array(scoreWire)}).parse(payload).scores)scores.set(score.id+"/"+score.name,score);return send(204);}
      throw Error("Unexpected SDK request "+req.method+" "+url.pathname);
    }catch(e){failures.push(e instanceof Error ? e.message : String(e));res.statusCode=500;res.end("{}");}
  });
  const listening=once(server,"listening");
  server.listen(0,"127.0.0.1");await listening;
  const endpoint=server.address();assert.ok(endpoint && typeof endpoint==="object");
  async function close(){
    if(!server.listening)return;
    const closed=once(server,"close");server.close();server.closeAllConnections();await closed;
  }
  return {apiUrl:"http://127.0.0.1:"+endpoint.port+"/api",close,datasets,experiments,links,traces,spans,scores,requests,reads,
    failures,prompts,promptVersions,changes,historyFor,rowsFor,lastTrace,faults};
}
