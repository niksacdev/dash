import assert from "node:assert/strict";
import {once} from "node:events";
import {createServer} from "node:http";
import {DatabaseSync} from "node:sqlite";
import {test,type TestContext} from "node:test";
import {AgentEndpoints} from "../lib/agent-endpoints.cjs";
import {hash} from "../lib/content-hash.cjs";
import {agentProviders} from "../lib/agent-providers.cjs";
import type {ProviderReasoningSink} from "../lib/runtime-types.cjs";
import {invokeAgent} from "../lib/agent-provider.cjs";
import {scopeForLanes} from "../lib/candidate-scope.cjs";
import {agentRunReceiptSchema,bindPublicRationale,type AgentInvokeOptions,type AgentCandidate,type AgentRunReceipt} from "../lib/runtime-types.cjs";

const key="synthetic-pi-session-key",revision="d".repeat(64),model="line-reviewer";
const runtime={model:"local-reported-model",provider:"local-runtime"};
const usage={input_tokens:32,output_tokens:8,cache_read_tokens:10,cache_write_tokens:2};
const lookupRef={tool:"lookup_packet",callId:"lookup"};
const rawRecord={cell:"4",document:"commissioning checklist",inventoryComplete:false,inventory:[{revision:"C",signed:false},{revision:"B",signed:true}]};
const final=JSON.stringify({decision:"hold",handoff:"Obtain the signed current drawing."});
async function owner(t:TestContext){
  const privateTurn={turn:1,text:"  Confirm the correct inspection record.\nRead the signed revision.  ",truncated:false};
  const privateEnvelope={schema:1,provider:"pi",revision,session_id:"lane-one",run_id:"run-one",turns:[privateTurn]};
  const nativeThinking:Record<string,unknown>={observed:true,tokens:5,text:"RAW private thought"};
  const config={reasoning:false,privateEnvelope,privateReads:0,provider:"pi",owner:"pi",admission:"pi",events:"pi",status:"pi",session:true,output:final,runtime:{...runtime},compact:false,tool:"lookup_packet",refs:[lookupRef] as Record<string,unknown>[],thinking:nativeThinking,maxBytes:4096,toolTurn:1,duplicateEnd:false,duplicateTurn:false,conflicting:false,request:{packet_id:"RC-987123"} as Record<string,unknown>,note:"I will check the current packet register.",finalField:"handoff",usage,postCount:0,evidenceReads:0};
  const server=createServer((req,res)=>{
    if(req.headers.authorization!=="Bearer "+key)return void res.writeHead(401).end();
    const root=req.url==="/v1/capabilities";
    if(root || req.url?.endsWith("/capabilities")){
      res.end(JSON.stringify({object:config.provider+".api_server.capabilities",platform:config.provider+"-agent",auth:{required:true},
        features:{run_submission:true,run_status:true,run_stop:true,run_events_sse:true,tool_progress_events:true},limits:{max_input_bytes:config.maxBytes},
        ...(root?{dash_agent_versions:{schema:1,flowId:"line",name:"Line reviewer",description:"Inspect one case",versions:[{digest:revision,model,label:"Baseline"}]}}:
        {...(config.reasoning && {dash_reasoning:{schema:1}}),dash_agent_version:{schema:1,flowId:"line",digest:revision},dash_tool_evidence:{schema:1,kinds:["commissioning-packet"]}})}));return;
    }
    if(req.url?.endsWith("/models"))return void res.end(JSON.stringify({data:[{id:model,owned_by:config.owner}]}));
    if(req.url?.endsWith("/runs") && req.method==="POST"){
      config.postCount++;
      const chunks:Buffer[]=[];req.on("data",c=>chunks.push(c));req.on("end",()=>{
        assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString()),{input:"Check the public drawing.",session_id:"lane-one"});
        res.writeHead(202,{"X-Dash-Agent-Version":revision}).end(JSON.stringify({provider:config.admission,run_id:"run-one",session_id:config.session?"lane-one":"other-lane"}));
      });return;
    }
    const {runtime}=config;
    const selected={output:config.output,public_rationale:{source:"final-answer",field:config.finalField,text:"UNTRUSTED reasoning preview"},runtime,usage:config.usage};
    if(req.url?.endsWith("/events")){
      const events:[string,Record<string,unknown>][]=[
        ["model.started",{turn:1,runtime,thinking:{observed:true,tokens:42}}],["retry.started",{attempt:1,detail:"RAW retry"}],["retry.completed",{attempt:1,success:true}],
        ["model.completed",{turn:1,runtime,usage:config.usage,duration:0.8,stop_reason:"toolUse",requested_tools:config.refs,received_tool_results:[],public_note:{source:"assistant-commentary",text:config.note},thinking:config.thinking}],
        ["tool.started",{tool:config.tool,tool_call_id:"lookup",turn:config.toolTurn,request:config.request,arguments:"RAW args"}],
        ["tool.completed",{tool:config.tool,tool_call_id:"lookup",turn:config.toolTurn,error:false,preview:"RAW preview"}],
        ["model.started",{turn:2}],["model.completed",{turn:2,requested_tools:[],received_tool_results:config.refs.map(ref=>({...ref,error:false}))}],
        ["run.completed",config.compact?{}:selected],
      ];
      if(config.duplicateTurn)events.splice(4,0,["model.completed",{turn:1,requested_tools:[]}]);
      if(config.duplicateEnd)events.splice(6,0,["tool.completed",{tool:config.tool,tool_call_id:"lookup",turn:1,error:true}]);
      if(config.conflicting)events.splice(5,0,["tool.started",{tool:"lookup_packet",tool_call_id:"lookup",turn:1,request:{packet_id:"RC-88"}}]);
      res.writeHead(200,{"Content-Type":"text/event-stream"}).end(events.map(([event,fields],seq)=>
        "data: "+JSON.stringify({provider:config.events,run_id:"run-one",session_id:"lane-one",event,seq,timestamp:1750000000+seq,...fields})+"\n\n").join(""));return;
    }
    if(req.url?.endsWith("/reasoning")){
      config.privateReads++;
      res.writeHead(200,{"X-Dash-Agent-Version":revision}).end(JSON.stringify(config.privateEnvelope));return;
    }
    if(req.url?.endsWith("/tool-evidence")){
      config.evidenceReads++;
      assert.equal(req.headers["x-dash-tool-record"],"1");
      res.writeHead(200,{"X-Dash-Agent-Version":revision}).end(JSON.stringify({schema:1,digest:revision,runId:"run-one",sessionId:"lane-one",actions:[
        {callId:"lookup",tool:"lookup_packet",evidence:{kind:"commissioning-packet",status:"found",packetId:"RC-17",requiredSignedRevision:"C",signedRevisions:["B"],record:rawRecord}}]}));return;
    }
    if(req.url?.endsWith("/runs/run-one"))return void res.end(JSON.stringify({provider:config.status,session_id:"lane-one",run_id:"run-one",status:"completed",...selected}));
    res.writeHead(404).end();
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  t.after(()=>{server.closeAllConnections();return new Promise<void>(resolve=>server.close(()=>resolve()));});
  const address=server.address();assert.ok(address && typeof address!=="string");
  const baseUrl="http://127.0.0.1:"+address.port+"/v1";
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());return {config,baseUrl,db,registry:new AgentEndpoints(db)};
}
function submit(candidate:AgentCandidate,checkpoints:AgentRunReceipt[]=[],answers:string[]=[],onProviderReasoning?:ProviderReasoningSink,onLiveObservation?:AgentInvokeOptions["onLiveObservation"]){
  return invokeAgent(candidate,"Check the public drawing.",{sessionKey:"lane-one",idempotencyKey:"attempt-one",apiKey:key,signal:AbortSignal.timeout(6000),
    onLiveObservation,onProviderReasoning,onReceipt:r=>checkpoints.push(structuredClone(r)),onConfirmedAnswer:(answer,r)=>{answers.push(answer);checkpoints.push(structuredClone(r));}});
}

