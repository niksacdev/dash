import assert from "node:assert/strict";
import {createServer,type IncomingMessage,type ServerResponse} from "node:http";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";
import {join} from "node:path";
import {Bench} from "../lib/bench.cjs";
import {temporaryDatabaseDirectory} from "./temporary-database-fixture.cjs";
import {present,withoutPower} from "./runtime-fixtures.cjs";
import {Graders} from "../lib/graders.cjs";
import {test,type TestContext} from "node:test";
import {invokeAgent} from "../lib/agent-provider.cjs";
import {executeAgentCase} from "../lib/agent-case.cjs";
import type {RunResult} from "../lib/run-types.cjs";
import {discoverHermes,hermesEndpoint,invokeHermes} from "../lib/hermes-provider.cjs";
import {AgentConnectionLost,AgentStatusReadFailure,ProviderRejectedError,agentRunReceiptSchema,isCandidate,isModelCandidate,type AgentCandidate,type AgentRunReceipt} from "../lib/runtime-types.cjs";

const key="synthetic-profile-secret",model="fixture-reader";
const toolEvent=(seq:number,event:string,fields:Record<string,unknown>={})=>
  "id: "+seq+"\r\ndata: "+JSON.stringify({event,seq,run_id:"run_fixture",timestamp:1770000000,...fields})+"\r\n\r\n";
const completed={output:"Keep the fictional packet open.",usage:{input_tokens:12,output_tokens:7,cache_read_tokens:3},
  runtime:{provider:"lmstudio",model:"fixture-test-model"}};
type Reply=(request:IncomingMessage,response:ServerResponse)=>void;
async function serve(t:TestContext,route:Reply,profile=model,expectedKey=key,
  {provider="hermes",toolEvents=true}:{provider?:"hermes"|"pi";toolEvents?:boolean}={}){
  const requests:string[]=[];
  const server=createServer((req,res)=>{
    requests.push(req.method+" "+req.url);
    if(req.headers.authorization!==(expectedKey?"Bearer "+expectedKey:undefined)){res.writeHead(401);res.end();return;}
    if(req.url==="/p/reviewer/v1/capabilities")return void res.end(JSON.stringify({platform:provider+"-agent",object:provider+".api_server.capabilities",model:"default-alias",auth:{type:"bearer",required:!!expectedKey},
      features:{run_submission:true,run_status:true,run_stop:true,tool_progress_events:toolEvents,run_events_sse:toolEvents}}));
    if(req.url==="/p/reviewer/v1/models")return void res.end(JSON.stringify({data:[
      {id:profile,root:profile,parent:null,owned_by:provider},{id:"route-alias",root:"model-weight",parent:profile,owned_by:provider}]}));
    route(req,res);
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.closeAllConnections();return new Promise<void>(resolve=>server.close(()=>resolve()));});
  const addr=server.address();assert.ok(addr && typeof addr!=="string");
  const endpoint="http://127.0.0.1:"+addr.port+"/p/reviewer/v1";
  const candidate:AgentCandidate={id:provider+"/fixture",kind:"agent",provider,model,endpoint,keyRequired:true,toolEvents};
  return {endpoint,candidate,requests};
}
function runOptions(){
  const receipts:AgentRunReceipt[]=[];
  return {receipts,options:{apiKey:key,signal:AbortSignal.timeout(7000),sessionKey:"unique-case-lane",idempotencyKey:"unique-attempt",
    onReceipt:(receipt:AgentRunReceipt)=>receipts.push(agentRunReceiptSchema.parse(receipt))}};
}

// All transport scenarios use the ordinary Runs adapter against an ephemeral local gateway.
async function statusGateway(t:TestContext,provider:"hermes"|"pi",statusRead:Reply,rejectAdmission=false) {
  return serve(t,(req,res)=>{
    if(req.url?.endsWith("/stop")){res.end('{"status":"stopping"}');return;}
    if(req.method==="POST"){
      if(rejectAdmission){res.writeHead(429,{"Retry-After":"1"}).end();return;}
      const chunks:Buffer[]=[];
      req.on("data",chunk=>chunks.push(chunk));
      req.on("end",()=>{
        const body:unknown=JSON.parse(Buffer.concat(chunks).toString());
        assert.ok(body && typeof body==="object" && "session_id" in body && typeof body.session_id==="string");
        res.end(JSON.stringify({provider,session_id:body.session_id,run_id:"run_fixture"}));
      });
      return;
    }
    if(req.url?.endsWith("/runs/run_fixture")){statusRead(req,res);return;}
    res.writeHead(404).end();
  },model,key,{provider,toolEvents:false});
}

