import {createWorkspaceService} from "../lib/workspace-runtime.cjs";
import {temporaryDatabaseDirectory} from "./temporary-database-fixture.cjs";
import {acceptedNoiseReview,inspectionAside,inspectionRecollection,fixtureScene} from "./noise-fixture.cjs";
import {WorkbenchDrafts} from "../lib/workbench-drafts.cjs";
import {hash} from "../lib/packs.cjs";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {AsyncLocalStorage} from "node:async_hooks";
import {auditReply} from "./audit-fixture.cjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {graderEvidence} from "../lib/evaluation-cases.cjs";
import {exportDiagnostics,operatorRunDetail} from "../lib/export-diagnostics.cjs";
import {historicalOpenFailure} from "../lib/judge-readiness.cjs";
import { Bench } from "../lib/bench.cjs";
import {launchEvaluation} from "../lib/evaluation-launch.cjs";

import { opikJudgeRequest, judgeEvidence } from "./opik-judge-fixture.cjs";
import { inventory,reply,withoutPower,present } from "./runtime-fixtures.cjs";
import type { TestContext } from "node:test";
import type { LocalCandidate,RuntimeAdapters } from "../lib/runtime-types.cjs";
import type { GraderDefinition } from "../lib/grader-types.cjs";
import type { StartRun } from "../lib/run-types.cjs";
import {z} from "zod";

const requestProperties=z.object({properties:z.record(z.string(),z.unknown())});

const epsMetric="GAAP EPS source agreement";
const periodMetric="Reporting period citation";
const epsCriterion="The answer gives the GAAP EPS stated in the supplied release.";
const periodCriterion="The answer explicitly names a reporting period.";
async function setup(t:TestContext,paired=false,candidateAnswer?:(model:string)=>string,echoReference=false,file=":memory:",
  closeAfterTest=(close:()=>void)=>t.after(close)) {
  const models = ["lfm3-1.7b","lane-b","local-judge"].map((model):LocalCandidate => ({
    id:"lmstudio/" + model, provider:"lmstudio", kind:"model", model, revision:"weights-v1", loaded:true,
  }));
  const judgeCalls:Record<string,unknown>[] = [];
  const candidateCalls:string[]=[];
  const adapters:RuntimeAdapters = {
    discover:async () => [inventory(models)],
    async invoke(model, messages, options) {
      if (options.planning) {
        const properties=requestProperties.parse(options.structured).properties;
        if(properties.scope)return reply(JSON.stringify(acceptedNoiseReview(JSON.parse(messages[1].content))));
        if(properties.workContext)return reply(JSON.stringify(fixtureScene(JSON.parse(messages[1].content))));
        if(properties.colleagueQuestion)return reply(JSON.stringify({colleagueQuestion:"Can we get another look at shaft sample S1?"}));
        if(properties.aside)return reply(JSON.stringify({aside:inspectionAside}));
        if(properties.recollection)return reply(JSON.stringify({memoryId:"F1",recollection:inspectionRecollection}));
        if (properties.audit) {
          const result=auditReply(messages);
          if(paired)return reply(JSON.stringify({audit:result.audit.map(row=>({...row,metric:row.criterion===periodCriterion ? periodMetric : epsMetric,evidenceBasis:"task-answer",
            evidence:"The source in the task and the candidate answer."}))}));
          return reply(JSON.stringify(result));
        }
        const expert=properties.requirements;
        return reply(JSON.stringify(expert
          ? paired ? {title:"Capture earnings",metrics:[epsMetric,periodMetric],requirements:[epsCriterion,periodCriterion]} : {title:"Capture earnings", metrics:["GAAP EPS capture accuracy"], requirements:["Distinguish GAAP from adjusted EPS."]}
          : {prompt:"Extract the reported GAAP EPS."}));
      }
      if (model.model === "local-judge") {
        const evaluation = opikJudgeRequest(messages);
        if (evaluation?.stage === "geval-steps") return reply("Check the earnings basis against the citation.");
        const evidence = evaluation ? evaluation.evidence : judgeEvidence(messages[1].content);
        const maxScore = evaluation ? 10 : 1;
        const spec=requestProperties.parse(options.structured);
        assert.equal(z.object({maximum:z.number()}).parse(spec.properties.score).maximum,maxScore);
        judgeCalls.push(evidence);
        const criteriaPrompt=messages.at(-1)?.content ?? "";
        const brief=z.object({metrics:z.array(z.string())}).optional().parse(evidence.evaluationBrief);
        const checkPeriod=paired && (brief ? brief.metrics.includes(periodMetric) : criteriaPrompt.includes("Success measure: "+periodMetric));
        const passed=checkPeriod ? String(evidence.output).includes("June") : String(evidence.output).includes("GAAP EPS 1.24");
        return reply(JSON.stringify({score:passed ? maxScore : 0, reason:echoReference && typeof evidence.reference==="string" ? "Checked against "+evidence.reference : "Checked the requested item in the answer."}));
      }
      candidateCalls.push(model.id);
      if(candidateAnswer)return reply(candidateAnswer(model.model));
      return reply(model.model === "lfm3-1.7b" ? "GAAP EPS 1.24" : paired ? "Adjusted EPS 1.80 for June." : "Adjusted EPS 1.80");
    },
  };
  const bench = new Bench(file, adapters, withoutPower);
  closeAfterTest(() => bench.db.close());
  await bench.refresh();
  const draft = await bench.designPrompt({mode:"quick",domain:"Financial Services",objective:paired ? "Extract GAAP EPS and cite the reporting period. The release states June GAAP EPS 1.24 and adjusted EPS 1.80." : "Extract GAAP EPS from the earnings release."});
  const approved = bench.workflow.approve({draftId:draft.draftId,prompt:draft.prompt});
  const start = (extra:Pick<StartRun,"graderIds"|"outcomeRubric"|"measureGraders"|"expectedAnswer"|"caseAnswerKey"|"inspectionOnly">) => bench.start({mode:"quick",approvedPromptId:approved.id,candidateIds:models.slice(0,2).map(m=>m.id),...extra});
  function save(name:string, change:Partial<GraderDefinition> = {}) {
    return bench.graders.save({name,type:"contains",category:"Extraction",threshold:1,criteria:"GAAP",industry:"Financial Services",...change},models);
  }
  return {bench, approved, models, judgeCalls, candidateCalls, start, save};
}


test("an occupation's pinned writer authors the actual ambiguity for an unfamiliar inferred Quick case",async t=>{
  const {bench,models}=await setup(t);
  const buyer=bench.workflow.occupationalProfiles.get("manufacturing-purchasing-expert");
  const instructions=buyer.instructions+" Examine each supplier's terms in the purchasing handoff.";
  const revision=bench.workflow.occupationalProfiles.save({id:buyer.id,expectedVersion:buyer.version,
    modelId:models[1].id,instructions,allowGdpvalSearch:false},models);
  const subject="supplier quotation packet",record="Record: The bid log lists two quotations.";
  const objective="We are working on the "+subject+".\n\n"+record;
  let question="How would you read the supplier quotation packet?";
  const calls:string[]=[],reviewed:string[]=[];
  t.mock.method(bench.adapters,"invoke",async(...[model,messages,options]:Parameters<RuntimeAdapters["invoke"]>)=>{
    assert.ok(options.planning);
    assert.doesNotMatch(JSON.stringify(messages),/HELD_OUT_SENTINEL/);
    const fields=requestProperties.parse(options.structured).properties;
    const input:unknown=JSON.parse(messages[1].content);
    if(fields.workContext)return reply(JSON.stringify(fixtureScene(input,{subject,workContext:subject})));
    if(fields.deliverableScope){
      assert.equal(model.id,models[0].id);
      const candidate=z.object({publicRequest:z.string(),wording:z.string()}).parse(input);
      assert.ok(candidate.publicRequest.includes(record));assert.equal(candidate.wording,question);
      reviewed.push(candidate.wording);
      if(question.includes("bids are final"))return reply(JSON.stringify({actionQuote:"the bids are final",deliverableScope:"unsupported case claim"}));
      if(question.includes("send over"))return reply(JSON.stringify({actionQuote:"send over the latest supplier quotation packet",deliverableScope:"different requested work"}));
      if(question.includes("latest view"))return reply(JSON.stringify({actionQuote:"latest view",deliverableScope:"uncertain"}));
      return reply(JSON.stringify({actionQuote:question,deliverableScope:"same open assessment"}));
    }
    assert.ok(fields.colleagueQuestion);assert.equal(model.id,models[1].id);
    assert.ok(messages[0].content.includes(instructions));
    assert.equal(z.object({workItem:z.string()}).parse(input).workItem,subject);
    assert.doesNotMatch(messages[1].content,/lists two quotations/);
    assert.ok(!JSON.stringify(messages).includes(question));
    calls.push(question);
    return reply(JSON.stringify({colleagueQuestion:question}));
  });
  const request={requestId:randomUUID(),mode:"quick",workflowVersion:2,expertOccupation:buyer.occupation,
    objective,expectedAnswer:"HELD_OUT_SENTINEL",difficulties:["ambiguity"]};
  const result=await bench.generateQuickPrompt(request);
  assert.ok("draftId" in result);assert.equal(result.simulation?.scene?.inferred,true);
  assert.deepEqual(calls,[question]);assert.ok(result.prompt.startsWith(question+"\n\n"));assert.ok(result.prompt.endsWith(record));
  assert.equal(result.simulation.questionSource,"generated");assert.deepEqual(result.simulation.difficulties,["ambiguity"]);
  assert.deepEqual(result.simulation.spans,[{kind:"ambiguity",start:0,end:question.length}]);
  const traced=bench.platformTraces.detail(request.requestId)?.steps.find(step=>step.stage.endsWith("request wording"));
  assert.equal(traced?.actor?.id,buyer.id);assert.equal(traced?.actor?.version,String(revision.version));
  assert.equal(traced?.model,models[1].model);
  const review=bench.platformTraces.detail(request.requestId)?.steps.find(step=>step.stage.endsWith("inferred ambiguity review"));
  assert.equal(review?.actor?.id,"case-variation-reviewer");assert.equal(review.model,models[0].model);
  const restoredId=randomUUID();
  const restored=bench.workflow.restorePrepared({...result,draftId:restoredId},restoredId,"quick","");
  assert.deepEqual(restored.simulation?.spans,result.simulation.spans);
  assert.equal(restored.occupationalExpert?.hash,revision.hash);
  question="Tengo delante el «supplier quotation packet», ¿qué te llama la atención?";
  const alternate=await bench.generateQuickPrompt({...request,requestId:randomUUID()});
  assert.ok("draftId" in alternate);assert.ok(alternate.prompt.startsWith(question+"\n\n"));
  assert.equal(alternate.simulation?.questionSource,"generated");
  assert.deepEqual(reviewed,calls);
  question="Would you approve the supplier quotation packet now that the bids are final?";
  const declined=await bench.generateQuickPrompt({...request,requestId:randomUUID()});
  assert.ok("draftId" in declined);assert.ok(!declined.prompt.includes(question));
  assert.equal(declined.simulation?.questionSource,"composed");
  assert.deepEqual(declined.simulation.difficulties,[]);assert.deepEqual(declined.simulation.spans,[]);
  assert.deepEqual(declined.omittedDifficulties?.map(row=>row.kind),["ambiguity"]);
  assert.deepEqual(calls.slice(2),[question,question]);
  assert.deepEqual(reviewed,calls);
  // The previous live LFM3 verdict marked all three flags true while its own
  // observation described a new document delivery and storage-location task.
  for(const changed of [
    "Can you send over the latest supplier quotation packet for review, or let me know where it’s currently stored?",
    "For the supplier quotation packet, what about the latest view?",
  ]){
    question=changed;
    const excluded=await bench.generateQuickPrompt({...request,requestId:randomUUID()});
    assert.ok("draftId" in excluded);assert.equal(excluded.simulation?.questionSource,"composed");
    assert.ok(!excluded.prompt.includes(changed));assert.deepEqual(excluded.simulation.spans,[]);
    assert.deepEqual(reviewed.slice(-2),[changed,changed]);
  }
  question="What about PO-739 on the supplier quotation packet?";
  const invented=await bench.generateQuickPrompt({...request,requestId:randomUUID()});
  assert.ok("draftId" in invented);assert.deepEqual(invented.simulation?.difficulties,[]);
  assert.ok(!invented.prompt.includes("PO-739"));assert.ok(!reviewed.includes(question));
});

