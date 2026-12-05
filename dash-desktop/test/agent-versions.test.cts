import assert from "node:assert/strict";
import {once} from "node:events";
import {createServer} from "node:http";
import {DatabaseSync} from "node:sqlite";
import {test,type TestContext} from "node:test";
import {agentProviderAdapters} from "../lib/agent-provider-registry.cjs";
import {AgentEndpoints} from "../lib/agent-endpoints.cjs";
import {executeAgentCase} from "../lib/agent-case.cjs";
import type {RunResult} from "../lib/run-types.cjs";
import {checkHermesAgent,invokeHermes} from "../lib/hermes-provider.cjs";
import {agentVersionCatalog,type AgentVersionCatalog} from "../lib/agent-versions.cjs";
import {agentRunReceiptSchema,isCandidate,type AgentCandidate,type AgentRunReceipt} from "../lib/runtime-types.cjs";

const key="synthetic-version-suite-key";
const v1={digest:"1".repeat(64),label:"v1",model:"inspection-reader"};
// Deliberately reuse the native profile name: the deployed digest is the runnable identity.
const v2={...v1,digest:"2".repeat(64),label:"v2"};
const catalog:AgentVersionCatalog={schema:1,flowId:"inspection",name:"Inspection reviewer",description:"Review a fictional packet.",versions:[v2,v1]};
const caps={platform:"hermes-agent",object:"hermes.api_server.capabilities",auth:{required:true},
  features:{run_submission:true,run_status:true,run_stop:true}};
async function owner(t:TestContext,evidenceFixture=false){
  const state={catalog:structuredClone(catalog),model:"inspection-reader",marker:"",ack:"",posts:[] as {digest:string;input:string;session_id:string}[],stops:0,evidenceReads:0,evidenceCase:"valid",onEvidenceRead:()=>{}};
  const server=createServer((req,res)=>{
    if(req.headers.authorization!=="Bearer "+key){res.writeHead(401).end();return;}
    if(req.url==="/v1/capabilities"){res.end(JSON.stringify({...caps,dash_agent_versions:state.catalog}));return;}
    const match=/^\/p\/([0-9a-f]{64})\/v1\/(.*)$/.exec(req.url ?? "");
    if(!match){res.writeHead(404).end();return;}
    const [,digest,route]=match;
    if(route==="capabilities")return void res.end(JSON.stringify({...caps,...(evidenceFixture && {features:{...caps.features,run_events_sse:true,tool_progress_events:true},dash_tool_evidence:{schema:1,kinds:["commissioning-packet"]}}),dash_agent_version:{schema:1,flowId:"inspection",digest:state.marker || digest}}));
    if(route==="models")return void res.end(JSON.stringify({data:[{id:state.model,owned_by:"hermes"}]}));
    if(route==="runs" && req.method==="POST"){
      const body:Buffer[]=[];
      req.on("data",chunk=>body.push(chunk));
      req.on("end",()=>{
        const input=JSON.parse(Buffer.concat(body).toString());
        state.posts.push({digest,...input});
        res.writeHead(202,{"X-Dash-Agent-Version":state.ack || digest}).end(JSON.stringify({run_id:"run-"+input.session_id,session_id:input.session_id}));
      });
      return;
    }
    if(req.method==="POST" && route.endsWith("/stop")){state.stops++;res.end("{}");return;}
    if(evidenceFixture && route.endsWith("/events")){
      const runId=route.split("/")[1],call="native-call";
      const event=(seq:number,event:string,body:object)=>"data: "+JSON.stringify({seq,event,run_id:runId,timestamp:1700000000+seq,...body})+"\n\n";
      return void res.writeHead(200,{"Content-Type":"text/event-stream"}).end(
        event(0,"tool.started",{tool:"lookup_packet",tool_call_id:call})+
        event(1,"tool.completed",{tool:"lookup_packet",tool_call_id:call,duration:0,error:false})+
        event(2,"run.completed",{output:"Checked the register.",usage:{input_tokens:9,output_tokens:4},runtime:{provider:"local",model:"agent-model"}}));
    }
    if(evidenceFixture && route.endsWith("/tool-evidence")){
      state.onEvidenceRead();
      state.evidenceReads++;
      if(state.evidenceCase==="failed")return void res.writeHead(503).end();
      const runId=route.split("/")[1], session=runId.slice(4);
      const action={callId:state.evidenceCase==="wrong-call"?"unrelated":"native-call",tool:"lookup_packet",
        evidence:{kind:"commissioning-packet",status:"found",packetId:"RC-90354",requiredSignedRevision:"C",signedRevisions:["B"],
          ...(state.evidenceCase==="malformed" && {raw:"private native preview"})}};
      return void res.writeHead(200,{"X-Dash-Agent-Version":state.evidenceCase==="wrong-header"?v1.digest:digest}).end(JSON.stringify({
        schema:1,digest:state.evidenceCase==="wrong-digest"?v1.digest:digest,runId:state.evidenceCase==="wrong-run"?"elsewhere":runId,
        sessionId:state.evidenceCase==="wrong-session"?"elsewhere":session,actions:state.evidenceCase==="duplicated"?[action,action]:[action]}));
    }
    const saved=state.posts.find(p=>p.digest===digest && route==="runs/run-"+p.session_id);
    if(saved)return void res.end(JSON.stringify({run_id:"run-"+saved.session_id,session_id:saved.session_id,status:"completed",output:"Revision "+digest.slice(0,1)+" inspected packet.",usage:{input_tokens:9,output_tokens:4}}));
    res.writeHead(404).end();
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.closeAllConnections();return new Promise<void>(resolve=>server.close(()=>resolve()));});
  const address=server.address();assert.ok(address && typeof address!=="string");
  const root="http://127.0.0.1:"+address.port+"/v1";
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const registry=new AgentEndpoints(db);
  const current=await registry.connect({baseUrl:root,key});
  return {root,db,current,registry,state};
}

