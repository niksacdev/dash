import {join} from "node:path";
import {temporaryDatabaseDirectory} from "./temporary-database-fixture.cjs";
import {reportedRetryAfterMs} from "../lib/provider-errors.cjs";
import type {CandidateUsage} from "../contracts/index.cjs";
import {unsafeReasoningText} from "../lib/reasoning-privacy.cjs";
import {lmStudioReasoning} from "../lib/lmstudio-reasoning.cjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Bench, replayCandidate } from "../lib/bench.cjs";
import { configuration } from "../lib/opik-experiments.cjs";
import { performance as runPerformance } from "../lib/performance.cjs";
import { PlanningRoute } from "../lib/planner-routing.cjs";
import { invoke } from "../lib/providers.cjs";
import { Endpoints } from "../lib/endpoints.cjs";
import { isCandidate, isRecord, ProviderPreflightError, ProviderRejectedError, type CompatibleCandidate, type LocalCandidate } from "../lib/runtime-types.cjs";
import { inventory, present, reply, withoutPower } from "./runtime-fixtures.cjs";

const hosted:CompatibleCandidate={provider:"compatible",kind:"model",id:"compatible/example",model:"example",
  endpoint:"https://model.example.invalid/v1",section:"Hosted",keyRequired:true};
const ollama:LocalCandidate={provider:"ollama",kind:"model",id:"ollama/example",model:"example"};
const prompt=[{role:"user",content:"Return ready."}] as const;
const marker="SYNTHETIC_PROVIDER_DIAGNOSTIC";
const options=()=>({signal:AbortSignal.timeout(2_000),apiKey:"test-only"});

function heldResponse(parts:(Uint8Array|string)[],status=200) {
  let cancellations=0;
  let close=()=>{};
  const response=new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(typeof part==="string" ? new TextEncoder().encode(part) : part);
      close=()=>controller.close();
    },
    cancel() { cancellations++; },
  }),{status});
  // Bound failures even if a regression waits for EOF instead of releasing the stream.
  const deadline=setTimeout(()=>{if (!cancellations) close();},1_000);
  return {response,canceled:()=>cancellations,dispose:()=>clearTimeout(deadline)};
}

test("native LM Studio, local chat completions and Ollama serialize candidate sampling at their own wire boundary",async t=>{
  const lm:LocalCandidate={kind:"model",id:"lmstudio/example",provider:"lmstudio",model:"example",nativeChat:true};
  const messages=[{role:"system" as const,content:"Return the status."},...prompt];
  const sent:{path:string;body:Record<string,unknown>}[]=[];
  t.mock.method(globalThis,"fetch",async(url:unknown,init:RequestInit)=>{
    const path=new URL(String(url)).pathname;
    assert.equal(typeof init.body,"string");
    const body:unknown=JSON.parse(String(init.body));
    assert.ok(isRecord(body));
    sent.push({path,body});
    if(path==="/api/v1/chat")return Response.json({output:[{type:"message",content:"ok"}],stats:{}});
    if(path==="/api/chat")return new Response(JSON.stringify({done:true,message:{content:"ok"}})+"\n");
    return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n');
  });
  for(const settings of [{temperature:.35,topP:.82,topK:17},{}]){
    const opts={...options(),maxTokens:31,sampling:settings};
    await invoke(lm,messages,{...opts,structured:{type:"object"}});
    await invoke(lm,messages,opts);
    await invoke(ollama,messages,opts);
  }
  assert.deepEqual(sent.map(r=>r.path),["/api/v1/chat","/v1/chat/completions","/api/chat","/api/v1/chat","/v1/chat/completions","/api/chat"]);
  for(const [i,req] of sent.entries()){
    const native=req.path==="/api/chat";
    const config=native?req.body.options:req.body;
    assert.ok(isRecord(config));
    assert.equal(config.temperature,i<3?.35:0);
    assert.equal(Object.hasOwn(config,"top_p"),i<3);
    assert.equal(Object.hasOwn(config,"top_k"),i<3);
    if(i<3){assert.equal(config.top_p,.82);assert.equal(config.top_k,17);}
    if(native)assert.ok(!Object.hasOwn(req.body,"temperature") && !Object.hasOwn(req.body,"top_p") && !Object.hasOwn(req.body,"top_k"));
    assert.equal(config[native?"num_predict":req.path==="/api/v1/chat"?"max_output_tokens":"max_tokens"],31);
  }
});