test("Pi registration pins a release and records bounded native model, retry and tool evidence beside the public answer",async t=>{
  const {config,baseUrl,db,registry}=await owner(t);
  assert.deepEqual(agentProviders,["pi","hermes"]);
  const id=await registry.connect({provider:"pi",baseUrl,key});
  const [agent]=registry.list();assert.match(id,/^pi\//);assert.equal(agent.provider,"pi");assert.equal(scopeForLanes([id]),"agents");
  assert.equal(await registry.refresh({provider:"pi",baseUrl}),id);
  await assert.rejects(registry.refresh(baseUrl),/before refreshing/);
  const afterRestart=new AgentEndpoints(db);assert.equal(afterRestart.list()[0].needsKey,true);
  assert.equal(afterRestart.list()[0].id,id);assert.ok(!JSON.stringify(db.prepare("SELECT * FROM agent_endpoints").all()).includes(key));
  const checkpoints:AgentRunReceipt[]=[];
  const work:string[]=[];
  const result=await submit(agent,checkpoints,[],undefined,event=>{
    if("work" in event)work.push(JSON.stringify(event.work));
  }),receipt=agentRunReceiptSchema.parse(result.agent);
  assert.deepEqual(work.map(text=>{const e=JSON.parse(text);return [e.kind,e.phase];}),[
    ["model","started"],["retry","started"],["retry","completed"],["model","completed"],
    ["tool","started"],["tool","completed"],["model","started"],["model","completed"],
  ]);
  assert.ok(work.every(text=>!text.includes("RAW") && !text.includes(key)));

  assert.equal(result.output,final);assert.equal(receipt.provider,"pi");assert.equal(receipt.servedRevision,revision);assert.equal(receipt.traceCoverage,"complete");
  assert.equal(receipt.turns?.[0]?.durationMs,800);assert.deepEqual(receipt.turns?.[0]?.runtime,runtime);assert.deepEqual(receipt.turns?.[0]?.thinking,{observed:true,tokens:5});assert.equal(receipt.turns?.[0]?.stopReason,"toolUse");
  assert.deepEqual(receipt.turns?.[0].publicNote,{source:"assistant-commentary",text:config.note});
  assert.deepEqual(receipt.turns?.[0]?.usage,{inputTokens:32,outputTokens:8,cacheReadTokens:10,cacheWriteTokens:2});
  assert.deepEqual(receipt.retries?.map(r=>[r.attempt,r.phase,r.success]),[[1,"started",undefined],[1,"completed",true]]);
  assert.equal(receipt.actions[1]?.turn,1);assert.equal(receipt.actions[1]?.evidence?.status,"found");
  assert.deepEqual(receipt.actions[0].request,{packet_id:"RC-987123"});
  assert.deepEqual(receipt.turns?.[0].requestedTools,[lookupRef]);
  assert.deepEqual(receipt.turns?.[1].receivedToolResults,[{...lookupRef,error:false}]);
  const evidence=receipt.actions[1].evidence;assert(evidence?.status==="found");
  assert.deepEqual(evidence.record,rawRecord);assert.equal(evidence.packetId,"RC-17");
  assert.equal(receipt.publicRationale?.text,JSON.parse(final).handoff);
  assert.equal(result.telemetry.cached_input_tokens,10);
  assert.equal(config.postCount,1);assert.equal(config.evidenceReads,1);
  assert.ok(checkpoints.some(r=>r.status==="accepted" && r.remoteRunId==="run-one"));
  assert.doesNotMatch(JSON.stringify([checkpoints,receipt]),/RAW|UNTRUSTED|synthetic-pi-session-key/);
  bindPublicRationale(receipt,'{"handoff":"a different answer"}');assert.equal(receipt.publicRationale,undefined);
});

test("Pi preflight, admission and final response require the selected owner and session independently",async t=>{
  const {config,baseUrl,registry}=await owner(t);
  await assert.rejects(registry.connect({baseUrl,key}),/Hermes Runs API/);
  config.owner="hermes";await assert.rejects(registry.connect({baseUrl,key,provider:"pi"}),/one primary agent/);
  config.owner="pi";await registry.connect({baseUrl,key,provider:"pi"});const [agent]=registry.list();
  config.provider="hermes";await assert.rejects(submit(agent),/Pi Runs API/);assert.equal(config.postCount,0);config.provider="pi";
  config.maxBytes=5;await assert.rejects(submit(agent),/input byte limit/);assert.equal(config.postCount,0);config.maxBytes=4096;
  config.admission="hermes";await assert.rejects(submit(agent),/did not confirm the selected provider/);
  config.admission="pi";config.session=false;await assert.rejects(submit(agent),/case session/);config.session=true;
  config.events="hermes";config.status="hermes";await assert.rejects(submit(agent),/different run or session/);
  config.status="pi";const polled=await submit(agent);assert.equal(polled.output,final);assert.equal(polled.agent.traceCoverage,"unavailable");
  assert.equal(polled.agent.turns,undefined);assert.equal(polled.agent.actions.length,0);
  config.events="pi";config.toolTurn=2;config.finalField="private_reasoning";config.thinking={};
  const unreported=await submit(agent);assert.equal(unreported.agent.publicRationale,undefined);assert.equal(unreported.agent.turns?.[0].thinking,undefined);assert.equal(unreported.agent.turns?.[0].publicNote,undefined);
  config.toolTurn=1;config.note="prefix "+key;assert.equal((await submit(agent)).agent.turns?.[0].publicNote,undefined);
});


test("Pi withholds marked output on native streaming, polling and terminal enrichment and drops marked commentary",async t=>{
  const {baseUrl,registry,config}=await owner(t);
  await registry.connect({provider:"pi",baseUrl,key});const [candidate]=registry.list();
  const checkpoints:AgentRunReceipt[]=[],answers:string[]=[];
  for(const [transport,marker] of [["events","<|channel>thought RAW hidden <channel|>"],
      ["poll","</analysis>RAW hidden"],["reread",String.raw`{"handoff":"\u003cthink\u003eRAW hidden"}`]]){
    config.output=marker;config.events=transport==="poll"?"other":"pi";config.compact=transport==="reread";
    await assert.rejects(submit(candidate,checkpoints,answers),/contained private reasoning markers/);
    assert.doesNotMatch(JSON.stringify(checkpoints),/RAW hidden/);assert.deepEqual(answers,[]);
  }
  config.events="pi";config.compact=false;
  config.output="My analysis of the drawing is complete. I think the reviewer needs the signed copy.";
  config.note="<|channel>thought RAW hidden <channel|>";
  const clean=await submit(candidate,checkpoints,answers);
  assert.equal(clean.output,config.output);assert.equal(clean.agent.turns?.[0].publicNote,undefined);
  assert.doesNotMatch(JSON.stringify(checkpoints),/RAW hidden/);
});

test("Pi records a completed turn’s reported reasoning count independently from observing a thinking block",async t=>{
  const {baseUrl,registry,config}=await owner(t);
  await registry.connect({provider:"pi",baseUrl,key});const [candidate]=registry.list();
  for(const reading of [{tokens:0},{tokens:6},{observed:true},{observed:true,tokens:0}]){
    config.thinking=reading;
    const receipt=agentRunReceiptSchema.parse((await submit(candidate)).agent);
    assert.deepEqual(receipt.turns?.[0].thinking,reading);
  }
  for(const invalid of [{tokens:-1},{tokens:1.5},{text:"RAW private thought"},{observed:false}]){
    config.thinking=invalid;
    const receipt=(await submit(candidate)).agent;
    assert.equal(receipt.turns?.[0].thinking,undefined);
    assert.equal(agentRunReceiptSchema.safeParse({...receipt,turns:[{turn:1,thinking:invalid}]}).success,false);
    assert.equal(agentRunReceiptSchema.safeParse({...receipt,turns:[{turn:1,thinking:{}}]}).success,false);
  }
});

test("an older Hermes connection remains byte-for-byte unchanged when the same address is registered as Pi",async t=>{
  const {baseUrl,db,registry}=await owner(t);
  const legacyId="hermes/"+hash([baseUrl,model]),definition=JSON.stringify({model,endpoint:baseUrl,revision:"legacy",toolEvents:true,keyRequired:true});
  db.prepare("INSERT INTO agent_endpoints VALUES(?,?)").run(legacyId,definition);
  const piId=await registry.connect({baseUrl,provider:"pi",key});
  assert.notEqual(piId,legacyId);
  assert.equal(registry.list().find(c=>c.id===legacyId)?.provider,"hermes");
  assert.equal(db.prepare("SELECT definition FROM agent_endpoints WHERE id=?").get(legacyId)?.definition,definition);
  assert.equal(registry.keys.has(legacyId),false);
});

test("unsafe optional provider metadata cannot displace the public answer or enter receipts",async t=>{
  const {baseUrl,registry,config}=await owner(t);
  await registry.connect({provider:"pi",baseUrl,key});
  for(const value of ["<|channel>thought PRIVATE_METADATA<channel|>","Bearer PRIVATE_METADATA","sk-PRIVATE_METADATA"]){
    config.runtime={model:value,provider:"local"};config.note=value;
    const checkpoints:AgentRunReceipt[]=[];
    const result=await submit(registry.list()[0],checkpoints);
    assert.equal(result.output,final);assert.equal(result.agent.runtime,undefined);
    assert.equal(result.agent.turns?.[0].usage?.outputTokens,8);
    assert.doesNotMatch(JSON.stringify(checkpoints),/PRIVATE_METADATA/);
    const legacy=agentRunReceiptSchema.parse({...result.agent,runtime:config.runtime,turns:[{turn:1,runtime:{model:"native",provider:value},
      publicNote:{source:"assistant-commentary",text:value},usage:{outputTokens:8}}]});
    assert.doesNotMatch(JSON.stringify(legacy),/PRIVATE_METADATA/);
    assert.equal(legacy.turns?.[0].usage?.outputTokens,8);
  }
});

test("malformed and ambiguous tool requests are omitted independently of the saved answer",async t=>{
  const {baseUrl,registry,config}=await owner(t);
  await registry.connect({provider:"pi",baseUrl,key});
  const agent=registry.list()[0];
  config.request={packet_id:"RC-17",extra:"UNSAFE"};
  const malformed=await submit(agent);
  assert.equal(malformed.agent.actions[0].request,undefined);
  assert.equal(malformed.output,final);
  config.request={packet_id:"RC-77"};config.conflicting=true;
  const ambiguous=await submit(agent);
  assert.ok(ambiguous.agent.actions.every(a=>!a.request && !a.evidence));
  assert.equal(ambiguous.agent.traceCoverage,"partial");
  assert.equal(ambiguous.output,final);
  assert.equal(agentRunReceiptSchema.safeParse(ambiguous.agent).success,true);
});

test("other Pi owners can report named tool references while tool-specific arguments, result payloads and credentials stay private",async t=>{
  const {baseUrl,registry,config}=await owner(t);
  await registry.connect({provider:"pi",baseUrl,key});const [agent]=registry.list();
  config.tool="lookup_invoice";config.refs=[{tool:config.tool,callId:"lookup"}];
  const invoice=(await submit(agent)).agent;
  assert.deepEqual(invoice.turns?.[0].requestedTools,config.refs);
  assert.deepEqual(invoice.turns?.[1].receivedToolResults,[{tool:"lookup_invoice",callId:"lookup",error:false}]);
  assert.ok(invoice.actions.every(row=>!row.request && !row.evidence));
  for(const unsafe of [{tool:config.tool,callId:"lookup",arguments:"RAW body"},{tool:key,callId:"lookup"},{tool:config.tool,callId:key}]){
    config.refs=[unsafe];
    const hidden=(await submit(agent)).agent;
    assert.equal(hidden.turns?.[0].requestedTools,undefined);
    assert.equal(hidden.turns?.[1].receivedToolResults,undefined);
    assert.doesNotMatch(JSON.stringify(hidden),/RAW body|synthetic-pi-session-key/);
  }
});


test("a contradictory second terminal event leaves the answer usable and marks a seemingly paired call as partial",async t=>{
  const {baseUrl,registry,config}=await owner(t);
  await registry.connect({provider:"pi",baseUrl,key});
  for(const field of ["duplicateEnd","duplicateTurn"] as const){
    config[field]=true;
    const {agent,output}=await submit(registry.list()[0]);
    assert.equal(output,final);
    assert.equal(agent.traceCoverage,"partial");
    assert.deepEqual(agent.actions.map(a=>a.phase),["started","completed"]);
    assert.deepEqual(agent.turns?.[1].receivedToolResults,[{...lookupRef,error:false}]);
    assert.equal(config.evidenceReads,0);
    config[field]=false;
  }
});

test("private Pi passage comes only from its capability and verified turn after the answer checkpoint",async t=>{
  const {registry,config,baseUrl}=await owner(t);
  await registry.connect({provider:"pi",baseUrl,key});
  const candidate=registry.list()[0],captures:string[]=[],answers:string[]=[];
  const capture:ProviderReasoningSink=(turn,text,truncated)=>{
    assert.equal(answers.at(-1),final);
    captures.push(JSON.stringify({turn,text,truncated}));
  };
  await submit(candidate,[],answers,capture);
  assert.equal(config.privateReads,0);
  config.reasoning=true;
  const result=await submit(candidate,[],answers,capture);
  assert.deepEqual(captures,[JSON.stringify(config.privateEnvelope.turns[0])]);
  assert.equal(result.agent.turns?.[0].requestedTools?.[0].tool,"lookup_packet");
  assert.ok(!JSON.stringify(result).includes("Confirm the correct inspection"));
  assert.equal(config.privateReads,1);
  const valid=structuredClone(config.privateEnvelope);
  const entry=valid.turns[0];
  for(const override of [{revision:"f".repeat(64)},{run_id:"other-run"},{session_id:"other-case"},
      {turns:[entry,entry]},{turns:[{...entry,turn:2}]},{turns:[{...entry,text:"secret "+key}]},{turns:[{...entry,text:"Authorization: Bearer synthetic-secret"}]}]){
    config.privateEnvelope={...valid,...override};
    const saved=await submit(candidate,[],answers,capture);
    assert.equal(saved.output,final);
    assert.equal(captures.length,1);
  }
  config.privateEnvelope=valid;
  config.duplicateTurn=true;
  await submit(candidate,[],answers,capture);
  assert.equal(captures.length,1);
});