for (const provider of ["hermes","pi"] as const) test(provider+" honors Retry-After on an accepted run without resubmitting",async t=>{
  const reads:number[]=[];
  let retryAt=0;
  const {candidate,requests}=await statusGateway(t,provider,(_req,res)=>{
    reads.push(Date.now());
    if(reads.length===1) {
      const header=provider==="hermes"?"1":new Date(Date.now()+2000).toUTCString();
      retryAt=header==="1"?Date.now()+1000:Date.parse(header);
      res.writeHead(provider==="hermes"?429:503,{"Retry-After":header}).end();
    }else res.end(JSON.stringify({provider,session_id:"unique-case-lane",run_id:"run_fixture",status:"completed",...completed}));
  });
  const {options,receipts}=runOptions();
  const run=await invokeAgent(candidate,"Review packet P7.",options);
  assert.equal(run.output,completed.output);
  assert.deepEqual(requests.filter(r=>r.startsWith("POST")),["POST /p/reviewer/v1/runs"]);
  assert.equal(reads.length,2);assert.ok(reads[1]>=retryAt);
  if(provider==="hermes"){
    const rateLimit={operation:"agent_status_read",status:429,count:1,readRetries:1,retryAfterMs:1000};
    assert.deepEqual(run.agent.rateLimit,rateLimit);
    assert.deepEqual(receipts.at(-1)?.rateLimit,rateLimit);
  }else assert.equal(run.agent.rateLimit,undefined);
});

test("live status replies and recovery identify quiet Pi work without replaying the case or checkpointing each poll",async t=>{
  let reads=0;
  const {candidate,requests}=await statusGateway(t,"pi",(_req,res)=>{
    reads++;
    if(reads===3){res.writeHead(429).end();return;}
    res.end(JSON.stringify({provider:"pi",session_id:"unique-case-lane",run_id:"run_fixture",
      ...(reads<4?{status:"running"}:{status:"completed",...completed})}));
  });
  const {options,receipts}=runOptions();
  const contact:string[]=[],replies:string[]=[];
  await invokeAgent(candidate,"Review packet P7.",{...options,onLiveObservation:event=>{
    if("contact" in event){contact.push(event.contact.state);if(event.contact.lastReplyAt)replies.push(event.contact.lastReplyAt);}
  }});
  assert.deepEqual(contact,["confirmed","confirmed","throttled","confirmed"]);
  assert.ok(Date.parse(replies[1])>Date.parse(replies[0]));
  assert.equal(receipts.filter(r=>r.status==="running" && !r.rateLimit).length,1);
  assert.equal(requests.filter(r=>r.startsWith("POST")).length,1);
});

test("a rate-limited admission is rejected once and has no status to poll",async t=>{
  const {candidate,requests}=await statusGateway(t,"hermes",()=>assert.fail("Unexpected status poll"),true);
  const {options,receipts}=runOptions();
  await assert.rejects(invokeAgent(candidate,"Review packet P7.",options),(error:unknown)=>{
    assert.ok(error instanceof ProviderRejectedError);
    assert.deepEqual(error.rateLimit,{operation:"agent_submission",status:429,count:1,readRetries:0,retryAfterMs:1000});
    return true;
  });
  assert.deepEqual(requests.filter(req=>req.includes("/runs")),["POST /p/reviewer/v1/runs"]);
  assert.equal(receipts.length,0);
});

for(const outcome of ["rejected submission","accepted and recovered"] as const) test("saved agent case distinguishes "+outcome+" after a real gateway 429",async t=>{
  const {directory,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-gateway-limit-");
  const file=join(directory,"run.sqlite");
  let reads=0;
  const rejected=outcome==="rejected submission";
  const {candidate,requests}=await statusGateway(t,"hermes",(_req,res)=>{
    if(++reads===1)res.writeHead(429,{"Retry-After":"invalid-private-marker"}).end("private-gateway-message");
    else res.end(JSON.stringify({run_id:"run_fixture",status:"completed",...completed}));
  },rejected);
  const adapters={discover:async()=>[],invoke:async()=>assert.fail("Unexpected model"),invokeAgent};
  let bench=new Bench(file,adapters,withoutPower);
  closeAfterTest(()=>bench.db.close());
  t.mock.method(bench.agentEndpoints,"list",()=>[candidate]);
  bench.agentEndpoints.keys.set(candidate.id,key);
  const datasetId=bench.importRows("reference","Packet assessment",[{case_id:"P7",prompt:"Check packet P7.",reference:completed.output,dataset_version:"1",split:"development"}]);
  const id=bench.start({mode:"dataset",datasetId,candidateIds:[candidate.id],datasetScorer:"exact-reference"});
  await present(bench.active).done;
  bench.db.close();bench=new Bench(file,adapters,withoutPower);
  const [row]=bench.detail(id).results;
  assert.equal(requests.filter(r=>r.startsWith("POST")).length,1);
  assert.equal(reads,rejected?0:2);
  if(rejected){
    assert.deepEqual(row.rateLimit,{operation:"agent_submission",status:429,count:1,readRetries:0,retryAfterMs:1000});
    assert.equal(row.agent?.remoteRunId,undefined);assert.equal(row.output,null);
  }else{
    assert.deepEqual(row.agent?.rateLimit,{operation:"agent_status_read",status:429,count:1,readRetries:1});
    assert.equal(row.agent?.remoteRunId,"run_fixture");assert.equal(row.agent.status,"completed");
    assert.equal(row.output,completed.output);assert.equal(row.score?.pass,true);assert.equal(row.error,null);
  }
  assert.doesNotMatch(JSON.stringify(row),/private-gateway-message|invalid-private-marker/);
});

test("a terminal answer retains an optional rate-limited status read after admission",async t=>{
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end(JSON.stringify({run_id:"run_fixture"}));
    if(req.url?.endsWith("/events"))return void res.writeHead(200,{"Content-Type":"text/event-stream"})
      .end(toolEvent(0,"run.completed",{output:"Saved answer."}));
    res.writeHead(429,{"Retry-After":"8"}).end("private status");
  });
  const {options}=runOptions();
  const saved=await invokeAgent(candidate,"Review packet P7.",options);
  assert.equal(saved.output,"Saved answer.");
  assert.deepEqual(saved.agent.rateLimit,{operation:"agent_status_read",status:429,count:1,readRetries:0,retryAfterMs:8000});
  assert.equal(requests.filter(req=>req.startsWith("POST")).length,1);
});

