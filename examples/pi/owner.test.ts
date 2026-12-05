import { strict as assert } from "node:assert";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { PiRelease } from "./agent.ts";
import { createPiOwner } from "./owner.ts";
import { publicAnswer, publicEvent } from "./owner-projection.ts";
import { RunStore } from "./owner-store.ts";

const releases: PiRelease[] = [
  {label: "v2", model: "packet-review-v2", digest: "b".repeat(64), description: "Current reviewer"},
  {label: "v1", model: "packet-review-v1", digest: "a".repeat(64), description: "Prior reviewer"},
];
const secret = "synthetic-owner-bearer-for-http-tests";
const privateText = "PRIVATE_TEST_CONTENT";
const task = "Review the commissioning record for packet RC-17.";
const session = "synthetic-session-a";
const output = JSON.stringify({decision:"hold",handoff:"Obtain the signed revision C."});
const native = {provider:"lmstudio",model:"test-served-model"};
const tokens = {input_tokens:20,output_tokens:9,cache_read_tokens:3,cache_write_tokens:1};
const proof = {kind:"commissioning-packet",status:"found",packetId:"RC-17",
  requiredSignedRevision:"C",signedRevisions:["B"]} as const;

function latch() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return {open,wait};
}
async function owner(t:TestContext, run:Parameters<typeof createPiOwner>[3], db = new RunStore(":memory:"), abortGraceMs?:number) {
  const service = createPiOwner(secret,releases,db,run,abortGraceMs);
  t.after(() => service.close());
  const ready = once(service.server,"listening");
  service.server.listen(0,"127.0.0.1");
  await ready;
  const address = service.server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:"+address.port;
  const profile = "/p/"+releases[0].digest+"/v1";
  const get = (path:string,headers:Record<string,string>={}) =>
    fetch(origin+path,{headers:{Authorization:"Bearer "+secret,...headers},signal:AbortSignal.timeout(5000)});
  const post = (key="admission-a",sid=session,input=task,p=profile) =>
    fetch(origin+p+"/runs",{method:"POST",headers:{Authorization:"Bearer "+secret,
      "Content-Type":"application/json","Idempotency-Key":key}, body:JSON.stringify({session_id:sid,input}),
      signal:AbortSignal.timeout(5000)});
  return {origin,get,post,profile};
}

test("authentication, immutable release discovery, and allowlisted public input", async t => {
  const api = await owner(t,async()=>{ throw Error("Unexpected dispatch"); });
  assert.equal((await api.get("/health",{Authorization:""})).status,200);
  const denied = await api.get("/v1/capabilities",{Authorization:"Bearer wrong"});
  assert.equal(denied.status,401);
  assert.ok(!(await denied.text()).includes(releases[0].digest));
  const discovery = await (await api.get("/v1/capabilities")).json();
  assert.equal(discovery.object,"pi.api_server.capabilities");
  assert.equal(discovery.platform,"pi-agent");
  assert.deepEqual(discovery.limits,{max_input_bytes:32768});
  assert.deepEqual(discovery.dash_agent_versions.versions,releases);
  const caps = await api.get(api.profile+"/capabilities");
  assert.equal(caps.headers.get("x-dash-agent-version"),releases[0].digest);
  assert.deepEqual((await caps.json()).dash_agent_version,{schema:1,flowId:"commissioning",digest:releases[0].digest});
  assert.equal((await (await api.get(api.profile+"/models")).json()).data[0].owned_by,"pi");
  const invalid = await fetch(api.origin+api.profile+"/runs",{method:"POST",
    headers:{Authorization:"Bearer "+secret,"Content-Type":"application/json","Idempotency-Key":"invalid-source"},
    body:JSON.stringify({session_id:session,input:task,expected:"private grader target"})});
  assert.equal(invalid.status,400);
  assert.equal((await api.post("invalid space")).status,400);
  assert.equal((await api.post(secret,"clean-session")).status,400);
  assert.equal((await api.post("oversized","over","é".repeat(16384)+"x")).status,413);
  assert.equal((await api.post("exact-limit","exact","é".repeat(16384))).status,202);
});

