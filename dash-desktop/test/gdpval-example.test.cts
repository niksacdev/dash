import {designGraderPlan} from "../lib/grader-designer.cjs";
import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {Bench} from "../lib/bench.cjs";
import {gdpvalCatalog,loadGdpvalExample,previewGdpvalTask} from "../lib/gdpval-example.cjs";
import {gdpvalRevision,gdpvalSourceUrl,gdpvalTaskPins,type GdpvalTask} from "../lib/gdpval-source.cjs";
import {isGdpvalJudge,readGdpvalRubric} from "../lib/gdpval-grading.cjs";
import type {LocalCandidate,ChatTurn,RuntimeAdapters} from "../lib/runtime-types.cjs";
import {opikJudgeRequest} from "./opik-judge-fixture.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

const source=gdpvalTaskPins[2]!;
const firstQuote="Use the stated time horizon.";
const secondQuote="Document the choice.";
const answer=firstQuote+" "+secondQuote;
const models:LocalCandidate[]=["first","second","rubric"].map(model=>({kind:"model",id:"lmstudio/"+model,provider:"lmstudio",model,
  revision:"release-"+model,loaded:true,contextTokens:16384}));
const candidateIds=models.slice(0,2).map(m=>m.id);
const caseJudgeId=models[2]!.id;
const sourceCase=(taskId:string):GdpvalTask=>{
  const p=present(gdpvalTaskPins.find(row=>row.taskId===taskId));
  return {taskId,collectionId:p.collectionId,title:p.title,occupation:p.occupation,sector:p.sector,
    prompt:"Synthetic public task: propose a method and justify the choice.\nDeliver it as a file.",
    // Simulated decoded source here; the source adapter has separate integrity tests.
    rubric:[{id:p.rubricItemIds[0]!,criterion:"Private scoring marker one",weight:3},
      {id:p.rubricItemIds[1]!,criterion:"Private scoring marker two",weight:7}],
    originalRubricCount:p.originalRubricCount,revision:gdpvalRevision,sha256:p.sha256,sourceUrl:gdpvalSourceUrl,
    referenceFiles:[],deliverableFiles:["output/notebook.ipynb"]};
};
const quickRequest={mode:"quick" as const,collectionId:source.collectionId,taskId:source.taskId};
const datasetRequest={mode:"dataset" as const,collectionId:source.collectionId};

test("GDPval setup persists one verified snapshot and identical shared source for Quick and Dataset after restart",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"dash-gdpval-setup-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const adapters:RuntimeAdapters={discover:async()=>[],invoke:async()=>assert.fail("Browsing should never invoke a model.")};
  const file=join(dir,"profile.sqlite");
  let bench=new Bench(file,adapters,withoutPower);
  t.after(()=>bench.db.close());
  const entries=gdpvalCatalog();
  assert.equal(entries.length,3);
  assert.ok(entries.every(entry=>entry.tasks.length && entry.tasks.every(task=>!task.prompt)));
  let reads=0;
  const read=async(id:string)=>{reads++;return sourceCase(id);};
  const info=await previewGdpvalTask(bench,{collectionId:source.collectionId,taskId:source.taskId},dir,read);
  assert.equal(info.prompt,sourceCase(source.taskId).prompt);
  const quick=await loadGdpvalExample(bench,quickRequest,dir,read);
  assert.ok(quick.mode==="quick");assert.equal(quick.approved.domain,"Financial Services");
  const snapshot=bench.dataset(quick.datasetId);
  const row=present(snapshot.rows[0]);
  assert.equal(quick.approved.prompt,row.prompt);assert.equal(quick.approved.objective,info.prompt);
  assert.equal(quick.approved.prompt.includes("Private scoring marker"),false);
  assert.equal(quick.approved.prompt.includes("output/notebook.ipynb"),false);
  assert.equal(quick.approved.gdpvalSource?.taskId,row.case_id);
  assert.equal(readGdpvalRubric(row.reference).items[1]?.points,7);
  assert.equal(snapshot.metadata.industry,quick.approved.domain);
  bench.db.close();
  bench=new Bench(file,adapters,withoutPower);
  const offline=async()=>assert.fail("Saved source should reopen without a download");
  const dataset=await loadGdpvalExample(bench,datasetRequest,dir,offline);
  const saved=await loadGdpvalExample(bench,quickRequest,dir,offline);
  assert.equal(dataset.datasetId,quick.datasetId);assert.ok(saved.mode==="quick");assert.equal(saved.approved.id,quick.approved.id);
  assert.equal((await previewGdpvalTask(bench,{collectionId:source.collectionId,taskId:source.taskId},dir,offline)).prompt,info.prompt);
  // A new launch adopts the active specialist while the old approval remains reproducible.
  const first=present(quick.approved.occupationalExpert);
  const profiles=bench.workflow.occupationalProfiles;
  const current=profiles.get(first.id);
  const revised=profiles.save({id:current.id,expectedVersion:current.version,instructions:current.instructions,modelId:null,allowGdpvalSearch:false},[]);
  const changed=await loadGdpvalExample(bench,quickRequest,dir,offline);
  assert.ok(changed.mode==="quick");
  assert.notEqual(changed.approved.id,quick.approved.id);
  assert.equal(changed.approved.occupationalExpert?.version,revised.version);
  assert.equal(changed.approved.occupationalExpert?.allowGdpvalSearch,false);
  assert.equal(bench.workflow.get(quick.approved.id)?.occupationalExpert?.version,first.version);
  const repeat=await loadGdpvalExample(bench,quickRequest,dir,offline);
  assert.ok(repeat.mode==="quick");assert.equal(repeat.approved.id,changed.approved.id);
  assert.equal(reads,2);
});