for (const status of [401,403,429]) test("accepted run status HTTP "+status+" preserves the run ID and the observation failure",async t=>{
  const {candidate,requests}=await statusGateway(t,"hermes",(_req,res)=>res.writeHead(status,{"Retry-After":"0"}).end());
  const result:RunResult={candidateId:candidate.id,caseId:"lot",output:null,score:null,error:null,telemetry:null,
    trace:{id:"synthetic-trace",runId:"evaluation",candidateId:candidate.id,caseId:"lot",started:new Date().toISOString(),steps:[]}};
  await assert.rejects(executeAgentCase(candidate,[{role:"user",content:"Review packet P7."}],result,invokeAgent,key,
    AbortSignal.timeout(7000),()=>{}),AgentStatusReadFailure);
  assert.equal(result.agent?.remoteRunId,"run_fixture");assert.equal(result.dispatchState,"interrupted");
  assert.deepEqual(result.agent?.rateLimit,status===429?{operation:"agent_status_read",status:429,count:3,readRetries:2,retryAfterMs:0}:undefined);
  assert.equal(result.output,null);assert.match(result.error ?? "",new RegExp("HTTP "+status));
  assert.deepEqual(requests.filter(req=>req.startsWith("POST")),["POST /p/reviewer/v1/runs"]);
  assert.equal(requests.filter(req=>req==="GET /p/reviewer/v1/runs/run_fixture").length,status===429?3:1);
});

test("three broken status connections identify an admitted Pi case without replaying it",async t=>{
  const {candidate,requests}=await statusGateway(t,"pi",(_req,res)=>res.destroy());
  const result:RunResult={candidateId:candidate.id,caseId:"lot",output:null,score:null,error:null,telemetry:null,
    trace:{id:"synthetic-trace",runId:"evaluation",candidateId:candidate.id,caseId:"lot",started:new Date().toISOString(),steps:[]}};
  await assert.rejects(executeAgentCase(candidate,[{role:"user",content:"Review packet P7."}],result,invokeAgent,key,
    AbortSignal.timeout(7000),()=>{}),AgentConnectionLost);
  assert.match(result.error ?? "",/lost contact.*three failed status checks/);
  assert.equal(result.agent?.remoteRunId,"run_fixture");
  assert.equal(result.dispatchState,"interrupted");
  assert.equal(requests.filter(req=>req.startsWith("POST")).length,1);
  assert.equal(requests.filter(req=>req==="GET /p/reviewer/v1/runs/run_fixture").length,3);
});

for (const cause of ["operator cancellation","observation deadline"] as const) test(cause+" interrupts Retry-After without polling or resubmitting",async t=>{
  const controller=new AbortController();
  const timeout=AbortSignal.timeout.bind(AbortSignal);
  if(cause==="observation deadline"){
    // Advance only the adapter's ten-minute deadline after the server receives the status GET.
    t.mock.method(AbortSignal,"timeout",(ms:number)=>ms===10*60*1000?controller.signal:timeout(ms));
  }
  const {candidate,requests}=await statusGateway(t,"pi",(_req,res)=>{
    res.writeHead(429,{"Retry-After":"3600"}).end();
    setTimeout(()=>controller.abort(),50);
  });
  const {options,receipts}=runOptions();
  const signal=cause==="operator cancellation"?AbortSignal.any([controller.signal,timeout(5000)]):timeout(5000);
  await assert.rejects(invokeAgent(candidate,"Review packet P7.",{...options,signal}),/requested an interruption/);
  assert.deepEqual(receipts.at(-1)?.rateLimit,{operation:"agent_status_read",status:429,count:1,readRetries:0,retryAfterMs:3600000});
  assert.equal(signal.aborted,cause==="operator cancellation");
  assert.deepEqual(requests.filter(req=>req.includes("/runs")),[
    "POST /p/reviewer/v1/runs","GET /p/reviewer/v1/runs/run_fixture","POST /p/reviewer/v1/runs/run_fixture/stop"]);
});