test("dataset launch rejects unverified sampler overrides before candidate dispatch or run creation",async t=>{
  let calls=0;
  const b=new Bench(":memory:",{discover:async()=>[],invoke:async()=>{calls++;return reply("unused");}},withoutPower);
  t.after(()=>b.db.close());
  const datasetId=present(b.list().datasets.find(d=>d.pack==="earnings")).id;
  const remote=b.endpoints.save({section:"Hosted",model:"generic",baseUrl:"https://example.invalid/v1",key:""});
  for(const id of [remote,replayCandidate.id]){
    for(const sampling of [{temperature:0},{topK:12},{topP:.7}]){
      assert.throws(()=>b.start({mode:"dataset",datasetId,candidateIds:[id],sampling}),/recorded answers|no verified support/i);
    }
  }
  assert.equal(calls,0);
  assert.equal(b.list().runs.length,0);
});

test("direct LM Studio native chat keeps typed reasoning separate, requires the serving instance, and allows the answer to survive a trace failure",async t=>{
  const local:LocalCandidate={kind:"model",id:"lmstudio/qa",model:"qa",provider:"lmstudio",nativeChat:true};
  const input=[{role:"system" as const,content:"Inspect the case."},...prompt];
  const items=[{type:"reasoning",content:"native first"},{type:"reasoning",content:"native second"},{type:"message",content:"HOLD"}];
  let model:string|undefined="qa";
  t.mock.method(globalThis,"fetch",async()=>Response.json({model_instance_id:model,output:items,stats:{total_output_tokens:9}}));
  const captured:string[]=[];
  const observe=()=>invoke(local,input,{...options(),structured:{type:"object"},onProviderReasoning:(turn,value,truncated)=>{
    assert.equal(turn,1);assert.equal(truncated,false);captured.push(value);throw Error("trace write failed");
  }});
  const response=await observe();assert.equal(response.output,"HOLD");assert.ok(!JSON.stringify(response).includes("native first"));
  assert.deepEqual(captured,["native first\n\nnative second"]);
  model="another-instance";await observe();
  model=undefined;await observe();
  model="qa";items.push({type:"tool_call",content:"owner-selected tool output"});await observe();
  assert.equal(captured.length,1);
});

test("direct LM Studio streaming bounds reasoning deltas and rejects missing, conflicting, multi-choice and hosted attribution",async t=>{
  const local:LocalCandidate={kind:"model",id:"lmstudio/test",model:"test",provider:"lmstudio"};
  const candidateText="HOLD",prefix="x".repeat(8191);
  type Event={model?:string;choices:unknown[]};
  const frame=(reasoning:string,model?:string,index=0):Event=>({model,choices:[{index,delta:{reasoning_content:reasoning}}]});
  let events:Event[]=[];
  const visible={choices:[{index:0,delta:{content:candidateText},finish_reason:"stop"}]};
  t.mock.method(globalThis,"fetch",async()=>new Response([...events,visible].map(f=>"data: "+JSON.stringify(f)+"\n").join("")+"data: [DONE]\n"));
  const captured:{turn:number;text:string;clipped?:boolean}[]=[],partials:string[]=[];
  const run=(model:LocalCandidate|CompatibleCandidate=local)=>invoke(model,[...prompt],{...options(),
    onText:value=>partials.push(value),onProviderReasoning:(turn,text,clipped)=>{captured.push({turn,text,clipped});}});
  events=[frame(prefix,"test"),frame("😀trailing")];const result=await run();
  assert.deepEqual(captured,[{turn:1,text:prefix,clipped:true}]);assert.deepEqual(partials,[candidateText]);
  assert.equal(result.output,candidateText);assert.ok(!JSON.stringify(result).includes(prefix));
  events=[frame("a","test"),frame("b")];await run();
  assert.deepEqual(captured[1],{turn:1,text:"ab",clipped:false});
  events=[frame("unverified")];await run();
  events=[frame("correct lane","test"),frame("different lane","elsewhere")];await run();
  events=[frame("other completion","test",1)];await run();
  events=[{model:"test",choices:[{index:0,delta:{reasoning_content:"one"}},{index:1,delta:{reasoning_content:"two"}}]}];await run();
  events=[{model:"test",choices:[{delta:{content:"<think>visible answer markup</think>",thinking:"not an approved channel"}}]}];await run();
  events=[frame("hosted reasoning","example")];await run(hosted);
  assert.equal(captured.length,2);
});