test("GDPval blocks foreign task IDs, missing source files, forged snapshots, and ungrounded reference inputs before dispatch",async t=>{
  const bench=new Bench(":memory:",{discover:async()=>[inventory(models)],invoke:async()=>assert.fail("No blocked setup may start inference.")},withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  await assert.rejects(loadGdpvalExample(bench,{...quickRequest,collectionId:"automotive"},"",async()=>assert.fail()),/published task/);
  await assert.rejects(loadGdpvalExample(bench,quickRequest,"",async id=>({...sourceCase(id),referenceFiles:["must-read.pdf"]})),/must-read.pdf/);
  const sample=await loadGdpvalExample(bench,quickRequest,"",async id=>sourceCase(id));assert.ok(sample.mode==="quick");
  const quick={mode:"quick" as const,approvedPromptId:sample.approved.id,candidateIds};
  assert.throws(()=>bench.start(quick),/independent local judge/);
  assert.throws(()=>bench.start({...quick,caseJudgeId,expectedAnswer:"Replace rubric"}),/pinned published criteria/);
  assert.throws(()=>bench.start({...quick,caseJudgeId:candidateIds[0]}),/judge|candidate/i);
  assert.throws(()=>bench.start({mode:"dataset",datasetId:sample.datasetId,caseJudgeId,datasetScorer:"exact-reference",candidateIds}),/Exact matching/);
  const rows=bench.dataset(sample.datasetId).rows;
  // Keep the old ID but corrupt its stored source. Lookups and both launch modes must refuse the binding.
  rows[0]!.prompt="Replaced record";
  bench.db.prepare("UPDATE datasets SET rows=? WHERE id=?").run(JSON.stringify(rows),sample.datasetId);
  assert.throws(()=>bench.start({...quick,caseJudgeId}),/cannot be verified/);
  assert.throws(()=>bench.start({mode:"dataset",datasetId:sample.datasetId,caseJudgeId,candidateIds}),/cannot be verified/);
  assert.equal(bench.db.prepare("SELECT count(*) AS n FROM runs").get()?.n,0);
});

test("published snapshots and their catalogue markers commit together across failed imports and retries",async t=>{
  const bench=new Bench(":memory:",{discover:async()=>[inventory(models)],invoke:async()=>reply("plain answer")},withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  const counts=()=>["datasets","dataset_catalog","gdpval_snapshots","outcome_prompts"].map(table=>
    bench.db.prepare("SELECT count(*) AS n FROM "+table).get()?.n);
  const initial=counts(),read=async(id:string)=>sourceCase(id);
  bench.db.exec("CREATE TRIGGER reject_source BEFORE INSERT ON gdpval_snapshots BEGIN SELECT RAISE(ABORT,'injected binding failure'); END;");
  for(const mode of [datasetRequest,quickRequest]){
    await assert.rejects(loadGdpvalExample(bench,mode,"",read),/injected binding failure/);
    assert.deepEqual(counts(),initial);
    assert.ok(!bench.list().datasets.some(d=>d.publishedGdpval));
  }
  bench.db.exec("DROP TRIGGER reject_source");
  const [q,d]=await Promise.all([loadGdpvalExample(bench,quickRequest,"",read),loadGdpvalExample(bench,datasetRequest,"",read)]);
  assert.ok(q.mode==="quick" && d.mode==="dataset");assert.equal(q.datasetId,d.datasetId);
  const published=present(bench.list().datasets.find(item=>item.id===d.datasetId));
  assert.equal(published.publishedGdpval,true);
  const ordinary=bench.import("reference",published.name,JSON.stringify({
    case_id:"ordinary",dataset_version:"ordinary-labels",split:"development",prompt:"Synthetic ordinary request",reference:"plain answer",
  }),published.metadata);
  const local=present(bench.list().datasets.find(item=>item.id===ordinary));
  assert.deepEqual(local.metadata,published.metadata);assert.equal(local.publishedGdpval,false);
  const run=bench.start({mode:"dataset",datasetId:ordinary,candidateIds:[candidateIds[0]!],datasetScorer:"exact-reference"});
  await present(bench.active).done;
  const report=bench.detail(run);
  assert.equal(report.results[0]?.score?.pass,true);
  assert.ok(!report.manifest.graders.some(isGdpvalJudge));
});

test("normal GDPval launches and repeats dispatch the same candidate-visible evidence and pin the same weighted judge",async t=>{
  const sent:ChatTurn[][]=[];
  const checked:string[]=[];
  const adapters:RuntimeAdapters={discover:async()=>[inventory(models)],invoke:async(model,messages)=>{
    if(model.id!==caseJudgeId){sent.push(messages);return reply(model.id===models[0]!.id?firstQuote:answer);}
    const text=messages.map(m=>m.content).join("\n");
    checked.push(text);
    const request=opikJudgeRequest(messages);
    if(request?.stage==="geval-steps")return reply("Check only "+(text.includes("Private scoring marker one")?"criterion-one.":"criterion-two."));
    assert.ok(request?.stage==="geval-score");
    if(request.evidence.output===answer)return reply("[]"); // Unusable judge verdict must stay unscored.
    const earned=text.includes("criterion-one.") || text.includes("Private scoring marker one");
    return reply(JSON.stringify({score:earned?10:0,reason:earned?firstQuote:"The candidate omitted the requested rationale."}));
  }};
  const bench=new Bench(":memory:",adapters,withoutPower);t.after(()=>bench.db.close());await bench.refresh();
  const q=await loadGdpvalExample(bench,quickRequest,"",async id=>sourceCase(id));
  assert.ok(q.mode==="quick");
  const ds=await loadGdpvalExample(bench,datasetRequest,"",async()=>assert.fail("Unexpected second source download"));
  const weights=[{key:"@case",weight:100,mandatory:false}];
  const base=bench.start({mode:"quick",candidateIds,approvedPromptId:q.approved.id,caseJudgeId,scorecard:weights});
  await present(bench.active).done;
  const repeat=bench.start({mode:"quick",candidateIds,repeatOf:base,repeatRequestId:randomUUID()});
  await present(bench.active).done;
  const id=bench.start({mode:"dataset",datasetId:ds.datasetId,candidateIds:[candidateIds[0]!],caseJudgeId,scorecard:weights});
  await present(bench.active).done;
  assert.equal(sent.length,5);
  for(const turns of sent){
    assert.deepEqual(turns,[{role:"user",content:q.approved.prompt}]);assert.ok(!JSON.stringify(turns).includes("Private scoring marker"));
  }
  assert.ok(checked.some(msg=>msg.includes("Private scoring marker")));
  for(const run of [base,id,repeat]){
    const detailed=bench.detail(run);
    const grader=present(detailed.manifest.graders.find(isGdpvalJudge));
    assert.equal(grader.judge?.id,caseJudgeId);assert.equal(bench.detail(base).manifest.graders.find(isGdpvalJudge)?.id,grader.id);
    const assessments=detailed.assessments.filter(a=>a.graderId===grader.id);
    assert.equal(assessments.length,detailed.manifest.candidates.length);
    const partial=present(assessments.find(a=>a.candidate===models[0]!.id));
    assert.equal(partial.value,0.3,partial.reason);assert.equal(partial.pass,false);
    assert.match(partial.reason,/3 of 10 written-content points/);assert.ok(partial.reason.includes(source.rubricItemIds[0]!));
    const malformed=assessments.find(a=>a.candidate===models[1]!.id);
    if(run!==id){assert.ok(malformed);assert.equal(malformed.value,null);assert.equal(malformed.pass,null);}
    if(run!==repeat)assert.equal(detailed.manifest.scorecard?.rows[0]?.key,grader.id);
  }
  assert.deepEqual(readGdpvalRubric(bench.quickExpectedAnswer(base)),bench.dataset(ds.datasetId).rows[0]?.reference);
  assert.equal(bench.quickExpectedAnswer(repeat),bench.quickExpectedAnswer(base));
});

test("domain planning sees the published occupation and request while grader design sees the pinned rubric items",async t=>{
  const planner:LocalCandidate={kind:"model",id:"ollama/lfm3-test",provider:"ollama",model:"lfm3-test",loaded:true};
  const requests:string[]=[];
  const b=new Bench(":memory:",{discover:async()=>[inventory([planner])],
    invoke:async(_model,messages)=>{requests.push(present(messages.at(-1)).content);throw Error("End of synthetic planning observation.");}},withoutPower);
  t.after(()=>b.db.close());
  await b.refresh();
  const loaded=await loadGdpvalExample(b,{mode:"dataset",collectionId:source.collectionId},"unused",async id=>sourceCase(id));
  assert.ok(loaded.mode==="dataset");
  const task=sourceCase(source.taskId);
  await assert.rejects(b.designPrompt({mode:"dataset",datasetId:loaded.datasetId,objective:"Assess the response to the published request."}));
  assert.ok(requests.some(body=>body.includes("publishedProfessionalTasks") && body.includes(source.occupation)));
  assert.ok(requests.every(body=>!body.includes(task.rubric[0].id)));
  requests.length=0;
  await assert.rejects(designGraderPlan(b,{datasetId:loaded.datasetId,objective:"Evaluate the published response.",metrics:"Professional content"}));
  assert.ok(requests.some(body=>body.includes("publishedTaskRubrics") && body.includes(task.rubric[0].id) && body.includes(source.occupation)));
});