test("authenticates the routed Hermes agent, submits only the public task, and records public tool lifecycle and actual runtime",async t=>{
  let submitted:unknown;
  const {endpoint,candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST" && req.url?.endsWith("/runs")){
      assert.equal(req.headers["idempotency-key"],"unique-attempt");
      const body:Buffer[]=[];req.on("data",chunk=>body.push(chunk));req.on("end",()=>{
        submitted=JSON.parse(Buffer.concat(body).toString());res.writeHead(202);res.end('{"run_id":"run_fixture","status":"started"}');
      });
    }else if(req.url?.endsWith("/events")){
      res.writeHead(200,{"Content-Type":"text/event-stream"});
      // UTF-8 data and CRLF frames can be fragmented arbitrarily by transport.
      const events=toolEvent(0,"run.started")+toolEvent(1,"tool.started",{tool:"lookup_packet",tool_call_id:"call-a",preview:"secret input"})+
        toolEvent(2,"reasoning.available",{text:"private reasoning"})+toolEvent(3,"tool.completed",{tool:"lookup_packet",tool_call_id:"call-a",duration:.01,error:false,preview:"secret result"})+
        toolEvent(4,"run.completed",completed);
      res.write(events.slice(0,75));res.end(events.slice(75));
    }else {res.end(JSON.stringify({run_id:"run_fixture",status:"running"}));}
  });
  assert.deepEqual(await discoverHermes(endpoint,key,AbortSignal.timeout(4000)),{model,toolEvents:true,keyRequired:true});
  assert.ok(isCandidate(candidate));assert.equal(isModelCandidate(candidate),false);
  const {options,receipts}=runOptions(),out=await invokeHermes(candidate,"Review packet P7.",options);
  assert.deepEqual(submitted,{input:"Review packet P7.",session_id:"unique-case-lane"});
  assert.equal(out.output,completed.output);assert.deepEqual(out.agent.runtime,completed.runtime);
  assert.deepEqual(out.agent.actions.map(a=>[a.tool,a.phase,a.durationMs,a.callId]),[["lookup_packet","started",undefined,"call-a"],["lookup_packet","completed",10,"call-a"]]);
  assert.equal(out.agent.traceCoverage,"complete");assert.equal(receipts[0]?.status,"accepted");
  assert.equal(out.telemetry.input_tokens,12);assert.equal(out.telemetry.output_tokens,7);assert.equal(out.telemetry.cached_input_tokens,3);
  assert.equal(requests.filter(r=>r.startsWith("POST")).length,1);
  assert.doesNotMatch(JSON.stringify(receipts),/private reasoning|secret input|secret result|synthetic-profile-secret/);
});

test("Hermes reattaches with its saved cursor and marks replay gaps partial while keeping the independently confirmed answer",async t=>{
  let streams=0;
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){
      res.writeHead(200,{"Content-Type":"text/event-stream"});
      if(++streams===1)return void res.end(toolEvent(0,"tool.started",{tool:"lookup_packet"}));
      assert.equal(req.headers["last-event-id"],"0");
      return void res.end('data: {"event":"replay.truncated","run_id":"run_fixture","oldest_retained_seq":2}\n\n'+
        toolEvent(2,"tool.completed",{tool:"lookup_packet",error:true})+toolEvent(3,"run.completed",completed));
    }
    res.end(JSON.stringify({run_id:"run_fixture",status:"completed",...completed}));
  });
  const out=await invokeHermes(candidate,"Check P7.",runOptions().options);
  assert.equal(streams,2);assert.equal(out.agent.traceCoverage,"partial");assert.deepEqual(out.agent.actions.map(e=>e.phase),["started","failed"]);
  assert.equal(requests.filter(r=>r.startsWith("POST")).length,1);
});

test("a missing or unrelated event stream leaves the independent answer scoreable with unobserved tools",async t=>{
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){
      res.writeHead(200,{"Content-Type":"text/event-stream"});return void res.end(toolEvent(0,"run.completed",{...completed,run_id:"someone_else"}));
    }
    res.end(JSON.stringify({run_id:"run_fixture",status:"completed",output:"Packet open."}));
  });
  const out=await invokeHermes(candidate,"Check P7.",runOptions().options);
  assert.equal(out.output,"Packet open.");assert.equal(out.agent.traceCoverage,"unavailable");assert.deepEqual(out.agent.actions,[]);
  assert.equal(out.telemetry.input_tokens,null);assert.equal(out.telemetry.output_tokens,null);
  assert.equal(requests.filter(r=>r.startsWith("POST")).length,1);
});