test("concurrent admission executes once; status, SSE replay, usage and evidence are bound to the same revision and session", async t => {
  const gate = latch();
  t.after(gate.open);
  let calls = 0;
  const api = await owner(t,async(release,input,signal,emit)=>{
    assert.equal(release.digest,releases[0].digest);
    assert.equal(input,task);
    calls++;
    await gate.wait;
    signal.throwIfAborted();
    const timestamp = Date.now()/1000;
    const tool = {tool:"lookup_packet",tool_call_id:"call-a",turn:1,timestamp};
    emit({event:"model.started",turn:1,timestamp});
    emit(Object.assign({event:"retry.started",attempt:1,timestamp} as const,{reason:privateText}));
    emit({event:"retry.completed",attempt:1,success:true,timestamp});
    emit(Object.assign({event:"tool.started",...tool,request:{packet_id:"RC-99"}} as const,{arguments:privateText}));
    emit(Object.assign({event:"tool.completed",...tool,error:false,
      evidence:{...proof,signedRevisions:["B"],record:{cell:"4",document:"commissioning checklist",inventoryComplete:false,
        inventory:[{revision:"B",signed:true},{revision:"C",signed:false}]}}} as const,{rawOutput:privateText}));
    emit({event:"model.completed",turn:1,timestamp,duration:0.25,runtime:native,usage:tokens,
      public_note:{source:"assistant-commentary",text:"Check the register for the signed revision."},
      stop_reason:"toolUse",thinking:Object.assign({observed:true,tokens:4} as const,{text:privateText})});
    return {output,runtime:native,usage:tokens,public_rationale:{source:"final-answer",field:"handoff"}};
  });
  const [a,b] = await Promise.all([api.post(),api.post()]);
  assert.deepEqual([a.status,b.status].sort(),[200,202]);
  const admitted=await a.json(), duplicate=await b.json();
  assert.equal(admitted.run_id,duplicate.run_id);
  assert.equal(admitted.provider,"pi");
  assert.equal(admitted.session_id,session);
  assert.equal(calls,1);
  assert.equal((await api.post("admission-a",session,"a different input")).status,409);
  assert.equal((await api.post("admission-b",session)).status,409);
  assert.equal((await api.post("admission-a",session,task,"/p/"+releases[1].digest+"/v1")).status,409);
  const path=api.profile+"/runs/"+admitted.run_id;
  assert.equal((await (await api.get(path)).json()).status,"running");
  assert.equal((await api.get("/p/"+releases[1].digest+"/v1/runs/"+admitted.run_id)).status,404);
  assert.equal((await api.get(path+"/events",{"Last-Event-ID":"private"})).status,400);
  gate.open();
  const transcript=await (await api.get(path+"/events")).text();
  assert.ok(!transcript.includes(privateText) && !transcript.includes(task) && !transcript.includes(secret));
  const frames=transcript.split("\n").filter(line=>line.startsWith("data: ")).map(line=>JSON.parse(line.slice(6)));
  assert.deepEqual(frames.map(frame=>frame.event),["run.started","model.started","retry.started","retry.completed",
    "tool.started","tool.completed","model.completed","run.completed"]);
  frames.forEach((frame,i)=>{assert.equal(frame.seq,i);assert.equal(frame.provider,"pi");
    assert.equal(frame.run_id,admitted.run_id);assert.equal(frame.session_id,session);});
  assert.deepEqual(frames[6].thinking,{observed:true,tokens:4});
  assert.equal(frames[6].stop_reason,"toolUse");
  assert.deepEqual(frames[6].usage,tokens);
  assert.deepEqual(frames[6].public_note,{source:"assistant-commentary",text:"Check the register for the signed revision."});
  assert.deepEqual(frames[4].request,{packet_id:"RC-99"});
  assert.equal(frames[5].evidence,undefined);
  const last=frames.at(-1);
  assert.equal(last.output,output);
  assert.deepEqual(last.public_rationale,{source:"final-answer",field:"handoff"});
  const restored=await (await api.get(path)).json();
  assert.deepEqual(restored.runtime,native);
  assert.equal(restored.status,"completed");
  const resume=await (await api.get(path+"/events",{"Last-Event-ID":"6"})).text();
  assert.ok(resume.includes('"event":"run.completed"') && !resume.includes('"event":"model.completed"'));
  const evidence=await (await api.get(path+"/tool-evidence")).json();
  assert.deepEqual(evidence,{schema:1,digest:releases[0].digest,runId:admitted.run_id,sessionId:session,
    actions:[{tool:"lookup_packet",callId:"call-a",evidence:proof}]});
  const detailed=await (await api.get(path+"/tool-evidence",{"X-Dash-Tool-Record":"1"})).json();
  assert.deepEqual(detailed.actions[0].evidence.record,{cell:"4",document:"commissioning checklist",inventoryComplete:false,
    inventory:[{revision:"B",signed:true},{revision:"C",signed:false}]});
  assert.equal((await (await api.post()).json()).run_id,admitted.run_id);
  assert.equal(calls,1);
});

