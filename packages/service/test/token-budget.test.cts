import type {CandidateUsage} from "../contracts/index.cjs";
import { test, type TestContext } from "node:test";
import assert = require("node:assert/strict");
import { LMStudioClient, type LLMRespondOpts, type LLMPredictionStats } from "@lmstudio/sdk";
import { Bench } from "../lib/bench.cjs";
import { inventory, present, withoutPower } from "./runtime-fixtures.cjs";
import { createTokenBudget, invokeJudge } from "../lib/token-budget.cjs";
import { isRecord, type ChatTurn, type LocalCandidate } from "../lib/runtime-types.cjs";

const candidate: LocalCandidate = { id:"lmstudio/station-qa", kind:"model", provider:"lmstudio", model:"station-qa", reasoningOff:true };
const messages: ChatTurn[] = [
  { role:"system", content:"Identify the work order." },
  { role:"user", content:"Case WO-402 at station B7" },
];
const schema = { type: "object", properties: { workOrder: { type: "string" } } };
const signal = new AbortController().signal;
type ResponseCall = { method:"respond"; chat:ChatTurn[]; options:LLMRespondOpts };
type Call = { method:"count"; text:string } | ResponseCall;
interface SimulatedResponse {
  stats: LLMPredictionStats;
  nonReasoningContent: string;
  reasoningContent?: string;
  modelInfo?:{identifier:string};
  roundIndex?:number;
}
interface SimulatedRuntime {
  template: (this: unknown, chat: ChatTurn[]) => string|Promise<string>;
  count: (text:string) => number;
  context: number;
  respond: (chat:ChatTurn[], opts:LLMRespondOpts) => SimulatedResponse;
}

// Use a genuine SDK handle and namespace. Mock only the methods that would
// contact LM Studio, including the namespace lookup used by the judge path.
function sdkFixture(t: TestContext, identifier: string, simulated: SimulatedRuntime) {
  const client = new LMStudioClient({ baseUrl:"ws://127.0.0.1:1234" });
  t.after(() => client[Symbol.asyncDispose]());
  const model = Object.assign(client.llm.createDynamicHandle(identifier), { identifier });
  t.mock.method(model, "applyPromptTemplate", async function(this: unknown, chat: ChatTurn[]) {
    return simulated.template.call(this, chat);
  });
  t.mock.method(model, "countTokens", async (text:string) => simulated.count(text));
  t.mock.method(model, "getContextLength", async () => simulated.context);
  t.mock.method(model, "respond", async (chat:ChatTurn[], opts:LLMRespondOpts) => simulated.respond(chat,opts));
  t.mock.method(client.llm, "model", async (key:string) => { assert.equal(key,identifier); return model; });
  return { model, llm:client.llm };
}
function responseCall(calls: Call[], index: number): ResponseCall {
  const call = calls[index];
  assert.ok(call?.method === "respond");
  return call;
}
function responseSchema(opts: LLMRespondOpts): Record<string, unknown> {
  const structured: unknown = opts.structured;
  assert.ok(isRecord(structured) && isRecord(structured.jsonSchema));
  return structured.jsonSchema;
}
function fixture(t: TestContext, progress = {cachedTokenCount:0,totalPromptTokenCount:40,processedPromptTokenCount:20,unprocessedPromptTokenCount:20}) {
  const calls: Call[] = [];
  const { model } = sdkFixture(t, candidate.model, {
    template(chat) { return chat.map(m => `<${m.role}>${m.content}</${m.role}>`).join("") + "<assistant>"; },
    count(text) { calls.push({method:"count", text}); return 41; },
    context: 1024,
    respond(chat, options) {
      calls.push({method:"respond", chat, options});
      options.onPromptProcessingProgress?.(0.5, progress);
      assert.ok(options.onPredictionFragment);
      options.onPredictionFragment({content:"hidden",tokensCount:1,containsDrafted:false,isStructural:false,reasoningType:"reasoning"});
      options.onPredictionFragment({content:"WO-402",tokensCount:3,containsDrafted:false,isStructural:false,reasoningType:"none"});
      return {stats:{promptTokensCount:41,predictedTokensCount:4,stopReason:"maxPredictedTokensReached"},nonReasoningContent:"WO-402"};
    },
  });
  return { ...createTokenBudget(async () => [model]), calls };
}

