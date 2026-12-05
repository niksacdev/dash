import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {test} from "node:test";
import {cp,copyFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Bench} from "../lib/bench.cjs";
import {exampleBindings,loadAutomotiveExample,verifyExampleBindings} from "../lib/automotive-example.cjs";
import {caseMessages,referencePack} from "../lib/evaluation-cases.cjs";
import {panelRuleIds} from "../lib/automotive-panel.cjs";
import {d1Panel} from "../lib/automotive-visual-contract.cjs";
import type {InvokeOptions,LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

test("bundled part evidence, private key and published grader versions stay together through repeated setup",async t=>{
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>{throw Error("Preparing a bundled example must not dispatch inference.");}},withoutPower);
  t.after(()=>bench.db.close());
  // The Electron smoke covers actual PNG decoding. Here the stand-in encodes source identity in the saved frame.
  const normalize=(bytes:Buffer)=>Buffer.concat([Buffer.from([255,216]),createHash("sha256").update(bytes).digest(),Buffer.from([255,217])]);
  const quick=await loadAutomotiveExample(bench,"quick",false,normalize);
  const repeated=await loadAutomotiveExample(bench,"quick",false,normalize);
  const noisy=await loadAutomotiveExample(bench,"quick",true,normalize);
  assert.ok(quick.mode==="quick" && repeated.mode==="quick" && noisy.mode==="quick");
  assert.equal(quick.approved.id,repeated.approved.id);assert.deepEqual(repeated.visualEvidence,quick.visualEvidence);
  assert.deepEqual(quick.graderIds,panelRuleIds);assert.equal(quick.expectedAnswer,noisy.expectedAnswer);
  assert.deepEqual(quick.visualEvidence,noisy.visualEvidence);assert.notEqual(quick.approved.id,noisy.approved.id);
  assert.doesNotMatch(quick.approved.prompt,/DR-44R/);assert.match(noisy.approved.prompt,/DR-44R/);
  assert.equal(quick.approved.prompt.includes(quick.expectedAnswer),false);
  const dataset=await loadAutomotiveExample(bench,"dataset",false,normalize);
  assert.ok(dataset.mode==="dataset");const snapshot=bench.dataset(dataset.datasetId);
  assert.equal(snapshot.rows.length,4);
  assert.deepEqual(dataset.visualEvidence.map(row=>bench.visualEvidence.describe(row.evidenceId).frames.length),[1,4,1,1]);
  const clip=bench.visualEvidence.describe(dataset.visualEvidence[1]!.evidenceId);
  assert.equal(clip.kind,"sampled-video");assert.deepEqual(clip.frames.map(frame=>frame.timestampMs),[0,500,1000,1500]);
  assert.deepEqual(dataset.visualEvidence,exampleBindings(bench.db)[dataset.datasetId]);
  for(const row of snapshot.rows){
    const turns=caseMessages({pack:referencePack},row);
    assert.equal(turns.length,1);assert.equal(turns[0]?.content,row.prompt);
    assert.ok(!JSON.stringify(turns).includes(JSON.stringify(row.reference)));
  }
  assert.doesNotThrow(()=>verifyExampleBindings(bench.db,dataset.datasetId,snapshot.rows.map(r=>r.case_id),dataset.visualEvidence));
  assert.throws(()=>verifyExampleBindings(bench.db,dataset.datasetId,["panel-01"],[{caseId:"panel-01",evidenceId:clip.evidenceId}]),/original door-panel image/);
  bench.db.prepare("DELETE FROM bundled_panel_evidence WHERE subject=?").run(quick.approved.id);
  assert.throws(()=>verifyExampleBindings(bench.db,quick.approved.id,["prompt"],quick.visualEvidence),/original door-panel image/);
});

test("a valid PNG from a different panel or clip position cannot acquire the released answer key",async t=>{
  const fixture=await mkdtemp(join(tmpdir(),"dash-panel-swap-"));
  t.after(()=>rm(fixture,{recursive:true,force:true}));
  const packaged=join(__dirname,"..","examples","automotive-panel");
  await cp(packaged,fixture,{recursive:true});
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("Unexpected dispatch")},withoutPower);
  t.after(()=>bench.db.close());
  let calls=0;
  const normalize=(bytes:Buffer)=>{
    calls++;
    return Buffer.concat([Buffer.from([255,216]),createHash("sha256").update(bytes).digest(),Buffer.from([255,217])]);
  };
  await copyFile(join(fixture,"panel-03.png"),join(fixture,"panel-01.png"));
  await assert.rejects(loadAutomotiveExample(bench,"quick",false,normalize,fixture),/panel-01\.png does not match its verified release/);
  assert.equal(calls,0);assert.deepEqual(exampleBindings(bench.db),{});
  await copyFile(join(packaged,"panel-01.png"),join(fixture,"panel-01.png"));
  await copyFile(join(fixture,"sample-frames","panel-02-0000ms.png"),join(fixture,"sample-frames","panel-02-0500ms.png"));
  await assert.rejects(loadAutomotiveExample(bench,"dataset",false,normalize,fixture),/0500ms\.png does not match its verified release/);
  assert.deepEqual(exampleBindings(bench.db),{});
});