test("saturated owner still replays admission; a native cancellation never becomes a completed answer",async t=>{
  const aborted=latch(),unwind=latch();
  t.after(unwind.open);
  let calls=0;
  const api=await owner(t,async(_release,_input,signal)=>{
    calls++;
    await once(signal,"abort");
    aborted.open();
    await unwind.wait;
    return {output};
  });
  const first=await (await api.post()).json();
  for(let i=1;i<4;i++)assert.equal((await api.post("key-"+i,"case-"+i)).status,202);
  assert.equal((await api.post("key-4","case-4")).status,429);
  assert.equal((await api.post()).status,200);
  const path=api.profile+"/runs/"+first.run_id;
  const stop=await fetch(api.origin+path+"/stop",{method:"POST",headers:{Authorization:"Bearer "+secret}});
  assert.equal((await stop.json()).stop_requested,true);
  await aborted.wait;
  assert.equal((await (await api.get(path)).json()).status,"running");
  unwind.open();
  const events=await (await api.get(path+"/events")).text();
  assert.ok(events.includes("run.cancelled"));
  assert.ok(!events.includes("run.completed"));
  assert.equal((await (await api.get(path)).json()).output,undefined);
  assert.equal(calls,4);
});

test("a single owner survives process loss with immutable admissions, saved answers and interrupted status",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"dash-pi-owner-"));
  const file=join(dir,"runs.sqlite");
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=new RunStore(file),digest=releases[0].digest;
  let survivor,partial;
  try{
    assert.throws(()=>new RunStore(file),/locked|busy/i);
    survivor=store.admit(digest,session,"admission-a",task,true).id;
    store.finish(survivor,"completed",publicAnswer({output,runtime:native,usage:tokens}));
    partial=store.admit(digest,"interrupted","recover-this",task,true).id;
  }finally{store.close();}
  const reopening=new RunStore(file);
  let calls=0;
  const api=await owner(t,async()=>{calls++;return {output};},reopening);
  assert.equal((await (await api.post()).json()).run_id,survivor);
  assert.equal((await (await api.post("recover-this","interrupted")).json()).run_id,partial);
  assert.equal((await (await api.get(api.profile+"/runs/"+survivor)).json()).output,output);
  const interrupted=api.profile+"/runs/"+partial;
  assert.equal((await (await api.get(interrupted)).json()).status,"interrupted");
  assert.ok((await (await api.get(interrupted+"/events")).text()).includes("run.interrupted"));
  assert.equal(calls,0);
});

test("failed SDK and missing evidence disclose neither unprojected data nor an unsupported rationale",async t=>{
  const api=await owner(t,async()=>{throw Error(privateText+secret);});
  const admission=await (await api.post()).json();
  const path=api.profile+"/runs/"+admission.run_id;
  const events=await (await api.get(path+"/events")).text();
  assert.ok(events.includes("run.failed"));
  assert.ok(!events.includes(privateText) && !events.includes(secret));
  assert.deepEqual((await (await api.get(path+"/tool-evidence")).json()).actions,[]);
  assert.equal(publicAnswer({output:"plain text",public_rationale:{source:"final-answer",field:"handoff"}}).public_rationale,undefined);
});

