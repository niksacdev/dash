import {temporaryDatabaseDirectory} from "./temporary-database-fixture.cjs";
import {designGraderPlan} from "../lib/grader-designer.cjs";
import assert from "node:assert/strict";
import {test} from "node:test";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {Bench} from "../lib/bench.cjs";
import {gdpvalCatalog,loadGdpvalExample,previewGdpvalTask,savedGdpvalTask} from "../lib/gdpval-example.cjs";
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

test("source selection is read-only and explicit approval pins the exact weighted rubric across an offline reopen",async t=>{
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("Review makes no model calls.")},withoutPower);
  t.after(()=>bench.db.close());
  const original=sourceCase(source.taskId);
  const excluded={id:"9db930ab-6bf4-4231-98f1-083adec7b554",criterion:"Excluded artifact marker",points:-2};
  const scored=original.rubric.map(item=>({id:item.id,points:item.weight,criterion:item.criterion}));
  const read=async()=>({...original,originalRubricCount:3,publishedRubric:[excluded,...scored]});
  const request={collectionId:source.collectionId,taskId:source.taskId};
  const count=()=>bench.db.prepare("SELECT COUNT(*) AS n FROM outcome_prompts").get()?.n;
  const storedCounts=()=>["outcome_prompts","datasets","dataset_catalog","gdpval_snapshots"].map(table=>
    bench.db.prepare("SELECT count(*) AS n FROM "+table).get()?.n);
  const before=storedCounts();
  const preview=await previewGdpvalTask(bench,request,"unused",read);
  assert.deepEqual(preview.rubricItems,scored);assert.deepEqual(preview.publishedRubric,[excluded,...scored]);
  assert.equal(preview.prompt,original.prompt);assert.equal(count(),0);
  await assert.rejects(loadGdpvalExample(bench,quickRequest,"unused",read,true),/approve its source rubric/);
  await assert.rejects(loadGdpvalExample(bench,{...quickRequest,reviewDigest:"a".repeat(64)},"unused",read,true),/changed after preview/);
  assert.deepEqual(storedCounts(),before,"A stale preview must leave the catalogue, bindings and approvals untouched.");
  const accepted=await loadGdpvalExample(bench,{...quickRequest,reviewDigest:preview.reviewDigest},"unused",read,true);
  assert.equal(count(),1);assert.ok(accepted.mode==="quick");assert.ok(!accepted.approved.prompt.includes("marker"));
  assert.ok(!JSON.stringify(bench.dataset(accepted.datasetId).rows).includes(excluded.criterion));
  const after=storedCounts();
  await assert.rejects(loadGdpvalExample(bench,{...quickRequest,reviewDigest:"b".repeat(64)},"unused",read,true),/changed after preview/);
  assert.deepEqual(storedCounts(),after);
  const saved=await previewGdpvalTask(bench,{datasetId:accepted.datasetId,taskId:source.taskId},"unused",async(_id,_dir,options)=>{
    assert.equal(options?.offline,true);throw Error("No full source in local cache.");
  });
  assert.deepEqual(saved.rubricItems,scored);assert.equal(saved.publishedRubric,undefined);
  assert.equal(saved.totalRubricItems,3);assert.equal(saved.reviewDigest,preview.reviewDigest);
  assert.equal(count(),1);
});