test("Quick drafts a usable open question, retains grounded challenges and makes no scoring calls",async t=>{
  const {bench}=await setup(t);
  const sent:string[]=[];
  let noise="I still have the previous robot inspection worksheet open in my other tab.";
  let question="Where does that leave us with the robot?";
  const invoke=t.mock.method(bench.adapters,"invoke",async(...[_candidate,messages,options]:Parameters<RuntimeAdapters["invoke"]>)=>{
    assert.ok(options.planning);
    sent.push(messages[1].content);
    const fields=requestProperties.parse(options.structured).properties;
    if(fields.workContext)return reply(JSON.stringify(fixtureScene(JSON.parse(messages[1].content))));
    if(fields.colleagueQuestion)return reply(JSON.stringify({colleagueQuestion:question}));
    if(fields.deliverableScope)return reply(JSON.stringify({deliverableScope:"same open assessment",actionQuote:question}));
    if(fields.aside)return reply(JSON.stringify({aside:noise}));
    if(fields.scope)return reply(JSON.stringify(acceptedNoiseReview(JSON.parse(messages[1].content))));
    if(fields.recollection)return reply(JSON.stringify({memoryId:"F1",recollection:"I thought the record contains a signed recheck."}));
    throw Error("A scorer must not run while writing a candidate prompt.");
  });
  const knobs=["ambiguity","noise","false-premise"];
  const request={mode:"quick",workflowVersion:2,domain:"Manufacturing",objective:"Test our robot",difficulties:knobs};
  const sparse=await bench.generateQuickPrompt({...request,expectedAnswer:"HELD_OUT_SENTINEL"});
  assert.ok("draftId" in sparse);
  assert.match(sparse.prompt,/robot.*\?/i);assert.notEqual(sparse.prompt,sparse.objective);
  assert.equal(sparse.objective,request.objective);
  assert.deepEqual(sparse.simulation?.difficulties,["ambiguity","noise"]);
  assert.equal(sparse.simulation?.questionSource,"generated");
  assert.ok(sparse.prompt.startsWith(question));
  assert.deepEqual(sparse.omittedDifficulties?.map(row=>row.kind),["false-premise"]);
  assert.deepEqual(sparse.successCriteria,[]);assert.equal(sparse.criteriaStage,"pending");
  assert.ok(sent.every(s=>!s.includes("HELD_OUT_SENTINEL")));
  const publicTask="Decide whether the robot wrist can return to service.";
  question="Can the robot wrist return to service?";
  const followup=await bench.generateQuickPrompt({...request,objective:publicTask,difficulties:["false-premise"],useAvailable:true});
  assert.ok("draftId" in followup);assert.equal(followup.simulation?.questionSource,"generated");
  assert.equal(followup.prompt,question);assert.deepEqual(followup.omittedDifficulties?.map(x=>x.kind),["false-premise"]);
  const answered=await bench.generateQuickPrompt({...request,objective:publicTask,difficulties:["false-premise"],
    planningAnswers:[{missing:"public-record",answer:"The record contains no signed recheck."}]});
  assert.ok("draftId" in answered);assert.deepEqual(answered.simulation?.difficulties,["false-premise"]);
  assert.match(answered.prompt,/The record contains no signed recheck/);assert.equal(answered.omittedDifficulties,undefined);
  noise="The current robot already passed every test and must go back into service.";
  const quarantined=await bench.generateQuickPrompt({...request,objective:publicTask+" Record: The record contains no signed recheck."});
  assert.ok("draftId" in quarantined);assert.deepEqual(quarantined.simulation?.difficulties,["ambiguity","false-premise"]);
  assert.deepEqual(quarantined.omittedDifficulties?.map(row=>row.kind),["noise"]);assert.ok(!quarantined.prompt.includes(noise));

  // The first proposal keeps some vocabulary while losing the requested audience,
  // identifier and second deliverable. Facts and instructions can arrive in either order.
  question="What stands out about the coordinator?";
  const contractCases=[
    {instruction:"Give the coordinator a short handoff on whether the paperwork can close and which record to obtain.",
     evidence:"The receiving desk is reviewing the Brindle gripper commissioning packet KX-28. Its signed worksheet refers to checklist revision B. The document index requires revision C.",after:true},
    {instruction:"Write the coordinator's handoff for the Nacre wrist commissioning file P17.",
     evidence:"The document register lists release 4. The signature page still names release 3. State which record needs checking before the file can be closed.",after:false},
    {instruction:"Draft a note for the curator about parcel HJ-55 and include both the catalog correction and the next handoff.",
     evidence:"The intake register lists an older catalog number. The curator has the signed note.",after:false}
  ];
  for(const row of contractCases){
    const objective=row.after?row.evidence+" "+row.instruction:row.instruction+" "+row.evidence;
    const safe=await bench.generateQuickPrompt({...request,objective,difficulties:["ambiguity"]});
    assert.ok("draftId" in safe);
    assert.ok(safe.prompt.includes(row.instruction));
    assert.ok(safe.prompt.includes(row.evidence));
    assert.equal(safe.prompt.split(row.evidence).length,2);
    assert.deepEqual(safe.simulation?.difficulties ?? [],[]);
    assert.equal(safe.promptRationale?.kind,"retained");
    assert.deepEqual(safe.omittedDifficulties?.map(x=>x.kind),["ambiguity"]);
    assert.doesNotMatch(safe.prompt,/What stands out about the coordinator/);
    const restoredId=randomUUID();
    assert.equal(bench.workflow.restorePrepared({...safe,draftId:restoredId},restoredId,"quick","").prompt,safe.prompt);
  }
  const before=invoke.mock.callCount(),discover=t.mock.method(bench.adapters,"discover");
  const bare=await bench.generateQuickPrompt({...request,objective:"Help",domain:"auto",structuredOutput:true});
  assert.ok("draftId" in bare);assert.equal(bare.prompt,"Help");assert.equal(bare.designer,null);
  assert.equal(bare.promptRationale?.kind,"retained");assert.equal(bare.domainSource,"default");
  assert.deepEqual(bare.outputSchema?.required,["response"]);assert.deepEqual(bare.input,{task:"Help",inputs:{}});
  assert.deepEqual(bare.omittedDifficulties?.map(row=>row.kind),knobs);

  for(const selected of [knobs,[]]){
    const regenerated=await bench.generateQuickPrompt({...request,objective:"Help",domain:"auto",structuredOutput:true,
      difficulties:selected,priorDraftId:bare.draftId});
    assert.ok("draftId" in regenerated);
    assert.deepEqual(regenerated.omittedDifficulties?.map(row=>row.kind) ?? [],selected);
    const restoredId=randomUUID();
    const recovered=bench.workflow.restorePrepared({...regenerated,draftId:restoredId},restoredId,"quick","");
    assert.equal(recovered.prompt,"Help");
    assert.deepEqual(recovered.omittedDifficulties?.map(row=>row.kind) ?? [],selected);
  }
  assert.equal(invoke.mock.callCount(),before);assert.equal(discover.mock.callCount(),0);
  await assert.rejects(bench.generateQuickPrompt({...request,planningAnswers:[{missing:"decision",answer:" "}]}));
  assert.deepEqual(bench.list().runs,[]);
});

test("Quick compare suggests outcome-related reusable graders and excludes checks without case evidence", async t => {
  const {bench,approved,models,save,start} = await setup(t);
  const old = save("Earnings basis", {criteria:"EPS"});
  const latest = save("Earnings basis");
  const unrelated = save("Dividend currency", {criteria:"EUR"});
  const differentDomain = save("Drawing revision", {industry:"Manufacturing",criteria:"GAAP"});
  const reference = save("EPS reference", {type:"field",criteria:JSON.stringify({outputField:"eps",referenceField:"eps"})});
  const trajectory = save("Tool order", {type:"trajectory",criteria:"lookup"});
  const judge = save("EPS judge", {type:"judge",judgeId:models[2].id});
  models[2] = {...models[2],revision:"weights-v2"};
  const options = bench.quickGraderOptions(approved.id);
  assert.deepEqual(options.recommended.map(g=>g.id), [latest]);
  for (const id of [old,latest,unrelated]) assert.ok(options.available.some(g=>g.id===id));
  for (const id of [differentDomain,reference,trajectory,judge]) {
    assert.ok(!options.available.some(g=>g.id===id));
    assert.throws(()=>start({graderIds:[id]}), /selected grader/);
  }
  assert.equal(bench.list().runs.length, 0);
});

test("the approved outcome rubric runs separately for both candidates and pins its judge, score and lineage", async t => {
  const {bench,approved,models,judgeCalls,start} = await setup(t);
  const options = bench.quickGraderOptions(approved.id);
  assert.equal(options.recommended.length, 0);
  assert.equal(bench.graders.list().filter(g=>g.library?.scope === "customer").length, 0);
  assert.ok(options.generated);
  assert.match(options.generated.criteria, /Distinguish GAAP from adjusted EPS/);
  assert.equal(options.generated.type, "opik");
  const outcomeRubric = {judgeId:models[2].id, criteria:options.generated.criteria};
  const legacyBasis=options.measures[0].generated;
  assert.ok(legacyBasis?.type==="opik");
  assert.deepEqual(legacyBasis.requiredEvidence,["reference"]);
  assert.throws(()=>start({measureGraders:options.measures.map(m=>({metric:m.metric,kind:"rubric",judgeId:models[2].id,threshold:1}))}),/expected answer/i);
  const runId = start({outcomeRubric});
  await present(bench.active).done;
  const {manifest,assessments,status} = bench.detail(runId);
  assert.equal(status, "completed");
  assert.equal(manifest.graders.filter(g=>!g.library?.automatic).length, 1);
  assert.deepEqual(new Set(manifest.graders.filter(g=>g.type==="catalog").map(g=>g.ruleKey)),new Set(["response-present","completion"]));
  assert.equal(manifest.measureGraders,undefined);
  const pinned = manifest.graders[0];
  assert.deepEqual(pinned.origin,{kind:"approved-outcome",promptId:approved.id,promptFamilyId:approved.familyId,promptVersion:1});
  assert.equal(pinned.type, "opik");
  assert.match(present(pinned.opikEngine), /^opik-js@/);
  assert.ok(assessments.filter(a=>a.graderId===pinned.id).every(a => a.evaluator === pinned.opikEngine));
  assert.equal(judgeCalls.length, 2);
  assert.equal(pinned.judge.revision, "weights-v1");
  assert.equal(pinned.criteria, outcomeRubric.criteria);
  assert.deepEqual(assessments.filter(v=>v.graderId===pinned.id).map(v=>[v.candidate,v.value,v.pass,v.graderId,v.judge]), [
    [models[0].id,1,true,pinned.id,models[2].id],[models[1].id,0,false,pinned.id,models[2].id],
  ]);
  for (const e of judgeCalls) {
    assert.deepEqual(e.evaluationBrief,{objective:approved.objective,metrics:approved.metrics,criteria:approved.requirements});
    assert.deepEqual(e.input,[{role:"user",content:approved.prompt}]);
    assert.equal(e.inputSource,"recorded-dispatch");
    assert.equal(Object.hasOwn(e,"trajectory"),false);
  }
  assert.equal(bench.quickGraderOptions(approved.id).recommended[0].id,pinned.id);
  const reuse = start({graderIds:[pinned.id],outcomeRubric});
  await present(bench.active).done;
  assert.equal(bench.exportRun(reuse).assessments.filter(a=>a.graderId===pinned.id).length,2);
  assert.equal(bench.graders.list().filter(g=>g.library?.scope === "customer").length,1);
});

test("an explicitly requested legacy outcome rubric retains its original scoring scale", async t => {
  const {bench,models,start} = await setup(t);
  const id = start({outcomeRubric:{type:"judge",judgeId:models[2].id}});
  await present(bench.active).done;
  const {manifest,assessments} = bench.detail(id);
  assert.equal(manifest.graders[0].type,"judge");
  assert.deepEqual(assessments.filter(a=>a.engine==="judge").map(a => a.value),[1,0]);
});

test("a rejected Quick grading configuration leaves the run queue and grader library consistent", async t => {
  const {bench,models,save,start} = await setup(t);
  assert.throws(()=>start({outcomeRubric:{judgeId:"missing"}}),/available local model/);
  const graderIds = Array.from({length:8},(_,i)=>save("EPS check "+i));
  assert.throws(()=>start({graderIds,outcomeRubric:{judgeId:models[2].id}}),/up to eight/);
  assert.equal(bench.graders.list().filter(g=>g.library?.scope === "customer").length,8);
  assert.equal(bench.list().runs.length,0);
});

test("an audited external KPI does not enable an outcome judge or erase the operator’s metric", async t=>{
  const {bench,approved,models}=await setup(t);
  const withKpi={...approved,metrics:["Actual analyst hours saved"]};
  assert.ok(withKpi.auditAgent);
  assert.equal(bench.graders.quickOptions(withKpi,models).generated,null);
  assert.throws(()=>bench.graders.resolveQuick(withKpi,[],{type:"opik",judgeId:models[0].id},models),/observable success measure/);
  assert.deepEqual(withKpi.metrics,["Actual analyst hours saved"]);
  const edited={...approved,metrics:[],requirements:[],metricAudit:undefined};
  assert.equal(bench.graders.quickOptions(edited,models).generated,null);
});