test("a cancelled external run gets one stop request and the earlier admission can be inspected",async t=>{
  const controller=new AbortController();
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.url?.endsWith("/stop"))return void res.end('{"status":"stopping"}');
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){res.writeHead(200,{"Content-Type":"text/event-stream"});res.write(": open\n\n");}
    else res.end(JSON.stringify({run_id:"run_fixture",status:"running"}));
  });
  const {options,receipts}=runOptions();
  await assert.rejects(invokeHermes(candidate,"Check P7.",{...options,signal:controller.signal,onReceipt:r=>{
    options.onReceipt(r);if(r.status==="accepted")controller.abort();
  }}),/requested an interruption/);
  assert.equal(receipts[0]?.remoteRunId,"run_fixture");assert.ok(!receipts.some(r=>r.status==="cancelled"));
  assert.deepEqual(requests.filter(r=>r.startsWith("POST")),["POST /p/reviewer/v1/runs","POST /p/reviewer/v1/runs/run_fixture/stop"]);
});

test("an alias change, invalid profile URL or missing key blocks agent dispatch",async t=>{
  const {candidate,requests}=await serve(t,(_req,res)=>{res.end();assert.fail("No admission allowed");},"new-alias");
  await assert.rejects(invokeHermes(candidate,"Check P7.",runOptions().options),/profile or its tool-event capability changed/);
  await assert.rejects(discoverHermes(candidate.endpoint,"",AbortSignal.timeout(1000)),/profile key/);
  await assert.rejects(discoverHermes("https://example.test/v1","",AbortSignal.timeout(1000)),/profile’s bearer key/);
  for(const value of ["http://remote.test/v1","https://u:p@host/v1","https://host/p/a%2fb/v1","https://host/other/v1","http://localhost/v1?token=foo","https://host/p/foo/../bar/v1"])
    assert.throws(()=>hermesEndpoint(value));
  assert.equal(hermesEndpoint("https://example.test/p/reviewer/"),"https://example.test/p/reviewer/v1");
  assert.ok(!requests.some(r=>r.startsWith("POST")));
});



test("manual loopback gateway with no key is supported when the endpoint permits it",async t=>{
  const {endpoint,candidate}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){res.writeHead(200,{"Content-Type":"text/event-stream"});return void res.end(toolEvent(0,"run.completed",completed));}
    res.end(JSON.stringify({run_id:"run_fixture",status:"completed",...completed}));
  },model,"");
  assert.deepEqual(await discoverHermes(endpoint,"",AbortSignal.timeout(4000)),{model,keyRequired:false,toolEvents:true});
  const result=await invokeHermes({...candidate,keyRequired:false},"Check P7.",{...runOptions().options,apiKey:undefined});
  assert.equal(result.output,completed.output);
});

test("response loss after the host receives the POST never repeats admission",async t=>{
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST")req.on("end",()=>res.destroy()).resume();
    else res.end("{}");
  });
  await assert.rejects(invokeHermes(candidate,"Check P7.",runOptions().options),/may have reached the gateway/);
  assert.equal(requests.filter(r=>r.endsWith("/runs")).length,1);
});

test("failure to persist an accepted remote ID stops the external worker before reading results",async t=>{
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.url?.endsWith("/stop"))return void res.end('{"status":"stopping"}');
    res.writeHead(202);res.end('{"run_id":"run_fixture"}');
  });
  await assert.rejects(invokeHermes(candidate,"Check P7.",{...runOptions().options,onReceipt(){throw Error("private sqlite path");}}),/could not save the Hermes run receipt/);
  assert.deepEqual(requests.filter(r=>r.startsWith("POST")),["POST /p/reviewer/v1/runs","POST /p/reviewer/v1/runs/run_fixture/stop"]);
  assert.ok(!requests.some(r=>r.endsWith("/events")));
});

test("a remote redirect cannot receive the profile credential or a case",async t=>{
  const other=createServer((_req,res)=>{res.end();assert.fail("Hermes credentials must stay on the registered host");});
  other.listen(0,"127.0.0.1");await once(other,"listening");
  t.after(()=>{other.closeAllConnections();return new Promise<void>(resolve=>other.close(()=>resolve()));});
  const addr=other.address();assert.ok(addr && typeof addr!=="string");
  const {candidate,requests}=await serve(t,(_req,res)=>{
    res.writeHead(307,{Location:"http://127.0.0.1:"+addr.port+"/v1/runs"});res.end();
  });
  await assert.rejects(invokeHermes(candidate,"Check P7.",runOptions().options),/may have reached the gateway/);
  assert.equal(requests.filter(r=>r.startsWith("POST")).length,1);
});

test("agent tool failures remain separate from the final host run and uncensored provider errors stay private",async t=>{
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){res.writeHead(200,{"Content-Type":"text/event-stream"});return void res.end(
      toolEvent(0,"tool.completed",{tool:"lookup_packet",error:true,preview:"private"})+
      toolEvent(1,"run.failed",{error:"private credentials sample",partial:true,output:"partial answer"}));}
    res.end(JSON.stringify({run_id:"run_fixture",status:"failed",error:"private"}));
  });
  const {options,receipts}=runOptions();
  await assert.rejects(invokeHermes(candidate,"Check P7.",options),/Hermes run is failed/);
  assert.equal(receipts.at(-1)?.status,"failed");assert.equal(receipts.at(-1)?.actions[0]?.phase,"failed");
  assert.doesNotMatch(JSON.stringify(receipts),/private|partial answer/);
  assert.equal(requests.filter(r=>r.startsWith("POST")).length,1);
});

