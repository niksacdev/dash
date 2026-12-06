import assert from "node:assert/strict";
import {mock} from "node:test";
import {setTimeout as delay} from "node:timers/promises";
import type {Bench} from "../../packages/service/dist/lib/bench.cjs";
import type {AgentCandidate} from "../../packages/service/dist/lib/runtime-types.cjs";
import {reply} from "../../packages/service/dist/test/runtime-fixtures.cjs";

/** Real Electron, bridge and SQLite; the deployed releases return controlled responses. */
export async function checkAgentBatchWindow(bench:Bench, dataset:string, js:(code:string)=>Promise<unknown>){
  const agents:AgentCandidate[]=["A","B"].map(model=>({provider:"pi",kind:"agent",model:"Release "+model,id:"pi/release-"+model,
    revision:"revision-"+model,keyRequired:false,toolEvents:true,endpoint:"http://127.0.0.1:18654/v1"}));
  const stub=mock.method(bench.agentEndpoints,"list",()=>agents);
  const invoke=bench.adapters.invokeAgent;
  let finish!:()=>void;
  const hold=new Promise<void>(resolve=>{finish=resolve;});
  const sessions=new Set<string>();
  bench.adapters.invokeAgent=async(_agent,_input,options)=>{
    assert.ok(!sessions.has(options.sessionKey));sessions.add(options.sessionKey);
    const receipt={provider:"pi" as const,remoteRunId:options.sessionKey,sessionKey:options.sessionKey,actions:[],traceCoverage:"complete" as const};
    options.onReceipt({...receipt,status:"running"});
    await hold;
    return {...reply("HOLD",{},"completed"),agent:{...receipt,status:"completed"}};
  };
  const q=JSON.stringify;
  const wait=async(code:string)=>{
    const deadline=performance.now()+8000;
    while(performance.now()<deadline){
      if(await js(code))return;
      await delay(30);
    }
    throw Error("Timed out: "+code+" at "+String(await js("location.hash+' · '+document.querySelector('main')?.innerText.slice(-900)")));
  };
  const click=async(selector:string)=>{
    const el="document.querySelector("+q(selector)+")";
    await wait(el+" && !"+el+".disabled && "+el+".getClientRects().length>0");
    await js(el+".click();true");
  };
  const select=async(selector:string,value:string)=>{
    const el="document.querySelector("+q(selector)+")";
    await wait(el+" && Array.from("+el+".options).some(o=>o.value==="+q(value)+")");
    await js(el+".value="+q(value)+";"+el+".dispatchEvent(new Event('change',{bubbles:true}));true");
  };
  const runs:string[]=[];
  try{
    await js("localStorage.setItem('dash.overviewTour.seen','1');location.hash='home';true");
    if(await js("!!document.querySelector('#overview-tour:modal')"))await click('[data-tour-action=close]');
    for(let batch=0;batch<2;batch++){
      await click('#work a[href="#eval-agent"]');
      for(const agent of agents){
        const selector='[data-agent-version="'+agent.id+'"]';
        await wait("!!document.querySelector("+q(selector)+")");
        if(!await js("document.querySelector("+q(selector)+").checked"))await click(selector);
      }
      await click('[data-agent-launch="dataset"]');
      await click('[data-use-saved-dataset]');
      await select('[data-saved-snapshot]',dataset);
      await click('.run-stages [data-stage-target="graders"]');
      await select('[name=datasetScorer]',"exact-reference");
      await click('.run-stages [data-stage-target="execute"]');
      await click('[data-picker-submit="dataset"]');
      await wait("location.hash.startsWith('#run/') && !"+q(runs)+".includes(location.hash.split('/')[1])");
      runs.push(String(await js("location.hash.split('/')[1]")));
    }
    await wait("document.querySelectorAll('.run-activity').length>0 || !!document.querySelector('[data-run-live]') || document.querySelector('main')?.innerText.includes('Cases')");
    assert.ok(runs.every(id=>bench.activeRun(id)),"Both batches must still be live");
    const deadline=performance.now()+8000;
    while(sessions.size<4 && performance.now()<deadline)await delay(30);
    assert.equal(sessions.size,4,"The selected releases overlap across both batches");
    await click('#work a[href="#history"]');
    for(const id of runs){
      await click('.history-choice[href^="#run/'+id+'"]');
      await wait("location.hash.startsWith("+q("#run/"+id+"/")+") && !!document.querySelector('.run-history-return')");
      assert.equal((await js("window.dash.detail("+q(id)+").then(r=>r.status)")),"running");
      await click('.run-history-return');
      await wait("!!document.querySelector('.history-choice')");
    }
  }finally{
    finish();
    await Promise.all(runs.map(id=>bench.activeRun(id)?.done));
    stub.mock.restore();bench.adapters.invokeAgent=invoke;
  }
}