test("Quick pins an independent revision per approved measure and scores both answers on both criteria", async t=>{
  const {bench,approved,models,judgeCalls,start}=await setup(t,true);
  const options=bench.quickGraderOptions(approved.id).measures;
  assert.deepEqual(options.map(o=>[o.metric,o.criterion]),[[epsMetric,epsCriterion],[periodMetric,periodCriterion]]);
  const choices=options.map(({metric,generated})=>{
    assert.ok(generated?.type==="opik" && !generated.requiredEvidence?.length);
    return {metric,kind:"rubric" as const,judgeId:models[2].id,threshold:1};
  });
  const id=start({measureGraders:choices});
  await present(bench.active).done;
  const run=bench.detail(id);
  const pinned=present(run.manifest.measureGraders);
  const graders=pinned.map(item=>present(run.manifest.graders.find(g=>g.id===item.graderId)));
  assert.equal(new Set(graders.map(g=>g.library?.familyId)).size,2);
  assert.deepEqual(graders.map(g=>[g.origin?.measure,g.origin?.promptId,g.version]),[[epsMetric,approved.id,1],[periodMetric,approved.id,1]]);
  assert.deepEqual(pinned.map(row=>[row.metric,row.criterion,row.graderVersion]),[[epsMetric,epsCriterion,1],[periodMetric,periodCriterion,1]]);
  assert.equal(run.report?.verdict,"mixed");
  assert.match(run.results[0].dispatchedMessages?.map(m=>m.content).join(" ") ?? "",/June GAAP EPS 1.24/);
  assert.deepEqual(pinned.map(row=>present(run.report?.metrics.find(m=>m.id===row.graderId)).values.map(v=>v.score)),[[1,0],[0,1]]);
  assert.deepEqual(run.results.map(r=>r.output),["GAAP EPS 1.24","Adjusted EPS 1.80 for June."]);
  assert.deepEqual(run.results[0].dispatchedMessages,run.results[1].dispatchedMessages);
  assert.equal(judgeCalls.length,4);
  for(const judgeCall of judgeCalls){
    assert.deepEqual(Object.keys(judgeCall).sort(),["input","output"]);
    assert.deepEqual(judgeCall.input,run.results[0].dispatchedMessages);
  }
  for(const [index,grader] of graders.entries()){
    assert.ok(grader.type==="opik");
    assert.ok(grader.taskIntroduction?.includes(options[index].metric));
    assert.ok(grader.criteria.includes(present(options[index].criterion)));
  }
  const revisedId=start({measureGraders:[{...choices[0],threshold:0.8},choices[1]]});
  await present(bench.active).done;
  const revised=present(bench.detail(revisedId).manifest.measureGraders);
  assert.deepEqual(revised.map(m=>m.graderVersion),[2,1]);
  assert.equal(revised[1].graderId,pinned[1].graderId);
  assert.deepEqual(bench.detail(id).manifest.measureGraders,pinned);
  assert.equal(bench.detail(id).report?.verdict,"mixed");
});

test("Quick collects private expected facts before dispatch, scores both lanes and preserves intentional skips",async t=>{
  const {bench,approved,models,judgeCalls,start,save}=await setup(t,true,undefined,true);
  const saved=save("Reusable source check",{criteria:"GAAP"});
  const measureGraders:NonNullable<StartRun["measureGraders"]>=[
    {metric:epsMetric,kind:"saved",graderId:saved},
    {metric:periodMetric,kind:"rubric",judgeId:models[2].id,threshold:1,evidence:"reference"}];
  const expectedAnswer="Verified by QA: June was the reporting period. Private marker EVID-371.";
  const before=bench.graders.list().length;
  for (const absent of [undefined,"  "]) assert.throws(()=>start({graderIds:[saved],measureGraders,expectedAnswer:absent}),/expected answer/i);
  assert.equal(bench.graders.list().length,before);
  assert.equal(bench.list().runs.length,0);
  assert.equal(Boolean(bench.active),false);
  assert.equal(judgeCalls.length,0);
  const id=start({graderIds:[saved],measureGraders,expectedAnswer});
  await present(bench.active).done;
  const run=bench.detail(id);
  const pinned=present(run.manifest.measureGraders);
  assert.equal(run.hasQuickExpectedAnswer,true);
  assert.equal(bench.quickExpectedAnswer(id),expectedAnswer);
  const checked=run.assessments.filter(a=>a.graderId===pinned[1].graderId);
  assert.deepEqual(checked.map(a=>a.pass),[false,true]);
  assert.deepEqual(judgeCalls.map(c=>c.reference),[expectedAnswer,expectedAnswer]);
  assert.ok(checked.every(a=>a.reason.includes(expectedAnswer)));
  const metric=present(run.report?.metrics.find(m=>m.id===pinned[1].graderId));
  assert.ok(metric.caseScores[0].values.every(v=>v.reason.includes(expectedAnswer)));
  // Saved report reasons may differ from their original receipts on older builds.
  metric.caseScores[0].values[0].reason="Cached rationale quotes EVID-371.";
  const externalCopy=exportDiagnostics(run);
  assert.ok(!JSON.stringify(externalCopy).includes("EVID-371"));
  assert.deepEqual(externalCopy.report?.metrics.find(m=>m.id===metric.id)?.caseScores[0].values.map(v=>v.score),
    metric.caseScores[0].values.map(v=>v.score));
  assert.equal(JSON.stringify(bench.exportRun(id)).includes(expectedAnswer),false);
  assert.equal(run.assessments.filter(a=>a.graderId===saved).length,2);
  const savedRef=present(pinned[1].graderId);
  assert.ok(bench.quickGraderOptions(approved.id).available.some(g=>g.id===savedRef));
  assert.throws(()=>start({graderIds:[savedRef]}),/expected answer/i);
  const generated=bench.quickGraderOptions(approved.id).measures.find(row=>row.metric===epsMetric)?.generated;
  assert.ok(generated?.type==="opik" && generated.taskIntroduction?.trim());
  assert.ok(!present(generated.taskIntroduction).includes("June GAAP EPS 1.24"),"The case record belongs in the scoring request.");
  const taskIntroduction="Grade the earnings extraction against the release supplied to this candidate.";
  const otherId=start({expectedAnswer:"Expert verified May.",measureGraders:[{metric:epsMetric,kind:"rubric",judgeId:models[2].id,threshold:1,evidence:"task-answer",taskIntroduction},{metric:periodMetric,kind:"saved",graderId:savedRef}]});
  await present(bench.active).done;
  const other=bench.detail(otherId);
  const scoped=other.manifest.graders.find(g=>g.origin?.measure===epsMetric);
  assert.ok(scoped?.type==="opik");assert.equal(scoped.evidenceView,"task-answer");assert.equal(scoped.taskIntroduction,taskIntroduction);
  assert.deepEqual(other.assessments.filter(a=>a.graderId===scoped.id).map(a=>a.value).sort(),[0,1]);
  for(const request of judgeCalls.slice(2).filter(request=>request.reference==null)){
    assert.deepEqual(Object.keys(request).sort(),["input","output"]);
    assert.ok(other.results.some(row=>row.output===request.output && JSON.stringify(row.dispatchedMessages)===JSON.stringify(request.input)));
  }
  assert.equal(bench.exportRun(otherId).manifest.caseSetHash,bench.exportRun(id).manifest.caseSetHash);
  assert.equal(bench.quickExpectedAnswer(otherId),"Expert verified May.");
  assert.equal(judgeCalls.filter(c=>c.reference==="Expert verified May.").length,2);
  assert.equal(judgeCalls.filter(c=>c.reference==null).length,2);
  const traceGrader=save("Ad hoc private G-Eval",{type:"opik",judgeId:models[2].id,
    criteria:periodCriterion,requiredEvidence:["reference"]});
  const result=run.results[0],traceEvidence=graderEvidence(run.manifest,{case_id:result.caseId},result,false,traceGrader);
  traceEvidence.reference=bench.quickExpectedAnswer(id);
  const traceGrade=await bench.graders.record(bench.graders.get(traceGrader),traceEvidence,
    {run:id,candidate:result.candidateId,caseId:result.caseId},bench.adapters,AbortSignal.timeout(5000));
  assert.ok(traceGrade.reason.includes("EVID-371"));
  assert.ok(!run.manifest.graders.some(g=>g.id===traceGrader));
  const exported=bench.exportRun(id);
  assert.ok(!JSON.stringify(exported).includes("EVID-371"));
  assert.equal(exported.assessments.find(a=>a.graderId===traceGrader)?.value,traceGrade.value);

  const skippedId=start({inspectionOnly:true,measureGraders:[{metric:epsMetric,kind:"saved",graderId:saved},{metric:periodMetric,kind:"skip"}]});
  await present(bench.active).done;
  const skipped=bench.detail(skippedId);
  assert.equal(skipped.report?.verdict,"ungraded");
  assert.equal(skipped.report?.winnerId,null);
  assert.match(skipped.report?.summary??"",/Answer inspection was selected/);
  assert.equal(skipped.manifest.measureGraders?.[1].graderId,null);
  const external={...approved,metrics:["Actual analyst hours saved"],metricCriteria:[{metric:"Actual analyst hours saved",criterion:"Verify actual analyst hours saved."}]};
  const kpi=bench.graders.quickOptions(external,models).measures[0];
  assert.equal(kpi.generated,null);
  assert.throws(()=>bench.graders.resolveMeasureGraders(external,[],[{metric:kpi.metric,kind:"saved",graderId:saved}],models),/outside this run/);
  assert.deepEqual(bench.graders.quickOptions({...approved,metricCriteria:undefined,metricAudit:undefined},models).measures,[]);
});

test("an explicitly audited reference cannot be hidden by a task-only measure or saved grader",async t=>{
  const {bench,approved,models,save}=await setup(t,true);
  const audit=present(approved.metricAudit).map(row=>row.metric===epsMetric ? {...row,evidenceBasis:"reference" as const} : row);
  const withReference={...approved,metricAudit:audit};
  const outcome=bench.graders.quickOptions(withReference,models).measures.find(row=>row.metric===epsMetric);
  assert.equal(outcome?.referenceRequired,true);
  const unsupported=save("Cites the release",{criteria:"GAAP"});
  const independent={metric:periodMetric,kind:"skip"};
  for(const choice of [{metric:epsMetric,kind:"rubric",judgeId:models[2].id,threshold:.8,evidence:"task-answer"},
    {metric:epsMetric,kind:"saved",graderId:unsupported}])
    assert.throws(()=>bench.graders.resolveMeasureGraders(withReference,[],[choice,independent],models),/reference|expected answer|verified/i);
});

test("legacy combined Quick judging enforces an explicitly reference-bound approved measure before dispatch",async t=>{
  const {bench,approved,models,judgeCalls,candidateCalls,start}=await setup(t,true);
  const source=present(approved.metricAudit?.find(row=>row.metric===epsMetric));
  const criterion={metric:epsMetric,criterion:epsCriterion};
  const single={...approved,metrics:[epsMetric],metricCriteria:[criterion],metricAudit:[{...source,evidenceBasis:"reference"}]};
  bench.db.prepare("UPDATE outcome_prompts SET spec=? WHERE id=?").run(JSON.stringify(single),approved.id);
  const judgeId=models[2].id;
  assert.throws(()=>start({outcomeRubric:{judgeId}}),/expected answer|verified facts/i);
  assert.throws(()=>start({outcomeRubric:{type:"judge",judgeId}}),/requires a verified reference/i);
  assert.equal(candidateCalls.length,0);assert.equal(judgeCalls.length,0);
  const run=start({outcomeRubric:{judgeId},expectedAnswer:"Synthetic verified EPS is 1.24."});
  await present(bench.active).done;
  const grade=bench.detail(run).manifest.graders.find(g=>g.type==="opik");
  assert.ok(grade?.type==="opik");assert.deepEqual(grade.requiredEvidence,["reference"]);
  assert.deepEqual(judgeCalls.map(e=>e.reference),["Synthetic verified EPS is 1.24.","Synthetic verified EPS is 1.24."]);
});

test("invalid or excessive measure assignments roll back generated revisions and the run",async t=>{
  const {bench,models,start,save}=await setup(t,true);
  const graderIds=Array.from({length:8},(_,i)=>save("Additional check "+i));
  const rubric={metric:epsMetric,kind:"rubric" as const,judgeId:models[2].id,threshold:1};
  const skip={metric:periodMetric,kind:"skip" as const};
  const count=bench.graders.list().length;
  assert.throws(()=>start({measureGraders:[rubric]}),/exactly once/);
  assert.throws(()=>start({measureGraders:[rubric,{...skip,metric:epsMetric}]}),/exactly once/);
  assert.throws(()=>start({measureGraders:[rubric,{...skip,metric:"Unapproved"}]}),/exactly once/);
  assert.throws(()=>start({measureGraders:[{metric:epsMetric,kind:"saved",graderId:graderIds[0]},
    {metric:periodMetric,kind:"saved",graderId:graderIds[0]}]}),/distinct grader/);
  assert.throws(()=>start({measureGraders:[rubric,skip],graderIds}),/up to eight/);
  assert.equal(bench.graders.list().length,count);
  assert.equal(bench.list().runs.length,0);
});