test("Hermes accidentally echoing its bearer credential cannot leak it into the returned final answer",async t=>{
  const {candidate}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){res.writeHead(200,{"Content-Type":"text/event-stream"});return void res.end(
      toolEvent(0,"run.completed",{output:"profile credential "+key}));}
    res.end(JSON.stringify({run_id:"run_fixture",status:"running"}));
  });
  const {options,receipts}=runOptions();
  await assert.rejects(invokeHermes(candidate,"Return a public decision.",options),/withheld that answer/);
  assert.ok(!JSON.stringify(receipts).includes(key));
});

test("an embedded short bearer is withheld from discovery, final text and tool or runtime metadata",async t=>{
  const shortKey="K7t";
  const echoedProfile=await serve(t,(_req,res)=>res.end(),"ops-"+shortKey+"-profile",shortKey);
  await assert.rejects(discoverHermes(echoedProfile.endpoint,shortKey,AbortSignal.timeout(3000)),/one primary agent/);
  const {candidate}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){
      res.writeHead(200,{"Content-Type":"text/event-stream"});
      return void res.end(toolEvent(0,"tool.completed",{tool:"lookup_"+shortKey,error:false})+
        toolEvent(1,"tool.completed",{tool:"lookup_packet",tool_call_id:"call-"+shortKey,error:false})+
        toolEvent(2,"run.completed",{output:"The record says "+shortKey+" is attached.",runtime:{provider:"private-"+shortKey+"-provider",model:"local-model"}}));
    }
    res.end(JSON.stringify({run_id:"run_fixture",status:"running"}));
  },model,shortKey);
  const {options,receipts}=runOptions();
  const confirmed:string[]=[];
  await assert.rejects(invokeHermes(candidate,"Check the packet.",{...options,apiKey:shortKey,
    onConfirmedAnswer:answer=>{confirmed.push(answer);}}),/withheld that answer/);
  assert.deepEqual(confirmed,[]);
  const last=receipts.at(-1);
  assert.deepEqual(last?.actions.map(a=>a.tool),["lookup_packet"]);
  assert.equal(last?.traceCoverage,"partial");
  assert.equal(last?.runtime,undefined);
  assert.equal(last?.actions[0]?.callId,undefined);
  assert.ok(!JSON.stringify(receipts).includes(shortKey));
});

test("compact terminal events use the matching saved answer and runtime without losing tool history or submitting again",async t=>{
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){res.writeHead(200,{"Content-Type":"text/event-stream"});return void res.end(
      toolEvent(0,"tool.completed",{tool:"lookup_packet",error:false})+toolEvent(1,"run.completed",{}));}
    res.end(JSON.stringify({run_id:"run_fixture",session_id:"unique-case-lane",status:"completed",...completed}));
  });
  const out=await invokeHermes(candidate,"Check the packet.",runOptions().options);
  assert.equal(out.output,completed.output);
  assert.deepEqual(out.agent.runtime,completed.runtime);
  assert.equal(out.telemetry.input_tokens,12);
  assert.equal(out.agent.traceCoverage,"complete");
  assert.equal(out.agent.actions[0]?.phase,"completed");
  assert.equal(requests.filter(r=>r.startsWith("POST")).length,1);
});

test("a missing final event output cannot be filled by another session",async t=>{
  const {candidate}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){res.writeHead(200,{"Content-Type":"text/event-stream"});return void res.end(toolEvent(0,"run.completed",{}));}
    res.end(JSON.stringify({run_id:"run_fixture",session_id:"different-case",status:"completed",...completed}));
  });
  await assert.rejects(invokeHermes(candidate,"Check the packet.",runOptions().options),/without a confirmed final answer/);
});

test("a committed answer survives unavailable optional status telemetry",async t=>{
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){res.writeHead(200,{"Content-Type":"text/event-stream"});return void res.end(toolEvent(0,"run.completed",{output:"Packet held."}));}
    res.writeHead(503);res.end();
  });
  const out=await invokeHermes(candidate,"Check the packet.",runOptions().options);
  assert.equal(out.output,"Packet held.");
  assert.equal(out.telemetry.input_tokens,null);
  assert.equal(out.agent.traceCoverage,"complete");
  assert.equal(requests.filter(r=>r.startsWith("POST")).length,1);
});