test("each LM Studio candidate request records fresh residency or a stronger native load receipt",async t=>{
  const local:LocalCandidate={kind:"model",id:"lmstudio/example",provider:"lmstudio",model:"example",nativeChat:true,loaded:false};
  let inventories=0, predictions=0;
  const states:unknown[]=[[],[{id:"example"}],[{id:"example"}],null,[]];
  t.mock.method(globalThis,"fetch",async(url:unknown)=>{
    if(String(url).endsWith("/api/v1/models")) return Response.json({models:[{key:"example",type:"llm",loaded_instances:states[inventories++]}]});
    assert.ok(String(url).endsWith("/api/v1/chat"));
    predictions++;
    return Response.json({model_instance_id:local.model,output:[{type:"message",content:"ready"}],stats:{time_to_first_token_seconds:.05,
      ...(predictions===3 && {model_load_time_seconds:1.25}), ...(predictions===5 && {model_load_time_seconds:0})}});
  });
  for(const state of ["inventory-unloaded","inventory-loaded","runtime-load",undefined,"runtime-load"]){
    const {telemetry}=await invoke(local,[{role:"system",content:"Return JSON."},...prompt],{...options(),observeStart:true,structured:{type:"object"}});
    assert.equal(telemetry.start_evidence,state);
    assert.equal(telemetry.first_token_ms,null);
    assert.equal(telemetry.provider_first_token_ms,50);
    assert.ok((telemetry.residency_check_ms ?? -1)>=0);
  }
  assert.equal(inventories,5);assert.equal(predictions,5);
});

test("native model TTFT requires a valid seconds measurement on the selected single prediction",async t=>{
  const local:LocalCandidate={kind:"model",id:"lmstudio/example",provider:"lmstudio",model:"example",nativeChat:true};
  let seconds:unknown=.03125,instance:string|undefined=local.model,tool=false;
  t.mock.method(globalThis,"fetch",async()=>Response.json({model_instance_id:instance,stats:{time_to_first_token_seconds:seconds},
    output:[...(tool?[{type:"tool_call"}]:[]),{type:"message",content:"ready"}]}));
  const read=async()=>(await invoke(local,[{role:"system",content:"Return text."},...prompt],{...options(),structured:{type:"object"}})).telemetry;
  assert.equal((await read()).provider_first_token_ms,31.25);
  for(const value of [-1,"0.03",1e308,null,undefined]){seconds=value;assert.equal((await read()).provider_first_token_ms,null);}
  seconds=0;assert.equal((await read()).provider_first_token_ms,0);
  for(const value of ["different",undefined]){instance=value;assert.equal((await read()).provider_first_token_ms,null);}
  instance=local.model;tool=true;
  const other=await read();assert.equal(other.provider_first_token_ms,null);assert.equal(other.first_token_ms,null);
});

test("a lost residency lookup preserves one prediction and a canceled probe submits none",async t=>{
  const local:LocalCandidate={kind:"model",id:"lmstudio/example",provider:"lmstudio",model:"example",loaded:true};
  const cancel=new AbortController();
  let lookups=0,predictions=0;
  t.mock.method(globalThis,"fetch",async(url:unknown)=>{
    if(String(url).endsWith("/api/v1/models")){
      if(++lookups===2)cancel.abort();
      throw Error("inventory unavailable");
    }
    predictions++;
    return new Response('data: {"choices":[{"delta":{"content":"ready"}}]}\n\ndata: [DONE]\n\n');
  });
  const completed=await invoke(local,[...prompt],{...options(),observeStart:true});
  assert.equal(completed.telemetry.start_evidence,undefined);
  assert.equal(typeof completed.telemetry.first_token_ms,"number");
  await assert.rejects(invoke(local,[...prompt],{observeStart:true,signal:cancel.signal}),ProviderPreflightError);
  assert.equal(predictions,1);
});

test("Ollama's load duration does not override a resident instance",async t=>{
  let reads=0,posts=0;
  t.mock.method(globalThis,"fetch",async(url:unknown)=>{
    if(String(url).endsWith("/api/ps")) {reads++; return Response.json({models:[{name:ollama.model}]});}
    posts++;
    return Response.json({done:true,message:{content:"ready"},load_duration:7_000_000,prompt_eval_duration:4_000_000,eval_duration:9_000_000});
  });
  const {telemetry}=await invoke(ollama,[...prompt],{...options(),observeStart:true});
  assert.equal(reads,1);assert.equal(posts,1);
  assert.equal(telemetry.start_evidence,"inventory-loaded");assert.equal(telemetry.load_ns,7_000_000);
});

test("compatible completion consumes usage before DONE and releases an open stream",async t=>{
  const held=heldResponse(['data: {"choices":[{"delta":{"con','tent":"ready"}}]}\n',
    'data: {"choices":[{"finish_reason":"stop"}]}\ndata: {"usage":{"prompt_tokens":6}}\ndata: {"usage":{"completion_tokens":1}}\n',
    'data: [DONE]\ndata: invalid extra frame\n']);
  t.after(held.dispose);
  t.mock.method(globalThis,"fetch",async()=>held.response);
  const usage:CandidateUsage[]=[];
  const result=await invoke(hosted,[...prompt],{...options(),onCandidateUsage:value=>usage.push(value)});
  assert.deepEqual(usage.filter(x=>x.firstTokenMs===undefined),[{inputTokens:6},{inputTokens:6,outputTokens:1}]);
  assert.equal(result.output,"ready");
  assert.equal(result.finishReason,"stop");
  assert.equal(result.telemetry.input_tokens,6);
  assert.equal(result.telemetry.output_tokens,1);
  assert.equal(held.canceled(),1);
});

