import assert from "node:assert/strict";
import {test} from "node:test";
import {agentPin,loadAgent} from "../agents/registry.cjs";
import {extractGdpvalKnowledge,gdpvalKnowledgeExtractorId,validateGdpvalObservation} from "../lib/gdpval-knowledge-extractor.cjs";
import type {GdpvalTask} from "../lib/gdpval-source.cjs";
import type {LocalCandidate,RuntimeAdapters} from "../lib/runtime-types.cjs";
import {reply} from "./runtime-fixtures.cjs";

const item="ee329311-c5e0-4025-87ef-e83a6402c380", other="33e03471-9493-4cd3-bfa4-1deb94471247";
const task:GdpvalTask={taskId:"68128e2f-a4b2-4b99-8616-9fdff519d73d",collectionId:"manufacturing",title:"Review a synthetic packet",
  sector:"Manufacturing",occupation:"Synthetic operator",prompt:"Inspect the replacement unit for synthetic lot M441 before scheduling its handoff to the operations team.",
  referenceFiles:[],deliverableFiles:["withheld-answer.pdf"],rubric:[{id:item,criterion:"Identifies the signature authorizing any escalation and verifies the date of the observed release.",weight:4},
    {id:other,criterion:"Includes a documented inventory of affected controllers.",weight:2}],originalRubricCount:4,revision:"a".repeat(40),sha256:"b".repeat(64),sourceUrl:"https://example.org"};
const model:LocalCandidate={kind:"model",id:"lmstudio/local-chat",model:"local-chat",provider:"lmstudio",loaded:true,revision:"fixture-rev1"};
const draft={principle:"Tie each release to a named authorization.",appliesWhen:"A change in custody depends on a signed approval.",evidence:"A dated signature identifies who released the item."};
const proposal={...draft,citations:[{item:1,anchor:"signature authorizing"}]};
const checked={...draft,itemIds:[item]};
function adapters(invoke:RuntimeAdapters["invoke"]):RuntimeAdapters {return {invoke,discover:async()=>assert.fail("Use the selected model directly.")};}

test("the source selector reads the job and the author only sees its selected published criteria",async()=>{
  let calls=0;
  const runtime=adapters(async(served,messages,options)=>{
    calls++;assert.equal(served,model);assert.equal(options.planning,true);assert.ok(options.structured);
    const payload=JSON.parse(messages[1].content);
    assert.ok(!messages.some(m=>m.content.includes("withheld-answer.pdf")||m.content.includes(task.sha256)||m.content.includes(item)));
    if(payload.professionalRequest){
      assert.deepEqual(payload,{occupation:task.occupation,sector:task.sector,professionalRequest:task.prompt,
        criteria:task.rubric.map(({criterion},i)=>({item:i+1,criterion}))});
      return reply('{"items":[1]}');
    }
    assert.deepEqual(payload,{occupation:task.occupation,sector:task.sector,selectedCriteria:[{item:1,criterion:task.rubric[0].criterion}]});
    assert.ok(!messages.some(m=>m.content.includes(task.prompt)||m.content.includes(task.rubric[1].criterion)));
    return reply(JSON.stringify({observations:[proposal]}));
  });
  const result=await extractGdpvalKnowledge(task,model,runtime,AbortSignal.timeout(3000));
  assert.equal(calls,2);
  assert.deepEqual(result,{observations:[checked],model:{id:model.id,model:model.model,provider:model.provider,revision:"fixture-rev1"},
    extractor:agentPin(loadAgent(gdpvalKnowledgeExtractorId))});
  assert.equal(Object.hasOwn(result.observations[0],"citations"),false);
});

test("typographic punctuation preserves cited words and a malformed sibling does not discard a supported observation",async()=>{
  const source={...task,rubric:[{...task.rubric[0],criterion:"A signed sign‐off identifies the individual authorizing a release."}]};
  const runtime=adapters(async(_model,messages)=>JSON.parse(messages[1].content).professionalRequest?reply('{"items":[1]}'):
    reply(JSON.stringify({observations:[{principle:"broken"},
      {...draft,evidence:"The signed register identifies the owner of the release.",citations:[{item:1,anchor:"unmatched spelling"},{item:1,anchor:"SIGNED sign-off"}]}]})));
  const result=await extractGdpvalKnowledge(source,model,runtime,AbortSignal.timeout(3000));
  assert.equal(result.observations.length,1);
  assert.deepEqual(result.observations[0].itemIds,[item]);
});