test("budgeted LM Studio attaches only its selected instance's final SDK reasoning channel to the direct candidate turn",async t=>{
  const text="Fixture SDK channel.",captures:string[]=[],visible:string[]=[],modelInfo={identifier:candidate.model};
  let round=0,seconds:number|undefined=.0235;
  const {model}=sdkFixture(t,candidate.model,{template:JSON.stringify,count:()=>12,context:128,
    respond(_chat,opts){
      opts.onPredictionFragment?.({content:"intermediate private fragment",tokensCount:2,containsDrafted:false,isStructural:false,reasoningType:"reasoning"});
      return {stats:{promptTokensCount:12,predictedTokensCount:6,stopReason:"eosFound",timeToFirstTokenSec:seconds},modelInfo,roundIndex:round,nonReasoningContent:"HOLD",reasoningContent:text};
    }});
  const adapter=createTokenBudget(async()=>[model]),inputBudget=present(await adapter.checkInputBudget({candidate,messages,cap:40}));
  const run=()=>adapter.invokeBudgeted(candidate,messages,{inputBudget,maxTokens:20,signal,
    onText:value=>visible.push(value),onProviderReasoning:(turn,value,truncated)=>{
      assert.equal(turn,1);assert.equal(truncated,false);captures.push(value);
    }});
  const result=await run();
  assert.equal(result.output,"HOLD");assert.deepEqual(visible,[]);assert.deepEqual(captures,[text]);
  assert.equal(JSON.stringify(result).includes(text),false);
  assert.equal(result.telemetry.provider_first_token_ms,23.5);
  assert.equal(result.telemetry.first_token_ms,null,"private reasoning cannot establish time to first visible output");
  modelInfo.identifier="different-instance";assert.equal((await run()).telemetry.provider_first_token_ms,null);
  modelInfo.identifier=candidate.model;round=1;assert.equal((await run()).telemetry.provider_first_token_ms,null);
  assert.deepEqual(captures,[text]);
  round=0;
  for(const value of [-1,NaN,Infinity,1e308,undefined]){
    seconds=value;assert.equal((await run()).telemetry.provider_first_token_ms,null);
  }
});

test("native planning only attaches an independently identified SDK reasoning channel for its own model",async t=>{
  const emitted="Planner source fixture.",seen:string[]=[];
  let identity=candidate.model;
  const {model}=sdkFixture(t,candidate.model,{template:JSON.stringify,count:()=>12,context:128,respond:()=>({
    stats:{promptTokensCount:12,predictedTokensCount:3,stopReason:"eosFound"},modelInfo:{identifier:identity},roundIndex:0,
    nonReasoningContent:'{"ok":true}',reasoningContent:emitted
  })});
  const adapters=createTokenBudget(async()=>[model]);
  const predict=()=>adapters.invokePlanner(candidate,messages,{signal,maxTokens:10,structured:{type:"object"},onProviderReasoning:(_turn,text)=>{seen.push(text);}});
  const result=await predict();
  assert.deepEqual(seen,[emitted]);assert.doesNotMatch(JSON.stringify(result),/Planner source fixture/);
  identity="another-model";await predict();
  assert.deepEqual(seen,[emitted]);
});

test("uses the loaded tokenizer on complete rendered case and instructions, and blocks over the cap before inference", async t => {
  const f = fixture(t);
  await assert.rejects(f.checkInputBudget({ candidate, messages, cap: 40 }), /needs 41 input tokens.*cap is 40/);
  assert.deepEqual(f.calls, [{ method: "count", text: "<system>Identify the work order.</system><user>Case WO-402 at station B7</user><assistant>" }]);
});

