import assert from "node:assert/strict";
import {mock} from "node:test";
import {z} from "zod";
import {Bench} from "../../packages/service/dist/lib/bench.cjs";
import type {AgentCandidate,AgentRunReceipt,LocalCandidate} from "../../packages/service/dist/lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "../../packages/service/dist/test/runtime-fixtures.cjs";

type Render=(source:string)=>Promise<unknown>;


async function timingGroups(js:Render,selector:string) {
  const raw=await js(`Array.from(document.querySelector(${JSON.stringify(selector)}).querySelectorAll("h5"),heading=>[
    heading.textContent,Object.fromEntries(Array.from(heading.nextElementSibling.querySelectorAll("dt"),term=>[
      term.textContent,term.nextElementSibling.textContent]))])`);
  return Object.fromEntries(z.array(z.tuple([z.string(),z.record(z.string(),z.string())])).parse(raw));
}

function expectDuration(value:string,ms:number) {
  const scale=ms<1000?1:1000;
  const expected=(ms/scale).toLocaleString(undefined,{maximumFractionDigits:scale===1?1:2})+(scale===1?" ms":" s");
  assert.equal(value,expected);
}

async function checkLiveCaseQueue(bench:Bench,js:Render,wait:(check:string)=>Promise<void>) {
  const model:LocalCandidate={kind:"model",provider:"lmstudio",id:"lmstudio/queue-probe",model:"Queue probe",loaded:true,parallelCapacity:1};
  const adapters={...bench.adapters};
  const rows=["first","second"].map(case_id=>JSON.stringify({case_id,dataset_version:"1",split:"development",prompt:case_id,reference:"HOLD"}));
  const submitted:string[]=[];
  let releaseCheck=()=>{},releaseAnswer=()=>{},firstSubmitted=()=>{};
  const firstCall=new Promise<void>(resolve=>{firstSubmitted=resolve;});
  const checking=new Promise<void>(resolve=>{releaseCheck=resolve;});
  const answering=new Promise<void>(resolve=>{releaseAnswer=resolve;});
  let runDone:Promise<void>|undefined;
  try {
    bench.adapters.discover=async()=>[inventory([model])];
    bench.adapters.checkInputBudget=async()=>{await checking;return {tokens:3,contextTokens:16384,source:"fixture tokenizer"};};
    bench.adapters.invoke=async(_candidate,messages)=>{
      const prompt=present(messages.at(-1)).content;
      submitted.push(prompt);
      if(prompt==="first"){firstSubmitted();await answering;}
      return reply("HOLD",{latency_ms:180,first_token_ms:40,input_tokens:3},"stop");
    };
    await bench.refresh();
    const datasetId=bench.import("reference","Queued receiving decisions",rows.join("\n"));
    const id=bench.start({mode:"dataset",datasetId,datasetScorer:"exact-reference",candidateIds:[model.id]});
    runDone=present(bench.active?.done);
    await js("location.hash="+JSON.stringify("run/"+id));
    const selected='[data-response-case="second"]';
    const stage=(text:string)=>"document.querySelector("+JSON.stringify(selected)+")?.innerText.includes("+JSON.stringify(text)+")";
    await wait("!!document.querySelector('[aria-label=\"Live case status\"] [data-case-step=\"1\"]')");
    await js("document.querySelector('[data-case-step=\"1\"]').click()");
    await wait(stage("Preparing evaluation"));
    assert.deepEqual(submitted,[]);
    releaseCheck();
    await wait(stage("Waiting for DASH case admission"));
    await Promise.race([firstCall,runDone.then(()=>{throw Error("Run ended before the first candidate request.");})]);
    assert.deepEqual(submitted,["first"]);
    releaseAnswer();
    await runDone;
    await wait("document.querySelector("+JSON.stringify(selected)+")?.getAttribute('aria-label')==='Responses and grader results'");
    const timing=selected+" .response-timing";
    await js("document.querySelector("+JSON.stringify(timing+" summary")+").click()");
    const groups=await timingGroups(js,timing);
    assert.equal(groups["Request observed by DASH"]["Request to first visible output"],"40 ms");
    assert.equal(groups["Model runtime · provider reported"]?.["Model TTFT"],undefined,"An observed fragment cannot supply an unreported model TTFT");
    assert.match(String(await js("document.querySelector("+JSON.stringify(timing)+").innerText")),/Model TTFT unreported/);
    const second=present(bench.detail(id).results.find(row=>row.caseId==="second"));
    const waited=present(second.dashQueue?.waitMs);
    assert.ok(waited>0);
    expectDuration(groups["DASH evaluation harness"]["Wait for DASH case admission"],waited);
    expectDuration(groups["Grader execution"]["Evaluate and record grades"],present(second.dashEvaluation?.gradingMs));
    assert.deepEqual(submitted,["first","second"]);
    assert.equal(second.score?.pass,true);
  } finally {
    releaseCheck();releaseAnswer();await runDone;
    Object.assign(bench.adapters,adapters);
    await bench.refresh();
  }
}