test("bounded ledger preserves terminal output and suppresses incomplete tool evidence without redispatch",()=>{
  const db=new RunStore(":memory:"),digest=releases[0].digest;
  try{
    for(const truncate of ["unknown observation","event limit"]){
      const id=db.admit(digest,truncate,truncate,task,true).id;
      const tool={tool:"lookup_packet",tool_call_id:"call-a"};
      db.observe(id,{event:{event:"tool.started",...tool}});
      db.observe(id,{event:{event:"tool.completed",...tool,error:false},evidence:proof});
      assert.deepEqual(db.evidence(digest,id).actions,[]);
      if(truncate==="unknown observation")db.observe(id,undefined);
      for(let i=0;i<300;i++)db.observe(id,{event:{event:"model.started",turn:i+1}});
      db.finish(id,"completed",{output});
      const events=db.events(id,-1);
      while(true){const next=db.events(id,events.at(-1)!.seq);if(!next.length)break;events.push(...next);}
      assert.ok(events.length<=259);
      assert.equal(events.filter(({event})=>event.event==="replay.truncated").length,1);
      assert.equal(events.at(-1)?.event.event,"run.completed");
      assert.deepEqual(db.evidence(digest,id).actions,[]);
    }
  }finally{db.close();}
});

test("public commentary validation leaves other turn measurements available",()=>{
  const event = {event:"model.completed",turn:1,timestamp:1770000000,usage:tokens};
  for(const note of [{source:"assistant-commentary",text:secret},{source:"assistant-commentary",text:"a".repeat(321)},
    {source:"assistant-commentary",text:"Bearer synthetic-api-key"},{source:"thinking",text:"private reasoning"},
    {source:"assistant-commentary",text:"multiline\nprivate"}]){
    const normalized=publicEvent({...event,public_note:note},secret);
    assert.deepEqual(normalized?.event.usage,tokens);
    assert.equal(normalized?.event.public_note,undefined);
  }
});

test("a transport that ignores stop becomes interrupted and its late answer cannot replace the terminal receipt",async t=>{
  const unwind=latch();
  t.after(unwind.open);
  let calls=0;
  const api=await owner(t,async()=>{calls++;await unwind.wait;return {output};},new RunStore(":memory:"),15);
  const admitted=await (await api.post()).json();
  const path=api.profile+"/runs/"+admitted.run_id;
  await fetch(api.origin+path+"/stop",{method:"POST",headers:{Authorization:"Bearer "+secret}});
  const events=await (await api.get(path+"/events")).text();
  assert.ok(events.includes("run.interrupted"));
  assert.equal((await (await api.post()).json()).run_id,admitted.run_id);
  assert.equal(calls,1);
  unwind.open();
  const result=await (await api.get(path)).json();
  assert.equal(result.status,"interrupted");
  assert.equal(result.output,undefined);
});

test("only completed turns publish native stop categories and confirmed thinking-token measurements",()=>{
  const turn={event:"model.completed",turn:1};
  for(const stop_reason of ["stop","length","toolUse","error","aborted"]){
    assert.equal(publicEvent({...turn,stop_reason})?.event.stop_reason,stop_reason);
  }
  const row=publicEvent({...turn,stop_reason:"private: "+privateText,thinking:{observed:true,tokens:0,text:privateText}})?.event;
  assert.equal(row?.stop_reason,undefined);
  assert.deepEqual(row?.thinking,{observed:true,tokens:0});
  for(const tokens of [undefined,-1,3.5,Number.MAX_SAFE_INTEGER+1,"4"]){
    assert.deepEqual(publicEvent({...turn,thinking:{observed:true,tokens}})?.event.thinking,{observed:true});
  }
  for(const tokens of [0,7]){
    assert.deepEqual(publicEvent({...turn,thinking:{tokens,text:privateText}})?.event.thinking,{tokens});
  }
  for(const thinking of [{}, {text:privateText}, {tokens:-1}, {tokens:"7"}, {observed:false}]){
    assert.equal(publicEvent({...turn,thinking})?.event.thinking,undefined);
  }
  const start=publicEvent({...turn,event:"model.started",stop_reason:"length",thinking:{observed:true,tokens:7}})?.event;
  assert.equal(start?.stop_reason,undefined);
  assert.equal(start?.thinking,undefined);
});