test("unselected criteria, invented citations and copied source content cannot become observations",async()=>{
  for(const value of [{...proposal,citations:[{item:2,anchor:"affected controllers"}]},
    {...proposal,citations:[{item:1,anchor:"unobserved source material"}]},{...proposal,principle:task.prompt}]){
    let calls=0;
    const runtime=adapters(async(_model,messages)=>{
      calls++;return JSON.parse(messages[1].content).professionalRequest?reply('{"items":[1]}'):reply(JSON.stringify({observations:[value]}));
    });
    await assert.rejects(extractGdpvalKnowledge(task,model,runtime,AbortSignal.timeout(3000)),/verifiable occupational guidance/);
    assert.equal(calls,3,"one selection and at most one corrective generation");
  }
});

test("source selection can abstain, and unknown or duplicate selections never start an authoring request",async()=>{
  for(const items of [[],[4],[1,1]]){
    const runtime=adapters(async(_model,messages)=>{assert.ok(JSON.parse(messages[1].content).professionalRequest);return reply(JSON.stringify({items}));});
    const work=extractGdpvalKnowledge(task,model,runtime,AbortSignal.timeout(3000));
    if(items.length)await assert.rejects(work,/verifiable occupational guidance/);
    else assert.deepEqual((await work).observations,[]);
  }
});

test("SME edits retain original IDs, use occupational vocabulary and cannot copy a case answer, source passage, credential or request",()=>{
  assert.deepEqual(validateGdpvalObservation(checked,task),checked);
  assert.throws(()=>validateGdpvalObservation({...checked,itemIds:[task.taskId]},task),/this published task/);
  assert.throws(()=>validateGdpvalObservation({...checked,itemIds:[item,item]},task),/distinct/);
  assert.throws(()=>validateGdpvalObservation({...checked,principle:"IDENTIFIES THE SIGNATURE AUTHORIZING ANY ESCALATION AND VERIFIES an approval."},task),/new wording/);
  assert.throws(()=>validateGdpvalObservation({...checked,principle:task.rubric[1].criterion},task),/new wording/);
  const withAlternatives={...task,prompt:"Compare several inspection approaches (e.g., thermography, acoustic sampling, controller inventory)."};
  assert.ok(validateGdpvalObservation({...checked,appliesWhen:"A transfer includes controller inventory and depends on a signed approval."},withAlternatives));
  assert.throws(()=>validateGdpvalObservation({...checked,principle:"Prefer thermography whenever the signature is present."},withAlternatives),/example in the assignment/);
  assert.throws(()=>validateGdpvalObservation({...checked,evidence:"Include password=private-fixture in the observation."},task),/credentials/);
  assert.throws(()=>validateGdpvalObservation({principle:"Route affected robots to another cell.",evidence:"Use a sensor register.",appliesWhen:"A cable is disconnected.",itemIds:[item]},task),/vocabulary/);
});

test("missing evidence, unloaded or decision models, and cancellation spend no inference tokens",async()=>{
  const runtime=adapters(async()=>assert.fail("Must not invoke a model"));
  for(const invalid of [{...model,loaded:false},{...model,provider:"d1-omni" as const}])
    await assert.rejects(extractGdpvalKnowledge(task,invalid,runtime,AbortSignal.timeout(3000)),/local chat model/);
  await assert.rejects(extractGdpvalKnowledge({...task,referenceFiles:["missing.csv"]},model,runtime,AbortSignal.timeout(3000)),/verified text task/);
  const controller=new AbortController();controller.abort();
  await assert.rejects(extractGdpvalKnowledge(task,model,runtime,controller.signal),{name:"AbortError"});
});