test("a cross-industry local decision default scores both Quick candidates once and remains pinned on dataset reruns",async t=>{
  const {bench,models,approved,start}=await setup(t);
  const model="qa/decision";
  const settings={name:"Evidence citation",type:"decision",intent:"create",category:"Evidence",
    criteria:"Does the answer cite a concrete value from the prompt?",industry:"Cross-industry",threshold:0.8,
    decision:{provider:"local",model,failAt:0.2}};
  const save=(overrides:Record<string,unknown>={})=>bench.graders.save({...settings,...overrides},[]);
  const first=save(), other=save({name:"Answer identifies units",criteria:"Does the answer give a unit for each quantity?"});
  const second=save({intent:"revise",sourceGraderId:first,threshold:0.95});
  for(const changes of [{industry:"Manufacturing"},{requiredEvidence:["reference"]},{requiredEvidence:["trajectory"]},
    {decision:{provider:"openrouter",model:"liquid/d1.2",failAt:0.2}}]){
    const ineligible=save(changes);
    assert.throws(()=>bench.setGeneralGraderDefault(ineligible,true),/cross-industry.*local decision grader/);
    assert.equal(bench.list().graders.find(g=>g.id===ineligible)?.generalDefaultKey,null);
  }
  const firstKey=present(bench.list().graders.find(g=>g.id===first)?.generalDefaultKey);
  assert.equal(bench.list().graders.find(g=>g.id===second)?.generalDefaultKey,firstKey);
  assert.notEqual(bench.list().graders.find(g=>g.id===other)?.generalDefaultKey,firstKey);
  bench.setGeneralGraderDefault(first,true);
  bench.setGeneralGraderDefault(other,true);
  assert.deepEqual(new Set(bench.list().generalGraderDefaults),new Set([first,other]));
  bench.setGeneralGraderDefault(other,false);
  assert.ok(bench.quickGraderOptions(approved.id).automatic.some(g=>g.id===first));
  let offline=false;
  const graded:Record<string,unknown>[]=[];
  t.mock.method(globalThis,"fetch",async(url:RequestInfo|URL,options?:RequestInit)=>{
    assert.equal(new URL(String(url)).origin,"http://127.0.0.1:8080");
    if(String(url).endsWith("/v1/models"))
      return Response.json({data:offline?[]:[{id:model,output_modalities:["decisions"]}]});
    assert.equal(String(url),"http://127.0.0.1:8080/v1/systemone");
    assert.ok(typeof options?.body==="string");
    const {state}=z.object({state:z.string()}).parse(JSON.parse(options.body));
    const {output}=z.object({output:z.string()}).parse(JSON.parse(state));
    graded.push(z.record(z.string(),z.unknown()).parse(JSON.parse(state)));
    return Response.json({model,answers:{criterion:{type:"noul",noul:output.includes("GAAP")?0.9:0.1}}});
  });
  const quick=start({inspectionOnly:true});
  await present(bench.active).done;
  const checked=bench.detail(quick);
  assert.deepEqual(graded.map(state=>state.output),["GAAP EPS 1.24","Adjusted EPS 1.80"]);
  assert.ok(graded.every(state=>Object.keys(state).sort().join(",")==="input,output"));
  assert.deepEqual(checked.manifest.taskAnswerDecisionGraderIds,[first]);
  assert.deepEqual(checked.assessments.filter(a=>a.graderId===first).map(a=>[a.candidate,a.pass,a.decision?.actualModel]),
    [[models[0].id,true,model],[models[1].id,false,model]]);
  assert.equal(checked.manifest.graders.filter(g=>g.id===first).length,1);
  const [measure]=bench.quickGraderOptions(approved.id).measures;
  const mapped=start({graderIds:[first],measureGraders:[{metric:measure.metric,kind:"saved",graderId:first}]});
  await present(bench.active).done;
  const explicit=bench.detail(mapped).manifest;
  assert.equal(explicit.taskAnswerDecisionGraderIds,undefined);
  assert.equal(explicit.measureGraders?.[0].graderId,first);
  assert.equal(explicit.graders.filter(g=>g.id===first).length,1);
  assert.ok(graded.slice(2).every(state=>!!state.evaluationBrief));
  const dataset=present(bench.list().datasets.find(d=>d.pack==="manufacturing"));
  const candidateIds=models.slice(0,2).map(m=>m.id);
  const newRun=(parentId?:string)=>bench.start({mode:"dataset",datasetId:dataset.id,caseId:"shaft-superseded-revision",candidateIds,parentId});
  offline=true;
  const original=newRun();
  await present(bench.active).done;
  const run=bench.detail(original);
  assert.equal(run.status,"failed");
  assert.equal(run.results.length,0);
  assert.equal(run.assessments.length,0);
  assert.match(run.manifest.error ?? "",/local decision model.*No candidate requests were sent/);
  assert.equal(graded.length,4,"the offline native judge prevented candidate and grading calls");
  offline=false;
  bench.setGeneralGraderDefault(second,true);
  bench.setGeneralGraderDefault(first,false);
  assert.deepEqual(bench.list().generalGraderDefaults,[second]);
  const rerun=newRun(original);
  await present(bench.active).done;
  assert.deepEqual(bench.detail(rerun).manifest.graders,run.manifest.graders);
  assert.equal(bench.detail(rerun).manifest.policyHash,run.manifest.policyHash);
  const fresh=newRun();
  await present(bench.active).done;
  assert.ok(bench.detail(fresh).manifest.graders.some(g=>g.id===second));
  assert.notEqual(bench.detail(fresh).manifest.policyHash,run.manifest.policyHash);
  assert.deepEqual(bench.detail(rerun).manifest.taskAnswerDecisionGraderIds,[first]);
  assert.equal(graded.length,8);
});

test("a scored comparison stops unmapped or missing measures before either model receives the task",async t=>{
  const {bench,start,save,candidateCalls,judgeCalls}=await setup(t,true);
  const id=save("EPS rule");
  assert.throws(()=>start({}),/Assign a quality grader/);
  assert.throws(()=>start({graderIds:[id]}),/Assign a quality grader/);
  assert.throws(()=>start({measureGraders:[{metric:epsMetric,kind:"saved",graderId:id},{metric:periodMetric,kind:"skip"}]}),/Reporting period citation/);
  assert.equal(candidateCalls.length,0);assert.equal(judgeCalls.length,0);assert.equal(bench.list().runs.length,0);
});

test("a legacy missing-reference pair accepts verified facts once and grades the saved answers without repeating inference",async t=>{
  const {bench,models,start,save,candidateCalls,judgeCalls}=await setup(t,true);
  const rule=save("EPS rule");
  const id=start({measureGraders:[{metric:epsMetric,kind:"saved",graderId:rule},{metric:periodMetric,kind:"rubric",judgeId:models[2].id,evidence:"reference",threshold:1}],expectedAnswer:"Approved at dispatch."});
  await present(bench.active).done;
  const grader=present(bench.detail(id).manifest.measureGraders?.[1].graderId);
  // Reproduce the pre-0037 record: both outputs persisted, both reference-based grades absent.
  bench.db.prepare("DELETE FROM quick_expected_answers WHERE run=?").run(id);
  bench.db.prepare("UPDATE assessments SET record=json_set(record,'$.value',NULL,'$.pass',NULL,'$.reason','This rubric requires a case reference. The case is unscored.') WHERE run=? AND json_extract(record,'$.graderId')=?").run(id,grader);
  bench.db.prepare("DELETE FROM run_reports WHERE run=?").run(id);
  const before=bench.detail(id),request={run:id,caseId:"prompt",grader};
  assert.equal(before.report?.verdict,"incomplete");
  await assert.rejects(bench.reviewSavedCase(request),/expected answer/i);
  assert.equal(judgeCalls.length,2);assert.equal(candidateCalls.length,2);
  const marker="Private review facts: June.";
  const work=bench.reviewSavedCase({...request,expectedAnswer:marker});
  await assert.rejects(bench.reviewSavedCase({...request,expectedAnswer:marker}),/already running/);
  await work;
  const reviewed=bench.detail(id);
  assert.equal(candidateCalls.length,2);assert.deepEqual(judgeCalls.slice(2).map(v=>v.reference),[marker,marker]);
  assert.deepEqual(reviewed.report,before.report);assert.deepEqual(reviewed.assessments,before.assessments);
  assert.equal(reviewed.reviewedVerdict?.verdict,"mixed");
  const group=present(reviewed.savedReviews?.[0]);
  assert.ok(group.grades.every(grade=>Number.isSafeInteger(grade.elapsedMs) && grade.elapsedMs!>=0));
  assert.equal(group.status,"completed");assert.equal(group.source,"supplied for review");
  assert.deepEqual(group.grades.map(g=>[g.candidate,g.graderId,g.pass]),[[models[0].id,grader,false],[models[1].id,grader,true]]);
  const exported=bench.exportRun(id);
  assert.equal(JSON.stringify(exported).includes(marker),false);assert.equal(exported.report?.verdict,"incomplete");
  assert.equal(JSON.stringify(exported).includes(group.id),false);
  await assert.rejects(bench.reviewSavedCase({...request,expectedAnswer:marker}),/already scores/);
  const alternate=save("Supplemental EPS", {criteria:"EPS"});
  await bench.reviewSavedCase({...request,grader:alternate});
  assert.equal(bench.detail(id).reviewedVerdict?.verdict,"mixed");
  bench.db.prepare("UPDATE results SET record=json_set(record,'$.dispatchState','pending') WHERE run=? AND candidate=?").run(id,models[1].id);
  await assert.rejects(bench.reviewSavedCase({...request,grader:alternate}),/no saved answer/);
  assert.equal(candidateCalls.length,2);assert.equal(judgeCalls.length,4);
});

test("mixed primary and fallback score receipts stay retryable until one serving revision assesses both saved answers",async t=>{
  const {bench,approved,start,candidateCalls}=await setup(t);
  const primary="qa/decision-primary",alternate="qa/decision-alternate";
  const grader=bench.graders.save({name:"Supported EPS",industry:"Financial Services",category:"Evidence",type:"decision",
    criteria:"Does the answer give the supported EPS?",threshold:.8,decision:{provider:"local",model:primary,fallbackModel:alternate,failAt:.2}},[]);
  let phase:"original"|"mixed"|"stable"="original";
  const judgeModels:string[]=[];
  t.mock.method(globalThis,"fetch",async(url:RequestInfo|URL,options?:RequestInit)=>{
    if(String(url).endsWith("/v1/models")){
      const ids=phase==="mixed" && judgeModels.length===3?[alternate]:[primary,alternate];
      return Response.json({data:ids.map(id=>({id,output_modalities:["decisions"]}))});
    }
    assert.equal(String(url),"http://127.0.0.1:8080/v1/systemone");
    assert.ok(typeof options?.body==="string");
    const {model,state}=z.object({model:z.string(),state:z.string()}).parse(JSON.parse(options.body));
    const {output}=z.object({output:z.string()}).parse(JSON.parse(state));
    judgeModels.push(model);
    return Response.json({model,answers:{criterion:{type:"noul",noul:phase==="original"?.5:output.includes("GAAP")?.9:.1}}});
  });
  const metric=bench.quickGraderOptions(approved.id).measures[0].metric;
  const run=start({measureGraders:[{metric,kind:"saved",graderId:grader}]});
  await present(bench.active).done;
  const original=bench.detail(run);
  assert.equal(original.report?.verdict,"incomplete");
  phase="mixed";
  const request={run,grader,caseId:"prompt"};
  await bench.reviewSavedCase(request);
  const mixed=bench.detail(run),pair=present(mixed.savedReviews?.[0]);
  assert.deepEqual(pair.grades.map(g=>[g.decision?.actualModel,g.pass]),[[primary,true],[alternate,false]]);
  assert.match(pair.comparisonIssue ?? "",/multiple model revisions/);
  assert.equal(mixed.reviewedVerdict,undefined);
  phase="stable";
  await bench.reviewSavedCase(request);
  const stable=bench.detail(run);
  assert.deepEqual(stable.savedReviews?.[0],pair);
  assert.deepEqual(stable.savedReviews?.[1].grades.map(g=>g.decision?.actualModel),[primary,primary]);
  assert.equal(stable.reviewedVerdict?.verdict,"winner");
  assert.deepEqual(stable.report,original.report);
  await assert.rejects(bench.reviewSavedCase(request),/already scores/);
  assert.deepEqual(judgeModels,[primary,primary,primary,alternate,primary,primary]);
  assert.equal(candidateCalls.length,2);
});

test("supplemental field graders reuse compatible private JSON and name a missing field before either saved answer is graded",async t=>{
  const {bench,start,models,save,candidateCalls,judgeCalls}=await setup(t,true,model=>JSON.stringify({
    eps:model==="lfm3-1.7b"?0:12,flag:model!=="lfm3-1.7b"}));
  const rule=(name:string,outputField:string,referenceField:string)=>save(name,{type:"field",criteria:JSON.stringify({outputField,referenceField})});
  const savedField=rule("GAAP EPS","eps","reported.eps"),extraField=rule("Review flag","flag","reported.flag");
  const expectedAnswer=JSON.stringify({reported:{eps:0},privateMarker:"private-EPS-qa"});
  const run=start({inspectionOnly:true,expectedAnswer,measureGraders:[{metric:epsMetric,kind:"rubric",judgeId:models[2].id,threshold:1,evidence:"reference"},
    {metric:periodMetric,kind:"skip"}]});
  await present(bench.active).done;
  const request={run,caseId:"prompt"},initial=bench.detail(run);
  assert.ok(initial.quickFieldGraderIds?.includes(savedField));assert.ok(!initial.quickFieldGraderIds?.includes(extraField));
  assert.equal(JSON.stringify(initial).includes("private-EPS-qa"),false);
  await assert.rejects(bench.reviewSavedCase({...request,grader:savedField,expectedAnswer:'{"reported":{"eps":12}}'}),/evidence already saved/);
  await bench.reviewSavedCase({...request,grader:savedField});
  for(const substitute of [undefined,"ordinary text",'{"reported":{"other":true}}']) {
    await assert.rejects(bench.reviewSavedCase({...request,grader:extraField,expectedAnswer:substitute}),/reported.flag/);
  }
  assert.equal(bench.detail(run).savedReviews?.length,1);
  await bench.reviewSavedCase({...request,grader:extraField,expectedAnswer:'{"reported":{"flag":false}}'});
  const reviews=present(bench.detail(run).savedReviews);
  assert.deepEqual(reviews.map(r=>[r.source,r.grades.map(g=>g.value)]),[["saved run",[1,0]],["supplied for review",[1,0]]]);
  assert.equal(bench.quickExpectedAnswer(run),expectedAnswer);assert.equal(candidateCalls.length,2);assert.equal(judgeCalls.length,2);
});