test("native trace coverage accounts for outstanding and overlapping invocations",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const graders=new Graders(db);
  const rule=graders.get(graders.save({name:"Verified lookup",type:"trajectory",industry:"Manufacturing",category:"Action",criteria:"lookup_packet",threshold:1},[]));
  type Step=[event:string,id?:string];
  const scenarios:{name:string;steps:Step[];coverage:"complete"|"partial";outcomes:number;score:0|1|null}[]=[
    {name:"no activity",steps:[],coverage:"complete",outcomes:0,score:0},
    {name:"missing outcome",steps:[["started","call-a"]],coverage:"partial",outcomes:0,score:null},
    {name:"observed failure",steps:[["started","call-a"],["failed","call-a"]],coverage:"complete",outcomes:1,score:0},
    {name:"different IDs",steps:[["started","call-a"],["started","call-b"],["completed","call-b"],["completed","call-a"]],coverage:"complete",outcomes:2,score:1},
    {name:"anonymous overlapping calls",steps:[["started"],["started"],["completed"],["completed"]],coverage:"partial",outcomes:2,score:1},
    {name:"unknown and known overlapping calls",steps:[["started","call-a"],["started","call-b"],["completed"],["completed","call-a"]],coverage:"partial",outcomes:2,score:1},
    {name:"duplicate terminal report",steps:[["started","call-a"],["completed","call-a"],["completed","call-a"]],coverage:"partial",outcomes:1,score:1},
  ];
  for(const row of scenarios){
    await t.test(row.name,async context=>{
      const {candidate}=await serve(context,(req,res)=>{
        if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
        if(req.url?.endsWith("/events")){
          const events=row.steps.map(([phase,callId],seq)=>toolEvent(seq,"tool."+phase,{tool:"lookup_packet",tool_call_id:callId,error:phase==="failed"}));
          res.writeHead(200,{"Content-Type":"text/event-stream"});
          return void res.end([...events,toolEvent(events.length,"run.completed",completed)].join(""));
        }
        res.end(JSON.stringify({run_id:"run_fixture",status:"running"}));
      });
      const result=await invokeHermes(candidate,"Check the packet.",runOptions().options);
      assert.equal(result.agent.traceCoverage,row.coverage);
      assert.equal(result.agent.actions.filter(a=>a.phase!=="started").length,row.outcomes);
      const score=await graders.assess(rule,{input:"Check the packet.",reference:null,output:result.output,
        agentTraceIncomplete:result.agent.traceCoverage!=="complete",trajectory:result.agent.actions},
        {discover:async()=>[],invoke:async()=>assert.fail("A deterministic trajectory check does not invoke a model")},AbortSignal.timeout(2000));
      assert.equal(score.value,row.score);
      assert.equal(result.output,completed.output);
    });
  }
});

test("Stop during optional status enrichment retains the SSE answer without stopping a finished worker",async t=>{
  const controller=new AbortController(),confirmed:{answer:string;receipt:AgentRunReceipt}[]=[];
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){
      res.writeHead(200,{"Content-Type":"text/event-stream"});
      return void res.end(toolEvent(0,"run.completed",{session_id:"unique-case-lane",output:"Packet held."}));
    }
    assert.equal(confirmed[0]?.answer,"Packet held.");
    assert.equal(confirmed[0].receipt.remoteRunId,"run_fixture");
    assert.equal(confirmed[0].receipt.status,"completed");
    controller.abort();
  });
  const result=await invokeHermes(candidate,"Check the packet.",{...runOptions().options,signal:controller.signal,
    onConfirmedAnswer:(answer,receipt)=>confirmed.push({answer,receipt})});
  assert.equal(confirmed.length,1);
  assert.equal(result.output,"Packet held.");
  assert.equal(result.agent.status,"completed");
  assert.equal(result.agent.traceCoverage,"complete");
  assert.equal(result.telemetry.input_tokens,null);
  assert.deepEqual(requests.filter(r=>r.startsWith("POST")),["POST /p/reviewer/v1/runs"]);
});

test("Stop during the poll-first event grace keeps a confirmed answer with the tool coverage actually observed",async t=>{
  for(const hadTool of [false,true])await t.test(hadTool?"partial actions":"unavailable actions",async context=>{
    const controller=new AbortController();
    const {candidate,requests}=await serve(context,(req,res)=>{
      if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
      if(req.url?.endsWith("/events")){
        res.writeHead(200,{"Content-Type":"text/event-stream"});
        res.write(hadTool?toolEvent(0,"tool.started",{tool:"lookup_packet"}):": open\n\n");
        return;
      }
      res.end(JSON.stringify({run_id:"run_fixture",session_id:"unique-case-lane",status:"completed",...completed}));
    });
    const confirmed:{answer:string;receipt:AgentRunReceipt}[]=[];
    const result=await invokeHermes(candidate,"Check the packet.",{...runOptions().options,signal:controller.signal,
      onConfirmedAnswer:(answer,receipt)=>confirmed.push({answer,receipt}),
      onReceipt(receipt){
        if(receipt.status==="completed"){
          assert.equal(confirmed[0].answer,completed.output);
          assert.equal(confirmed[0].receipt.traceCoverage,hadTool?"partial":"unavailable");
          assert.equal(confirmed[0].receipt.status,"completed");
          assert.equal(confirmed[0].receipt.remoteRunId,"run_fixture");
          controller.abort();
        }
      }});
    assert.equal(confirmed.length,1);
    assert.equal(result.output,completed.output);
    assert.equal(result.agent.traceCoverage,hadTool?"partial":"unavailable");
    assert.equal(result.agent.actions.length,hadTool?1:0);
    assert.equal(result.telemetry.input_tokens,12);
    assert.deepEqual(requests.filter(r=>r.startsWith("POST")),["POST /p/reviewer/v1/runs"]);
  });
});