test("compatible cache reads follow the same input receipt across split, corrected, or malformed usage frames",async t=>{
  const initial = {prompt_tokens:12, prompt_tokens_details:{cached_tokens:7, cache_write_tokens:3}};
  const cases: {frames:Record<string,unknown>[]; expected:number|null; samples:(number|null)[]}[] = [
    {frames:[initial,{completion_tokens:4}], expected:7, samples:[7,7]},
    {frames:[initial,{prompt_tokens:13,completion_tokens:4}], expected:null, samples:[7,null]},
    {frames:[{prompt_tokens:12},{prompt_tokens_details:{cached_tokens:0}}], expected:0, samples:[0]},
    {frames:[initial,{prompt_tokens_details:{cached_tokens:13}}], expected:null, samples:[7,null]},
    {frames:[{prompt_tokens:12,prompt_tokens_details:{cache_write_tokens:8}}], expected:null, samples:[]},
    {frames:[{prompt_tokens_details:{cached_tokens:4}}], expected:null, samples:[]},
    {frames:[{prompt_tokens:12,prompt_tokens_details:{cached_tokens:1.5}}], expected:null, samples:[]},
    {frames:[{prompt_tokens:12,prompt_tokens_details:{cached_tokens:Number.MAX_SAFE_INTEGER+1}}], expected:null, samples:[]},
  ];
  for (const {frames,expected,samples} of cases) {
    const events = frames.map(usage=>"data: "+JSON.stringify({usage})+"\n").join("");
    const stub = t.mock.method(globalThis,"fetch",async()=>new Response(events+"data: [DONE]\n"));
    const observed: CandidateUsage[] = [];
    const result = await invoke(hosted,[...prompt],{...options(),onCandidateUsage:reading=>observed.push(reading)});
    assert.equal(result.telemetry.cached_input_tokens,expected);
    assert.deepEqual(observed.flatMap(reading=>reading.cachedInputTokens===undefined ? [] : [reading.cachedInputTokens]),samples);
    assert.equal(stub.mock.callCount(),1);
    stub.mock.restore();
  }
});

test("Ollama final receipt retains documented cache reads and distinguishes an older server's omitted counter",async t=>{
  for (const cached of [undefined,0,5,7]) {
    const event = {done:true, message:{content:"ready"}, eval_count:2, prompt_eval_count:6, prompt_eval_cached_count:cached};
    const stub = t.mock.method(globalThis,"fetch",async()=>Response.json(event));
    const observed:CandidateUsage[]=[];
    const result = await invoke(ollama,[...prompt],{...options(),onCandidateUsage:event=>observed.push(event)});
    const expected = cached!==undefined && cached<=6 ? cached : null;
    assert.equal(result.telemetry.input_tokens,6);
    assert.equal(result.telemetry.cached_input_tokens,expected);
    assert.deepEqual(observed.flatMap(reading=>reading.cachedInputTokens===undefined ? [] : [reading.cachedInputTokens]),expected===null ? [] : [expected]);
    assert.equal(stub.mock.callCount(),1);
    stub.mock.restore();
  }
});

test("a saved endpoint must still match the registered model and row identity",t=>{
  const b=new Bench(":memory:",{discover:async()=>[],invoke},withoutPower);
  t.after(()=>b.db.close());
  const id=b.endpoints.save({model:"fixture-model",baseUrl:"https://fixture.example.invalid/v1",section:"Hosted",key:"synthetic"});
  const original=present(b.endpoints.list()[0]);
  const update=b.db.prepare("UPDATE model_endpoints SET definition=? WHERE id=?");
  for(const delta of [{model:"renamed-fixture"},{id:"unrelated"}]){
    update.run(JSON.stringify({...original,...delta}),id);
    assert.throws(()=>b.endpoints.list(),/no longer matches its registered model and address/);
  }
  update.run(JSON.stringify(original),id);
  assert.equal(b.endpoints.list()[0].needsKey,false);
});

