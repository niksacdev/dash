import { timingSafeEqual, randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile, link, mkdir, unlink, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { identifier, publicAnswer, publicEvent } from "./owner-projection.ts";
import { RequestFailure, RunStore } from "./owner-store.ts";
import type {FinanceHandoffEvent} from "./finance-receipt.ts";
import type {RecordReasoning} from "./owner-reasoning.ts";
import type { PiAnswer, PiObservation, PiRelease } from "./agent.ts";

const commissioningFlow={schema:1,flowId:"commissioning",name:"Pi commissioning packet reviewer",
  description:"Checks signed commissioning paperwork against the public packet register."};
const inputBytes=32*1024;
const financeFlow={schema:1,flowId:"finance-payables",name:"Pi accounts payable reviewer",
  description:"Verifies prior invoice payments with a ledger specialist before recommending a disposition."};
type Runner=(release:PiRelease,input:string,signal:AbortSignal,emit:(event:PiObservation|FinanceHandoffEvent)=>void,recordReasoning:RecordReasoning)=>Promise<PiAnswer>;
function json(res:ServerResponse,status:number,value:unknown){
  res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"}).end(JSON.stringify(value));
}
function validBearer(req:IncomingMessage,key:string){
  const supplied=Buffer.from(req.headers.authorization ?? "");
  const expected=Buffer.from("Bearer "+key);
  return supplied.length===expected.length && timingSafeEqual(supplied,expected);
}
async function readCase(req:IncomingMessage){
  if(req.headers["content-type"]?.split(";")[0].trim()!=="application/json")throw new RequestFailure(415,"Send a JSON case request.");
  const chunks:Buffer[]=[];let size=0;
  for await(const part of req){
    const bytes=Buffer.isBuffer(part)?part:Buffer.from(part);
    size+=bytes.length;
    if(size>6*inputBytes+512)throw new RequestFailure(413,"The Pi reviewer accepts up to 32 KiB of public input. Shorten this case before starting a run.");
    chunks.push(bytes);
  }
  let data:unknown;
  try{data=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw new RequestFailure(400,"Send one valid JSON case.");}
  if(!data || typeof data!=="object" || Object.keys(data).some(k=>k!=="session_id" && k!=="input") ||
     !("input" in data) || typeof data.input!=="string" || !data.input.trim() ||
     !("session_id" in data) || typeof data.session_id!=="string" || !identifier.test(data.session_id))
    throw new RequestFailure(400,"Send an isolated session_id and a nonempty public input.");
  if(Buffer.byteLength(data.input)>inputBytes)throw new RequestFailure(413,"The Pi reviewer accepts up to 32 KiB of public input. Shorten this case before starting a run.");
  return {input:data.input,session:data.session_id};
}

async function streamRun(req:IncomingMessage,res:ServerResponse,store:RunStore,digest:string,id:string,closing:AbortSignal){
  const original=store.snapshot(digest,id);
  const last=req.headers["last-event-id"];
  if(last!==undefined && (typeof last!=="string" || !/^\d{1,9}$/.test(last)))throw new RequestFailure(400,"Invalid event cursor.");
  let cursor=last===undefined?-1:Number(last);
  const disconnect=new AbortController();
  const release=()=>disconnect.abort();
  res.once("close",release);
  const signal=AbortSignal.any([disconnect.signal,closing,AbortSignal.timeout(650_000)]);
  try{
    res.writeHead(200,{"Content-Type":"text/event-stream","Cache-Control":"no-store"});
    res.flushHeaders();
    while(!signal.aborted){
      const rows=store.events(id,cursor);
      for(const {seq,event} of rows){
        const terminal=["run.completed","run.failed","run.interrupted","run.cancelled"].includes(String(event.event));
        const identity={provider:"pi",run_id:id,session_id:original.session_id};
        const data={...(terminal?store.snapshot(digest,id):identity),...event,seq};
        if(!res.write("id: "+seq+"\ndata: "+JSON.stringify(data)+"\n\n"))await once(res,"drain",{signal});
        cursor=seq;
        if(terminal)return;
      }
      if(!rows.length){
        // Both reads happen synchronously. A fresh terminal event cannot fall between them.
        if(store.snapshot(digest,id).status!=="running")return;
        await delay(180,undefined,{signal});
      }
    }
  }finally{res.off("close",release);if(!res.destroyed)res.end();}
}

export function createPiOwner(key:string,releases:readonly PiRelease[],store:RunStore,run:Runner,abortGraceMs=5000,flow=commissioningFlow){
  const byDigest=new Map(releases.map(release=>[release.digest,release]));
  if(!key || releases.length===0 || releases.length>32 || releases.length!==byDigest.size ||
    releases.some(release=>!(/^[0-9a-f]{64}$/.test(release.digest)) || !release.model || JSON.stringify(release).includes(key)))
    throw Error("The Pi owner needs a key and valid immutable releases.");
  const live=new Map<string,AbortController>();
  const closing=new AbortController();
  function execute(id:string,release:PiRelease,input:string){
    const cancel=new AbortController();live.set(id,cancel);
    const deadline=setTimeout(()=>cancel.abort(),8*60_000);deadline.unref();
    let grace:NodeJS.Timeout | undefined;
    const unacknowledged=()=>{
      if(closing.signal.aborted)return;
      grace=setTimeout(()=>{
        if(closing.signal.aborted)return;
        // A transport may ignore abort. Preserve uncertainty and keep its lane occupied until it settles.
        try{store.finish(id,"interrupted");}
        catch{console.error("Pi could not record the interrupted case. Check the owner storage.");}
      },abortGraceMs);
      grace.unref();
    };
    cancel.signal.addEventListener("abort",unacknowledged,{once:true});
    void (async()=>{
      try{
        const result=await run(release,input,cancel.signal,raw=>{
          if(closing.signal.aborted || cancel.signal.aborted)return;
          const projected=publicEvent(raw,key);
          store.observe(id,projected && !JSON.stringify(projected).includes(key)?projected:undefined);
        },(turn,parts)=>{
          if(closing.signal.aborted || cancel.signal.aborted)return;
          try{store.recordReasoning(id,turn,parts,key);}catch{/* Private trace storage is independent of the evaluated answer. */}
        });
        if(closing.signal.aborted)return;
        if(cancel.signal.aborted){store.finish(id,"cancelled");return;}
        const answer=publicAnswer(result,key);
        if(JSON.stringify(answer).includes(key))throw Error("Private owner credential appeared in the response.");
        store.finish(id,"completed",answer);
      }catch{
        if(!closing.signal.aborted)store.finish(id,cancel.signal.aborted?"cancelled":"failed");
      }finally{
        clearTimeout(deadline);clearTimeout(grace);cancel.signal.removeEventListener("abort",unacknowledged);live.delete(id);
      }
    })().catch(()=>{console.error("Pi could not persist a run update. Inspect the owner's storage before retrying.");});
  }
  const features={run_submission:true,run_status:true,run_stop:true,run_events_sse:true,tool_progress_events:true};
  const caps={object:"pi.api_server.capabilities",platform:"pi-agent",features,limits:{max_input_bytes:inputBytes},auth:{required:true}};
  const server=createServer({headersTimeout:12_000,requestTimeout:30_000},async(req,res)=>{
    try{
      if(req.method==="GET" && req.url==="/health")return json(res,200,{ready:!closing.signal.aborted});
      if(!validBearer(req,key)){res.setHeader("WWW-Authenticate","Bearer");return json(res,401,{error:"An owner bearer key is required."});}
      if(closing.signal.aborted)return json(res,503,{error:"Pi is shutting down."});
      if(req.method==="GET" && req.url==="/v1/capabilities"){
        const versions=releases.map(({digest,model,label,description})=>({digest,model,label,description}));
        return json(res,200,{...caps,dash_agent_versions:{...flow,versions}});
      }
      const route=/^\/p\/([0-9a-f]{64})\/v1\/(capabilities|models|runs)(?:\/([A-Za-z0-9][A-Za-z0-9_.:-]{0,127})(?:\/(events|stop|tool-evidence|reasoning))?)?$/.exec(req.url ?? "");
      if(!route)throw new RequestFailure(404,"No such Pi operation.");
      const [,digest,kind,id,action]=route;
      const release=byDigest.get(digest);
      if((!release && !id) || (id && kind!=="runs"))throw new RequestFailure(404,"No such Pi release or operation.");
      res.setHeader("X-Dash-Agent-Version",digest);
      if(release && !id){
        if(req.method==="GET" && kind==="capabilities")
          return json(res,200,{...caps,dash_agent_version:{schema:1,flowId:flow.flowId,digest},
            ...(flow.flowId==="commissioning" && {dash_tool_evidence:{schema:1,kinds:["commissioning-packet"]}}),dash_reasoning:{schema:1}});
        if(req.method==="GET" && kind==="models")
          return json(res,200,{object:"list",data:[{id:release.model,object:"model",owned_by:"pi",parent:null,root:release.model}]});
        if(req.method==="POST" && kind==="runs"){
          const requestKey=req.headers["idempotency-key"];
          if(typeof requestKey!=="string" || !identifier.test(requestKey) || requestKey.includes(key))throw new RequestFailure(400,"A valid Idempotency-Key is required.");
          const {input,session}=await readCase(req);
          if(closing.signal.aborted)throw new RequestFailure(503,"Pi is shutting down.");
          if(session.includes(key))throw new RequestFailure(400,"Choose a fresh case session.");
          const admission=store.admit(digest,session,requestKey,input,live.size<4);
          if(admission.fresh)execute(admission.id,release,input);
          const saved=store.snapshot(digest,admission.id);
          return json(res,admission.fresh?202:200,{provider:"pi",run_id:admission.id,session_id:session,status:saved.status});
        }
      }
      if(kind==="runs" && id){
        if(req.method==="GET" && action==="reasoning")return json(res,200,store.reasoning(digest,id,key));
        const saved=store.snapshot(digest,id);
        if(req.method==="GET" && !action)return json(res,200,saved);
        if(req.method==="GET" && action==="events")return await streamRun(req,res,store,digest,id,closing.signal);
        if(req.method==="GET" && action==="tool-evidence")return json(res,200,store.evidence(digest,id,req.headers["x-dash-tool-record"]==="1"));
        if(req.method==="POST" && action==="stop"){
          const active=live.get(id);
          active?.abort();
          return json(res,200,{provider:"pi",run_id:id,session_id:saved.session_id,status:saved.status,stop_requested:!!active});
        }
      }
      throw new RequestFailure(404,"No such Pi operation.");
    }catch(error){
      if(res.destroyed || res.writableEnded)return;
      if(res.headersSent){res.destroy();return;}
      json(res,error instanceof RequestFailure?error.status:500,{error:error instanceof RequestFailure?error.message:"The Pi owner could not confirm this operation. Check the saved run before retrying."});
    }
  });
  server.maxConnections=64;
  function close(){
    if(closing.signal.aborted)return;
    closing.abort();
    for(const [id,controller] of live){controller.abort();store.finish(id,"interrupted");}
    server.close();server.closeAllConnections();store.close();
  }
  return {server,close};
}

async function profileKey(path:string){
  const candidate=path+"."+randomBytes(16).toString("hex");
  try{
    await writeFile(candidate,randomBytes(32).toString("base64url"),{mode:0o600,flag:"wx"});
    try{await link(candidate,path);}catch(error){if(!(error instanceof Error && "code" in error && error.code==="EEXIST"))throw error;}
  }finally{await unlink(candidate).catch(()=>{});}
  const key=(await readFile(path,"utf8")).trim();
  if(!/^[A-Za-z0-9_-]{43}$/.test(key))throw Error("The saved Pi profile key is unreadable. Restore the owner's key file.");
  return key;
}

async function main(){
  process.umask(0o077);
  const selected=process.env.DASH_PI_FLOW ?? "commissioning";
  if(selected!=="commissioning" && selected!=="finance-payables")throw Error("Choose a published Pi flow.");
  const {piReleases,runPi}=await import("./agent.ts");
  const finance=selected==="finance-payables" ? await import("./finance-agent.ts") : undefined;
  const dir=process.env.PI_OWNER_STATE_DIR || "/var/lib/packet-agent";
  await mkdir(dir,{recursive:true,mode:0o700});
  const releases=await (finance ? finance.financeReleases() : piReleases()), key=await profileKey(join(dir,"profile-key"));
  const store=new RunStore(join(dir,"runs.sqlite"));
  const flow=finance?financeFlow:commissioningFlow;
  const owner=createPiOwner(key,releases,store,finance?.runFinance ?? runPi,5000,flow);
  const stop=()=>{
    owner.close();
    // An inference transport that ignores abort cannot hold container shutdown indefinitely.
    setTimeout(()=>process.exit(1),4000).unref();
  };
  process.once("SIGTERM",stop);process.once("SIGINT",stop);
  try{
    const ready=once(owner.server,"listening");
    owner.server.listen(8642,"0.0.0.0");await ready;
    console.log(flow.name+" ready on port 8642.");
  }catch(error){owner.close();throw error;}
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  main().catch(()=>{console.error("Pi could not start. Check its model configuration, credential volume and listener.");process.exitCode=1;});
}
