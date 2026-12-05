import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {Bench} from "../lib/bench.cjs";
import {WorkbenchDrafts} from "../lib/workbench-drafts.cjs";
import {RunLineages} from "../lib/run-lineage.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

test("first Dataset dispatch is a baseline, branching and subset reruns share versions, retries never dispatch twice",async t=>{
  const models:LocalCandidate[]=["first-model","second-model"].map(id=>({id,model:id,kind:"model",provider:"ollama",loaded:true}));
  let dispatched=0;
  const bench=new Bench(":memory:",{discover:async()=>[inventory(models)],invoke:async()=>{dispatched++;return reply("hold");}},withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  const jsonl=["bearing","gauge"].map(case_id=>JSON.stringify({case_id,dataset_version:"v1",split:"development",
    prompt:"Release or hold?",reference:"hold"})).join("\n");
  const datasetId=bench.import("reference","Receiving inspection",jsonl,{category:"Receiving",industry:"Manufacturing",family:"Receiving"});
  const request={mode:"dataset" as const,datasetId,datasetScorer:"exact-reference" as const,candidateIds:models.map(m=>m.id),launchRequestId:randomUUID()};
  const drafts=new WorkbenchDrafts(bench.db,bench.workflow),draftId=randomUUID(),copyId=randomUUID();
  const setup={mode:"dataset",datasetId,approvedId:null,preparedId:null,parentId:null,sourceRunId:null,objective:"Record a disposition.",
    metrics:"",domain:"Manufacturing",chosenMetrics:null,criteria:"",inputCap:"",outputCap:"",structuredOutput:false,variant:false,
    reviewPrompt:"",reviewMetrics:"",reviewSchema:"",reviewInput:"",lanes:request.candidateIds,graderIds:[],measures:[],
    designed:false,inspectionOnly:false,scorer:"exact-reference",caseJudgeId:"",weights:null,launchRequestId:request.launchRequestId};
  for(const id of [draftId,copyId])drafts.save({id,revision:0,body:setup});
  const named={...request,workbenchDraftId:draftId};
  const root=bench.start(named),first=present(bench.detail(root).lineage);
  assert.deepEqual(first,{seriesId:first.seriesId,version:1,baselineRunId:root,parentRunId:null});
  assert.equal(bench.start(named),root);
  assert.equal(bench.series.get(first.seriesId).versions?.[0].runId,root);
  assert.deepEqual(bench.series.get(first.seriesId).baselineEntry.marks,[]);
  await present(bench.active).done;
  assert.ok(bench.series.get(first.seriesId).entries.every(l=>l.lineage?.version===1));
  const restored=drafts.open(draftId),copy=drafts.open(copyId);
  assert.equal(restored.info.revision,2);assert.equal(restored.body.lineageParentId,root);
  const modelSetup={...setup,candidateScope:"models"};
  assert.notEqual(restored.body.launchRequestId,request.launchRequestId);assert.deepEqual(copy.body,modelSetup);
  assert.deepEqual({...restored.body,launchRequestId:request.launchRequestId,lineageParentId:undefined},{...modelSetup,lineageParentId:undefined});
  const again=bench.start({...named,lineageParentId:restored.body.lineageParentId,launchRequestId:restored.body.launchRequestId});await present(bench.active).done;
  const subset=bench.start({...request,caseId:"bearing",parentId:root,launchRequestId:randomUUID()});await present(bench.active).done;
  assert.deepEqual(bench.detail(subset).lineage,{...first,version:3,parentRunId:root});
  assert.equal(bench.detail(again).lineage?.version,2);
  const timeline=bench.series.get(first.seriesId);
  assert.deepEqual(timeline.versions?.map(v=>v.runId),[root,again,subset]);assert.equal(timeline.versionCount,3);
  assert.ok(timeline.entries.filter(v=>v.runId===subset).every(r=>r.comparison.includes("Cases") && r.marks.every(m=>m.change===undefined)));
  assert.equal(bench.exportRun(subset).lineage?.parentRunId,root);
  // A fresh dataset setup has no shared objective identity, even on the very same snapshot.
  const independent=bench.start({...request,launchRequestId:randomUUID()});await present(bench.active).done;
  assert.notEqual(bench.detail(independent).lineage?.seriesId,first.seriesId);
  const count=dispatched;
  assert.equal(bench.start(named),root);
  assert.throws(()=>bench.start({...named,candidateIds:[models[1].id]}),/different setup/);
  assert.equal(dispatched,count);
  const fixtureDataset=present(bench.list().datasets.find(d=>d.pack==="manufacturing"));
  const fixtureModel=bench.list().fixtureId;
  const fixture=bench.start({mode:"dataset",datasetId:fixtureDataset.id,candidateIds:[fixtureModel]});await present(bench.active).done;
  assert.equal(bench.detail(fixture).lineage?.version,1);
  assert.throws(()=>bench.start({...request,launchRequestId:randomUUID(),lineageParentId:fixture}),/different evaluation workflow/);
  const revised=bench.import("reference","June receiving",jsonl.replaceAll('"v1"','"v2"'),
    {category:"Receiving",industry:"Manufacturing",family:"Receiving",parentId:datasetId,changeNote:"Updated the reference sampling period."});
  const foreign=bench.import("reference","Earnings review",jsonl.replaceAll("bearing","earnings"),
    {category:"Earnings",industry:"Financial Services",family:"Receiving"});
  const unrelated=bench.import("reference","Supplier audit",jsonl.replaceAll("bearing","supplier"),
    {category:"Receiving",industry:"Manufacturing",family:"Supplier assurance"});
  const beforeCrossScope=dispatched;
  for(const wrong of [foreign,unrelated])assert.throws(()=>bench.start({...request,datasetId:wrong,launchRequestId:randomUUID(),lineageParentId:root}),
    /different evaluation workflow or dataset family/);
  assert.equal(dispatched,beforeCrossScope);
  const updated=bench.start({...request,datasetId:revised,launchRequestId:randomUUID(),lineageParentId:root});await present(bench.active).done;
  assert.equal(bench.detail(updated).lineage?.seriesId,first.seriesId);assert.equal(bench.detail(updated).lineage?.parentRunId,root);
  assert.ok(bench.series.get(first.seriesId).entries.filter(e=>e.runId===updated).every(e=>e.comparison.includes("snapshot changed")));
  const beforeStorage=dispatched;
  const planned=bench.list().runs.length;
  bench.db.exec("CREATE TRIGGER reject_synthetic_version BEFORE INSERT ON run_series_versions BEGIN SELECT RAISE(ABORT,'Synthetic lineage storage failure'); END");
  assert.throws(()=>bench.start({...request,launchRequestId:randomUUID()}),/Synthetic lineage storage failure/);
  assert.equal(bench.list().runs.length,planned);assert.equal(bench.active,null);assert.equal(dispatched,beforeStorage);
});

test("migration is bounded, resumes in durable creation order, and preserves a previously repinned comparison",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec(`CREATE TABLE runs(id TEXT PRIMARY KEY,created TEXT,status TEXT,manifest TEXT);
      CREATE TABLE run_series(id TEXT PRIMARY KEY,name TEXT,base_run TEXT,base_candidate TEXT);
      CREATE TABLE run_series_members(series TEXT,run TEXT,candidate TEXT,created TEXT,receipt TEXT);
      CREATE TABLE quick_repeat_lineage(run TEXT PRIMARY KEY,series TEXT,request TEXT,request_hash TEXT,attached INTEGER);`);
    const archive=randomUUID(),ids=Array.from({length:70},()=>randomUUID()),family=randomUUID();
    const insert=db.prepare("INSERT INTO runs VALUES(?,'same-timestamp','completed',?)");
    for(const [n,run] of ids.entries()){
      insert.run(run,JSON.stringify({id:run,mode:"quick",fixture:false,candidates:[{id:"lane-a"},{id:"lane-b"}],title:"Legacy evaluation",
        approvedPrompt:{familyId:family},approvedPromptId:family,parentId:n===1?ids[0]:null}));
    }
    db.prepare("INSERT INTO run_series VALUES(?,?,?,?)").run(archive,"Curated deployment",ids[1],"lane-b");
    for(const [i,run] of ids.slice(0,2).entries()){
      db.prepare("INSERT INTO quick_repeat_lineage VALUES(?,?,?,NULL,1)").run(run,archive,i?randomUUID():null);
      db.prepare("INSERT INTO run_series_members VALUES(?,?,?,'old','original receipt')").run(archive,run,"lane-b");
    }
    const before=db.prepare("SELECT manifest FROM runs ORDER BY rowid").all();
    const old=new RunLineages(db);
    assert.equal(old.forRun(ids[31])?.version,32);assert.equal(old.forRun(ids[32]),undefined);
    const first=present(old.forRun(ids[0]));assert.notEqual(first.seriesId,archive);
    const resumed=new RunLineages(db);assert.equal(resumed.forRun(ids[63])?.version,64);
    assert.equal(resumed.restoreBatch(),false);
    assert.deepEqual(resumed.forRun(ids[69]),{...first,parentRunId:ids[68],version:70});
    assert.equal(db.prepare("SELECT base_run FROM run_series WHERE id=?").get(archive)?.base_run,ids[1]);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM run_series_members WHERE series=? AND receipt='original receipt'").get(archive)?.n,2);
    assert.deepEqual(db.prepare("SELECT manifest FROM runs ORDER BY rowid").all(),before);
  }finally{db.close();}
});

