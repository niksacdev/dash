import assert from "node:assert/strict";
import {mock} from "node:test";
import {Bench} from "../../packages/service/dist/lib/bench.cjs";
import type {AgentCandidate,AgentRunReceipt,LocalCandidate} from "../../packages/service/dist/lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "../../packages/service/dist/test/runtime-fixtures.cjs";

type Render=(source:string)=>Promise<unknown>;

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
      return reply("HOLD",{reasoning_content_present:true},"stop");
    },
    invokeAgent:async(_lane,_task,options)=>{
      calls++;
      const call={tool:"lookup_packet",callId:"register-17"};
      const receipt:AgentRunReceipt={provider:"pi",status:"completed",sessionKey:options.sessionKey,servedRevision:digest,remoteRunId:"test-reasoning",
        traceCoverage:"complete",actions:[{...call,seq:1,phase:"started",turn:1,request:{packet_id:"RC-17"}},{...call,seq:2,phase:"completed",turn:1}],
        turns:[{turn:1,thinking:{observed:true},stopReason:"toolUse",requestedTools:[call]},{turn:2,thinking:{tokens:4},receivedToolResults:[{...call,error:false}]}]};
      options.onConfirmedAnswer?.("HOLD",receipt);
      options.onProviderReasoning?.(1,passage,true);
      return {...reply("HOLD",{},"completed"),agent:receipt};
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
}