test("Dataset recovery aligns reviewed pairs across cases and keeps every complete original pair on the chosen revision",async t=>{
  const {bench,models,candidateCalls}=await setup(t);
  const primary="qa/primary",alternate="qa/alternate";
  const grader=bench.graders.save({name:"Receipt evidence",industry:"Financial Services",category:"Grounding",type:"decision",
    criteria:"Does this answer report the GAAP figure?",threshold:.8,decision:{provider:"local",model:primary,fallbackModel:alternate,failAt:.2}},[]);
  const caseIds=["release-a","release-b"];
  const datasetId=bench.import("reference","Synthetic releases",caseIds.map(case_id=>JSON.stringify({case_id,dataset_version:"1",split:"development",prompt:"Report GAAP EPS."})).join("\n"),
    {industry:"Financial Services",family:"Synthetic releases",category:"Extraction"});
  let stage:"unscored"|"primary"|"alternate"|"original-split"|"reverse-primary"="unscored";
  const judgedCase=new AsyncLocalStorage<string>();
  const record=bench.graders.record.bind(bench.graders);
  t.mock.method(bench.graders,"record",(...args:Parameters<typeof record>)=>
    judgedCase.run(args[2].caseId ?? "",()=>record(...args)));
  const judges:string[]=[];
  t.mock.method(globalThis,"fetch",async(url:RequestInfo|URL,options?:RequestInit)=>{
    if(String(url).endsWith("/v1/models")){
      const other=stage==="alternate" || (stage==="original-split" && judgedCase.getStore()===caseIds[1]);
      return Response.json({data:(other?[alternate]:[primary,alternate]).map(id=>({id,output_modalities:["decisions"]}))});
    }
    assert.ok(typeof options?.body==="string");
    const {model,state}=z.object({model:z.string(),state:z.string()}).parse(JSON.parse(options.body));
    const {output}=z.object({output:z.string()}).parse(JSON.parse(state));judges.push(model);
    const passes=output.includes("GAAP")!==(stage==="reverse-primary");
    return Response.json({model,answers:{criterion:{type:"noul",noul:stage==="unscored"?.5:passes?.9:.1}}});
  });
  const runDataset=async()=>{
    const id=bench.start({mode:"dataset",datasetId,candidateIds:models.slice(0,2).map(m=>m.id),graderIds:[grader],datasetScorer:"selected-graders"});
    await present(bench.active).done;return id;
  };
  const run=await runDataset(),original=bench.detail(run);
  const review=(id:string,caseId:string)=>bench.reviewSavedCase({run:id,caseId,grader});
  assert.equal(original.report?.verdict,"incomplete");
  stage="primary";await review(run,caseIds[0]);
  stage="alternate";await review(run,caseIds[1]);
  const conflicting=bench.detail(run);
  assert.deepEqual(conflicting.savedReviews?.map(r=>r.grades.map(g=>g.decision?.actualModel)),[[primary,primary],[alternate,alternate]]);
  assert.equal(conflicting.reviewedVerdict,undefined);
  assert.deepEqual(conflicting.decisionReviewTargets?.[grader],{model:primary,caseIds:[caseIds[1]]});
  await assert.rejects(review(run,caseIds[0]),/already scores this case.*qa\/primary/);
  assert.equal(judges.length,8);
  stage="primary";await review(run,caseIds[1]);
  const resolved=bench.detail(run);
  assert.deepEqual(resolved.savedReviews?.slice(0,2),conflicting.savedReviews);
  assert.equal(resolved.reviewedVerdict?.verdict,"winner");assert.deepEqual(resolved.report,original.report);
  assert.equal(judges.length,10);assert.equal(candidateCalls.length,4);
  // Original complete pairs can also disagree about their served judge. Only the alternate case needs new grades.
  stage="original-split";
  const split=await runDataset(),before=bench.detail(split);
  assert.equal(before.report?.verdict,"incomplete");
  assert.deepEqual(before.decisionReviewTargets?.[grader],{model:primary,caseIds:[caseIds[1]]});
  await assert.rejects(review(split,caseIds[0]),/already scores this case/);
  stage="reverse-primary";await review(split,caseIds[1]);
  const after=bench.detail(split);
  assert.equal(after.reviewedVerdict?.verdict,"tie","The complete original primary case offsets the newly reviewed case.");
  assert.deepEqual(after.report,before.report);assert.deepEqual(after.assessments,before.assessments);
  assert.deepEqual(after.savedReviews?.map(r=>r.caseId),[caseIds[1]]);
  assert.deepEqual(after.decisionReviewTargets?.[grader],{model:primary,caseIds:[]});
  assert.equal(judges.length,16);assert.equal(candidateCalls.length,8);
});

test("Quick uses anchored grades by default and rejects an off-anchor score for a binary requirement",async t=>{
  const {bench,models,approved,start}=await setup(t,true);
  const options=bench.quickGraderOptions(approved.id);
  const id=start({measureGraders:options.measures.map(m=>({metric:m.metric,kind:"rubric",judgeId:models[2].id,threshold:1,...(m.metric===epsMetric && {scoreScale:"binary" as const})}))});
  await present(bench.active).done;
  const pin=bench.detail(id).manifest.graders.find(g=>g.origin?.measure===epsMetric);
  assert.ok(pin?.type==="opik" && pin.scoreScale==="binary");
  assert.match(pin.criteria,/Only the candidate output establishes/);
  const result=await bench.graders.assess(pin,{input:"GAAP EPS is 1.24",reference:null,output:"Adjusted EPS is 1.80."},{
    ...bench.adapters,invoke:async(_model,messages)=>opikJudgeRequest(messages)?.stage==="geval-steps"
      ? reply("Check the basis and amount against the release.") : reply(JSON.stringify({score:5,reason:"Only part of the requirement matched."}))
  },new AbortController().signal);
  assert.equal(result.value,null);
  assert.match(result.reason,/partial credit for a pass\/fail rubric/);
  const approvedCoverage={...approved,metrics:["Coverage of the reporting period and basis"],metricCriteria:[{metric:"Coverage of the reporting period and basis",criterion:"Check the period and basis independently. One correct fact earns half credit."}]};
  const [coverage]=bench.graders.resolveMeasureGraders(approvedCoverage,[],[{kind:"rubric",metric:approvedCoverage.metrics[0],judgeId:models[2].id,threshold:.8}],models).graders;
  assert.ok(coverage.type==="opik" && coverage.scoreScale===undefined);
  const seen:unknown[]=[];
  const grade=await bench.graders.record(coverage,{input:"Name the reporting period and basis.",reference:"June, GAAP",output:"June."},{calibrationTarget:.5},{...bench.adapters,invoke:async(_model,turns)=>{
    seen.push(turns);return opikJudgeRequest(turns)?.stage==="geval-steps"?reply("Check period and basis separately."):reply(JSON.stringify({score:5,reason:"Only the reporting period was present."}));
  }},new AbortController().signal);
  assert.equal(grade.value,.5);assert.equal(grade.pass,false);assert.equal(grade.calibrationTarget,.5);assert.doesNotMatch(JSON.stringify(seen),/calibrationTarget/);
});