test("OpenRouter caching is explicit, case-scoped, and revocable on the original endpoint",async t=>{
  const b=new Bench(":memory:",{discover:async()=>[],invoke},withoutPower);
  t.after(()=>b.db.close());
  const draft={section:"Hosted",model:"anthropic/claude-sonnet-4.6",baseUrl:"https://openrouter.ai/api/v1",key:""};
  const id=b.endpoints.save(draft);
  const dataset=present(b.list().datasets.find(item=>item.pack==="earnings"));
  const received:Record<string,unknown>[]=[];
  const transport=t.mock.method(globalThis,"fetch",async (url:unknown,init:RequestInit)=>{
    assert.equal(url,draft.baseUrl+"/chat/completions");
    assert.equal(init.redirect,"error");
    assert.ok(typeof init.body==="string");
    const request:unknown=JSON.parse(init.body);
    assert.ok(isRecord(request));
    assert.equal(request.model,draft.model);
    assert.equal(request.cache_control,undefined);
    received.push(request);
    return new Response('data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\ndata: [DONE]\n');
  });
  async function run(datasetId:string, exact=false) {
    received.length=0;
    const runId=b.start({mode:"dataset",datasetId,candidateIds:[id],...(exact && {datasetScorer:"exact-reference"})});
    await present(b.active).done;
    const result=b.detail(runId);
    assert.equal(received.length,result.manifest.caseIds.length);
    return result;
  }
  const cold = await run(dataset.id);
  assert.ok(received.length>1);
  assert.deepEqual(received[0].messages,cold.results[0].dispatchedMessages);
  assert.equal(b.endpoints.save({...draft,cacheScenarioInstructions:true}),id);
  assert.equal(new Endpoints(b.db).list()[0].cacheScenarioInstructions,true);
  assert.equal(b.endpoints.save(draft),id); // An older client updating a key preserves the choice.
  const cached=await run(dataset.id);
  for(const [i,request] of received.entries()){
    const record=cached.results.find(row=>row.caseId===cached.manifest.caseIds[i]);
    const turns=present(record?.dispatchedMessages);
    assert.equal(turns[0].content,cached.manifest.effectiveSystem);
    assert.deepEqual(request.messages,[{role:"system",content:[{type:"text",text:turns[0].content,
      cache_control:{type:"ephemeral"}}]}, ...turns.slice(1)]);
  }
  const caseMessages=[{role:"system",content:"Private instructions specific to this case"},{role:"user",content:"read code"}];
  const reference=b.import("reference","Synthetic reference",JSON.stringify({case_id:"q",dataset_version:"1",split:"development",
    messages:caseMessages,reference:"{}"}));
  await run(reference,true);
  assert.deepEqual(received[0].messages,caseMessages);
  assert.equal(b.endpoints.save({...draft,cacheScenarioInstructions:false}),id);
  const updated=await run(dataset.id);
  assert.deepEqual(received[0].messages,updated.results[0].dispatchedMessages);
  const requests=transport.mock.callCount();
  for(const override of [{endpoint:"https://openrouter.ai.example.invalid/api/v1"},{endpoint:"https://openrouter.ai/api/v2"},
    {model:"openai/gpt-4.1"},{model:"anthropic/claude-sonnet-4.6:free"}]){
    const candidate={...present(b.endpoints.list()[0]),cacheScenarioInstructions:true,...override};
    assert.ok(isCandidate(candidate), "Historical candidate metadata remains readable");
    assert.throws(()=>b.endpoints.save({...draft,model:candidate.model,baseUrl:candidate.endpoint,cacheScenarioInstructions:true}),/requires a supported/);
    await assert.rejects(invoke(candidate,[...prompt],options()),ProviderPreflightError);
  }
  assert.equal(transport.mock.callCount(),requests);
});

test("Ollama retains the final text and usage and releases a still-open response",async t=>{
  const held=heldResponse(['{"message":{"content":"read"},"done":false}\n',
    '{"message":{"content":"y"},"done":true,"done_reason":"stop","eval_count":2,"prompt_eval_count":6}\n']);
  t.after(held.dispose);
  t.mock.method(globalThis,"fetch",async()=>held.response);
  const result=await invoke(ollama,[...prompt],options());
  assert.equal(result.output,"ready");
  assert.equal(result.telemetry.output_tokens,2);
  assert.equal(held.canceled(),1);
});

test("hosted rejections cancel error bodies and distinguish definitive from uncertain status",async t=>{
  for (const status of [401,429,408,503]) {
    const held=heldResponse([marker],status);
    t.after(held.dispose);
    const stub=t.mock.method(globalThis,"fetch",async()=>held.response);
    await assert.rejects(invoke(hosted,[...prompt],options()),(error:unknown)=>{
      assert.ok(error instanceof Error);
      assert.equal(error.message,"Model endpoint returned HTTP "+status);
      assert.equal(error instanceof ProviderRejectedError,status===401 || status===429);
      return true;
    });
    assert.equal(held.canceled(),1);
    stub.mock.restore();
  }
});