test("inconsistent historical memberships cannot mix fixture scope or an unrelated prompt family into a live baseline",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec(`CREATE TABLE runs(id TEXT PRIMARY KEY,created TEXT,status TEXT,manifest TEXT);
      CREATE TABLE run_series(id TEXT PRIMARY KEY,name TEXT,base_run TEXT,base_candidate TEXT);
      CREATE TABLE run_series_members(series TEXT,run TEXT,candidate TEXT,created TEXT,receipt TEXT);
      CREATE TABLE quick_repeat_lineage(run TEXT PRIMARY KEY,series TEXT,request TEXT,request_hash TEXT,attached INTEGER);`);
    const archive=randomUUID(),origin=randomUUID(),fixture=randomUUID(),other=randomUUID(),family=randomUUID();
    const items=[{id:origin,mode:"quick",fixture:false,family,parentId:null},{id:fixture,mode:"dataset",fixture:true,family,parentId:origin},
      {id:other,mode:"quick",fixture:false,family:randomUUID(),parentId:null}];
    db.prepare("INSERT INTO run_series VALUES(?,?,?,?)").run(archive,"Original saved comparison",origin,"A");
    for(const item of items){
      db.prepare("INSERT INTO runs VALUES(?,'before-upgrade','completed',?)").run(item.id,JSON.stringify({...item,title:"Same text",candidates:[{id:"A"}],
        approvedPromptId:item.family,approvedPrompt:{familyId:item.family},datasetId:item.fixture?"historic-snapshot":null}));
      db.prepare("INSERT INTO quick_repeat_lineage VALUES(?,?,?,NULL,1)").run(item.id,archive,item.parentId?randomUUID():null);
      db.prepare("INSERT INTO run_series_members VALUES(?,?,?,'old','original receipt')").run(archive,item.id,"A");
    }
    const migrated=new RunLineages(db),entries=items.map(item=>present(migrated.forRun(item.id)));
    assert.equal(new Set(entries.map(e=>e.seriesId)).size,3);
    assert.ok(entries.every((e,i)=>e.version===1 && e.baselineRunId===items[i].id && e.parentRunId===null));
    assert.equal(db.prepare("SELECT COUNT(*) n FROM run_series_members WHERE series=? AND receipt='original receipt'").get(archive)?.n,3);
    assert.equal(db.prepare("SELECT base_run FROM run_series WHERE id=?").get(archive)?.base_run,origin);
    assert.ok(entries.every(e=>e.seriesId!==archive));
  }finally{db.close();}
});