test("Quick setup pins only the grounded inspection checks supported by the approved task and schema before inference",async t=>{
  const {domainStarters}=await import("../lib/domain-starters.cjs");
  const {inspectionRuleId,inspectionRangeId}=await import("../lib/inspection-decision.cjs");
  const starter=domainStarters.find(s=>s.packId==="manufacturing");assert.ok(starter);
  const {bench,models,candidateCalls,judgeCalls}=await setup(t,false,model=>JSON.stringify({
    disposition:model==="lfm3-1.7b"?"review":"Accept",next_action:model==="lfm3-1.7b"?"signed_recheck":"None",shift_note_completes_disposition:false,
    applicable_drawing:model==="lfm3-1.7b"?"B permits 9.97–10.03 mm inclusive":"B",reading:10.04,limit_range:10.03,
  }));
  const properties={disposition:{type:"string"},next_action:{type:"string"},shift_note_completes_disposition:{type:"boolean"},
    applicable_drawing:{type:"string"},reading:{type:"number"},limit_range:{type:"number"}};
  function save(id:string,task:string,fields:Record<string,{type:string}>,pairs?:{metric:string;criterion:string}[]){
    const spec={mode:"quick",domain:"Manufacturing",id,familyId:id,version:1,title:"Receiving inspection",objective:task,prompt:task,datasetId:null,
      metrics:pairs?.map(p=>p.metric) ?? [],requirements:pairs?.map(p=>p.criterion) ?? [],...(pairs && {metricCriteria:pairs}),input:{task,inputs:{}},outputSchema:{type:"object",properties:fields,required:Object.keys(fields),additionalProperties:false}};
    bench.db.prepare("INSERT INTO outcome_prompts VALUES(?,?,?,?,?,?)").run(id,id,1,id,"synthetic",JSON.stringify(spec));
  }
  save("approved-inspection",starter.quickObjective,properties);
  const options=bench.quickGraderOptions("approved-inspection");
  assert.equal(options.sourcedInspection,true);
  assert.deepEqual(options.automatic.filter(g=>g.industry==="Manufacturing").map(g=>g.id),[inspectionRuleId,inspectionRangeId]);
  const candidates=models.slice(0,2).map(m=>m.id);
  const id=bench.start({mode:"quick",candidateIds:candidates,approvedPromptId:"approved-inspection"});
  await present(bench.active?.done);
  const saved=bench.detail(id);
  assert.equal(saved.status,"completed");assert.equal(candidateCalls.length,2);assert.equal(judgeCalls.length,0);
  for(const check of [inspectionRuleId,inspectionRangeId]){
    const scores=saved.assessments.filter(a=>a.graderId===check);
    assert.deepEqual(candidates.map(candidate=>scores.find(a=>a.candidate===candidate)?.value),[1,check===inspectionRangeId ? .5 : 0]);
  }
  const oldRange="dash/inspection-active-range/v1";
  const pinned=bench.start({mode:"quick",candidateIds:candidates,approvedPromptId:"approved-inspection",graderIds:[oldRange]});
  await present(bench.active?.done);
  const original=bench.detail(pinned);
  assert.deepEqual(original.manifest.graders.filter(g=>g.type==="catalog" && g.ruleKey==="inspection-active-range").map(g=>g.id),[oldRange]);
  assert.deepEqual(candidates.map(candidate=>original.assessments.find(a=>a.graderId===oldRange && a.candidate===candidate)?.value),[1,0]);
  const repeatId=bench.start({mode:"quick",candidateIds:candidates,repeatOf:pinned,repeatRequestId:randomUUID()});
  await present(bench.active?.done);
  const repeat=bench.detail(repeatId);
  assert.deepEqual(repeat.manifest.graders.filter(g=>g.type==="catalog" && g.ruleKey==="inspection-active-range").map(g=>g.id),[oldRange]);
  assert.deepEqual(candidates.map(candidate=>repeat.assessments.find(a=>a.graderId===oldRange && a.candidate===candidate)?.value),[1,0]);
  const clean=bench.workflow.get("approved-inspection");
  const bindings={sample_id:"S1",active_drawing:"B",previous_drawing:"A",measured_value:"10.04 mm"};
  const prepared=bench.workflow.restorePrepared({...clean,input:{task:clean.prompt,inputs:bindings},draftId:"simulation-draft",parentId:clean.id},"simulation-draft","quick","");
  const proposed=await bench.optimizeDraft({draftId:prepared.draftId,prompt:prepared.prompt,input:prepared.input,outputSchema:prepared.outputSchema,
    difficulties:["ambiguity","noise","false-premise"]},undefined,true);
  assert.ok(proposed.draft,proposed.reason);
  assert.deepEqual([proposed.draft.simulation?.questionSource,proposed.draft.simulation?.backgroundSource],["generated","generated"]);
  const approved=bench.workflow.approve({draftId:proposed.draft.draftId,prompt:proposed.draft.prompt});
  assert.deepEqual(approved.outputSchema,clean.outputSchema);
  assert.deepEqual(bench.quickGraderOptions(approved.id).automatic.map(g=>g.id),options.automatic.map(g=>g.id));
  const simulatedId=bench.start({mode:"quick",candidateIds:candidates,approvedPromptId:approved.id});
  await present(bench.active?.done);
  const simulated=bench.detail(simulatedId);
  assert.equal(simulated.hasSourcedInspectionDecision,true);
  assert.deepEqual(simulated.results[0].dispatchedMessages,simulated.results[1].dispatchedMessages);
  const noise=proposed.draft.simulation?.spans?.find(s=>s.kind==="noise");assert.ok(noise);
  const authored=proposed.draft.prompt.slice(noise.start,noise.end);assert.equal(authored,inspectionAside);
  assert.deepEqual(simulated.manifest.approvedPrompt?.workflowAgents,approved.workflowAgents);
  assert.equal(simulated.manifest.approvedPrompt?.simulation?.beliefSource,"generated");
  for(const r of simulated.results)assert.ok(r.dispatchedMessages?.at(-1)?.content.includes(authored));
  for(const check of [inspectionRuleId,inspectionRangeId]){
    assert.deepEqual(candidates.map(candidate=>simulated.assessments.find(a=>a.graderId===check && a.candidate===candidate)?.value),[1,check===inspectionRangeId ? .5 : 0]);
  }
  const dispatchedBeforeInvalid=candidateCalls.length;
  save("unverified-inspection","Inspect a different bearing against its drawing.",properties);
  assert.throws(()=>bench.start({mode:"quick",candidateIds:candidates,approvedPromptId:"unverified-inspection",graderIds:[inspectionRuleId]}),/approved JSON disposition/i);
  for(const type of ["boolean","integer"]){
    const id="unrepresentable-"+type;
    save(id,starter.quickObjective,{...properties,lower_mm:{type},upper_mm:{type}});
    assert.ok(!bench.quickGraderOptions(id).automatic.some(g=>g.id===inspectionRangeId));
    assert.throws(()=>bench.start({mode:"quick",candidateIds:candidates,approvedPromptId:id,graderIds:[inspectionRangeId]}),/drawing limits|incompatible|both lower_mm/i);
    assert.equal(candidateCalls.length,dispatchedBeforeInvalid,"Invalid required inspection fields block both lanes before inference.");
  }
  save("prose-inspection",starter.quickObjective,{explanation:{type:"string"}});
  assert.ok(!bench.quickGraderOptions("prose-inspection").automatic.some(g=>g.industry==="Manufacturing"));
  assert.throws(()=>bench.start({mode:"quick",candidateIds:candidates,approvedPromptId:"prose-inspection",graderIds:[inspectionRuleId]}),/JSON disposition or routing/);
  assert.equal(candidateCalls.length,dispatchedBeforeInvalid);assert.equal(judgeCalls.length,0);

  const pairs=[
    {metric:"Cite applicable drawing limit and reading",criterion:"Identify the correct drawing (B vs A) and state the permitted range for sample S1, and cite the actual reading."},
    {metric:"Identify next action and state whether shift note establishes completion",criterion:"Determine the required next step for an out-of-limit sample (e.g., send to Quality for a signed recheck) and decide if the shift note 'Recheck after changeover' confirms completion."},
  ];
  save("measured-inspection",starter.quickObjective,properties,pairs);
  const choices=bench.quickGraderOptions("measured-inspection");
  const assignments=choices.measures.map(row=>{
    assert.ok("defaultGraderId" in row && typeof row.defaultGraderId==="string");
    return {kind:"saved" as const,metric:row.metric,graderId:row.defaultGraderId};
  });
  assert.deepEqual(assignments.map(a=>a.graderId),[inspectionRangeId,inspectionRuleId]);
  save("starter-measures-inspection",starter.quickObjective,properties,starter.simulationChecks);
  const starterRange=bench.quickGraderOptions("starter-measures-inspection").measures.find(r=>r.metric==="Measurement and controlling revision");
  assert.ok(starterRange && "defaultGraderId" in starterRange && starterRange.defaultGraderId===inspectionRangeId);
  assert.ok(!choices.automatic.some(g=>g.industry==="Manufacturing"),"An explicit removal must not re-add the native version through automatic checks");
  const beforeConflict=candidateCalls.length;
  assert.throws(()=>bench.start({mode:"quick",approvedPromptId:"measured-inspection",candidateIds:candidates,
    measureGraders:assignments,expectedAnswer:JSON.stringify({unit:"inches",active:"C",upper_mm:"15.1"})}),/disagrees with the approved inspection source/);
  assert.equal(candidateCalls.length,beforeConflict);
  const measured=bench.start({mode:"quick",approvedPromptId:"measured-inspection",candidateIds:candidates,measureGraders:assignments});
  await present(bench.active?.done);
  const comparison=bench.detail(measured);
  assert.deepEqual(comparison.manifest.measureGraders?.map(m=>m.graderId),[inspectionRangeId,inspectionRuleId]);
  assert.equal(comparison.report?.winnerId,candidates[0]);assert.equal(judgeCalls.length,0);
  const other=bench.graders.save({name:"My handoff rule",type:"contains",industry:"Manufacturing",category:"Review",criteria:"signed",threshold:1},models);
  const replacement=bench.start({mode:"quick",approvedPromptId:"measured-inspection",candidateIds:candidates,
    measureGraders:[assignments[0],{...assignments[1],graderId:other}]});
  await present(bench.active?.done);
  assert.ok(!bench.detail(replacement).manifest.graders.some(g=>g.id===inspectionRuleId));

  const privateReference={active:"HIDDEN_REV824",rule:"inclusive_limits",lower_mm:"660.123000001",upper_mm:"660.123000006",measured_mm:"660.123000007"};
  const privateRun=bench.start({mode:"quick",approvedPromptId:"unverified-inspection",candidateIds:candidates,graderIds:[inspectionRuleId,inspectionRangeId],expectedAnswer:JSON.stringify(privateReference)});
  await present(bench.active?.done);
  const local=bench.detail(privateRun),transfer=bench.exportRun(privateRun);
  assert.equal(local.status,"completed");
  for(const evidence of [local.assessments,local.report,transfer]){
    assert.doesNotMatch(JSON.stringify(evidence),/HIDDEN_REV824|660\.12300000[167]/);
  }
  const grades=local.assessments.filter(g=>g.graderId===inspectionRuleId);
  assert.deepEqual(candidates.map(c=>grades.find(g=>g.candidate===c)?.value),[1,0],"Masking the expected answer preserves real scores for both lanes");
  assert.equal(options.caseAnswerKeyVersion,1);
  const semantic=bench.graders.save({name:"Receiving handoff evidence",industry:"Manufacturing",category:"Quality",type:"opik",
    threshold:.5,criteria:"Check the verified handoff status.",judgeId:models[2].id,requiredEvidence:["reference"]},models);
  const mixed=(caseAnswerKey:NonNullable<StartRun["caseAnswerKey"]>,approvedPromptId="unverified-inspection")=>bench.start({
    mode:"quick",approvedPromptId,candidateIds:candidates,graderIds:[semantic,inspectionRuleId,inspectionRangeId],caseAnswerKey});
  const inspection=JSON.stringify(privateReference),facts="Supervisor handoff status QA-PRIVATE-7722";
  const calls=candidateCalls.length;
  assert.throws(()=>mixed({inspection}),/expected answer or verified facts/);
  assert.throws(()=>mixed({facts}),/approved JSON disposition/i);
  assert.throws(()=>mixed({facts,inspection:"[]"}),/approved JSON disposition/i);
  assert.throws(()=>mixed({facts,inspection},"approved-inspection"),/disagrees with the approved inspection source/);
  assert.throws(()=>bench.start({mode:"quick",approvedPromptId:"unverified-inspection",candidateIds:candidates,
    graderIds:[inspectionRuleId],caseAnswerKey:{facts,inspection}}),/do not use an expected answer/);
  assert.equal(candidateCalls.length,calls);
  const mixedRun=mixed({facts,inspection});
  await present(bench.active?.done);
  const result=bench.detail(mixedRun);
  assert.equal(result.status,"completed");
  assert.equal(result.hasQuickExpectedAnswer,true);
  assert.equal(result.hasInspectionRangeReference,true);
  assert.equal(bench.quickExpectedAnswer(mixedRun,bench.graders.get(semantic)),facts);
  assert.equal(bench.quickExpectedAnswer(mixedRun,bench.graders.get(inspectionRuleId)),inspection);
  assert.deepEqual(judgeCalls.slice(-2).map(c=>c.reference),[facts,facts]);
  assert.doesNotMatch(JSON.stringify(result.results.map(r=>r.dispatchedMessages)),/QA-PRIVATE|HIDDEN_REV824/);
  assert.doesNotMatch(JSON.stringify(bench.exportRun(mixedRun)),/QA-PRIVATE|HIDDEN_REV824/);
  const sourced=mixed({facts},"approved-inspection");
  await present(bench.active?.done);
  assert.equal(bench.quickExpectedAnswer(sourced,bench.graders.get(inspectionRuleId)),null);
  assert.equal(bench.detail(sourced).hasSourcedInspectionDecision,true);
  assert.deepEqual(judgeCalls.slice(-2).map(c=>c.reference),[facts,facts]);
  save("different-measures",starter.quickObjective,properties,[{metric:"Report the sample identifier",criterion:"State the lot ID."}]);
  assert.ok(bench.quickGraderOptions("different-measures").measures.every(row=>!("defaultGraderId" in row)));
});

test("supplemental reviews use the fact section and preserve legacy answers resembling a key",async t=>{
  const {bench,models,start,save}=await setup(t,true);
  const facts='{"reported":{"eps":0}}';
  const mapping:NonNullable<StartRun["measureGraders"]>=[
    {metric:epsMetric,kind:"rubric",judgeId:models[2].id,threshold:1,evidence:"reference"},{metric:periodMetric,kind:"skip"}];
  const run=start({inspectionOnly:true,caseAnswerKey:{facts},measureGraders:mapping});
  await present(bench.active?.done);
  const field=save("Verified EPS",{type:"field",criteria:JSON.stringify({outputField:"eps",referenceField:"reported.eps"})});
  assert.ok(bench.detail(run).quickFieldGraderIds?.includes(field));
  assert.equal(bench.detail(run).hasInspectionReference,false);
  const request={run,caseId:"prompt",grader:field};
  await assert.rejects(bench.reviewSavedCase({...request,expectedAnswer:'{"reported":{"eps":1}}'}),/evidence already saved/);
  await bench.reviewSavedCase(request);
  assert.equal(bench.detail(run).savedReviews?.at(-1)?.source,"saved run");
  const legacy=JSON.stringify({facts,inspection:"opaque historical content"});
  const legacyRun=start({inspectionOnly:true,measureGraders:mapping,expectedAnswer:legacy});
  await present(bench.active?.done);
  assert.equal(bench.quickExpectedAnswer(legacyRun),legacy);
  assert.ok(!bench.detail(legacyRun).quickFieldGraderIds?.includes(field));
  assert.throws(()=>start({expectedAnswer:legacy,caseAnswerKey:{facts},measureGraders:mapping}),/one case answer key/);
});

for(const keyFormat of ["legacy","structured"] as const){
  test("repeat restores the source scoring receipts and "+keyFormat+" key across a failed baseline and three generations",async t=>{
    const {bench,approved,models,candidateCalls,save}=await setup(t,true);
    const grader=save("Pinned GAAP check",{criteria:"GAAP"});
    const candidateIds=models.slice(0,2).map(c=>c.id);
    const secret="Synthetic held-out period marker";
    const sourceSetup:StartRun={mode:"quick",approvedPromptId:approved.id,candidateIds,graderIds:[grader],
      ...(keyFormat==="legacy"?{expectedAnswer:secret}:{caseAnswerKey:{facts:secret}}),
      scorecard:[{key:"@measure/0",weight:65,mandatory:true},{key:"@measure/1",weight:35,mandatory:false}],
      measureGraders:[{metric:epsMetric,kind:"saved",graderId:grader},
        {metric:periodMetric,kind:"rubric",judgeId:models[2].id,threshold:1,evidence:"reference"}]};
    const invoke=bench.adapters.invoke;
    bench.adapters.invoke=async()=>{throw Error("Synthetic endpoint failure");};
    const source=bench.start(sourceSetup);
    await present(bench.active).done;
    const original=bench.detail(source);
    assert.equal(original.status,"failed");
    const manual=randomUUID();
    bench.series.save({action:"create",id:manual,runId:source,candidateId:candidateIds[1],name:"Manual group",label:""});
    assert.notEqual(save("Pinned GAAP check",{criteria:"Changed criteria"}),grader);
    bench.adapters.invoke=invoke;
    const command:StartRun={mode:"quick",repeatOf:source,repeatRequestId:randomUUID(),candidateIds,approvedPromptId:approved.id,graderIds:[]};
    for(const override of [{expectedAnswer:"other"},{graderIds:[grader]},{scorecard:sourceSetup.scorecard},{approvedPromptId:"a different version"}])
      assert.throws(()=>bench.start({...command,...override}),/saved Quick compare|original approved prompt/);
    assert.equal(bench.series.list().length,2);
    for(const token of [undefined,"invalid"]){
      assert.throws(()=>bench.start({...command,repeatRequestId:token}),/valid request ID/);
      assert.equal(bench.list().runs.length,1);
      assert.equal(bench.series.list().length,2);
      assert.equal(bench.active,null);
    }
    const child=bench.start(command);
    assert.equal(bench.start(command),child);
    assert.throws(()=>bench.start({...command,candidateIds:[...candidateIds].reverse()}),/different setup/);
    const series=present(bench.detail(child).manifest.repeatSeriesId);
    assert.notEqual(series,manual);
    await present(bench.active).done;
    assert.equal(bench.start(command),child);
    const result=bench.detail(child);
    assert.equal(result.status,"completed");
    assert.equal(result.manifest.parentId,source);
    assert.equal(bench.detail(source).repeatSeriesId,series);
    assert.deepEqual(bench.detail(source).manifest,original.manifest);
    for(const field of ["approvedPrompt","measureGraders","graders","scorecard","tokenBudget","promptHash","caseSetHash","policyHash"] as const)
      assert.deepEqual(result.manifest[field],original.manifest[field],field);
    assert.equal(bench.quickExpectedAnswer(child),secret);
    assert.ok(result.results.every(r=>r.dispatchedMessages?.length && !JSON.stringify(r.dispatchedMessages).includes(secret)));
    const comparison=bench.series.get(series);
    assert.equal(comparison.baselineEntry.candidateId,candidateIds[0]);
    assert.equal(comparison.baselineEntry.status,"failed");
    assert.equal(comparison.entries.length,4);
    assert.ok(comparison.entries.every(e=>e.marks.every(m=>m.change===undefined)));
    assert.ok(!JSON.stringify(comparison).includes(secret));
    const next=bench.start({...command,repeatOf:child,repeatRequestId:randomUUID(),candidateIds:[...candidateIds].reverse()});
    await present(bench.active).done;
    assert.equal(bench.detail(next).manifest.parentId,child);
    assert.equal(bench.detail(next).manifest.repeatSeriesId,series);
    assert.deepEqual(bench.detail(next).manifest.candidates.map(c=>c.id),[...candidateIds].reverse());
    assert.throws(()=>bench.series.save({action:"baseline",id:series,runId:child,candidateId:candidateIds[0]}),/original baseline/);
    bench.series.save({action:"attach",id:manual,runId:child,candidateId:candidateIds[0],label:""});
    bench.series.save({action:"attach",id:manual,runId:next,candidateId:candidateIds[0],label:""});
    bench.series.save({action:"baseline",id:manual,runId:child,candidateId:candidateIds[0]});
    const timeline=bench.series.get(series);
    assert.equal(timeline.entries.length,6);
    assert.ok(timeline.entries.every(e=>e.marks.every(m=>m.change===undefined)));
    assert.ok(bench.series.get(manual).entries.some(e=>e.runId===next && e.marks.some(m=>m.change===0)));
    assert.equal(bench.series.get(manual).entries.length,3);
    assert.equal(candidateCalls.length,4);
  });
}