test("malformed public answers containing private model channels never reach the durable answer or replay",async t=>{
  const wrapped="<|channel|>analysis<|message|>"+privateText+"<|end|>";
  const api=await owner(t,async(_release,_input,_signal,emit)=>{
    const timestamp=Date.now()/1000;
    emit({event:"model.started",turn:1,timestamp});
    emit({event:"model.completed",turn:1,timestamp,duration:0.25,thinking:{tokens:0}});
    return {output:JSON.stringify({decision:"hold",handoff:wrapped})};
  });
  const admitted=await (await api.post()).json();
  const path=api.profile+"/runs/"+admitted.run_id;
  const events=await (await api.get(path+"/events")).text();
  assert.ok(events.includes("run.failed"));
  assert.ok(!events.includes(privateText) && !events.includes("run.completed"));
  const measured=events.split("\n").find(line=>line.includes('"event":"model.completed"'));
  assert.ok(measured?.startsWith("data: "));
  assert.deepEqual(JSON.parse(measured!.slice(6)).thinking,{tokens:0});
  const result=await (await api.get(path)).json();
  assert.equal(result.output,undefined);
  const turn={event:"model.completed",turn:1};
  const encoded=JSON.stringify({handoff:"<channel>thought\n"+privateText+"<channel|>"}).replaceAll("<","\\u003c");
  for(const marked of ["<|channel>thought\n"+privateText,"<channel>thought\n"+privateText+"<channel|>",wrapped,"<thinking>"+privateText+"</thinking>",encoded]){
    assert.throws(()=>publicAnswer({output:marked}));
    assert.equal(publicEvent({...turn,public_note:{source:"assistant-commentary",text:marked}})?.event.public_note,undefined);
  }
  assert.equal(publicAnswer({output}).output,output);
});

test("owner drops marked runtime labels and credentials while preserving answer and token measurements",()=>{
  const ownerKey="fixture-owner-key";
  for(const value of ["<|channel>thought PRIVATE_METADATA<channel|>","Bearer PRIVATE_METADATA","sk-PRIVATE_METADATA",ownerKey]){
    const runtime={model:"llm",provider:value},usage={output_tokens:6};
    const turn=publicEvent({event:"model.completed",turn:1,runtime,usage,public_note:{source:"assistant-commentary",text:value}},ownerKey)?.event;
    assert.equal(turn?.runtime,undefined);assert.equal(turn?.public_note,undefined);assert.deepEqual(turn?.usage,usage);
    assert.deepEqual(publicAnswer({output:"HOLD",runtime:{model:value,provider:"local"},usage},ownerKey),{output:"HOLD",usage});
  }
});

test("private or ambiguous SDK fields are omitted while a verified unknown packet remains an observed request",()=>{
  const start={event:"tool.started",tool:"lookup_packet",tool_call_id:"lookup-1"};
  assert.deepEqual(publicEvent({...start,request:{packet_id:"RC-199"}})?.event.request,{packet_id:"RC-199"});
  for(const request of [{packet_id:"private-header"},{packet_id:"RC-199",extra:secret},{authorization:secret}]){
    assert.equal(publicEvent({...start,request})?.event.request,undefined);
  }
  const turn={event:"model.completed",turn:1};
  for(const refs of [[{tool:"other",callId:"1"}],[{tool:"lookup_packet",callId:secret}],[{tool:"lookup_packet",callId:"sk-test-secret"}],
    Array(9).fill({tool:"lookup_packet",callId:"1"}),Array(2).fill({tool:"lookup_packet",callId:"duplicate"})]){
    assert.equal(publicEvent({...turn,requested_tools:refs},secret)?.event.requested_tools,undefined);
  }
  const done={event:"tool.completed",tool:"lookup_packet",tool_call_id:"lookup-1",error:false};
  const record={cell:"4",document:"commissioning checklist",inventoryComplete:true,
    inventory:[{revision:"C",signed:false,private:secret},{revision:"B",signed:true}]};
  const result=publicEvent({...done,evidence:{...proof,record}},secret);
  assert.ok(result?.evidence);assert(!JSON.stringify(result).includes(secret));
  assert.equal(publicEvent({...done,evidence:{...proof,record:{...record,inventory:[]}}})?.evidence,undefined);
});