test("an explicit model submission limit survives an offline reopen without exposing provider text",async t=>{
  const {directory,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-rate-limit-");
  const file=join(directory,"cases.sqlite");
  const adapters={discover:async()=>[],invoke};
  let bench=new Bench(file,adapters,withoutPower);
  closeAfterTest(()=>bench.db.close());
  const candidate=bench.endpoints.save({section:"Hosted",model:"test-model",baseUrl:"https://fixture.invalid/v1",key:""});
  const datasetId=bench.importRows("reference","Capacity check",[{case_id:"C",prompt:"Status?",reference:"ready",split:"development",dataset_version:"1"}]);
  const wire=t.mock.method(globalThis,"fetch",async(url:unknown,init:RequestInit)=>{
    assert.equal(url,"https://fixture.invalid/v1/chat/completions");assert.equal(init.method,"POST");
    return new Response(marker,{status:429,headers:{"Retry-After":"3","X-Private-Header":marker}});
  });
  const id=bench.start({mode:"dataset",datasetId,candidateIds:[candidate],datasetScorer:"exact-reference"});
  await present(bench.active).done;
  bench.db.close();
  bench=new Bench(file,adapters,withoutPower);
  const [result]=bench.detail(id).results;
  assert.deepEqual(result.rateLimit,{operation:"model_submission",status:429,count:1,readRetries:0,retryAfterMs:3000});
  assert.equal(result.output,null);assert.equal(result.dispatchState,undefined);assert.equal(wire.mock.callCount(),1);
  assert.doesNotMatch(JSON.stringify(result),new RegExp(marker));
});

test("Retry-After reports only a valid HTTP field without synthesizing a delay",()=>{
  for(const value of [undefined,"unrelated private value","2.5","-1","9999999999999999999999"]){
    assert.equal(reportedRetryAfterMs(new Headers(value===undefined?{}:{"retry-after":value})),undefined);
  }
  assert.equal(reportedRetryAfterMs(new Headers({"retry-after":"0"})),0);
  assert.equal(reportedRetryAfterMs(new Headers({"retry-after":"Sun, 06 Nov 1994 08:49:37 GMT"})),0);
});

test("stream error frames and malformed JSON release readers and keep provider diagnostics private",async t=>{
  for (const frame of [JSON.stringify({error:{message:marker}}),marker]) {
    const held=heldResponse(["data: "+frame+"\n"]);
    t.after(held.dispose);
    const stub=t.mock.method(globalThis,"fetch",async()=>held.response);
    await assert.rejects(invoke(hosted,[...prompt],options()),(error:unknown)=>{
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message,new RegExp(marker));
      assert.equal(error instanceof ProviderRejectedError,false);
      return true;
    });
    assert.equal(held.canceled(),1);
    stub.mock.restore();
  }
});

test("hosted planning bounds successful envelopes and releases rejected response bodies",async t=>{
  for (const held of [heldResponse([new Uint8Array(256_001)]),heldResponse([marker],403)]) {
    t.after(held.dispose);
    const route=await PlanningRoute.start({discover:async()=>[],invoke:async()=>assert.fail("Unexpected local model")},
      {openaiFallback:()=>({model:"synthetic",apiKey:"test-only"}),fetch:async()=>held.response},
      AbortSignal.timeout(2_000),()=>{});
    await assert.rejects(route.ask("Synthetic objective","Return JSON",{}, {type:"object"},64,v=>v),/could not finish/);
    assert.equal(route.attempts.length,1);
    assert.doesNotMatch(JSON.stringify(route.attempts),new RegExp(marker));
    assert.equal(held.canceled(),1);
  }
});

test("Opik requires HTTPS off loopback for both API and dashboard URLs",()=>{
  for (const url of ["https://opik.example.invalid/api","http://localhost:5173/api","http://127.0.0.1/api","http://[::1]/api"])
    assert.equal(configuration({DASH_OPIK_API_URL:url}).configured,true,url);
  for (const url of ["http://opik.example.invalid/api","http://localhost.example.invalid/api","http://10.0.0.2/api"]) {
    assert.equal(configuration({DASH_OPIK_API_URL:url,OPIK_API_KEY:"test-only"}).configured,false,url);
    assert.equal(configuration({DASH_OPIK_API_URL:"https://opik.example.invalid/api",DASH_OPIK_UI_URL:url}).configured,false,url);
  }
});

