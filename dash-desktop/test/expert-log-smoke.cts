import {BrowserWindow,clipboard} from "electron";
import assert from "node:assert/strict";
import {mock} from "node:test";
import {Bench} from "../lib/bench.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";

export async function checkExpertLog(file:string,js:(code:string)=>Promise<unknown>,wait:(check:string)=>Promise<void>,checkLayout:()=>Promise<void>){
  const model:LocalCandidate={id:"expert-smoke",kind:"model",model:"lfm3-expert-smoke",provider:"ollama",loaded:true};
  const second:LocalCandidate={...model,id:"expert-baseline",model:"Synthetic baseline"};
  const authored="Compare the revised disposition on a matched receiving case with its independent label.";
  const bench=new Bench(file,{discover:async()=>[inventory([model,second])],invoke:async c=>reply(c.id===model.id?"Release now":"Hold"),
    expertLogStage:async()=>reply(JSON.stringify({findings:[{id:0,target:"model",citations:["grade","response"],investigation:authored}]})),
  },withoutPower);
  let run:string,trace:string,passingTrace:string;
  try{
    await bench.refresh();
    async function evaluate(industry:string,caseIds:string[]){
      const dataset=bench.import("reference","Expert review example",caseIds.map(case_id=>JSON.stringify({case_id,dataset_version:"1",split:"development",prompt:"Release or hold?",reference:"Hold"})).join("\n"),
        {industry,family:"Expert review example",category:"Receiving"});
      const id=bench.start({mode:"dataset",datasetId:dataset,datasetScorer:"exact-reference",candidateIds:[model.id,second.id]});
      await present(bench.active).done;
      return id;
    }
    await evaluate("Financial Services",["account"]);
    run=await evaluate("Manufacturing",["bearing",...Array.from({length:20},(_,i)=>"bearing-"+(i+1))]);
    const results=bench.detail(run).results.filter(r=>r.caseId==="bearing");
    trace=present(results.find(result=>result.candidateId===model.id)).trace.id;
    passingTrace=present(results.find(result=>result.candidateId===second.id)).trace.id;
    assert.equal(bench.expertLog.list({status:"pending",trace:passingTrace},id=>bench.detail(id)).total,0);
  }finally{bench.db.close();}
  const visit=(path:string)=>js("location.hash="+JSON.stringify(path));
  const click=(selector:string)=>js("document.querySelector("+JSON.stringify(selector)+").click()");
  const field=(selector:string,value:string)=>js('(()=>{const f=document.querySelector('+JSON.stringify(selector)+');f.value='+JSON.stringify(value)+';f.dispatchEvent(new Event(f.tagName==="SELECT"?"change":"input",{bubbles:true}));})()');
  const listReady="!!document.querySelector('.expert-domain .expert-row')";
  const cardReady="!!document.querySelector('.expert-card [data-expert-feedback]')";
  const scoreLink=".er-response-card .expert-receipt-link";
  await visit("run/"+run);
  await wait("document.querySelectorAll("+JSON.stringify(scoreLink)+").length>=2");
  await checkLayout();
  await click(scoreLink);
  await wait(cardReady);
  assert.ok(await js("document.querySelector('.expert-summary').textContent.includes('Release now')"));
  assert.ok(await js("document.querySelector('.expert-source[open]').textContent.includes('Hold')"));
  assert.ok(await js("document.querySelector('.expert-summary').textContent.includes("+JSON.stringify(authored)+")"));
  assert.ok(await js("document.querySelector('[data-expert-target=model]').textContent.includes("+JSON.stringify(authored)+")"));
  await click('.expert-card a[href^="#run/"]');
  await wait("document.querySelector('h1')?.textContent==='bearing'");
  assert.ok(await js("location.hash.endsWith("+JSON.stringify("trace-"+trace)+")"));
  await click('a[href^="#expert-log/pending/"]');
  await wait(listReady);
  assert.ok(await js("document.querySelector('.expert-row').textContent.includes("+JSON.stringify(authored)+")"));
  await click(".expert-row");
  await wait(cardReady);
  await field("[name=focus]","Retest the revised disposition rule.");
  await click('[data-expert-review] button[value=approved]');
  await wait("document.querySelector('[data-expert-decision]')?.textContent.includes('Approved follow-up')");
  await click('.expert-tools a[href^="#expert-log/approved"]');
  await wait(listReady);
  await click(".expert-row");
  await wait(cardReady);
  assert.ok(await js("document.querySelector('[data-expert-decision]').textContent.includes('Retest the revised disposition rule.')"));
  const approved=String(await js("location.hash.slice(1)"));
  // A new private note after a decision creates a separate pending observation for the same receipt.
  await field("[name=target]","prompt");
  await field("[name=reviewer]","Synthetic SME");
  await field("[name=reason]","Ask for the applicable disposition authority.");
  await click("[data-expert-feedback] button[type=submit]");
  await wait("document.querySelector('[data-expert-notes]')?.textContent.includes('applicable disposition authority')");
  await click('.expert-tools a[href^="#expert-log/pending"]');
  await wait(listReady);
  await click(".expert-row");
  await wait("!!document.querySelector('[data-expert-review]')");
  await visit(approved);
  await wait(cardReady);
  assert.equal(await js("document.querySelector('[data-expert-review]')"),null);
  assert.ok(await js("document.querySelector('[data-expert-decision]').textContent.includes('Retest the revised disposition rule.')"));
  await click('.expert-tools a[href^="#expert-log/approved"]');
  await wait(listReady);
  let copied="";
  const capture=mock.method(clipboard,"writeText",(value:string)=>{copied=value;});
  try{
    await click("[data-expert-copy]");
    await wait("document.querySelector('#msg').textContent.includes('observations copied')");
    assert.ok(copied.includes(trace));
    assert.ok(!copied.includes("applicable disposition authority"));
  }finally{capture.mock.restore();}

  // Review a high-scoring rule from the exact candidate / case / grader in the report.
  await visit("run/"+run);
  await wait("!!document.querySelector("+JSON.stringify(scoreLink)+")");
  await click(".er-response-card:nth-child(2) .expert-receipt-link");
  await wait(cardReady);
  assert.ok(String(await js("location.hash")).includes(passingTrace));
  await field("[name=target]","grader");
  await field("[name=reviewer]","Synthetic SME");
  await field("[name=reason]","The release authority changed. Recheck the case reference.");
  assert.equal(await js("document.querySelector('[name=expectedScore]').validity.valueMissing"),true);
  await field("[name=expectedScore]","0");
  await field("[name=nextTest]","Retest the new instruction revision.");
  const save=Bench.prototype.saveExpertFeedback;
  let release=()=>{};
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const held=mock.method(Bench.prototype,"saveExpertFeedback",async function(this:Bench,request:unknown){
    await gate;return save.call(this,request);
  });
  try{
    await click("[data-expert-feedback] button[type=submit]");
    await wait("!!document.querySelector('[data-expert-feedback][aria-busy=true]')");
    await field("[name=nextTest]","Keep this later edit.");
    release();
    await wait("document.querySelector('[data-expert-notes] .expert-score-pair')?.textContent.includes('SME expected score0')");
  }finally{release();held.mock.restore();}
  assert.ok(await js("document.querySelector('[data-expert-notes] .expert-score-pair').textContent.includes('Original score1')"));
  assert.ok(await js("document.querySelector('[data-expert-notes]').textContent.includes('Retest the new instruction revision.')"));
  assert.equal(await js("document.querySelector('[name=nextTest][data-nav-edited]').value"),"Keep this later edit.");
  const failed=mock.method(Bench.prototype,"saveExpertFeedback",()=>{throw Error("Simulated write failure");});
  try{
    await click("[data-expert-feedback] button[type=submit]");
    await wait("!!document.querySelector('[data-expert-feedback] [role=alert]')?.textContent");
    assert.equal(await js("document.querySelector('[name=nextTest][data-nav-edited]').value"),"Keep this later edit.");
    assert.equal(await js("document.querySelectorAll('.expert-notes li').length"),1);
  }finally{failed.mock.restore();}
  await click("[data-expert-feedback] button[type=submit]");
  await wait("document.querySelectorAll('.expert-notes li').length===2");
  assert.ok(await js("document.querySelector('[data-expert-notes]').textContent.includes('Keep this later edit.')"));
  assert.deepEqual(await js("Array.from(document.querySelectorAll('[data-expert-feedback] input,[data-expert-feedback] textarea'),e=>e.value)"),["","","",""]);
  assert.equal(await js("document.querySelector('[name=target]').value"),"model");
  assert.equal(await js("document.querySelectorAll('[data-expert-feedback] [data-nav-edited]').length"),0);
  await visit("expert-log/pending");
  await wait("document.querySelectorAll('.expert-domain').length>=2");
  const domains=await js("[...document.querySelectorAll('.expert-domain h2')].map(el=>el.textContent)");
  assert.ok(Array.isArray(domains) && domains.includes("Financial Services") && domains.includes("Manufacturing"));
  // Cross a real list page boundary by keyboard. Unsaved input must survive Stay.
  await js("[...document.querySelectorAll('.expert-row')].at(-1).click()");
  await wait("!!document.querySelector('[data-expert-edge=\"1\"]:enabled')");
  const before=String(await js("location.hash"));
  await field("[name=reason]","Keep this unsaved correction.");
  await click('[data-expert-step="1"]');
  await wait("!!document.querySelector('.navigation-decision[open]')");
  await click('.navigation-decision [value="stay"]');
  assert.equal(await js("document.querySelector('[name=reason]').value"),"Keep this unsaved correction.");
  await js("document.querySelector('[data-expert-title]').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
  await wait("!!document.querySelector('.navigation-decision[open]')");
  await click('.navigation-decision [value="leave"]');
  await wait("document.querySelector('.expert-pager')?.textContent.includes('Observation 21 of')");
  await click('[data-expert-step="-1"]');
  await wait("location.hash==="+JSON.stringify(before)+" && document.querySelector('.expert-pager')?.textContent.includes('Observation 20 of')");
  assert.equal(await js("document.activeElement.hasAttribute('data-expert-title')"),true);

  const client=present(BrowserWindow.getAllWindows()[0]).webContents.debugger;
  client.attach();
  const appearance=await js("document.documentElement.dataset.appearance");
  try{
    for(const width of [390,1500]){
      await client.sendCommand("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
      for(const mode of ["light","dark"]){
        await click('#appearance input[value="'+mode+'"]');
        const fits=await js("(()=>{const card=document.querySelector('.expert-card');return card.scrollWidth<=card.clientWidth && [...card.querySelectorAll('input,select,textarea')].every(e=>e.getBoundingClientRect().right<=innerWidth)})()");
        assert.ok(fits,"Review detail and SME controls fit at "+width+" in "+mode+" appearance");
      }
    }
  }finally{
    await client.sendCommand("Emulation.clearDeviceMetricsOverride");
    await click('#appearance input[value="'+appearance+'"]');
    client.detach();
  }
}
