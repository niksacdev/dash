import {clipboard} from "electron";
import assert from "node:assert/strict";
import {mock} from "node:test";
import {Bench} from "../lib/bench.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";

export async function checkExpertLog(file:string,js:(code:string)=>Promise<unknown>,wait:(check:string)=>Promise<void>,checkLayout:()=>Promise<void>){
  const model:LocalCandidate={id:"expert-smoke",kind:"model",model:"Synthetic reviewer",provider:"ollama",loaded:true};
  const second:LocalCandidate={...model,id:"expert-baseline",model:"Synthetic baseline"};
  const bench=new Bench(file,{discover:async()=>[inventory([model,second])],invoke:async c=>reply(c.id===model.id?"Release now":"Hold")},withoutPower);
  let run:string,trace:string;
  try{
    await bench.refresh();
    const dataset=bench.import("reference","Expert review example",JSON.stringify({case_id:"bearing",dataset_version:"1",split:"development",prompt:"Release or hold?",reference:"Hold"}),
      {industry:"Manufacturing",family:"Expert review example",category:"Receiving"});
    run=bench.start({mode:"dataset",datasetId:dataset,datasetScorer:"exact-reference",candidateIds:[model.id,second.id]});
    await present(bench.active).done;
    trace=present(bench.detail(run).results.find(result=>result.candidateId===model.id)).trace.id;
  }finally{bench.db.close();}
  await js("location.hash="+JSON.stringify("run/"+run));
  await wait("!!document.querySelector('.er-response-card a[href^=\"#expert-log/\"]')");
  await checkLayout();
  await js("document.querySelector('.er-response-card a[href^=\"#expert-log/\"]').click()");
  await wait("!!document.querySelector('[data-expert-review]')");
  assert.ok(await js("document.querySelector('.expert-card').textContent.includes('Exact reference match')"));
  await js("document.querySelector('.expert-card a[href^=\"#run/\"]').click()");
  await wait("document.querySelector('h1')?.textContent==='bearing'");
  assert.ok(await js("location.hash.endsWith("+JSON.stringify("trace-"+trace)+")"));
  await js("document.querySelector('a[href^=\"#expert-log/pending/\"]').click()");
  await wait("!!document.querySelector('[data-expert-review]')");
  await js("document.querySelector('[name=focus]').value='Retest the revised disposition rule.';document.querySelector('[name=focus]').dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-expert-review] button[value=approved]').click()");
  await wait("!document.querySelector('[data-expert-review]')");
  await js("document.querySelector('.expert-tools a[href^=\"#expert-log/approved\"]').click()");
  await wait("document.querySelector('.expert-card')?.textContent.includes('Retest the revised disposition rule.')");
  let copied="";
  const capture=mock.method(clipboard,"writeText",(value:string)=>{copied=value;});
  try{
    await js("document.querySelector('[data-expert-copy]').click()");
    await wait("document.querySelector('#msg').textContent.includes('observations copied')");
    assert.ok(copied.includes(trace));
  }finally{capture.mock.restore();}
}