/** Offline real-window review with synthetic provider responses and the real per-trace store/IPC. */
export async function checkProviderReasoning(file:string,appBench:Bench,js:Render,wait:(check:string)=>Promise<void>) {
  const direct:LocalCandidate={kind:"model",id:"lmstudio/trace-test",provider:"lmstudio",model:"trace-test",loaded:true};
  const digest="4".repeat(64),endpoint="http://127.0.0.1:18644";
  const pi:AgentCandidate={kind:"agent",id:"pi/trace-test",model:"pi-trace",provider:"pi",toolEvents:true,keyRequired:false,
    revision:digest,endpoint:endpoint+"/p/"+digest+"/v1",flow:{available:true,current:true,id:"register",name:"Register reviewer",
      label:"First release",description:"Checks the register.",endpoint:endpoint+"/v1",digest}};
  const passage="Synthetic source <b>text</b>\nA second line & exact spacing.  ";
  const directText="Synthetic LM Studio passage\nKeep <img> literal.";
  let calls=0;
  const seed=new Bench(file,{discover:async()=>[inventory([direct])],
    invoke:async(_lane,_messages,options)=>{
      calls++;options.onProviderReasoning?.(1,directText);
      return reply("HOLD",{reasoning_content_present:true,latency_ms:650,first_token_ms:200,model_instance_id:direct.model,provider_ttft_scope:"single-prediction",provider_first_token_ms:37,load_ms:9},"stop");
    },
    invokeAgent:async(_lane,_task,options)=>{
      calls++;
      const call={tool:"lookup_packet",callId:"register-17"};
      const receipt:AgentRunReceipt={provider:"pi",status:"completed",sessionKey:options.sessionKey,servedRevision:digest,remoteRunId:"test-reasoning",
        traceCoverage:"complete",actions:[{...call,seq:1,phase:"started",turn:1,request:{packet_id:"RC-17"}},{...call,seq:2,phase:"completed",turn:1}],
        turns:[{turn:1,thinking:{observed:true},stopReason:"toolUse",requestedTools:[call]},{turn:2,thinking:{tokens:4},receivedToolResults:[{...call,error:false}]}]};
      options.onConfirmedAnswer?.("HOLD",receipt);
      options.onProviderReasoning?.(1,passage,true);
      return {...reply("HOLD",{latency_ms:720,first_token_ms:null},"completed"),agent:receipt};
    }},withoutPower);
  const catalog=mock.method(seed.agentEndpoints,"list",()=>[pi]);
  const runs:{id:string;trace:string}[]=[];
  try{
    await seed.refresh();
    const datasetId=seed.import("reference","Private source demonstration",JSON.stringify({case_id:"RC-17",dataset_version:"1",split:"development",
      prompt:"Can packet RC-17 be released?",reference:"HOLD"}),{industry:"Manufacturing",family:"Provider reasoning review",category:"Inspection"});
    for(const lane of [pi,direct]){
      const id=seed.start({mode:"dataset",datasetId,datasetScorer:"exact-reference",candidateIds:[lane.id],candidateScope:lane.kind==="agent"?"agents":"models"});
      await present(seed.active).done;
      const run=seed.detail(id);
      assert.equal(run.results[0].output,"HOLD",run.results[0].error ?? undefined);
      assert.ok(!JSON.stringify(run).includes("Synthetic source") && !JSON.stringify(run).includes("Synthetic LM Studio passage"));
      runs.push({id,trace:run.results[0].trace.id});
    }
  }finally{catalog.mock.restore();seed.db.close();}
  const [agent,model]=runs;
  const read=appBench.providerReasoning.read.bind(appBench.providerReasoning);
  // Electron awaits either an immediate IPC result or one held by this test.
  const boundary:{read:(...args:Parameters<typeof read>)=>ReturnType<typeof read>|Promise<ReturnType<typeof read>>}=appBench.providerReasoning;
  const monitor=mock.method(boundary,"read",read);
  const q=JSON.stringify;
  const click=(s:string)=>js("document.querySelector("+q(s)+").click()");
  const visit=(route:string)=>js("location.hash="+q(route));
  const visible=".agent-trace [role=tabpanel]:not([hidden])";
  const shown=visible+" .provider-reasoning";
  const openReport=async(id:string,label:string)=>{
    await visit("run/"+id);
    const expression="Array.from(document.querySelectorAll('.er-response-card a,.agent-case-card a')).find(el=>el.textContent==="+q(label)+")";
    await wait("!!("+expression+")");await js(expression+".click()");
  };
  const privateText=(selector:string)=>"document.querySelector("+q(selector+" pre")+")?.textContent";
  try{
    await openReport(agent.id,"Open agent journey");
    await wait("!!document.querySelector('.agent-trace [data-journey-kind=tool]')");
    const agentTiming=visible+" .response-timing";
    await click(agentTiming+" summary");
    const agentGroups=await timingGroups(js,agentTiming);
    assert.deepEqual(agentGroups["Request observed by DASH"],{"Request to confirmed agent answer":"720 ms"});
    assert.equal(agentGroups["Model runtime · provider reported"],undefined);
    assert.deepEqual(agentGroups["Agent execution · host reported"],{"Reported model turns":"2","Reported tool completions":"1","Reported failed tool calls":"0","Tool trace coverage":"complete"});
    const agentResult=appBench.detail(agent.id).results[0];
    expectDuration(agentGroups["DASH evaluation harness"]["Wait for DASH case admission"],present(agentResult.dashQueue?.waitMs));
    expectDuration(agentGroups["Grader execution"]["Evaluate and record grades"],present(agentResult.dashEvaluation?.gradingMs));
    await click(".agent-trace [data-journey-kind=tool]");
    const issuer="Array.from(document.querySelectorAll("+q(visible+" button")+")).find(b=>b.textContent==='Issuing model turn 1')";
    await wait("!!("+issuer+")");await js(issuer+".click()");
    await wait("!!document.querySelector("+q(shown)+")");
    assert.equal(monitor.mock.callCount(),0);
    await click(shown+" summary");
    await wait(privateText(shown)+"==="+q(passage));
    assert.deepEqual(monitor.mock.calls[0].arguments,[agent.id,agent.trace,1]);
    assert.equal(await js("document.querySelector("+q(shown+" pre")+").childElementCount"),0);
    assert.match(String(await js("document.querySelector("+q(shown)+").innerText")),/captured text was truncated/);
    await click(".agent-trace [data-journey-kind=tool]");
    assert.equal(await js("document.body.textContent.includes('Synthetic source')"),false);
    await js("document.getElementById(document.querySelector('[data-step-panel=model][data-agent-turn=\"2\"]').getAttribute('aria-labelledby')).click()");
    await wait("document.querySelector("+q(shown)+")?.dataset.reasoningTurn==='2'");
    await click(shown+" summary");
    await wait("document.querySelector("+q(shown)+")?.innerText.includes('no saved reasoning text')");
    assert.match(String(await js("document.querySelector("+q(shown)+").innerText")),/reported reasoning activity/);
    assert.deepEqual(monitor.mock.calls[1].arguments,[agent.id,agent.trace,2]);

    await openReport(model.id,"Open response and trace");
    const selector=".provider-reasoning";
    await wait("document.querySelector('.provider-reasoning')?.dataset.reasoningTrace==="+q(model.trace));
    await click(".response-timing summary");
    const modelGroups=await timingGroups(js,".response-timing");
    assert.deepEqual(modelGroups["Model runtime · provider reported"],{"Model TTFT":"37 ms","Model load":"9 ms"});
    assert.deepEqual(modelGroups["Request observed by DASH"],{"Request to completion":"650 ms","Request to first visible output":"200 ms","First visible output to completion":"450 ms"});
    const modelResult=appBench.detail(model.id).results[0];
    expectDuration(modelGroups["DASH evaluation harness"]["Wait for DASH case admission"],present(modelResult.dashQueue?.waitMs));
    expectDuration(modelGroups["Grader execution"]["Evaluate and record grades"],present(modelResult.dashEvaluation?.gradingMs));
    assert.equal(monitor.mock.callCount(),2);
    monitor.mock.mockImplementationOnce(()=>{throw Error("SYNTHETIC_PRIVATE_ERROR");});
    await click(selector+" summary");await wait("!!document.querySelector('.provider-reasoning button')");
    assert.equal(await js("document.body.textContent.includes('SYNTHETIC_PRIVATE_ERROR')"),false);
    await click(selector+" button");await wait(privateText(selector)+"==="+q(directText));
    assert.deepEqual(monitor.mock.calls.at(-1)?.arguments,[model.id,model.trace,1]);
    assert.equal(await js("document.querySelector('.provider-reasoning pre').childElementCount"),0);
    await click(selector+" summary");await wait("!document.querySelector('.provider-reasoning pre')");

    let complete=()=>{};
    const gate=new Promise<void>(resolve=>{complete=resolve;});
    monitor.mock.mockImplementationOnce(async(...args:Parameters<typeof read>)=>{await gate;return read(...args);});
    try{
      await click(selector+" summary");await wait("document.querySelector('.provider-reasoning [role=status]')?.textContent.includes('Reading')");
      await visit("run/"+agent.id+"/trace-"+agent.trace);
      await wait("!!document.querySelector('.agent-trace [data-journey-kind=model]')");
    }finally{complete();}
    await click(".agent-trace [data-journey-kind=model]");await click(shown+" summary");
    await wait(privateText(shown)+"==="+q(passage));
    assert.equal(await js("document.body.textContent.includes('Synthetic LM Studio passage')"),false);
    assert.equal(calls,2,"Local reads and retries must issue zero inference calls");
  }finally{monitor.mock.restore();}
  await checkLiveCaseQueue(appBench,js,wait);
}