test("dispatches the original messages once through the checked model with the exact output cap", async t => {
  const f = fixture(t), seen: string[] = [], usage:CandidateUsage[] = [];
  const inputBudget = await f.checkInputBudget({ candidate, messages, cap: 41 });
  assert.ok(inputBudget);
  const result = await f.invokeBudgeted(candidate, messages, { signal, inputBudget, maxTokens: 4, structured: schema, onText: s => seen.push(s), onCandidateUsage: sample=>usage.push(sample) });
  assert.deepEqual(Object.keys(inputBudget).sort(), ["source", "tokens"]);
  assert.equal(responseCall(f.calls,1).chat, messages);
  assert.equal(responseCall(f.calls,1).options.maxTokens, 4);
  assert.deepEqual(responseSchema(responseCall(f.calls,1).options), schema);
  assert.deepEqual(seen, ["WO-402"]);
  assert.deepEqual(usage.filter(x=>x.firstTokenMs===undefined),[{inputTokens:40,cachedInputTokens:0},{approximateOutputTokens:1},{approximateOutputTokens:4},{inputTokens:41,cachedInputTokens:null}]);
  assert.ok(usage.some(x=>x.firstTokenMs!=null && x.firstTokenMs>=0));
  assert.equal(result.telemetry.input_tokens, inputBudget.tokens);
  assert.equal(result.telemetry.cached_input_tokens, null);
  assert.equal(result.telemetry.output_tokens, 4);
  assert.equal(result.telemetry.start_evidence,"loaded-instance");
  assert.ok((result.telemetry.template_check_ms ?? -1)>=0);
  assert.equal(result.output, "WO-402");
  assert.equal(result.finishReason, "length");
});

test("checked LM Studio candidates pass sampler overrides by native SDK option name", async t => {
  const f=fixture(t);
  for(const sampling of [{temperature:0.35,topP:0.82,topK:17},{}]){
    const budget=present(await f.checkInputBudget({candidate,messages,cap:41}));
    await f.invokeBudgeted(candidate,messages,{signal,inputBudget:budget,maxTokens:4,sampling});
  }
  const [custom,defaults]=f.calls.filter((call):call is ResponseCall=>call.method==="respond").map(call=>call.options);
  assert.deepEqual([custom.temperature,custom.topPSampling,custom.topKSampling,custom.maxTokens],[.35,.82,17,4]);
  assert.equal(defaults.temperature,0);
  assert.ok(!Object.hasOwn(defaults,"topKSampling") && !Object.hasOwn(defaults,"topPSampling"));
});

test("SDK cache observations distinguish reuse, measured zero, and older percentage-only servers", async t => {
  for (const [total, cache, expected] of [[41, 33, 33], [41, 0, 0], [0, 0, null], [41, 42, null]] as const) {
    const f = fixture(t, {cachedTokenCount:cache, totalPromptTokenCount:total,
      processedPromptTokenCount:0, unprocessedPromptTokenCount:Math.max(0, total - cache)});
    const observed:CandidateUsage[] = [];
    const checked = await f.checkInputBudget({candidate, messages, cap:41});
    assert.ok(checked);
    const result = await f.invokeBudgeted(candidate, messages, {signal, inputBudget:checked, maxTokens:4,
      onCandidateUsage:event=>observed.push(event)});
    assert.equal(result.telemetry.input_tokens, 41);
    assert.equal(result.telemetry.cached_input_tokens, expected);
    assert.deepEqual(observed.flatMap(event=>event.cachedInputTokens == null ? [] : [event.cachedInputTokens]),
      expected === null ? [] : [expected]);
    assert.equal(f.calls.filter(call=>call.method==="respond").length, 1);
  }
});

test("an overflowing SDK fragment total clears the live estimate without changing the provider receipt", async t => {
  const {model}=sdkFixture(t,candidate.model,{
    template:()=> "rendered", count:()=>41, context:1024,
    respond(_chat,options) {
      for (const count of [2,Number.MAX_SAFE_INTEGER,1])
        options.onPredictionFragment?.({content:"private",tokensCount:count,containsDrafted:false,isStructural:false,reasoningType:"reasoning"});
      return {stats:{promptTokensCount:41,predictedTokensCount:3,stopReason:"eosFound"},nonReasoningContent:""};
    },
  });
  const adapter=createTokenBudget(async()=>[model]);
  const inputBudget=await adapter.checkInputBudget({candidate,messages,cap:64});
  assert.ok(inputBudget);
  const samples:unknown[]=[];
  const result=await adapter.invokeBudgeted(candidate,messages,{inputBudget,maxTokens:8,signal,onCandidateUsage:sample=>samples.push(sample)});
  assert.deepEqual(samples,[{approximateOutputTokens:2},{approximateOutputTokens:null}]);
  assert.equal(result.telemetry.output_tokens,3);
});