test("a recorded hosted-provider error stays private in exported results and scored report reasons",async t=>{
  const b=new Bench(":memory:",{discover:async()=>[],invoke:async()=>reply("ready")},withoutPower);
  t.after(()=>b.db.close());
  const candidate=b.endpoints.save({section:"Hosted",model:"example",baseUrl:hosted.endpoint,key:"test-only"});
  const datasetId=b.import("reference","Synthetic status",JSON.stringify({case_id:"qa",dataset_version:"1",split:"development",prompt:"Return ready.",reference:"ready"}));
  const id=b.start({mode:"dataset",datasetId,candidateIds:[candidate],datasetScorer:"exact-reference"});
  await present(b.active).done;
  b.db.prepare("UPDATE results SET record=json_set(record,'$.error',?,'$.score',NULL) WHERE run=?").run(marker,id);
  assert.equal(b.detail(id).results[0].error,marker,"Existing local records remain intact");
  const exported=b.exportRun(id);
  assert.doesNotMatch(JSON.stringify(exported),new RegExp(marker));
  assert.equal(exported.results[0].output,"ready");
  assert.equal(exported.cases[0].reference,"ready");
});

test("an uncertain planning dispatch never repeats locally or switches to a hosted model",async()=>{
  const candidate:LocalCandidate={...ollama,model:"lfm3-1.7b",loaded:true};
  for (const failure of [new Error(marker),new DOMException(marker,"TimeoutError")]) {
    let posts=0;
    const route=await PlanningRoute.start({discover:async()=>[inventory([candidate])],
      invoke:async()=>{ posts++; throw failure; }},{openaiFallback:()=>assert.fail("Unknown dispatch must stop before checking the hosted route")},
      new AbortController().signal,()=>{});
    await assert.rejects(route.ask("Financial expert","Return JSON",{}, {},64,v=>v),(error:unknown)=>{
      assert.ok(error instanceof Error);
      assert.match(error.message,/Completion was unconfirmed/);
      if(failure.name==="TimeoutError") assert.match(error.message,/timed out/);
      assert.doesNotMatch(error.message,new RegExp(marker));
      return true;
    });
    assert.equal(posts,1);
    assert.equal(route.attempts.length,1);
    assert.equal(route.attempts[0].status,"failed");
  }
});

test("a known local preflight failure or rejection can use the explicitly configured fallback once",async()=>{
  const candidate:LocalCandidate={...ollama,model:"lfm3-1.7b",loaded:true};
  for(const error of [new ProviderPreflightError("The model is unloaded."),new ProviderRejectedError("Ollama returned HTTP 429.")]){
    let local=0,hosted=0;
    const route=await PlanningRoute.start({discover:async()=>[inventory([candidate])],
      invoke:async()=>{local++;throw error;}},{openaiFallback:()=>({apiKey:"synthetic",model:"example"}),
      fetch:async()=>{hosted++;return Response.json({choices:[{message:{content:'{"ready": true}'},finish_reason:"stop"}]});}},
      new AbortController().signal,()=>{});
    assert.equal(await route.ask("grader design","Return JSON",{}, {},64,v=>v.ready),true);
    assert.equal(local,1);assert.equal(hosted,1);
    assert.equal(route.attempts[1].fallbackReason,error.message);
  }
});

test("an overall planning time limit reports timeout even when the shared signal aborts",async()=>{
  const candidate:LocalCandidate={...ollama,model:"lfm3-1.7b",loaded:true};
  const controller=new AbortController();
  const route=await PlanningRoute.start({discover:async()=>[inventory([candidate])],invoke:async()=>{
    controller.abort(new DOMException(marker,"TimeoutError"));controller.signal.throwIfAborted();
    return reply("");
  }},{openaiFallback:()=>assert.fail("Time limit must stop fallback")},controller.signal,()=>{});
  await assert.rejects(route.ask("Metric audit","Return JSON",{}, {},64,v=>v),/Metric audit timed out/);
  assert.equal(route.attempts[0].status,"failed");
  assert.match(route.attempts[0].reason??"",/timed out/);
});

test("connection and interrupted-body errors retain the dispatch count and keep private diagnostics out of history",async t=>{
  for (const started of [false,true]) {
    const stub=t.mock.method(globalThis,"fetch",async()=>{
      if(!started) throw Error(marker);
      return new Response(new ReadableStream<Uint8Array>({start(controller){controller.error(Error(marker));}}));
    });
    await assert.rejects(invoke(hosted,[...prompt],options()),(error:unknown)=>{
      assert.ok(error instanceof Error);
      assert.match(error.message,started?/disconnected/:/connection failed/);
      assert.doesNotMatch(error.message,new RegExp(marker));
      assert.equal(error instanceof ProviderRejectedError,false);
      return true;
    });
    assert.equal(stub.mock.callCount(),1);
    stub.mock.restore();
  }
});