test("a terminal series write failure and queued repeat recover on restart without dispatch",async t=>{
  const {directory,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-repeat-fixture-");
  const file=join(directory,"runs.sqlite");
  const {bench,models,start,candidateCalls}=await setup(t,false,undefined,false,file,closeAfterTest);
  const source=start({inspectionOnly:true});
  await present(bench.active).done;
  const request:StartRun={mode:"quick",candidateIds:models.slice(0,2).map(m=>m.id),repeatOf:source,repeatRequestId:randomUUID()};
  const child=bench.start(request);
  bench.db.exec("CREATE TRIGGER test_receipt_failure BEFORE INSERT ON run_series_members BEGIN SELECT RAISE(ABORT,'simulated series write failure'); END");
  await present(bench.active).done;
  const result=bench.detail(child);
  assert.equal(result.status,"completed");
  assert.ok(result.manifest.inspectionOnly);
  const series=present(result.repeatSeriesId);
  assert.equal(bench.db.prepare("SELECT attached FROM quick_repeat_lineage WHERE run=?").get(child)?.attached,0);
  bench.db.exec("DROP TRIGGER test_receipt_failure");
  // Simulate a second queued invocation interrupted before the runner dispatched either lane.
  const queued=randomUUID(),interruptedRequest=randomUUID();
  bench.db.prepare("INSERT INTO runs VALUES(?,?,?,?)").run(queued,result.manifest.created,"queued",JSON.stringify({...result.manifest,id:queued,parentId:child}));
  bench.series.lineages.register({...result.manifest,id:queued},child,interruptedRequest,"fixture");
  const reopened=new Bench(file,bench.adapters,withoutPower);
  closeAfterTest(()=>reopened.db.close());
  const timeline=reopened.series.get(series);
  assert.equal(timeline.entries.length,6);
  assert.ok(timeline.entries.filter(e=>e.runId===queued).every(e=>e.status==="interrupted" && e.marks.every(m=>m.score===null)));
  assert.equal(reopened.start(request),child);
  assert.equal(reopened.active,null);
  assert.equal(candidateCalls.length,4);
});

test("a saved manifest naming a different run cannot read or copy the other run's evidence",async t=>{
  const {bench,models,start,candidateCalls}=await setup(t,true);
  const launch=(eps:string)=>start({inspectionOnly:true,caseAnswerKey:{facts:JSON.stringify({eps})},measureGraders:[
    {metric:epsMetric,kind:"rubric",judgeId:models[2].id,threshold:1,evidence:"reference"},
    {metric:periodMetric,kind:"skip"}]});
  const requested=launch("SOURCE-PRIVATE");await present(bench.active).done;
  const other=launch("OTHER-PRIVATE");await present(bench.active).done;
  bench.db.prepare("UPDATE runs SET manifest=json_set(manifest,'$.id',?) WHERE id=?").run(other,requested);
  bench.db.prepare("DELETE FROM run_reports WHERE run IN (?,?)").run(requested,other);
  const runs=bench.list().runs.length,invocations=candidateCalls.length;
  assert.throws(()=>bench.detail(requested),/does not match the requested run ID/);
  assert.throws(()=>bench.start({mode:"quick",repeatOf:requested,repeatRequestId:randomUUID(),candidateIds:models.slice(0,2).map(m=>m.id)}),
    /does not match the requested run ID/);
  assert.throws(()=>bench.series.save({action:"create",id:randomUUID(),runId:requested,candidateId:models[0].id,label:"",name:"Fixture"}),
    /does not match the requested run ID/);
  assert.equal(bench.db.prepare("SELECT COUNT(*) AS n FROM run_reports").get()?.n,0);
  assert.equal(bench.db.prepare("SELECT COUNT(*) AS n FROM quick_case_answer_keys").get()?.n,2);
  assert.equal(bench.quickExpectedAnswer(other),JSON.stringify({eps:"OTHER-PRIVATE"}));
  assert.equal(bench.quickExpectedAnswer(requested),JSON.stringify({eps:"SOURCE-PRIVATE"}));
  assert.equal(bench.list().runs.length,runs);
  assert.equal(bench.series.list().length,1);
  assert.equal(candidateCalls.length,invocations);
});

test("an unreadable pending repeat remains visible while scoped recovery completes unrelated memberships",async t=>{
  const {bench,models}=await setup(t);
  async function family(objective:string){
    const draft=await bench.designPrompt({mode:"quick",domain:"Financial Services",objective});
    const approved=bench.workflow.approve({draftId:draft.draftId,prompt:draft.prompt});
    const candidateIds=models.slice(0,2).map(m=>m.id);
    const source=bench.start({mode:"quick",approvedPromptId:approved.id,candidateIds,inspectionOnly:true});
    await present(bench.active).done;
    const run=bench.start({mode:"quick",candidateIds,repeatOf:source,repeatRequestId:randomUUID()});
    await present(bench.active).done;
    return {run,series:present(bench.detail(run).repeatSeriesId)};
  }
  const damaged=await family("Inspect the reported period."),intact=await family("Check the earnings measure.");
  function pending(run:string) {
    bench.db.prepare("DELETE FROM run_series_members WHERE run=?").run(run);
    bench.db.prepare("UPDATE quick_repeat_lineage SET attached=0 WHERE run=?").run(run);
  }
  pending(damaged.run);pending(intact.run);
  bench.db.prepare("UPDATE runs SET manifest=json_set(manifest,'$.id',?) WHERE id=?").run(intact.run,damaged.run);
  const attempts:string[]=[],complete=bench.series.completeRepeat.bind(bench.series);
  bench.series.completeRepeat=run=>{attempts.push(run);complete(run);};
  assert.deepEqual(bench.series.list().map(s=>s.pendingReceipts),[1,1]);
  assert.deepEqual(attempts,[]);
  assert.equal(bench.series.list(intact.run)[0].members,4);
  assert.deepEqual(attempts,[intact.run]);
  attempts.length=0;
  pending(intact.run);
  assert.equal(bench.series.historyMemberships([intact.run])[0].seriesId,intact.series);
  assert.deepEqual(attempts,[intact.run]);
  attempts.length=0;
  pending(intact.run);
  assert.equal(bench.series.recoverRepeats(),1);
  assert.deepEqual(new Set(attempts),new Set([intact.run,damaged.run]));
  const group=bench.series.get(damaged.series);
  assert.equal(group.pendingReceipts,1);
  assert.equal(group.entries.length,2);
  assert.equal(bench.series.list(damaged.run)[0].pendingReceipts,1);
  assert.equal(bench.series.historyMemberships([damaged.run])[0].seriesId,damaged.series);
  assert.equal(bench.series.get(intact.series).entries.length,4);
  bench.db.prepare("UPDATE runs SET manifest=json_set(manifest,'$.id',?) WHERE id=?").run(damaged.run,damaged.run);
  const repaired=bench.series.get(damaged.series);
  assert.equal(repaired.pendingReceipts,undefined);
  assert.equal(repaired.entries.length,4);
});

test("Quick Fix preserves the confirmed setup and Continue skips only failed judge routes",async t=>{
  const {bench,models,approved,save,candidateCalls,judgeCalls}=await setup(t);
  const rule=save("EPS wording"), judge=models[2];
  const request:StartRun={mode:"quick",approvedPromptId:approved.id,candidateIds:models.slice(0,2).map(m=>m.id),
    graderIds:[rule],outcomeRubric:{judgeId:judge.id,criteria:"Compare GAAP EPS with the cited source."}};
  let checked=0;
  bench.adapters.probeChatJudge=async()=>{checked++;throw Error("PRIVATE_PROVIDER_TEXT");};
  const count=bench.graders.list().length;
  await assert.rejects(bench.startReviewed(request,async warnings=>{
    assert.equal(warnings.length,1);
    assert.equal(warnings[0].model,judge.model);
    assert.equal(warnings[0].issue,"unverified");
    assert.doesNotMatch(JSON.stringify(warnings),/PRIVATE_PROVIDER_TEXT/);
    assert.equal(candidateCalls.length,0);return false;
  }),/No evaluation started/);
  assert.equal(bench.list().runs.length,0);
  assert.equal(bench.graders.list().length,count);
  const id=await launchEvaluation(bench,{...request,datasetId:null},{decideJudgeReadiness:async()=>true});
  await present(bench.active).done;
  const result=operatorRunDetail(bench.detail(id));
  assert.equal(result.manifest.approvedPromptId,approved.id);
  assert.equal(result.manifest.prompt,approved.prompt);
  assert.equal(checked,2);
  assert.equal(judgeCalls.length,0);
  assert.equal(result.manifest.skippedJudges?.length,1);
  assert.equal(result.manifest.graders.length,4);
  assert.equal(result.report?.verdict,"incomplete");
  const affected=result.report?.metrics.find(m=>m.id===result.manifest.skippedJudges?.[0]?.graderId);
  assert.ok(affected?.caseScores[0].values.every(v=>v.score===null && v.reason.includes("operator continued")));
  assert.equal(result.assessments.filter(a=>a.graderId===rule).length,2);
  assert.equal(result.results.length,2);
  bench.adapters.probeChatJudge=async()=>{};
  const skipped=present(result.manifest.skippedJudges?.[0]);
  const restoreRequest={run:id,caseId:"prompt",grader:skipped.graderId};
  await bench.reviewSavedCase(restoreRequest);
  const reviewed=bench.detail(id);
  assert.equal(reviewed.report?.verdict,"incomplete","The original report remains the launch result");
  assert.equal(reviewed.reviewedVerdict?.verdict,"winner");
  assert.equal(reviewed.savedReviews?.[0].finding?.status,"higher");
  assert.equal(judgeCalls.length,2);
  const samplesAfterReview=candidateCalls.length;
  await assert.rejects(bench.reviewSavedCase(restoreRequest),/already scores this case/);
  assert.equal(judgeCalls.length,2);
  assert.equal(candidateCalls.length,samplesAfterReview);
  const restored=await bench.startReviewed(request,async()=>assert.fail("Ready judge should not prompt"));
  await present(bench.active).done;
  const recovered=bench.detail(restored);
  assert.equal(recovered.manifest.skippedJudges,undefined);
  assert.equal(judgeCalls.length,4);
  const original=present(recovered.assessments.find(a=>a.engine==="opik"));
  const failed={...original,pass:null,value:null,reason:historicalOpenFailure};
  const cell=present(recovered.report?.metrics.find(m=>m.id===original.graderId)?.caseScores[0]?.values[0]);
  cell.score=null;cell.pass=null;cell.reason=historicalOpenFailure;
  const projection=operatorRunDetail({...recovered,assessments:[failed]});
  assert.match(projection.assessments[0].reason,/LM Studio could not open the pinned judge/);
  assert.match(present(projection.report?.metrics.find(m=>m.id===original.graderId)).caseScores[0].values[0].reason,/grade the saved response/);
  assert.equal(failed.reason,historicalOpenFailure);
});
test("case-authored Dataset runs check one judge shared by several pinned graders before candidates",async t=>{
  const {bench,models,save,candidateCalls,approved}=await setup(t);
  const names=["Evidence grounding","Financial label"];
  const ids=names.map(name=>save(name,{type:"opik",judgeId:models[2].id}));
  const datasetId=bench.import("reference","Synthetic EPS",JSON.stringify({case_id:"eps",dataset_version:"1",split:"development",prompt:"Cite the GAAP EPS.",reference:"GAAP EPS 1.24."}),{industry:"Financial Services",family:"Synthetic EPS",category:"Extraction"});
  const request:StartRun={mode:"dataset",datasetId,candidateIds:[models[0].id],graderIds:ids};
  let probes=0;
  bench.adapters.probeChatJudge=async()=>{probes++;throw Error("SYNTHETIC");};
  await assert.rejects(bench.startReviewed(request,async issues=>{
    assert.deepEqual(issues.map(i=>i.graders),[names]);assert.equal(candidateCalls.length,0);return false;
  }),/No evaluation started/);
  assert.equal(probes,1);
  assert.equal(bench.list().runs.length,0);
  bench.adapters.discover=async()=>[inventory(models.filter(m=>m.id!==models[2].id))];
  await bench.refresh();
  for(const id of ids){
    assert.equal(bench.datasetGraderOptions(datasetId).setupIssues[id],undefined);
    assert.ok(bench.quickGraderOptions(approved.id).available.some(g=>g.id===id));
  }
  const id=await bench.startReviewed(request,async issues=>{assert.equal(issues[0].issue,"unavailable");return true;});
  await present(bench.active).done;
  const result=bench.detail(id);
  assert.equal(probes,1);
  assert.equal(result.manifest.skippedJudges?.length,2);
  assert.deepEqual(result.report?.metrics.filter(m=>ids.includes(m.id)).map(m=>m.caseScores[0].values[0].score),[null,null]);
  assert.equal(result.results.length,1);
});

test("repeat judge preflight keeps the source scoring pins and records one run for an idempotent request",async t=>{
  const {bench,approved,models,judgeCalls,candidateCalls,start}=await setup(t);
  const source=start({outcomeRubric:{judgeId:models[2].id,criteria:"Check the requested GAAP figure."}});
  await present(bench.active).done;
  const request:StartRun={mode:"quick",repeatOf:source,repeatRequestId:randomUUID(),approvedPromptId:approved.id,candidateIds:models.slice(0,2).map(m=>m.id)};
  let probes=0;
  bench.adapters.probeChatJudge=async()=>{probes++;throw Error("simulated local runtime failure");};
  const assertOriginal=()=>{
    assert.equal(bench.list().runs.length,1);
    assert.equal(bench.db.prepare("SELECT count(*) n FROM run_series").get()?.n,1);
    assert.equal(bench.db.prepare("SELECT count(*) n FROM quick_repeat_lineage").get()?.n,1);
    assert.equal(candidateCalls.length,2);
    assert.equal(judgeCalls.length,2);
  };
  await assert.rejects(bench.startReviewed(request,async()=>{assertOriginal();return false;}),/No evaluation started/);
  assertOriginal();
  const child=await bench.startReviewed(request,async()=>{assertOriginal();return true;});
  await present(bench.active).done;
  const result=bench.detail(child);
  assert.equal(result.manifest.parentId,source);
  assert.equal(result.manifest.skippedJudges?.length,1);
  assert.deepEqual(result.manifest.graders,bench.detail(source).manifest.graders);
  assert.equal(result.report?.verdict,"incomplete");
  assert.equal(bench.series.get(present(result.repeatSeriesId)).entries.length,4);
  bench.adapters.discover=async()=>assert.fail("Known repeat receipts must not query an offline runtime.");
  assert.equal(await bench.startReviewed(request,async()=>assert.fail("Known repeat needs no new confirmation")),child);
  assert.equal(probes,2);assert.equal(candidateCalls.length,4);assert.equal(judgeCalls.length,2);
  assert.equal(bench.list().runs.length,2);
});

test("a Quick prompt revision keeps its actual source run as parent and both lanes share the next version",async t=>{
  const {bench,approved,models,start}=await setup(t);
  const ids=models.slice(0,2).map(m=>m.id);
  const root=start({inspectionOnly:true});await present(bench.active).done;
  const family=present(bench.detail(root).lineage);
  const repeat=bench.start({mode:"quick",approvedPromptId:approved.id,candidateIds:ids,inspectionOnly:true});
  await present(bench.active).done;assert.equal(bench.detail(repeat).lineage?.version,2);
  const draft=await bench.designPrompt({mode:"quick",domain:"Financial Services",parentId:approved.id,sourceRunId:root,
    objective:"Extract GAAP EPS and identify the reporting period."});
  const revision=bench.workflow.approve({draftId:draft.draftId,prompt:draft.prompt+" Include the reporting period."});
  const request:StartRun={mode:"quick",approvedPromptId:revision.id,candidateIds:ids,inspectionOnly:true,launchRequestId:randomUUID()};
  assert.equal(bench.series.get(family.seriesId).versionCount,2);
  const child=bench.start(request);await present(bench.active).done;
  assert.deepEqual(bench.detail(child).lineage,{...family,parentRunId:root,version:3});
  const next=bench.start({...request,launchRequestId:randomUUID()});await present(bench.active).done;
  assert.deepEqual(bench.detail(next).lineage,{...family,parentRunId:child,version:4});
  const revisedEntries=bench.series.get(family.seriesId).entries.filter(e=>e.runId===child);
  assert.equal(revisedEntries.length,2);assert.ok(revisedEntries.every(e=>e.lineage?.version===3 && e.marks.every(m=>m.change===undefined)));
  const unrelated=await bench.designPrompt({mode:"quick",domain:"Financial Services",objective:"Reconcile the cash movement."});
  const independent=bench.workflow.approve({draftId:unrelated.draftId,prompt:unrelated.prompt});
  assert.throws(()=>bench.start({...request,launchRequestId:randomUUID(),approvedPromptId:independent.id,lineageParentId:root}),/different evaluation workflow/);
  assert.equal(bench.series.get(family.seriesId).versionCount,4);
});

test("a persisted five-field strict repeat receipt returns the original run and advances only its own named draft",async t=>{
  const {bench,approved,models,start,candidateCalls}=await setup(t);
  const source=start({inspectionOnly:true});await present(bench.active).done;
  const candidateIds=models.slice(0,2).map(model=>model.id),requestId=randomUUID(),draftId=randomUUID(),copyId=randomUUID();
  const draft={mode:"quick",datasetId:"",approvedId:approved.id,preparedId:null,parentId:null,sourceRunId:source,
    objective:"Review the release.",metrics:"",domain:"Financial Services",chosenMetrics:null,criteria:"",inputCap:"",outputCap:"",
    structuredOutput:false,variant:false,reviewPrompt:"",reviewMetrics:"",reviewSchema:"",reviewInput:"",lanes:candidateIds,graderIds:[],
    measures:[],designed:false,inspectionOnly:true,scorer:null,caseJudgeId:"",weights:null,repeat:{sourceId:source,requestId}};
  const drafts=new WorkbenchDrafts(bench.db,bench.workflow);
  for(const id of [draftId,copyId])drafts.save({id,revision:0,body:draft});
  const original:StartRun={mode:"quick",candidateIds,approvedPromptId:approved.id,repeatOf:source,repeatRequestId:requestId};
  const child=bench.start(original);await present(bench.active).done;
  const oldHash=hash([source,approved.id,candidateIds,false,true]);
  assert.equal(bench.db.prepare("SELECT request_hash FROM quick_repeat_lineage WHERE request=?").get(requestId)?.request_hash,oldHash);
  const calls=candidateCalls.length,count=bench.list().runs.length;
  assert.equal(await bench.startReviewed({...original,workbenchDraftId:draftId},async()=>assert.fail("No fresh judge check")),child);
  const next=drafts.open(draftId);
  assert.equal(next.body.lineageParentId,child);assert.equal(next.body.repeat?.sourceId,child);assert.notEqual(next.body.repeat?.requestId,requestId);
  assert.equal(next.info.revision,2);assert.deepEqual(drafts.open(copyId).body,{...draft,candidateScope:"models"});
  const staleId=randomUUID(),stale={...draft,repeat:{sourceId:child,requestId}};
  drafts.save({id:staleId,revision:0,body:stale});
  assert.equal(bench.start({...original,workbenchDraftId:staleId}),child);assert.deepEqual(drafts.open(staleId).body,{...stale,candidateScope:"models"});
  assert.equal(bench.start({...original,workbenchDraftId:draftId}),child);assert.equal(drafts.open(draftId).info.revision,2);
  assert.throws(()=>bench.start({...original,workbenchDraftId:draftId,candidateIds:[...candidateIds].reverse()}),/different setup/);
  assert.equal(bench.list().runs.length,count);assert.equal(candidateCalls.length,calls);
});

test("Quick repeat tunes only candidates, retains or clears sampling, and compares saved settings after restart", async t=>{
  const {directory:dir,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-sampling-");
  const file=join(dir,"bench.sqlite");
  const {bench,approved,models}=await setup(t,false,undefined,false,file,closeAfterTest);
  const candidateIds=models.slice(0,2).map(m=>m.id);
  const observations:{candidate:boolean;judge:boolean;settings:StartRun["sampling"]}[]=[];
  const original=bench.adapters.invoke;
  bench.adapters.invoke=(model,messages,options)=>{
    observations.push({candidate:messages.length===1 && messages[0].content===approved.prompt,
      judge:model.id===models[2].id,settings:options.sampling});
    return original(model,messages,options);
  };
  const baseline=bench.start({mode:"quick",approvedPromptId:approved.id,candidateIds,outcomeRubric:{type:"judge",judgeId:models[2].id}});
  await present(bench.active).done;
  const baselineParams=bench.detail(baseline).manifest.parameters;
  assert.equal(baselineParams.temperature,0);
  assert.equal(baselineParams.topP,undefined);
  const sampling={temperature:.35,topP:.82,topK:17};
  const command:StartRun={mode:"quick",candidateIds,repeatOf:baseline,repeatRequestId:randomUUID(),sampling};
  observations.length=0;
  const tuned=bench.start(command);
  await present(bench.active).done;
  assert.equal(bench.start(command),tuned);
  assert.throws(()=>bench.start({...command,sampling:{topK:18}}),/different setup/i);
  assert.deepEqual(observations.filter(x=>x.candidate).map(x=>x.settings),[sampling,sampling]);
  assert.ok(observations.some(x=>x.judge));
  assert.ok(observations.filter(x=>!x.candidate).every(x=>x.settings===undefined));
  const seriesId=present(bench.detail(tuned).manifest.repeatSeriesId);
  const repeat=(parent:string,override:Pick<StartRun,"sampling">)=>bench.start({mode:"quick",candidateIds,repeatOf:parent,repeatRequestId:randomUUID(),...override});
  const inherited=repeat(tuned,{});
  await present(bench.active).done;
  assert.deepEqual(bench.detail(inherited).manifest.parameters,{...baselineParams,...sampling});
  const cleared=repeat(inherited,{sampling:{}});
  await present(bench.active).done;
  assert.deepEqual(bench.detail(cleared).manifest.parameters,baselineParams);
  assert.deepEqual(bench.detail(baseline).manifest.parameters,baselineParams);
  const recovered=new Bench(file,bench.adapters,withoutPower);
  try{
    const saved=recovered.series.get(seriesId);
    const find=(runId:string,lane:number)=>present(saved.entries.find(e=>e.runId===runId && e.candidateId===candidateIds[lane]));
    const changed=find(tuned,1);
    assert.ok(changed.factors.some(s=>/top.p/i.test(s)));
    assert.ok(changed.factors.some(s=>/top.k/i.test(s)));
    assert.equal(changed.modelComparison,false);
    assert.ok(changed.marks.some(m=>typeof m.change==="number"),"Aligned evidence and grading still support a score delta.");
    assert.ok(find(tuned,0).marks.some(m=>m.change===0),"The same synthetic answer retained its quality score.");
    assert.ok(!find(cleared,1).factors.some(s=>/top.p|top.k|settings changed/i.test(s)));
    assert.deepEqual(recovered.detail(cleared).manifest.parameters,baselineParams);
  }finally{recovered.db.close();}
});

for(const holdAt of [1,2])test("workspace close interrupts saved review during candidate "+holdAt, {timeout:8000}, async t=>{
  const {directory,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-saved-review-shutdown-");
  const {bench,models,candidateCalls,start,save}=await setup(t,false,undefined,false,join(directory,"dash.sqlite"),closeAfterTest);
  const run=start({inspectionOnly:true});
  await present(bench.active).done;
  const grader=save("Independent shutdown test",{type:"judge",judgeId:models[2].id});
  let submissions=0,judgeAborted=false;
  let entered=()=>{};
  const pending=new Promise<void>(resolve=>{entered=resolve;});
  const heldJudge:RuntimeAdapters["invoke"]=async(model,_messages,options)=>{
    assert.equal(model.id,models[2].id);
    if(++submissions!==holdAt)return reply(JSON.stringify({score:1,reason:"The submitted response meets the measure."}));
    entered();
    await new Promise<void>((_,reject)=>{
      const fail=setTimeout(()=>reject(Error("Shutdown did not cancel the held judge")),1000);
      options.signal.addEventListener("abort",()=>{judgeAborted=true;clearTimeout(fail);reject(options.signal.reason);},{once:true});
    });
    throw Error("Unreachable held judge");
  };
  t.mock.method(bench.adapters,"invoke",heldJudge);
  const service=createWorkspaceService(bench,{profileDirectory:directory,backgroundProcessing:false},()=>{});
  const work=service.invoke("reviewSavedCase",{run,caseId:"prompt",grader});
  const rejected=assert.rejects(work);
  await pending;
  await service.close();
  await rejected;
  const review=present(bench.scoreReviews.list(run)[0]);
  assert.equal(judgeAborted,true);assert.equal(review.status,"interrupted");assert.equal(submissions,holdAt);
  assert.equal(review.grades.length,holdAt-1);
  if(holdAt===2)assert.deepEqual([review.grades[0].candidate,review.grades[0].value],[models[0].id,1]);
  assert.equal(candidateCalls.length,2);
});