test("a receipt cannot be reused for another case or another candidate", async t => {
  const f = fixture(t);
  const inputBudget = await f.checkInputBudget({ candidate, messages, cap: 42 });
  assert.ok(inputBudget);
  await assert.rejects(f.invokeBudgeted(candidate, [messages[0], { role: "user", content: "Different case" }], { inputBudget, maxTokens:4, signal }), /changed/);
  await assert.rejects(f.invokeBudgeted({ ...candidate, model: "other" }, messages, { inputBudget, maxTokens:4, signal }), /does not match/);
  await assert.rejects(f.invokeBudgeted(candidate, messages, { inputBudget: { ...inputBudget }, maxTokens:4, signal }), /does not match/);
  assert.ok(f.calls.every(c => c.method !== "respond"));
});

test("unsupported tokenizer, unloaded instance and canceled preflight never generate", async () => {
  let loads = 0;
  const b = createTokenBudget(async () => { loads++; return []; });
  for (const provider of ["ollama", "compatible", "agent"]) {
    // Exercise the JavaScript runtime boundary, including an unknown provider.
    const attempt: unknown = Reflect.apply(b.checkInputBudget, undefined, [{ candidate:{...candidate,provider}, messages, cap:9 }]);
    assert.ok(attempt instanceof Promise);
    await assert.rejects(attempt, /remove the input cap/);
  }
  assert.equal(await b.checkInputBudget({ candidate, messages, cap: null }), null);
  await assert.rejects(b.checkInputBudget({ candidate, messages, cap: 0 }), /positive whole/);
  await assert.rejects(b.checkInputBudget({ candidate, messages, cap: 10, signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.equal(loads, 0);
  await assert.rejects(b.checkInputBudget({ candidate, messages, cap: 9 }), /Load station-qa/);
  assert.equal(loads, 1);
});


test("planning constrains generation on the loaded instance and forwards the stage cancellation signal", async t => {
  const f = fixture(t);
  const signal = new AbortController().signal;
  const observed:unknown[]=[];
  const r = await f.invokePlanner(candidate, messages, { maxTokens: 400, signal, structured: schema, onPlanningProgress:update=>observed.push(update) });
  assert.deepEqual(observed,[{phase:"processing-prompt",percent:50,inputTokens:40,cachedInputTokens:0},{phase:"generating",approximateOutputTokens:3}]);
  assert.equal(r.output, "WO-402");
  assert.equal(f.calls.length, 1);
  assert.equal(responseSchema(responseCall(f.calls,0).options), schema);
  assert.equal(responseCall(f.calls,0).options.signal, signal);
  assert.equal(responseCall(f.calls,0).options.reasoningBudget, 0);
  assert.equal(responseCall(f.calls,0).options.enableThinking, false);
  await assert.rejects(f.invokePlanner(candidate, messages, { maxTokens: 400, signal: AbortSignal.abort(), structured: schema }), { name: "AbortError" });
  assert.equal(f.calls.length, 1);
});

test("short visible replies use the same thinking-disabled template at preflight and dispatch", async t => {
  function layers(handle: unknown): unknown[] {
    assert.ok(isRecord(handle) && isRecord(handle.internalKVConfigStack) && Array.isArray(handle.internalKVConfigStack.layers));
    return handle.internalKVConfigStack.layers;
  }
  const {model:base} = sdkFixture(t, candidate.model, {
    template() {
      const disabled = layers(this).some(layer => isRecord(layer) && isRecord(layer.config) &&
        Array.isArray(layer.config.fields) && layer.config.fields.some((field:unknown) =>
          isRecord(field) && typeof field.key === "string" && field.key.endsWith("enableThinking") && field.value === false));
      return disabled ? "no-thinking-template" : "thinking-template";
    },
    count: text => text === "no-thinking-template" ? 12 : 15,
    context:1024,
    respond(_chat, options) {
      assert.equal(options.enableThinking,false);
      return {nonReasoningContent:"12 mm",reasoningContent:"",stats:{stopReason:"eosFound",promptTokensCount:12,predictedTokensCount:3}};
    },
  });
  const b = createTokenBudget(async () => [base]);
  const receipt = await b.checkInputBudget({ candidate, messages, cap: 12, measureContext: true, disableThinking: true });
  assert.ok(receipt);
  assert.equal(receipt.tokens, 12);
  const run = await b.invokeBudgeted(candidate,messages,{signal,inputBudget:receipt,maxTokens:384});
  assert.equal(run.output, "12 mm");
  assert.equal(run.telemetry.reasoning_control, "enableThinking=false");
  assert.equal(run.telemetry.reasoning_content_present, false);
  assert.deepEqual(layers(base), []);
  await assert.rejects(b.checkInputBudget({candidate,messages,cap:12,measureContext:true}), /needs 15 input tokens/);
});

test("Opik checklist and verdict use the measured one-turn chat template and fit the active judge context",async t=>{
  const calls: ResponseCall[] = [];
  const {llm} = sdkFixture(t, "qa", {
    template:chat=>JSON.stringify(chat), count:()=>31, context:128,
    respond(chat,opts){
      calls.push({method:"respond",chat,options:opts});
      const properties = responseSchema(opts).properties;
      assert.ok(isRecord(properties));
      return {nonReasoningContent:properties.steps?'{"steps":["Compare the measurement."]}':'{"score":10,"reason":"Within limits."}',
        stats:{promptTokensCount:31,predictedTokensCount:12,stopReason:"eosFound"}};
    },
  });
  const j: LocalCandidate={id:"lmstudio/qa",kind:"model",provider:"lmstudio",model:"qa",maxOutputTokens:100};
  const prompt: ChatTurn[]=[{role:"user",content:"Assess the lot."}],opts={maxTokens:1024,signal:AbortSignal.timeout(2000)};
  const checklist=await invokeJudge(j,prompt,opts,llm);
  assert.equal(checklist.output,"Compare the measurement.");
  assert.equal(calls[0].options.maxTokens,97);
  assert.equal(calls[0].chat.length,1);
  assert.match(calls[0].chat[0].content,/steps array/);
  assert.equal(prompt[0].content,"Assess the lot.");
  const schema={type:"object",properties:{score:{type:"integer"}}};
  const verdict=await invokeJudge(j,prompt,{...opts,structured:schema},llm);
  assert.deepEqual(calls[1].chat,prompt);
  assert.deepEqual(responseSchema(calls[1].options),schema);
  const score: unknown = JSON.parse(verdict.output);
  assert.ok(isRecord(score));
  assert.equal(score.score,10);
});

test("Quick scores confirmed SDK responses with one extra input token inside the verified budget",async t=>{
  const task="Read the supplied sample identifier S-42 and return it in the sample field.";
  const outputSchema={type:"object",properties:{sample:{type:"string"}},required:["sample"],additionalProperties:false};
  const predictions=[{preflight:394,generated:1182,sample:"S-42"},{preflight:215,generated:1693,sample:"S-24"}];
  const models=predictions.map((_,i):LocalCandidate=>({...candidate,id:"lmstudio/synthetic-"+i,model:"synthetic-"+i,loaded:true}));
  const calls:string[]=[];
  const handles=predictions.map(({preflight,generated,sample},i)=>sdkFixture(t,models[i].model,{
    template:chat=>JSON.stringify(chat),count:()=>preflight,context:131072,
    respond(_chat,opts){
      calls.push(models[i].id);
      assert.deepEqual(responseSchema(opts),outputSchema);
      return {nonReasoningContent:JSON.stringify({sample}),stats:{promptTokensCount:preflight+1,predictedTokensCount:generated,stopReason:"eosFound"}};
    },
  }));
  const budget=createTokenBudget(async()=>handles.map(h=>h.model));
  const bench=new Bench(":memory:",{discover:async()=>[inventory(models)],checkInputBudget:budget.checkInputBudget,
    invoke:(c,turns,opts)=>budget.invokeBudgeted(c,turns,{...opts,inputBudget:present(opts.inputBudget),maxTokens:present(opts.maxTokens)})},withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const spec={id:"synthetic",familyId:"synthetic",version:1,mode:"quick",title:"Identify sample",domain:"Manufacturing",
    objective:task,prompt:task,metrics:[],requirements:[],datasetId:null,input:{task,inputs:{}},outputSchema};
  bench.db.prepare("INSERT INTO outcome_prompts VALUES(?,?,?,?,?,?)").run(spec.id,spec.id,1,spec.id,"synthetic",JSON.stringify(spec));
  const grader=bench.graders.save({name:"Synthetic identifier",type:"contains",category:"Extraction",criteria:"S-42",threshold:1,industry:"Manufacturing"},models);
  const id=bench.start({mode:"quick",approvedPromptId:spec.id,candidateIds:models.map(m=>m.id),graderIds:[grader]});
  await present(bench.active).done;
  assert.deepEqual(calls.sort(),models.map(m=>m.id));
  for(const run of [bench.detail(id),bench.exportRun(id)]){
    assert.equal(run.status,"completed");
    for(const [i,m] of models.entries()){
      const row=present(run.results.find(r=>r.candidateId===m.id));
      assert.equal(row.error,null);
      assert.equal(row.inputBudget?.tokens,predictions[i].preflight);
      assert.equal(row.telemetry?.input_tokens,predictions[i].preflight+1);
      assert.equal(row.telemetry?.input_count_difference_within_budget,true);
      assert.equal(row.structuredOutputCheck?.valid,true);
      assert.equal(run.assessments.find(a=>a.candidate===m.id && a.graderId===grader)?.value,i===0 ? 1 : 0);
    }
  }
  await assert.rejects(invokeJudge(models[0],messages,{signal,maxTokens:1200,structured:outputSchema},handles[0].llm),/after verifying 394/);
  assert.equal(calls.length,3);
});

test("a completed SDK reply with different token usage retains evidence but earns no business score", async t => {
  let calls = 0;
  const loaded = { ...candidate, loaded:true };
  const {model, llm} = sdkFixture(t, loaded.model, {
    template: chat=>JSON.stringify(chat), count:()=>31, context:128,
    respond() {
      calls++;
      return {nonReasoningContent:"WO-402", stats:{promptTokensCount:33,predictedTokensCount:3,stopReason:"eosFound"}};
    },
  });
  const budget = createTokenBudget(async()=>[model]);
  const bench = new Bench(":memory:", {
    discover: async()=>[inventory([loaded])],
    checkInputBudget: budget.checkInputBudget,
    invoke: (c, turns, options)=>budget.invokeBudgeted(c, turns, {
      ...options, inputBudget:present(options.inputBudget), maxTokens:present(options.maxTokens),
    }),
  }, withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const datasetId=bench.import("reference","Receipt mismatch",JSON.stringify({
    case_id:"order",dataset_version:"1",split:"development",prompt:"Identify the order.",reference:"WO-402",
  }));
  const id=bench.start({mode:"dataset",datasetId,candidateIds:[loaded.id],datasetScorer:"exact-reference"});
  await present(bench.active).done;
  const run=bench.detail(id), result=run.results[0];
  assert.equal(calls,1);
  assert.equal(run.status,"failed");
  assert.equal(result.output,"WO-402");
  assert.equal(result.inputBudget?.tokens,31);
  assert.equal(result.telemetry?.input_tokens,33);
  assert.equal(result.telemetry?.output_tokens,3);
  assert.equal(result.finishReason,"stop");
  assert.equal(result.reportedFinishReason,"eosFound");
  assert.ok(result.trace.finished);
  assert.equal(result.dispatchState,undefined);
  assert.match(present(result.error),/reported 33 input tokens after verifying 31/);
  assert.equal(result.score,null);
  assert.equal(run.receivedAnswerCount,1);
  assert.equal(run.report?.verdict,"incomplete");
  assert.match(present(run.report).summary,/1 of 1 candidate cases returned a final answer. 0 had at least one answer-quality score/);
  const diagnosticIds = new Set(run.manifest.graders?.filter(g=>g.library?.automatic).map(g=>g.id));
  assert.ok(run.assessments.length>0);
  assert.ok(run.assessments.every(a=>diagnosticIds.has(a.graderId)));
  // The judge cannot use an unverifiable checklist or verdict.
  await assert.rejects(invokeJudge(loaded,messages,{signal,maxTokens:24,structured:schema},llm),/after verifying 31/);
  assert.equal(calls,2);
});

test("preflight, inference and malformed judge checklists keep private SDK messages out of diagnostics",async t=>{
  const secret="SYNTHETIC_PRIVATE_WORK_ORDER";
  const leak=()=>{throw Error("Jinja error: "+secret);};
  let failRendering=true, failPrediction=false, predictions=0;
  const {model,llm}=sdkFixture(t,candidate.model,{
    template:()=>failRendering ? leak() : "rendered",count:()=>7,context:2048,
    respond:()=>{
      predictions++;
      if(failPrediction) return leak();
      return {stats:{stopReason:"eosFound",promptTokensCount:7,predictedTokensCount:1},nonReasoningContent:secret};
    },
  });
  const budget=createTokenBudget(async()=>[model]);
  const safe=(pattern:RegExp)=>(error:unknown)=>{
    assert.ok(error instanceof Error);
    assert.match(error.message,pattern);
    assert.doesNotMatch(error.message,new RegExp(secret));
    return true;
  };
  await assert.rejects(budget.checkInputBudget({candidate,messages,cap:10,signal}),safe(/chat template/));
  failRendering=false;
  const receipt=present(await budget.checkInputBudget({candidate,messages,cap:10,signal}));
  failRendering=true;
  await assert.rejects(budget.invokeBudgeted(candidate,messages,{signal,inputBudget:receipt,maxTokens:8}),safe(/recheck/));
  assert.equal(predictions,0);
  failRendering=false;failPrediction=true;
  await assert.rejects(budget.invokePlanner(candidate,messages,{signal,structured:schema,maxTokens:8}),safe(/prediction failed/));
  failPrediction=false;
  await assert.rejects(invokeJudge({...candidate,loaded:true,reasoningOff:false},messages,{signal,maxTokens:24},llm),safe(/invalid evaluation checklist/));
  assert.equal(predictions,2);
});

test("canceling the second LM Studio template check records zero candidate dispatch in history, trace and export",async t=>{
  let enter:()=>void=()=>assert.fail("Missing template latch"),release:()=>void=()=>assert.fail("Missing release");
  const entered=new Promise<void>(resolve=>{enter=resolve;});
  const hold=new Promise<void>(resolve=>{release=resolve;});
  const loaded={...candidate,loaded:true};
  let templates=0,predictions=0;
  const {model}=sdkFixture(t,loaded.model,{
    async template(turns){
      if (++templates===2) {enter();await hold;}
      return JSON.stringify(turns);
    },
    count:()=>31,context:128,
    respond(){predictions++;return {nonReasoningContent:"unexpected",stats:{stopReason:"eosFound"}};},
  });
  const budget=createTokenBudget(async()=>[model]);
  const bench=new Bench(":memory:",{discover:async()=>[inventory([loaded])],
    checkInputBudget:budget.checkInputBudget,invoke:(c,turns,opts)=>budget.invokeBudgeted(c,turns,{
      ...opts,inputBudget:present(opts.inputBudget),maxTokens:present(opts.maxTokens),
    })},withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  const datasetId=bench.import("reference","Template cancellation",JSON.stringify({
    case_id:"order",dataset_version:"1",split:"development",prompt:"Identify this synthetic order.",reference:"WO-402",
  }));
  const id=bench.start({mode:"dataset",datasetId,candidateIds:[loaded.id],datasetScorer:"exact-reference"});
  const done=present(bench.active?.done);
  try {
    await entered;
    bench.stop(id);
    await done;
  } finally {release();}
  assert.equal(templates,2);
  assert.equal(predictions,0);
  for (const run of [bench.detail(id),bench.exportRun(id)]) {
    assert.equal(run.status,"canceled");
    assert.equal(run.results.length,1);
    const result=run.results[0];
    assert.equal(result.error,"Preparation canceled before candidate inference was sent.");
    assert.equal(result.dispatchState,undefined);
    assert.equal(result.dispatchedMessages,undefined);
    assert.equal(result.output,null);
    assert.equal(result.score,null);
    assert.equal(result.telemetry?.input_tokens,undefined);
    assert.equal(run.assessments.length,0);
    assert.ok(result.trace.steps.some(s=>s.action==="The runtime check ended before candidate inference was sent"));
    assert.ok(!result.trace.steps.some(s=>s.action.startsWith("Invoke ")));
  }
});