function submit(candidate:AgentCandidate,sessionKey:string,receipts:AgentRunReceipt[]=[]){
  return invokeHermes(candidate,"Inspect fictional packet P4.",{apiKey:key,signal:AbortSignal.timeout(4000),sessionKey,
    idempotencyKey:"attempt-"+sessionKey,onReceipt:r=>receipts.push(r)});
}

test("one connection discovers two executable revisions, pins both native runs and only keeps the key in memory",async t=>{
  const {root,db,current,registry,state}=await owner(t);
  const [latest,earlier]=registry.list();
  assert.equal(latest.id,current);assert.equal(latest.flow?.current,true);
  assert.equal(earlier.flow?.current,false);assert.equal(earlier.flow?.endpoint,root);
  assert.equal(isCandidate(latest),true);assert.equal(isCandidate({...latest,revision:v1.digest}),false);
  assert.notEqual(latest.id,earlier.id);assert.equal(latest.model,earlier.model);
  const results=await Promise.all([submit(latest,"case-latest"),submit(earlier,"case-earlier")]);
  assert.deepEqual(results.map(x=>x.agent.servedRevision),[v2.digest,v1.digest]);
  assert.deepEqual(results.map(x=>x.output),["Revision 2 inspected packet.","Revision 1 inspected packet."]);
  assert.deepEqual(state.posts.map(p=>p.input),["Inspect fictional packet P4.","Inspect fictional packet P4."]);
  assert.equal(new Set(state.posts.map(p=>p.session_id)).size,2);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM agent_endpoints").all()).includes(key));
  const reopened=new AgentEndpoints(db);
  assert.ok(reopened.list().every(v=>v.needsKey && v.flow?.digest===v.revision));
  await assert.rejects(reopened.refresh(root),/Reconnect/);
  await assert.rejects(registry.refresh("https://unregistered.example/v1"),/Connect the agent flow/);
});

test("refresh retains archived revisions and rejects withdrawn or mismatched selections before POST",async t=>{
  const {root,db,registry,state}=await owner(t);
  const [latest,earlier]=registry.list();
  state.catalog.versions=[v1];
  await assert.rejects(submit(latest,"stale"),/no longer advertises/);
  assert.equal(await registry.refresh(root),earlier.id);
  assert.equal(registry.list().find(v=>v.id===latest.id)?.flow?.available,false);
  assert.equal(registry.keys.has(latest.id),false);
  assert.equal(latest.flow?.available,true,"a saved run's manifest retains the selected historical version");
  state.marker=v2.digest;
  await assert.rejects(checkHermesAgent(earlier,key,AbortSignal.timeout(2000)),/revision identity/);
  await assert.rejects(registry.refresh(root),/revision identity/);
  state.marker="";
  // Even if the owner points an existing digest at another native primary name, keep the saved identity.
  state.model="changed-native-profile";state.catalog.versions=[{...v1,model:state.model}];
  const before=db.prepare("SELECT * FROM agent_endpoints").all();
  await assert.rejects(registry.refresh(root),/changed the identity/);
  assert.deepEqual(db.prepare("SELECT * FROM agent_endpoints").all(),before);
  assert.equal(state.posts.length,0);
  state.catalog.versions=[];
  assert.equal(await registry.refresh(root),null);
  assert.ok(registry.list().every(v=>!v.flow?.available && !v.flow?.current));
  state.model=v1.model;state.catalog.versions=[v2,v1];
  assert.equal(await registry.refresh(root),latest.id);
  assert.ok(registry.list().every(v=>v.flow?.available && !v.needsKey));
});

