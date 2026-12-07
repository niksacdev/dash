import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import {execFileSync} from "node:child_process";
import {existsSync} from "node:fs";
import {copyFile,mkdtemp,realpath,rm,symlink,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import * as pi from "./agent.ts";
import {publicEvent} from "./owner-projection.ts";
import {publicAnswer,type PiObservation} from "./agent.ts";

// The container has the generated public register. Exercise the identical owner from a
// disposable release directory when developing in a checkout, without altering local files.
async function sdkFixture(t:TestContext):Promise<typeof pi> {
  const exporter=new URL("./export-register.py",import.meta.url);
  if(!existsSync(exporter))return pi;
  const dir=await mkdtemp(join(tmpdir(),"dash-pi-test-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const sources=[...pi.releaseFiles.filter(file=>file!=="register.json"),"package.json","packet-review-v1.md","packet-review-v2.md","packet-review-v3.md"];
  await Promise.all(sources.map(file=>copyFile(new URL(file,import.meta.url),join(dir,file))));
  await symlink(await realpath(fileURLToPath(new URL("./node_modules",import.meta.url))),join(dir,"node_modules"),"junction");
  const register=execFileSync("python3",["-B",fileURLToPath(exporter),fileURLToPath(new URL("../hermes/packet-register/__init__.py",import.meta.url))],{timeout:10000,maxBuffer:64*1024});
  await writeFile(join(dir,"register.json"),register,{flag:"wx"});
  return import(pathToFileURL(join(dir,"agent.ts")).href);
}

test("Pi extracts only public final text and an explicitly present final-answer field",()=>{
  const final='{"handoff":"Request the signed checklist."}';
  assert.deepEqual(publicAnswer("<think>private scratch</think>"+final),{output:final,public_rationale:{source:"final-answer",field:"handoff"}});
  assert.throws(()=>publicAnswer("<think>private only"));
  assert.throws(()=>publicAnswer("Public <thinking>private</thinking>"));
  assert.deepEqual(publicAnswer("<|channel>thought\nfixture-only<channel|>"+final),{output:final,public_rationale:{source:"final-answer",field:"handoff"}});
  for (const text of [
    "<|channel>thought\nfixture-only", "prefix <|channel>thought\nfixture-only<channel|> final",
    "<channel|>fixture-only","<channel>thought fixture-only<channel|> final",
    "<|start|>assistant<|channel|>analysis<|message|>fixture-only<|end|><|start|>assistant<|channel|>final<|message|>public<|return|>",
    "<|channel|>analysis<|message|>fixture-only", "An embedded <|channel|>analysis<|message|>fixture-only",
    "<think><|channel>thought fixture-only</think> unknown boundary",
    '{"handoff":"\\u003c\\u007cchannel\\u003ethought fixture-only"}',
  ]) assert.throws(()=>publicAnswer(text),/public final answer/);
  assert.deepEqual(publicAnswer("No public rationale field."),{output:"No public rationale field."});
});

test("actual Pi SDK sends the public case and one read-only tool; model turns, projection, usage and reasoning policy follow its observed wire",async t=>{
  const {piReleases,runPi}=await sdkFixture(t);
  // Only the inference server is simulated. These requests and calls pass through the pinned SDK's agent loop.
  const requests:Record<string,unknown>[]=[];
  const answer='{"disposition":"HOLD","handoff":"The inventory lists B and the index requires C. Request signed C."}';
  const modelId="local/commissioning-test";
  let cancelStarted: (()=>void)|undefined;
  const server=createServer(async(req,res)=>{
    let txt="";for await(const chunk of req) txt+=chunk;
    const body=JSON.parse(txt);requests.push(body);
    if(txt.includes("wait for cancellation") && cancelStarted) { cancelStarted(); return; }
    const second=body.messages.some((m:{role:string})=>m.role==="tool");
    const frame=(choice:unknown,usage?:unknown)=>"data: "+JSON.stringify({id:"fixture",created:1720000000,object:"chat.completion.chunk",model:modelId,choices:choice,usage})+"\n\n";
    res.writeHead(200,{"content-type":"text/event-stream"});
    if(txt.includes("count-only-")) {
      const n=txt.includes("count-only-zero") ? 0 : 7;
      res.write(frame([{index:0,delta:{role:"assistant",content:"Public reply"},finish_reason:"stop"}],
        {completion_tokens_details:{reasoning_tokens:n}}));
      res.end("data: [DONE]\n\n");return;
    }
    if(txt.includes("force-out-of-tokens")) {
      res.write(frame([{index:0,delta:{role:"assistant",reasoning_content:"fixture-private"},finish_reason:null}]));
      res.write(frame([{index:0,delta:{},finish_reason:"length"}],{prompt_tokens:9,completion_tokens:128,total_tokens:137}));
      res.end("data: [DONE]\n\n");return;
    }
    if(second) {
      res.write(frame([{index:0,delta:{role:"assistant",content:answer},finish_reason:null}]));
    } else {
      res.write(frame([{index:0,delta:{role:"assistant",reasoning_content:"private-sdk-only"},finish_reason:null}]));
      res.write(frame([{index:0,delta:{content:txt.includes("contaminated-note") ? "Public evidence plan: ```analysis fixture-only```" : "Public evidence plan: I will check the signed revision in the register."},finish_reason:null}]));
      res.write(frame([{index:0,delta:{tool_calls:[{index:0,id:"case-read",type:"function",function:{name:txt.includes("unknown-tool")?"opaque_tool":"lookup_packet",arguments:JSON.stringify({
        packet_id:txt.includes("mistaken-lookup")?"RC-18":txt.includes("missing-lookup")?"RC-19":txt.includes("protected-lookup")?"private-value":"RC-17"})}}]},finish_reason:null}]));
    }
    res.write(frame([{index:0,delta:{},finish_reason:second?"stop":"tool_calls"}]));
    res.write(frame([],{prompt_tokens:40,completion_tokens:12,total_tokens:52,prompt_tokens_details:{cached_tokens:5}}));
    res.end("data: [DONE]\n\n");
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const addr=server.address();assert(addr && typeof addr==="object");
  const oldModel=process.env.DASH_PI_MODEL, oldUrl=process.env.DASH_PI_MODEL_URL, oldLevel=process.env.DASH_PI_THINKING_LEVEL;
  try {
    process.env.DASH_PI_MODEL=modelId;process.env.DASH_PI_MODEL_URL="http://127.0.0.1:"+addr.port+"/v1";
    process.env.DASH_PI_THINKING_LEVEL="provider-default";
    const [,v2,v1]=await piReleases();assert.notEqual(v2.digest,v1.digest);
    const events:PiObservation[]=[];
    const sourceTurns:{turn:number;parts:readonly string[]}[]=[];
    const result=await runPi(v2,"Only public case RC-17",AbortSignal.timeout(10000),e=>events.push(e),(turn,parts)=>sourceTurns.push({turn,parts}));
    assert.deepEqual(sourceTurns,[{turn:1,parts:["private-sdk-only"]}]);
    assert.equal(requests.length,2);
    assert.deepEqual(result.runtime,{model:modelId,provider:"openai-compatible"});
    assert.deepEqual(result.usage,{input_tokens:80,output_tokens:24,cache_read_tokens:10});
    assert.equal(result.output,answer);
    assert.equal(result.public_rationale?.field,"handoff");
    assert.equal(requests[0].reasoning_effort,undefined);
    const inputs=JSON.stringify(requests[0]);assert(inputs.includes("Only public case RC-17"));assert(!inputs.includes("signedRevisions"));
    const tools=requests[0].tools;assert(Array.isArray(tools));assert.deepEqual(tools.map(t=>t.function.name),["lookup_packet"]);
    const first=events.find(e=>e.event==="model.completed");assert(first?.event==="model.completed");
    assert.equal(first.thinking?.observed,true);assert.equal(first.public_note?.text,"I will check the signed revision in the register.");
    assert.deepEqual(first.requested_tools,[{tool:"lookup_packet",callId:"case-read"}]);
    assert.deepEqual(first.received_tool_results,[]);
    const last=events.filter(e=>e.event==="model.completed").at(-1);
    assert(last?.event==="model.completed");
    assert.deepEqual(last.received_tool_results,[{tool:"lookup_packet",callId:"case-read",error:false}]);
    assert.deepEqual(last.requested_tools,[]);
    const started=events.find(e=>e.event==="tool.started");
    assert(started?.event==="tool.started");assert.deepEqual(started.request,{packet_id:"RC-17"});
    const lookup=events.find(e=>e.event==="tool.completed");assert(lookup?.event==="tool.completed");
    assert.equal(lookup.turn,1);assert.equal(lookup.tool_call_id,"case-read");assert.deepEqual(lookup.evidence,{
      kind:"commissioning-packet",status:"found",packetId:"RC-17",requiredSignedRevision:"C",signedRevisions:["B"],record:{
        cell:"4",document:"commissioning checklist",inventoryComplete:true,inventory:[{revision:"B",signed:true}]}});
    assert.equal(events.filter(e=>e.event==="model.completed").length,2);
    assert(!JSON.stringify({events,result}).includes("private-sdk-only"));
    assert(JSON.stringify(requests[1]).includes("required_signed_revision"));
    process.env.DASH_PI_THINKING_LEVEL="medium";
    const [,adjusted]=await piReleases();assert.notEqual(adjusted.digest,v2.digest);
    await assert.rejects(runPi(v2,"stale",new AbortController().signal,()=>{}),/unavailable/);
    assert.equal((await runPi(adjusted,"RC-17",AbortSignal.timeout(10000),()=>{},()=>{throw Error("Optional capture unavailable");})).output,answer);
    assert.equal(requests.length,4);assert.equal(requests[2].reasoning_effort,"medium");
    const stopped=new AbortController();stopped.abort();await assert.rejects(runPi(adjusted,"RC-17",stopped.signal,()=>{}));
    assert.equal(requests.length,4);
    const limited:PiObservation[]=[];
    await assert.rejects(runPi(adjusted,"force-out-of-tokens",AbortSignal.timeout(10000),e=>limited.push(e)),/did not complete/);
    assert(limited.some(e=>e.event==="model.completed" && e.stop_reason==="length" && e.usage?.output_tokens===128));
    assert(!limited.some(e=>e.event==="tool.started"));
    const cancelling=new AbortController();
    const arrived = new Promise<void>(resolve=>{cancelStarted=resolve;});
    const cancelled=runPi(adjusted,"wait for cancellation",cancelling.signal,()=>{});
    await arrived;cancelling.abort();
    await assert.rejects(cancelled,{name:"AbortError"});
    assert.equal(requests.length,6);
    for (const [suffix,tokens] of [["zero",0],["positive",7]] as const) {
      const counted:PiObservation[]=[];
      const texts:string[]=[];
      const got=await runPi(adjusted,"count-only-"+suffix,AbortSignal.timeout(10000),e=>counted.push(e),(_turn,parts)=>texts.push(...parts));
      assert.deepEqual(texts,[]);
      const row=counted.find(e=>e.event==="model.completed");
      assert(row?.event==="model.completed");
      assert.deepEqual(row.thinking,{tokens});assert.equal(got.usage,undefined);
    }
    const contaminated:PiObservation[]=[];
    await runPi(adjusted,"contaminated-note",AbortSignal.timeout(10000),e=>contaminated.push(e));
    assert(contaminated.some(e=>e.event==="tool.completed"));
    assert(!JSON.stringify(contaminated).includes("fixture-only"));
    assert(!contaminated.some(e=>e.event==="model.completed" && e.public_note));
    for(const [scenario,expected] of [["mistaken-lookup","RC-18"],["missing-lookup","RC-19"],["protected-lookup",undefined],["unknown-tool",undefined]] as const){
      const actual:PiObservation[]=[];
      await runPi(adjusted,"The case is RC-17. "+scenario,AbortSignal.timeout(10000),e=>actual.push(e));
      const start=actual.find(e=>e.event==="tool.started"),end=actual.find(e=>e.event==="tool.completed");
      assert.deepEqual(start?.request,expected?{packet_id:expected}:undefined);
      if(expected==="RC-18"){assert(end?.evidence?.status==="found");assert.equal(end.evidence.packetId,"RC-18");}
      if(expected==="RC-19")assert.deepEqual(end?.evidence,{kind:"commissioning-packet",status:"not_found"});
      if(scenario==="unknown-tool"){
        assert.equal(start,undefined);assert.equal(end,undefined);
        const turns=actual.filter(e=>e.event==="model.completed");
        assert.equal(turns[0]?.requested_tools,undefined);assert.equal(turns.at(-1)?.received_tool_results,undefined);
      }
      assert(!JSON.stringify(actual).includes("private-value"));
    }
    process.env.DASH_PI_THINKING_LEVEL="bad";await assert.rejects(piReleases(),/DASH_PI_THINKING_LEVEL/);
  } finally {
    for(const [key,old] of Object.entries({DASH_PI_MODEL:oldModel,DASH_PI_MODEL_URL:oldUrl,DASH_PI_THINKING_LEVEL:oldLevel}))
      if(old===undefined) delete process.env[key];else process.env[key]=old;
    server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
});

test("v3 exposes both tool orders on the actual wire and each invocation returns only the requested register section", async t => {
  const { piReleases, runPi } = await sdkFixture(t);
  const modelId="local/commissioning-v3-test";
  const seen: { offered: string[]; returned?: {name:string; value:unknown} }[]=[];
  const server=createServer(async(req,res)=>{
    let text=""; for await(const chunk of req) text+=chunk;
    const body=JSON.parse(text);
    const tools=body.tools.map((v:{function:{name:string}})=>v.function.name);
    const tool=body.messages.find((m:{role:string})=>m.role==="tool");
    const requested=text.includes("Review the signed inventory")
      ? "lookup_signed_inventory" : "lookup_checklist_index";
    seen.push({offered:tools,returned:tool ? { name:requested, value:JSON.parse(tool.content) } : undefined});
    const delta=tool ? {role:"assistant",content:'{"revision":"C"}'} :
      {role:"assistant",tool_calls:[{index:0,id:"read",type:"function",function:{name:requested,arguments:'{"packet_id":"RC-17"}'}}]};
    res.writeHead(200,{"content-type":"text/event-stream"});
    res.end("data: "+JSON.stringify({id:"fixture",created:1720000000,object:"chat.completion.chunk",model:modelId,
      choices:[{index:0,delta,finish_reason:tool?"stop":"tool_calls"}]})+"\n\ndata: [DONE]\n\n");
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const addr=server.address();assert(addr && typeof addr==="object");
  const old=process.env.DASH_PI_MODEL_URL;
  process.env.DASH_PI_MODEL_URL="http://127.0.0.1:"+addr.port+"/v1";
  try {
    const releases=await piReleases();assert.deepEqual(releases.map(r=>r.label),["v3","v2","v1"]);
    const orders=[["lookup_checklist_index","lookup_signed_inventory"],["lookup_signed_inventory","lookup_checklist_index"]] as const;
    for(const order of orders){
      for(const [question,tool] of [["Review the signed inventory","lookup_signed_inventory"],["Review the required document","lookup_checklist_index"]] as const){
        const events:PiObservation[]=[];const offset=seen.length;
        await runPi(releases[0],question,AbortSignal.timeout(10000),e=>events.push(e),undefined,order);
        const turns=events.filter(e=>e.event==="model.completed");
        assert.equal(turns.length,2);
        for(const [i,turn] of turns.entries()){
          assert.deepEqual(seen[offset+i].offered,order);assert.deepEqual(turn.offered_tools,seen[offset+i].offered);
        }
        assert.deepEqual(turns[0].requested_tools,[{tool,callId:"read"}]);
        assert.deepEqual(turns[1].received_tool_results,[{tool,callId:"read",error:false}]);
        const returned=seen[offset+1].returned?.value;assert(returned && typeof returned==="object");
        assert.equal("index" in returned,tool==="lookup_checklist_index");
        assert.equal("packet_inventory" in returned,tool==="lookup_signed_inventory");
        assert(events.some(e=>e.event==="tool.started" && e.tool===tool && e.request?.packet_id==="RC-17"));
        const completed=events.find(e=>e.event==="tool.completed");
        assert(completed?.event==="tool.completed" && completed.tool===tool && !completed.evidence && !completed.error);
        const expected = tool==="lookup_checklist_index"
          ? {kind:"checklist-index",status:"found",packetId:"RC-17",requiredSignedRevision:"C"}
          : {kind:"signed-inventory",status:"found",packetId:"RC-17",signedRevisions:["B"]};
        assert.deepEqual(completed.section, expected);
        assert.deepEqual(publicEvent(completed)?.event.section, expected);
      }
    }
    const ordinary:PiObservation[]=[];
    await runPi(releases[0],"Review the required document",AbortSignal.timeout(10000),e=>ordinary.push(e));
    const normal=ordinary.filter(e=>e.event==="model.completed").map(e=>e.offered_tools);
    assert.equal(normal.length,2);assert(orders.some(order=>JSON.stringify(order)===JSON.stringify(normal[0])));assert.deepEqual(normal[0],normal[1]);
  } finally {
    if(old===undefined) delete process.env.DASH_PI_MODEL_URL; else process.env.DASH_PI_MODEL_URL=old;
    server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
});


test("v3 section receipts preserve missing, failed and found-empty results and only disclose the requested source",()=>{
  const base={event:"tool.completed",tool:"lookup_signed_inventory",tool_call_id:"read",turn:1,error:false};
  const empty={kind:"signed-inventory",status:"found",packetId:"RC-18",signedRevisions:[]};
  const absent={kind:"signed-inventory",status:"not_found"};
  assert.deepEqual(publicEvent({...base,section:{...empty,raw:"private note",requiredSignedRevision:"Q"}})?.event.section,empty);
  assert.deepEqual(publicEvent({...base,section:absent})?.event.section,absent);
  for(const event of [{...base,error:true,section:empty},{...base,tool:"lookup_checklist_index",section:empty},
    {...base,event:"tool.started",section:absent},{...base,section:{...empty,packetId:"private"}},
    {...base,section:{...empty,signedRevisions:["secret"]}},{...base,section:{...empty,signedRevisions:Array(9).fill("C")}}]){
    assert.equal(publicEvent(event)?.event.section,undefined);
  }
});