test("missing fixture files have a path-free recovery message",async t=>{
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>{throw Error("Unexpected inference");}},withoutPower);
  t.after(()=>bench.db.close());
  await assert.rejects(loadAutomotiveExample(bench,"quick",false,()=>Buffer.alloc(0),join(tmpdir(),"private-fixture-"+randomUUID())),{
    message:"A packaged automotive inspection file is unavailable. Reinstall DASH to restore the example.",
  });
});

test("native decision budgets reject explicit or saved caps before either lane starts and record only generative allocations",async t=>{
  const native:LocalCandidate={kind:"model",provider:"d1-omni",id:d1Panel.id,model:d1Panel.model,vision:true,loaded:true};
  const chat:LocalCandidate={kind:"model",provider:"lmstudio",id:"lmstudio/lfm",model:"lfm",vision:true,loaded:true};
  const calls:{id:string;options:InvokeOptions}[]=[];
  const bench=new Bench(":memory:",{discover:async()=>[inventory([native]),inventory([chat])],invoke:async(c,_messages,options)=>{
    calls.push({id:c.id,options});
    return reply('{"findings":[],"unassessable_zones":[]}');
  }},withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const normalize=(bytes:Buffer)=>Buffer.concat([Buffer.from([255,216]),createHash("sha256").update(bytes).digest(),Buffer.from([255,217])]);
  const quick=await loadAutomotiveExample(bench,"quick",false,normalize);
  const dataset=await loadAutomotiveExample(bench,"dataset",false,normalize);
  assert.ok(quick.mode==="quick" && dataset.mode==="dataset");
  const candidateIds=[native.id,chat.id];
  const qr={mode:"quick" as const,approvedPromptId:quick.approved.id,visualEvidence:quick.visualEvidence,candidateIds,inspectionOnly:true as const};
  const dr={mode:"dataset" as const,datasetId:dataset.datasetId,visualEvidence:dataset.visualEvidence,graderIds:dataset.graderIds,candidateIds};
  for(const request of [qr,dr]){
    await assert.rejects(bench.startReviewed({...request,outputCap:1},async()=>false),/Remove explicit token limits/);
    assert.throws(()=>bench.start({...request,inputCap:1}),/Remove explicit token limits/);
  }
  const draftId=randomUUID();
  const saved=bench.workflow.restorePrepared({draftId,parentId:null,mode:"quick",title:"Inspect panel",domain:"Manufacturing",
    objective:quick.approved.objective,prompt:quick.approved.prompt,metrics:[],requirements:[],outputCap:1},draftId,"quick","");
  const approved=bench.workflow.approve({draftId:saved.draftId,prompt:saved.prompt});
  const previews=await bench.previewQuickBudget(approved.id,candidateIds);
  assert.equal(previews[0]?.status,"blocked");
  await assert.rejects(bench.startReviewed({...qr,approvedPromptId:approved.id},async()=>false),/Remove explicit token limits/);
  assert.equal(calls.length,0);assert.equal(bench.list().runs.length,0);
  const mixed=await bench.startReviewed(qr,async()=>false);
  await present(bench.active).done;
  const run=bench.detail(mixed);
  assert.equal(run.status,"completed",run.manifest.error);assert.equal(calls.length,2);
  const nativeCall=present(calls.find(call=>call.id===native.id)),chatCall=present(calls.find(call=>call.id===chat.id));
  assert.ok(!Object.hasOwn(nativeCall.options,"maxTokens") && !Object.hasOwn(nativeCall.options,"sampling"));
  assert.ok((chatCall.options.maxTokens ?? 0)>0);assert.equal(chatCall.options.sampling?.temperature,0);
  assert.deepEqual(run.manifest.outputPolicy?.candidateIds,[chat.id]);
  const recorded=present(run.results.find(r=>r.candidateId===native.id));
  assert.equal(recorded.guardrail?.status,"not-applicable");assert.equal(recorded.guardrail.outputReserve,null);
  assert.match(recorded.guardrail.message,/no generation budget or sampling controls/);
  assert.equal(recorded.telemetry?.input_tokens,null);assert.equal(recorded.telemetry?.output_tokens,null);assert.equal(recorded.telemetry?.first_token_ms,null);
  assert.equal(run.results.find(r=>r.candidateId===chat.id)?.guardrail?.outputReserve,chatCall.options.maxTokens);
  bench.db.prepare("UPDATE runs SET manifest=json_set(manifest,'$.tokenBudget.outputCap',1) WHERE id=?").run(mixed);
  await assert.rejects(bench.startReviewed({mode:"quick",repeatOf:mixed,repeatRequestId:randomUUID(),candidateIds},async()=>false),/Remove explicit token limits/);
  assert.equal(calls.length,2);
  const solo=await bench.startReviewed({...dr,candidateIds:[native.id]},async()=>false);
  await present(bench.active).done;
  const nativeRun=bench.detail(solo);
  assert.equal(nativeRun.status,"completed",nativeRun.manifest.error);
  assert.deepEqual(nativeRun.manifest.parameters,{});assert.equal(nativeRun.manifest.outputPolicy,null);
  assert.equal(nativeRun.results.length,4);assert.ok(nativeRun.results.every(r=>r.guardrail?.outputReserve===null));
});