test("a failed write rolls back every registration and retains the working credential",async t=>{
  const {root,db,registry,state}=await owner(t);
  const before=registry.list();
  const keysBefore=new Map(registry.keys);
  db.exec("CREATE TRIGGER reject_catalog_write BEFORE INSERT ON agent_endpoints WHEN json_extract(NEW.definition,'$.flow.current')=1 BEGIN SELECT RAISE(ABORT,'injected test failure'); END");
  state.catalog.versions=[v1];
  await assert.rejects(registry.refresh(root),/injected test failure/);
  assert.deepEqual(registry.list(),before);
  assert.deepEqual(registry.keys,keysBefore);
});

test("owner-supplied routes and duplicate digests fail discovery and a mismatched run acknowledgement cannot yield an answer",async t=>{
  const {root,registry,state}=await owner(t);
  const before=registry.list();
  assert.equal(agentVersionCatalog.safeParse({...catalog,versions:[v1,v1]}).success,false);
  Object.assign(state.catalog.versions[0],{path:"https://other.example/v1"});
  await assert.rejects(registry.refresh(root),/invalid agent version catalogue/);
  state.catalog=structuredClone(catalog);
  state.ack=v1.digest;
  const receipts:AgentRunReceipt[]=[];
  await assert.rejects(submit(before[0],"wrong-owner-receipt",receipts),/without confirming the selected revision/);
  assert.equal(receipts[0]?.remoteRunId,"run-wrong-owner-receipt");
  assert.equal(receipts[0]?.servedRevision,undefined);
  assert.equal(state.posts.length,1);assert.equal(state.stops,1);
  assert.deepEqual(registry.list(),before);
});

test("case checkpoints preserve the first verified owner identity through answer confirmation and optional enrichment",async t=>{
  const {registry}=await owner(t);
  const candidate=registry.list()[0];
  for(const point of ["first-receipt","later-receipt","unverified-completion","late-checkpoint","final-enrichment"] as const){
    for(const revision of [undefined,v1.digest]){
      // A missing admission attestation may legitimately accompany an uncertain run ID.
      if(point==="first-receipt" && !revision)continue;
      await t.test(point+(revision?" wrong revision":" missing revision"),async()=>{
        const result:RunResult={candidateId:candidate.id,caseId:"P4",output:null,error:null,score:null,telemetry:null,
          trace:{id:"attempt",runId:"test",caseId:"P4",candidateId:candidate.id,started:new Date().toISOString(),steps:[]}};
        const snapshots:RunResult[]=[];
        const execution=executeAgentCase(candidate,[{role:"user",content:"Review P4."}],result,async(_agent,_input,options)=>{
          const receipt:AgentRunReceipt={provider:"hermes",sessionKey:options.sessionKey,remoteRunId:"remote-1",status:"accepted",traceCoverage:"unavailable",actions:[]};
          if(point==="first-receipt")options.onReceipt({...receipt,servedRevision:revision});
          options.onReceipt(receipt);
          if(point!=="unverified-completion")options.onReceipt({...receipt,servedRevision:v2.digest});
          if(point==="later-receipt")options.onReceipt({...receipt,servedRevision:revision});
          const completed={...receipt,status:"completed" as const,servedRevision:v2.digest};
          options.onConfirmedAnswer?.("Verified answer",point==="unverified-completion"?{...completed,servedRevision:revision}:completed);
          if(point==="late-checkpoint")options.onReceipt({...completed,servedRevision:revision});
          return {output:"Replacement answer",agent:{...completed,servedRevision:revision},finishReason:"completed",
            telemetry:{latency_ms:5,first_token_ms:null,input_tokens:9,output_tokens:3}};
        },key,AbortSignal.timeout(2000),()=>snapshots.push(structuredClone(result)));
        if(point==="late-checkpoint" || point==="final-enrichment"){
          await execution;
          assert.equal(result.output,"Verified answer");
          assert.equal(result.agent?.servedRevision,v2.digest);
          assert.equal(result.telemetry,null);
        }else{
          await assert.rejects(execution,/did not confirm the selected revision/);
          assert.equal(result.output,null);
        }
        assert.ok(snapshots.every(r=>r.agent?.servedRevision!==v1.digest));
        assert.ok(snapshots.every(r=>r.output===null || r.agent?.servedRevision===v2.digest));
      });
    }
  }
});