test("only the authenticated pinned reasoning operation reveals the matching run's bounded turn text",async t=>{
  const db=new RunStore(":memory:");
  const api=await owner(t,async(_release,input,_signal,emit,capture)=>{
    for(let turn=1;turn<=10;turn++){
      emit({event:"model.started",turn,timestamp:100});
      emit({event:"model.completed",turn,timestamp:101,duration:1});
      capture(turn,[turn===1?input:turn===2?"Bearer unwanted-profile-token":turn===3?"x".repeat(8191)+"😀tail":"Owner-only turn "+turn]);
    }
    return {output};
  },db);
  const {run_id:id}=await (await api.post("first",session,"OWNER ONLY first")).json();
  const path=api.profile+"/runs/"+id;
  const stream=await (await api.get(path+"/events")).text();
  const response=await api.get(path+"/reasoning");assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"no-store");
  const receipt=await response.json();
  assert.deepEqual(receipt,{schema:1,provider:"pi",run_id:id,session_id:session,revision:releases[0].digest,turns:[
    {turn:1,text:"OWNER ONLY first",truncated:false},{turn:3,text:"x".repeat(8191),truncated:true},
    ...[4,5,6,7,8,9].map(turn=>({turn,text:"Owner-only turn "+turn,truncated:false}))]});
  const publicResult=JSON.stringify([stream,await (await api.get(path)).json(),await (await api.get(path+"/tool-evidence")).json()]);
  assert.doesNotMatch(publicResult,/OWNER ONLY|Owner-only turn|unwanted-profile-token/i);
  assert.equal((await api.get(path+"/reasoning",{Authorization:"Bearer wrong"})).status,401);
  assert.equal((await api.get("/v1/runs/"+id+"/reasoning")).status,404);
  assert.equal((await api.get(path.replace(releases[0].digest,releases[1].digest)+"/reasoning")).status,404);
  assert.equal((await api.get("/v1/capabilities").then(r=>r.json())).dash_reasoning,undefined);
  assert.deepEqual((await api.get(api.profile+"/capabilities").then(r=>r.json())).dash_reasoning,{schema:1});
  const other=await (await api.post("second","session-b","OWNER ONLY second")).json();
  const otherReceipt=await (await api.get(api.profile+"/runs/"+other.run_id+"/reasoning")).json();
  assert.deepEqual(otherReceipt.turns[0],{turn:1,text:"OWNER ONLY second",truncated:false});
  assert.equal(otherReceipt.session_id,"session-b");assert.ok(!JSON.stringify(otherReceipt).includes("OWNER ONLY first"));
});

test("reasoning cache agrees with observed turns, survives restart and expires independently of public history",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"pi-reasoning-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let now=10_000;
  const file=join(dir,"test.sqlite"),digest=releases[0].digest;
  let store=new RunStore(file,()=>now);
  try{
    const {id}=store.admit(digest,session,"case",task,true);
    store.recordReasoning(id,2,["unreported turn"],secret);
    store.observe(id,publicEvent({event:"model.completed",turn:1,duration:1}));
    store.recordReasoning(id,1,["Invalid "+secret],secret);
    store.recordReasoning(id,1,["Owner only"],secret);
    store.recordReasoning(id,1,["Duplicate"],secret);
    store.finish(id,"failed");
    store.close();store=new RunStore(file,()=>now);
    assert.deepEqual(store.reasoning(digest,id,secret).turns,[{turn:1,text:"Owner only",truncated:false}]);
    now+=24*60*60*1000;
    assert.deepEqual(store.reasoning(digest,id,secret).turns,[]);
    assert.equal(store.snapshot(digest,id).status,"failed");
  }finally{store.close();}
});
