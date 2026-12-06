import assert from "node:assert/strict";
import {z} from "zod";
import {mock} from "node:test";
import {Bench} from "../lib/bench.cjs";
import source=require("../lib/gdpval-source.cjs");
import examples=require("../lib/gdpval-example.cjs");
import {inventory,reply,present} from "./runtime-fixtures.cjs";
import {opikJudgeRequest} from "./opik-judge-fixture.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";

type Js=(code:string)=>Promise<unknown>;

/** Real renderer, IPC, snapshots and scoring. CI uses synthetic task wording and local model transports. */
export async function checkGdpvalWindow(bench:Bench,js:Js,wait:(expression:string)=>Promise<void>){
  const q=JSON.stringify,reads:string[]=[],inputs:string[]=[];
  const prompt="Synthetic source request.\nPrepare the proposed content in a Word document. Explain the exception handoff.";
  const criterion="Synthetic expert criterion: name the escalation owner.";
  const fetchTask=mock.method(source,"loadGdpvalTask",async(id:string):Promise<source.GdpvalTask>=>{
    const pin=present(source.gdpvalTaskPins.find(t=>t.taskId===id));reads.push(id);
    return {...pin,prompt,rubric:[{id:pin.rubricItemIds[0],weight:3,criterion}],deliverableFiles:["handoff.docx"],
      referenceFiles:[],revision:source.gdpvalRevision,sourceUrl:source.gdpvalSourceUrl};
  });
  const runtimes:LocalCandidate[]=["candidate-a","candidate-b","reviewer"].map(model=>({id:"ollama/gdpval-"+model,model:"gdpval-"+model,kind:"model",provider:"ollama",loaded:true}));
  const [first,second,judge]=runtimes;
  first.model="lfm3-omni-2b";
  judge.model="gemma3:4b";
  const previous={...bench.adapters};
  bench.adapters.discover=async()=>[inventory(runtimes)];
  bench.adapters.probeChatJudge=async()=>{};
  bench.adapters.invoke=async(c,messages)=>{
    if(c.id!==judge.id){inputs.push(messages.map(m=>m.content).join("\n"));return reply("Send the exception to the shift lead.",{},"stop");}
    const request=present(opikJudgeRequest(messages));
    return request.stage==="geval-steps"?reply("Check the submitted response against the criterion."):reply(JSON.stringify({score:10,reason:"The answer names the shift lead."}));
  };
  const click=async(selector:string)=>{
    const stage=await js("document.querySelector("+q(selector)+")?.closest('[data-stage-surface][hidden]')?.dataset.stageSurface");
    if(typeof stage==="string")await js("document.querySelector("+q('.run-stages [data-stage-target="'+stage+'"]')+").click()");
    return js("document.querySelector("+q(selector)+").click()");
  };
  const choose=(selector:string,value:string)=>js("(()=>{const el=document.querySelector("+q(selector)+");el.value="+q(value)+";el.dispatchEvent(new Event('change',{bubbles:true}));})()");
  const at=(selector:string)=>"!!document.querySelector("+q(selector)+")";
  const route=(screen:string)=>js("location.hash="+q(screen));
  const active="details.gdpval-picker[open]";
  const picker=active+" [data-gdpval-collection]";
  const finishRun=async()=>{
    await wait("location.hash.startsWith('#run/') && current?.status==='completed'");
    const id=await js("current.manifest.id");assert.equal(typeof id,"string");
    return bench.detail(String(id));
  };
  try{
    await bench.refresh();
    await js("localStorage.setItem('dash.overviewTour.seen','1')");
    await route("home");await wait(at('a[href="#compare/gdpval"]'));
    const catalog=examples.gdpvalCatalog;
    let giveCatalog=()=>{};
    const catalogGate=new Promise<void>(resolve=>{giveCatalog=resolve;});
    const delayedCatalog=mock.method(examples,"gdpvalCatalog",async()=>{await catalogGate;return catalog();});
    try{
      await click('a[href="#new/gdpval"]');
      await wait("document.querySelector('[data-gdpval-body]')?.textContent.includes('Reading the sample catalogue')");
      await click('.run-stages [data-stage-target="candidates"]');
      await click('.run-stages [data-stage-target="input"]');
      giveCatalog();await wait(at(picker));
    }finally{giveCatalog();delayedCatalog.mock.restore();}
    await route("home");await wait(at('a[href="#compare/gdpval"]'));
    const overviewCopy=String(await js("document.querySelector('.overview-gdpval p')?.textContent"));
    assert.match(overviewCopy,/synthetic evaluation/);
    assert.match(overviewCopy,/graders score.*published rubric/);
    await click('a[href="#compare/gdpval"]');await wait(at(picker));
    assert.equal(reads.length,0,"Opening the local inventory requires no source download");
    assert.deepEqual(await js("Array.from(document.querySelector('[data-gdpval-collection]').options,o=>o.text)"),["Manufacturing","Automotive","Financial Services"]);
    assert.equal(await js("!!document.querySelector('[data-wf-example=robotics-commissioning]')"),true);
    await choose(picker,"automotive");
    assert.ok(String(await js("document.querySelector('[data-gdpval-case]').textContent")).includes("Buyers and Purchasing Agents"));
    await click(active+" [data-gdpval-preview]");await wait("document.querySelector('.gdpval-request')?.textContent==="+q(prompt));
    assert.equal(reads.length,1);assert.equal(inputs.length,0);
    await click(active+" [data-gdpval-load]");await wait(at("[data-gdpval-judge] select"));
    await wait("!!document.querySelector('[data-gdpval-attribution]') && quickGradePlan()?.options");
    assert.match(String(await js("document.querySelector('[data-gdpval-attribution]').innerText")),/Buyers and Purchasing Agents/);
    const approved=await js("workflows.quick.approved.prompt");
    assert.ok(typeof approved==="string" && approved.startsWith(prompt) && !approved.includes(criterion));
    await click('[data-model="'+judge.id+'"]');
    await wait("document.querySelector('[data-gdpval-judge] select').value===''");
    await click('[data-remove="'+judge.id+'"]');
    await click('[data-model="'+first.id+'"]');await click('[data-model="'+second.id+'"]');
    assert.equal(await js("document.querySelector('[data-gdpval-judge] select').value"),judge.id);
    await wait("!document.querySelector('[data-picker-submit=quick]').disabled");
    await click("[data-qc-inspect]");await wait("!document.querySelector('[data-picker-submit=quick]').disabled");
    assert.equal(await js("document.querySelector('[data-picker-submit=quick]').textContent.includes('answer inspection')"),true);
    await click("[data-qc-inspect]");await wait(at("[data-gdpval-judge] select"));
    assert.equal(await js("document.querySelector('[data-gdpval-judge] select').value"),judge.id);
    await wait("!document.querySelector('[data-picker-submit=quick]').disabled");
    await js("location.reload()");await wait("document.querySelector('[data-gdpval-judge] select')?.value==="+q(judge.id));
    await wait("!document.querySelector('[data-picker-submit=quick]').disabled");
    assert.equal(inputs.length,0);
    await click("[data-picker-submit=quick]");
    const quick=await finishRun();
    assert.ok(quick.manifest.graders.some(g=>g.id.startsWith("gdpval-content-v1/")));
    assert.ok(quick.assessments.some(a=>a.graderId.startsWith("gdpval-content-v1/") && a.value===1));
    assert.equal(inputs.length,2);
    await route("home");await wait(at('a[href="#new/gdpval"]'));await click('a[href="#new/gdpval"]');await wait(at(picker));
    await choose(picker,"automotive");
    const initialDataset=await js("document.querySelector('#ds').value");
    let allowLoad=()=>{},started=()=>{};
    const release=new Promise<void>(resolve=>{allowLoad=resolve;});
    const loading=new Promise<void>(resolve=>{started=resolve;});
    const load=examples.loadGdpvalExample;
    const delayed=mock.method(examples,"loadGdpvalExample",async(...args:Parameters<typeof load>)=>{
      started();await release;return load(...args);
    });
    try {
      await click(active+" [data-gdpval-load]");await loading;
      await click('.run-stages [data-stage-target="candidates"]');
      await click('.run-stages [data-stage-target="input"]');
      allowLoad();
      await wait("!document.querySelector('[data-gdpval-load]').disabled");
      assert.equal(await js("document.querySelector('#ds').value"),initialDataset,"An import abandoned during navigation cannot replace the active setup");
      assert.equal(await js("document.querySelector('.run-stages [aria-current]').dataset.stageTarget"),"input");
    }finally{allowLoad();delayed.mock.restore();}
    await click(active+" [data-gdpval-load]");
    await wait(at("#dataset-run-form [name=caseJudgeId]"));
    assert.equal(await js("document.querySelector('.run-stages [aria-current]').dataset.stageTarget"),"candidates");
    assert.ok(await js("document.activeElement.closest('[data-stage-surface=candidates]')?.checkVisibility()"));
    assert.ok(String(await js("document.querySelector('#ds').selectedOptions[0].textContent")).includes("GDPval"));
    assert.equal(await js("document.querySelector('#dataset-run-form [name=caseJudgeId]').value"),judge.id);
    await click('[data-model="'+first.id+'"]');
    await wait("!document.querySelector('[data-picker-submit=dataset]').disabled");
    await click("[data-picker-submit=dataset]");
    const dataset=await finishRun();
    assert.equal(dataset.manifest.datasetId,z.object({datasetId:z.string()}).parse(quick.manifest.approvedPrompt?.gdpvalSource).datasetId);
    assert.equal(dataset.results.length,1);
    assert.deepEqual(inputs,[approved,approved,approved]);
    assert.ok(dataset.assessments.some(a=>a.graderId.startsWith("gdpval-content-v1/") && a.value===1));
    assert.equal(reads.length,2,"Existing pinned snapshots can reopen while disconnected");
    const original=bench.dataset(present(dataset.manifest.datasetId));
    const ordinary=bench.import("reference",original.name,JSON.stringify({case_id:"ordinary",dataset_version:"ordinary-labels",
      split:"development",prompt:"Respond to the ordinary test case.",reference:"Ordinary response"}),original.metadata);
    await route("new");await wait(at("#ds"));
    await wait("Array.from(document.querySelector('#ds').options,o=>o.value).includes("+q(ordinary)+")");
    await choose("#ds",ordinary);
    await wait("document.querySelector('#ds')?.value==="+q(ordinary)+" && !!document.querySelector('select[name=datasetScorer]')");
    assert.equal(await js("!!document.querySelector('[data-gdpval-attribution]')"),false);
    assert.equal(await js("Array.from(document.querySelector('select[name=datasetScorer]').options,o=>o.value).includes('exact-reference')"),true);

  }finally{fetchTask.mock.restore();Object.assign(bench.adapters,previous);}
}
