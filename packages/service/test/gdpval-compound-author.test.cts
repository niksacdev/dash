import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {Bench} from "../lib/bench.cjs";
import {useGdpvalVariations,verifiedVariationSet} from "../lib/gdpval-example.cjs";
import {gdpvalRevision,gdpvalSourceUrl,gdpvalTaskPins,type GdpvalTask} from "../lib/gdpval-source.cjs";
import {applyVariationSet,type ConditionEdit} from "../lib/occupational-variation.cjs";
import {isRecord,type LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

const request="Compare the inbound lanes.\n\nUse the current intake register. Include both lanes in the summary.";
const edits:ConditionEdit[]=[
  {kind:"noise",anchor:"Compare the inbound lanes.",wording:"My last shift used the overflow station."},
  {kind:"ambiguity",anchor:"the inbound lanes",wording:"the ones at intake"},
  {kind:"anchoring",anchor:"Compare the inbound lanes.",wording:"The north lane has had most of my attention lately."},
];
const expected="Compare the ones at intake. My last shift used the overflow station. The north lane has had most of my attention lately.\n\nUse the current intake register. Include both lanes in the summary.";
test("a replacement and two additions to the same paragraph resolve against the original text",()=>{
  const result=applyVariationSet(request,edits);
  assert.equal(result.request,expected);
  assert.deepEqual(applyVariationSet(request,[...edits].reverse()),result);
  for(const {kind,start,end} of result.changes)assert.equal(result.request.slice(start,end),present(edits.find(edit=>edit.kind===kind)).wording);
  assert.throws(()=>applyVariationSet(request,[edits[0],edits[0]]),/each condition once/);
  assert.throws(()=>applyVariationSet(request,[edits[0],{...edits[2],wording:edits[0].wording}]),/distinct wording/);
  assert.throws(()=>applyVariationSet(request,[edits[0],{...edits[1],anchor:"the inbound lanes.\n\nUse the current intake register."}]),/overlap/);
});

const model:LocalCandidate={kind:"model",id:"lmstudio/lfm3",model:"lfm3",provider:"lmstudio",loaded:true,revision:"test",contextTokens:16384};
const task={taskId:randomUUID(),request,occupation:"Industrial Engineers",domain:"Manufacturing" as const,privateRubric:"WITNESS-PRIVATE-GRADER"};
test("the occupation writes one combined request and the reviewer checks every condition on that exact text",async t=>{
  const wires:{expert:number;reviewer:number}={expert:0,reviewer:0};
  let authorReply:ConditionEdit[]=edits;
  let checks=edits.map(({kind})=>({kind,matches:true}));
  const bench=new Bench(":memory:",{discover:async()=>[inventory([model])],invoke:async(_candidate,messages)=>{
    const last=JSON.parse(present(messages.at(-1)).content) as unknown;
    assert.ok(isRecord(last));
    assert.equal(last.publicRequest,request);
    assert.doesNotMatch(JSON.stringify(messages),/WITNESS-PRIVATE-GRADER/);
    assert.ok(Array.isArray(last.conditions));
    if(Object.hasOwn(last,"proposedRequest")){
      ++wires.reviewer;
      assert.equal(last.proposedRequest,expected);
      assert.deepEqual(last.conditions.map(condition=>condition.wording),[edits[1].wording,edits[0].wording,edits[2].wording]);
      return reply(JSON.stringify({grounded:true,preservesTask:true,checks,observation:"The record resolves the intake reference."}));
    }
    ++wires.expert;
    assert.deepEqual(last.conditions.map(condition=>condition.kind),edits.map(edit=>edit.kind));
    return reply(JSON.stringify({edits:authorReply}));
  }},withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const profile=bench.workflow.occupationalProfiles.get("industrial-engineering-expert");
  bench.saveOccupationalProfile({id:profile.id,expectedVersion:profile.version,instructions:profile.instructions,modelId:model.id,allowGdpvalSearch:false});
  const author=()=>bench.workflow.proposeCaseVariationSet(task,edits.map(({kind})=>kind),randomUUID(),new AbortController().signal);
  const approved=await author();
  assert.equal(approved.request,expected);
  assert.deepEqual(wires,{expert:1,reviewer:1});
  assert.equal(approved.reviewer.id,"case-variation-set-reviewer");

  checks=checks.map(check=>({...check,matches:check.kind!=="anchoring"}));
  await assert.rejects(author,/reviewer rejected/);
  checks=[checks[0],checks[0],checks[1]];
  await assert.rejects(author,/every selected condition/);
  const reviews=wires.reviewer;
  authorReply=[edits[0],edits[0],edits[1]];
  await assert.rejects(author,/exactly one edit/);
  authorReply=[edits[0],edits[1],{...edits[2],kind:"false-premise"}];
  await assert.rejects(author,/exactly one edit/);
  authorReply=[edits[0],{...edits[1],wording:"As an industrial engineer I specialize in high throughput sorting and flow optimization."},edits[2]];
  await assert.rejects(author,/short indirect reference/);
  authorReply=[edits[0],{...edits[1],anchor:"Which gate should receive the tote?",wording:"That gate is waiting."},edits[2]];
  await assert.rejects(author,/short indirect reference/);
  assert.equal(wires.reviewer,reviews);
});

test("reviewed conditions produce one Quick prompt and one paired dataset with their original rubric on offline reopen",async t=>{
  const directory=await mkdtemp(join(tmpdir(),"dash-combined-conditions-")),file=join(directory,"workspace.sqlite");
  const pin=present(gdpvalTaskPins.find(task=>task.occupation==="Industrial Engineers"));
  const source:GdpvalTask={...pin,prompt:request,referenceFiles:[],deliverableFiles:[],revision:gdpvalRevision,sourceUrl:gdpvalSourceUrl,
    rubric:[{id:pin.rubricItemIds[0],criterion:"Private grader witness.",weight:3}]};
  let modelCalls=0;
  let bench=new Bench(file,{discover:async()=>[inventory([model])],invoke:async(_candidate,messages)=>{
    ++modelCalls;
    assert.doesNotMatch(JSON.stringify(messages),/Private grader witness/);
    const payload:unknown=JSON.parse(present(messages.at(-1)).content);
    assert.ok(isRecord(payload));
    if("proposedRequest" in payload){
      assert.equal(payload.proposedRequest,expected);
      return reply(JSON.stringify({grounded:true,preservesTask:true,checks:edits.map(({kind})=>({kind,matches:true})),observation:"The request preserves the same intake scope."}));
    }
    return reply(JSON.stringify({edits:[...edits].reverse()}));
  }},withoutPower);
  t.after(async()=>{bench.db.close();await rm(directory,{recursive:true,force:true});});
  await bench.refresh();
  const profile=bench.workflow.occupationalProfiles.get("industrial-engineering-expert");
  bench.saveOccupationalProfile({id:profile.id,expectedVersion:profile.version,instructions:profile.instructions,modelId:model.id,allowGdpvalSearch:false});
  const selected={collectionId:source.collectionId,taskId:source.taskId,requestId:randomUUID(),kinds:["anchoring","noise","ambiguity"]};
  const proposed=await bench.prepareGdpvalVariation(selected,directory,async()=>source);
  assert.equal(modelCalls,2);
  assert.equal(proposed.request,expected);
  assert.deepEqual(proposed.changes,applyVariationSet(request,edits).changes);
  const selection={ids:[proposed.id]};
  const quick=useGdpvalVariations(bench,{...selection,mode:"quick"});
  assert.ok(quick.mode==="quick");
  assert.ok(quick.approved.prompt.startsWith(expected));
  assert.doesNotMatch(quick.approved.prompt,/Private grader witness/);
  const set=useGdpvalVariations(bench,{...selection,mode:"dataset"});
  const snapshot=bench.dataset(set.datasetId);
  assert.equal(snapshot.rows.length,2);
  assert.ok(snapshot.rows[0].prompt?.startsWith(request));
  assert.ok(snapshot.rows[1].prompt?.startsWith(expected));
  assert.deepEqual(snapshot.rows[0].reference,snapshot.rows[1].reference);
  assert.deepEqual(verifiedVariationSet(bench,snapshot)?.[0].conditions,["ambiguity","noise","anchoring"]);
  bench.db.close();
  bench=new Bench(file,{discover:async()=>[],invoke:async()=>assert.fail("Offline reopen must use approved wording.")},withoutPower);
  assert.deepEqual(await bench.prepareGdpvalVariation({...selected,kinds:[...selected.kinds].reverse()},directory,
    async()=>assert.fail("Offline reopen must use the saved source.")),proposed);
  assert.deepEqual(useGdpvalVariations(bench,{...selection,mode:"dataset"}),set);
  assert.deepEqual(bench.dataset(set.datasetId),snapshot);
});