test("a compact terminal event cannot replace the full saved run found by the poll",async t=>{
  let stream:ServerResponse|undefined,statusReads=0;
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){
      stream=res;res.writeHead(200,{"Content-Type":"text/event-stream"});
      res.write(toolEvent(0,"tool.completed",{tool:"lookup_packet",error:false}));
      return;
    }
    if(++statusReads>1){res.writeHead(503);res.end();return;}
    res.end(JSON.stringify({run_id:"run_fixture",session_id:"unique-case-lane",status:"completed",...completed}));
  });
  const result=await invokeHermes(candidate,"Check the packet.",{...runOptions().options,onReceipt(receipt){
    if(receipt.status==="completed" && stream){const active=stream;stream=undefined;active.end(toolEvent(1,"run.completed",{}));}
  }});
  assert.equal(statusReads,1);assert.equal(result.output,completed.output);
  assert.deepEqual(result.agent.runtime,completed.runtime);
  assert.equal(result.telemetry.output_tokens,7);
  assert.equal(result.agent.traceCoverage,"complete");
  assert.deepEqual(requests.filter(r=>r.startsWith("POST")),["POST /p/reviewer/v1/runs"]);
});

test("a terminal event that has only a partial output cannot promote that output when Stop arrives",async t=>{
  const controller=new AbortController();
  const {candidate,requests}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    res.end(toolEvent(0,"run.completed",{output:"unfinished fragment",partial:true}));
  });
  await assert.rejects(invokeHermes(candidate,"Check the packet.",{...runOptions().options,signal:controller.signal,
    onReceipt(receipt){if(receipt.status==="completed")controller.abort();}}),/without a confirmed final answer/);
  assert.deepEqual(requests.filter(r=>r.startsWith("POST")),["POST /p/reviewer/v1/runs"]);
});

test("a mismatched admission session is never attached, checkpointed or stopped",async t=>{
  const {candidate,requests}=await serve(t,(_req,res)=>res.end('{"run_id":"run_other","session_id":"another-case"}'));
  const {options,receipts}=runOptions();
  await assert.rejects(invokeHermes(candidate,"Check the packet.",options),/different case session/);
  assert.equal(receipts.length,0);
  assert.deepEqual(requests.filter(r=>r.includes("/runs")),["POST /p/reviewer/v1/runs"]);
});

test("candidate latency ends at confirmed answer delivery even if optional telemetry arrives later",async t=>{
  let supplementalReadAt=0;
  const {candidate}=await serve(t,(req,res)=>{
    if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
    if(req.url?.endsWith("/events")){
      res.writeHead(200,{"Content-Type":"text/event-stream"});
      return void res.end(toolEvent(0,"run.completed",{output:completed.output}));
    }
    supplementalReadAt=performance.now();
    setTimeout(()=>res.end(JSON.stringify({run_id:"run_fixture",session_id:"unique-case-lane",status:"completed",...completed})),250);
  });
  const start=performance.now(),result=await invokeHermes(candidate,"Check the packet.",runOptions().options);
  assert.equal(result.telemetry.input_tokens,12);
  assert.ok(supplementalReadAt>start);
  assert.ok(result.telemetry.latency_ms<=supplementalReadAt-start);
  assert.ok(performance.now()-start-result.telemetry.latency_ms>=200);
});

test("a failed answer checkpoint neither redispatches nor stops the completed worker",async t=>{
  for(const from of ["event","status"])await t.test(from,async context=>{
    const {candidate,requests}=await serve(context,(req,res)=>{
      if(req.method==="POST")return void res.end('{"run_id":"run_fixture"}');
      if(req.url?.endsWith("/events")){
        res.writeHead(200,{"Content-Type":"text/event-stream"});
        if(from==="event")res.end(toolEvent(0,"run.completed",completed));
        else res.write(": open\n\n");
        return;
      }
      res.end(JSON.stringify({run_id:"run_fixture",session_id:"unique-case-lane",status:"completed",...completed}));
    });
    let attempted=0;
    await assert.rejects(invokeHermes(candidate,"Check the packet.",{...runOptions().options,onConfirmedAnswer(answer,receipt){
      attempted++;assert.equal(answer,completed.output);assert.equal(receipt.status,"completed");
      throw Error("test disk full");
    }}),/could not save the confirmed Hermes answer/);
    assert.equal(attempted,1);
    assert.deepEqual(requests.filter(r=>r.startsWith("POST")),["POST /p/reviewer/v1/runs"]);
  });
});