test("occupational slices pin every original task and its own weights while legacy approvals retain their single-case snapshot",async t=>{
  const {directory:dir,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-occupation-slice-");
  const db=join(dir,"profile.sqlite");let bench=new Bench(db);closeAfterTest(()=>bench.db.close());
  const catalog=present(gdpvalCatalog().find(c=>c.id==="automotive"));
  const [first,second]=catalog.tasks;assert.ok(first && second);
  const reads:string[]=[];
  const read=async(id:string)=>{reads.push(id);const task=sourceCase(id);return {...task,prompt:"Public request "+id,
    rubric:task.rubric.map(item=>({...item,criterion:"Private "+id+" "+item.criterion,weight:id===second.id?2:item.weight}))};};
  const older=await loadGdpvalExample(bench,{mode:"quick",collectionId:catalog.id,taskId:first.id},dir,read);
  assert.ok(older.mode==="quick");assert.equal(bench.dataset(older.datasetId).rows.length,1);
  const reviews=await Promise.all(catalog.tasks.map(async task=>{
    const preview=await previewGdpvalTask(bench,{collectionId:catalog.id,taskId:task.id},dir,read);
    return {taskId:task.id,reviewDigest:preview.reviewDigest};
  }));
  const selection={mode:"dataset",collectionId:catalog.id,scope:"occupation"};
  await assert.rejects(loadGdpvalExample(bench,{...selection,reviewed:reviews.slice(0,1)},dir,read,true),/every task/);
  const added=await loadGdpvalExample(bench,{...selection,reviewed:reviews},dir,read,true);
  assert.notEqual(older.datasetId,added.datasetId);
  const rows=bench.dataset(added.datasetId).rows;
  assert.deepEqual(rows.map(r=>r.case_id),catalog.tasks.map(task=>task.id));
  assert.deepEqual(rows[0],bench.dataset(older.datasetId).rows[0]);
  assert.deepEqual(rows.map(r=>readGdpvalRubric(r.reference).items.map(item=>item.points)),[[3,7],[2,2]]);
  for(const row of rows){assert.ok(!row.prompt?.includes("Private"));assert.equal(readGdpvalRubric(row.reference).taskId,row.case_id);}
  bench.db.close();bench=new Bench(db);
  const offline=async()=>assert.fail("Both snapshots must reopen from SQLite");
  const reopened=await loadGdpvalExample(bench,{...selection,reviewed:reviews},dir,offline,true);
  assert.equal(reopened.datasetId,added.datasetId);
  const original=await loadGdpvalExample(bench,{mode:"quick",collectionId:catalog.id,taskId:first.id},dir,offline);
  assert.ok(original.mode==="quick");assert.equal(original.approved.id,older.approved.id);
  const recovered=await previewGdpvalTask(bench,{datasetId:original.datasetId,taskId:first.id},dir,offline);
  assert.equal(recovered.reviewDigest,reviews[0]?.reviewDigest);
});

test("a restored occupation snapshot supplies both Quick and knowledge extraction with its original single-case rows offline",async t=>{
  const {directory:dir,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-slice-restore-");
  const db=join(dir,"profile.sqlite");let bench=new Bench(db);closeAfterTest(()=>bench.db.close());
  const catalog=present(gdpvalCatalog().find(c=>c.id==="financial-services"));
  const slice=await loadGdpvalExample(bench,{mode:"dataset",scope:"occupation",collectionId:catalog.id},dir,async id=>sourceCase(id));
  const rows=bench.dataset(slice.datasetId).rows;
  assert.equal(rows.length,2);
  assert.equal(bench.db.prepare("SELECT count(*) AS n FROM gdpval_snapshots").get()?.n,1);
  bench.db.close();bench=new Bench(db);
  const offline=async()=>assert.fail("A saved occupation snapshot already supplies every requested source row.");
  for(const [i,task] of catalog.tasks.entries()){
    const request={collectionId:catalog.id,taskId:task.id};
    const info=await previewGdpvalTask(bench,request,dir,async(_id,_cache,options)=>{
      assert.equal(options?.offline,true);throw Error("No optional raw source in this profile.");
    });
    const selected=i===0?await loadGdpvalExample(bench,{mode:"quick",...request,reviewDigest:info.reviewDigest},dir,offline,true):
      await loadGdpvalExample(bench,{mode:"dataset",...request},dir,offline);
    assert.notEqual(selected.datasetId,slice.datasetId);
    assert.deepEqual(bench.dataset(selected.datasetId).rows,[rows[i]]);
    assert.equal(savedGdpvalTask(bench,selected.datasetId,task.id).taskId,task.id);
  }
});

test("GDPval setup persists one verified snapshot and identical shared source for Quick and Dataset after restart",async t=>{
  const {directory:dir,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-gdpval-setup-");
  const adapters:RuntimeAdapters={discover:async()=>[],invoke:async()=>assert.fail("Browsing should never invoke a model.")};
  const file=join(dir,"profile.sqlite");
  let bench=new Bench(file,adapters,withoutPower);
  closeAfterTest(()=>bench.db.close());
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
  const purchasing=present(gdpvalTaskPins.find(pin=>pin.collectionId==="automotive"));
  const sourcing=await loadGdpvalExample(bench,{mode:"quick",taskId:purchasing.taskId,collectionId:purchasing.collectionId},"",async id=>sourceCase(id));
  assert.ok(sourcing.mode==="quick");
  const options=bench.quickGraderOptions(sourcing.approved.id);
  const panel=options.catalogueOnly.find(g=>g.type==="catalog" && g.ruleKey.startsWith("automotive-"));
  assert.ok(panel,"An automotive panel check remains discoverable for this manufacturing source");
  assert.match(options.setupIssues[panel.id] ?? "",/published GDPval criteria/);
  assert.ok(!options.recommended.some(g=>g.id===panel.id));
  const datasetOptions=bench.datasetGraderOptions(sourcing.datasetId);
  assert.ok(datasetOptions.setupIssues[panel.id]);
  assert.ok(!datasetOptions.recommended.some(g=>g.id===panel.id));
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

test("occupational questions pin their own input and written checkpoints across Quick, Dataset and offline preview",async t=>{
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("No inference during setup")},withoutPower);
  t.after(()=>bench.db.close());
  const read=async(id:string)=>{
    const pin=present(gdpvalTaskPins.find(p=>p.taskId===id));
    return {...sourceCase(id),rubric:pin.rubricItemIds.map((id,index)=>({id,criterion:"Private scoring checkpoint "+index,weight:index+1}))};
  };
  for(const collection of gdpvalCatalog()){
    const written=collection.tasks.filter(task=>task.writtenTitle);
    assert.ok(written.length);
    const reviewed=await Promise.all(written.map(async task=>{
      const key={collectionId:collection.id,taskId:task.id};
      const pin=present(gdpvalTaskPins.find(p=>p.taskId===task.id)?.writtenQuestion);
      const source=await previewGdpvalTask(bench,key,"",read);
      const question=await previewGdpvalTask(bench,{...key,format:"written"},"",read);
      assert.equal(question.prompt,pin.prompt);assert.equal(question.publishedPrompt,source.prompt);
      assert.deepEqual(question.rubricItems?.map(item=>item.id),pin.rubricItemIds);
      assert.notEqual(question.reviewDigest,source.reviewDigest);
      assert.ok(!pin.prompt.includes("Private scoring checkpoint"));
      const launch={mode:"quick",...key,format:"written"};
      await assert.rejects(loadGdpvalExample(bench,{...launch,reviewDigest:source.reviewDigest},"",read,true),/changed after preview/);
      const original=await loadGdpvalExample(bench,{mode:"quick",...key,reviewDigest:source.reviewDigest},"",read,true);
      const quick=await loadGdpvalExample(bench,{...launch,reviewDigest:question.reviewDigest},"",read,true);
      assert.ok(quick.mode==="quick" && original.mode==="quick");
      assert.equal(quick.approved.prompt,question.prompt);assert.notEqual(quick.datasetId,original.datasetId);
      return {taskId:task.id,reviewDigest:present(question.reviewDigest)};
    }));
    const loaded=await loadGdpvalExample(bench,{mode:"dataset",collectionId:collection.id,format:"written",scope:"occupation",reviewed},"",read,true);
    const dataset=bench.dataset(loaded.datasetId);
    assert.deepEqual(dataset.rows.map(row=>row.case_id),written.map(task=>task.id));
    for(const row of dataset.rows){
      const saved=await previewGdpvalTask(bench,{datasetId:dataset.id,taskId:row.case_id},"",async()=>{throw Error("Offline")});
      assert.ok(saved.writtenQuestion);assert.equal(saved.prompt,row.prompt);assert.deepEqual(saved.rubricItems,readGdpvalRubric(row.reference).items);
    }
    for(const omitted of collection.tasks.filter(row=>!row.writtenTitle)){
      await assert.rejects(previewGdpvalTask(bench,{collectionId:collection.id,taskId:omitted.id,format:"written"},"",read),/no standalone written question/);
    }
  }
});