test("upgrading a stock root and profile removes their selectable registrations without reusing or modifying their historical identity",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const root="http://127.0.0.1:8123/v1",pinned="http://127.0.0.1:8123/p/"+v1.digest+"/v1";
  let versioned=false;
  const registry=new AgentEndpoints(db,{...agentProviderAdapters,hermes:{...agentProviderAdapters.hermes,discover:async(endpoint)=>{
    const profile={model:v1.model,keyRequired:true,toolEvents:true};
    if(!versioned)return profile;
    if(endpoint===root)return {...profile,catalog:{...catalog,versions:[v1]}};
    assert.equal(endpoint,pinned);
    return {...profile,version:{flowId:catalog.flowId,digest:v1.digest}};
  }}});
  const stockId=await registry.connect({baseUrl:root,key,revision:"manual-release"});
  const stockPinned=await registry.connect({baseUrl:pinned,key,revision:"manually-recorded"});
  const other=await registry.connect({baseUrl:"http://127.0.0.1:8123/p/unrelated/v1",key});
  const historical=registry.list().find(v=>v.id===stockId);
  versioned=true;
  const upgraded=await registry.connect({baseUrl:root,key});
  assert.ok(upgraded!==stockId && upgraded!==stockPinned);
  assert.deepEqual(registry.list().map(x=>x.id).sort(),[other,upgraded].sort());
  assert.deepEqual([...registry.keys.keys()].sort(),[other,upgraded].sort());
  assert.equal(historical?.revision,"manual-release");assert.equal(historical?.flow,undefined);
});

test("owner evidence is optional, correlated and only requested after the public answer checkpoint",async t=>{
  const {registry,state}=await owner(t,true);
  const candidate=registry.list()[0];
  for(const scenario of ["valid","wrong-header","wrong-digest","wrong-run","wrong-session","wrong-call","duplicated","malformed","failed"]){
    let checkpoint:AgentRunReceipt|undefined;
    state.evidenceCase=scenario;
    state.onEvidenceRead=()=>assert.equal(checkpoint?.status,"completed");
    const result=await invokeHermes(candidate,"Inspect the public packet.",{apiKey:key,signal:AbortSignal.timeout(5000),
      sessionKey:"case-"+scenario,idempotencyKey:"attempt-"+scenario,onReceipt:()=>{},
      onConfirmedAnswer:(_answer,receipt)=>{checkpoint=receipt;}});
    assert.equal(result.output,"Checked the register.");
    assert.equal(result.agent.actions[1]?.durationSource,"event-interval");
    assert.equal(result.agent.actions[1]?.durationMs,1000);
    assert.equal(result.agent.actions[1]?.evidence?.status,scenario==="valid"?"found":undefined,scenario);
    assert.equal(checkpoint?.actions[1]?.evidence,undefined,"confirmed snapshots are immutable");
    assert.equal(agentRunReceiptSchema.safeParse(result.agent).success,true);
    if(scenario==="valid"){
      assert.equal(agentRunReceiptSchema.safeParse({...result.agent,actions:[result.agent.actions[1]]}).success,false);
      assert.equal(agentRunReceiptSchema.safeParse({...result.agent,servedRevision:undefined}).success,false);
    }
  }
  assert.equal(state.evidenceReads,9);
  assert.equal(state.posts.length,9,"failed optional reads never re-submit the case");
  const stop=new AbortController();
  state.evidenceCase="valid";
  state.onEvidenceRead=()=>stop.abort();
  const stopped=await invokeHermes(candidate,"Inspect the public packet.",{apiKey:key,signal:stop.signal,
    sessionKey:"cancelled-enrichment",idempotencyKey:"cancelled-enrichment",onReceipt:()=>{}});
  assert.equal(stopped.output,"Checked the register.");
  assert.equal(stopped.agent.status,"completed");
  assert.equal(stopped.agent.actions[1]?.evidence,undefined);
  assert.equal(state.posts.length,10);
  assert.equal(state.stops,0,"cancelling an optional read does not stop a completed remote run");
});