test("each planning attempt keeps its sampled host energy without retrying for sensor failures",async()=>{
  const model:LocalCandidate={...ollama,model:"lfm3-1.7b",loaded:true};
  let starts=0,finishes=0,calls=0;
  const powerSampler:typeof withoutPower=async(_read,_interval,mode)=>{
    assert.equal(mode,"passive");
    const attempt=++starts;
    return async()=>{
      finishes++;
      if(attempt===2)throw Error("Synthetic sensor timeout");
      return {source:"Synthetic",scope:"Whole device",interval_ms:1000,samples:[{ms:100,watts:10},{ms:1100,watts:10}],
        sampled_seconds:1,estimated_energy_j:10,average_w:10,peak_w:10};
    };
  };
  const route=await PlanningRoute.start({discover:async()=>[inventory([model])],invoke:async()=>{
    calls++;return reply(calls===1?"bad JSON":'{"ok":true}',{input_tokens:4,output_tokens:2},"stop");
  }},{powerSampler},new AbortController().signal,()=>{});
  assert.deepEqual(await route.ask("Synthetic stage","Return JSON",{}, {},64,v=>v),{ok:true});
  assert.equal(calls,2);assert.equal(starts,2);assert.equal(finishes,2);
  assert.deepEqual(route.attempts.map(a=>[a.status,a.energy?.estimated_energy_j,a.usage?.inputTokens]),[["failed",10,4],["succeeded",undefined,4]]);
  assert.ok(!("samples" in present(route.attempts[0].energy)));
});

test("a short planning call cancels its outstanding sensor read without padding the interval",async()=>{
  const {startPower}=await import("../lib/power.cjs");
  let stopped=0;
  const finish=await startPower(signal=>new Promise(resolve=>{
    assert.ok(signal);
    signal.addEventListener("abort",()=>{stopped++;resolve({watts:4});},{once:true});
  }),1000,"passive");
  const energy=await finish();
  assert.equal(stopped,1);assert.equal(energy.sampled_seconds,0);assert.equal(energy.estimated_energy_j,null);
  assert.deepEqual(energy.samples,[]);
});

test("passive sampling integrates consecutive observations and omits gaps",async t=>{
  const {startPower}=await import("../lib/power.cjs");
  let clock=0;
  t.mock.method(performance,"now",()=>clock);
  t.mock.timers.enable({apis:["setInterval"]});
  const samples=[6,10,null,18,22,30];
  const finish=await startPower(async()=>({watts:samples.shift() ?? null}),1000,"passive");
  const drain=()=>new Promise<void>(resolve=>setImmediate(resolve));
  await drain();
  for(const time of [1000,2000,3000,4000,8500]){
    clock=time;t.mock.timers.tick(1000);await drain();
  }
  const power=await finish();
  assert.equal(power.sampled_seconds,2);
  assert.equal(power.estimated_energy_j,28);
  t.mock.timers.tick(2000);await drain();
  assert.equal(power.samples.length,6);
});

test("optional stored energy never turns missing or boolean values into measured joules",async t=>{
  const b=new Bench(":memory:",{discover:async()=>[],invoke:async()=>reply("ready")},withoutPower);
  t.after(()=>b.db.close());
  const id=b.endpoints.save({section:"Hosted",model:"example",baseUrl:hosted.endpoint,key:"test-only"});
  const ds=b.import("reference","Synthetic status",JSON.stringify({case_id:"qa",dataset_version:"1",split:"development",prompt:"Return ready.",reference:"ready"}));
  const run=b.start({mode:"dataset",datasetId:ds,candidateIds:[id],datasetScorer:"exact-reference"});
  await present(b.active).done;
  const update=b.db.prepare("UPDATE results SET record=json_set(record,'$.telemetry.device_power',json(?)) WHERE run=?");
  const base={scope:"Whole device",source:null,samples:1,average_w:10,estimated_energy_j:12,sampled_seconds:1};
  for(const power of [base,{...base,estimated_energy_j:true},{...base,sampled_seconds:true},{...base,estimated_energy_j:undefined}]){
    update.run(JSON.stringify(power),run);
    const summary=runPerformance(b.db,run).candidates[0];
    assert.equal(summary.energyCount,power===base?1:0);
    assert.equal(summary.energy,power===base?12:null);
    assert.equal(b.detail(run).results[0].output,"ready");
  }
});

test("private trace omits credential fragments crossing chunks and the display limit",()=>{
  for(const padding of ["","n".repeat(8188)+" "]){
    const captured:string[]=[];
    const receipt=lmStudioReasoning((_turn,text)=>{captured.push(text);});
    assert.ok(receipt);
    receipt.append(padding+"Authoriz");
    receipt.append("ation: Bear");
    receipt.append("er synthetic-session-secret");
    receipt.publish();
    assert.deepEqual(captured,[]);
  }
});

test("long property whitespace remains ordinary text until an assignment is observed",()=>{
  const text="access_token"+" ".repeat(200000);
  assert.equal(unsafeReasoningText(text+"is the field label"),false);
  assert.equal(unsafeReasoningText(text+'" : "synthetic"'),true);
});
