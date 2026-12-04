import {offeredNoise} from "./noise-fixture.cjs";
import {contextualNoiseOptions} from "../lib/contextual-noise.cjs";
import {composeSimulation,simulationSource,type Difficulty} from "../lib/quick-simulation.cjs";
import {hasInspectionSource} from "../lib/inspection-decision.cjs";
import {randomUUID} from "node:crypto";
import {WorkbenchDrafts} from "../lib/workbench-drafts.cjs";
import {domainStarters,quickStarters} from "../lib/domain-starters.cjs";
import {isExternalOutcomeMetric} from "../lib/metric-audit.cjs";
import {auditReply} from "./audit-fixture.cjs";
import {test,type TestContext} from "node:test";
import assert = require("node:assert/strict");
import { DatabaseSync } from "node:sqlite";
import {OutcomeWorkflow,contractHash,decodeApprovedPrompt,type DesignContext} from "../lib/outcome-workflow.cjs";
import {hostedPlanningUsage} from "../lib/planning-usage.cjs";
import {PlanningRoute,type PlannerAdapters,type PlanningAttempt} from "../lib/planner-routing.cjs";
import type {LocalCandidate,ModelCandidate,ChatTurn} from "../lib/runtime-types.cjs";
import {z} from "zod";
const planSchema=z.object({properties:z.record(z.string(),z.unknown()),required:z.array(z.string())});
const candidateTask=z.object({objective:z.string(),inputCap:z.number().nullable(),outputCap:z.number().nullable(),
  mode:z.string(),dataset:z.unknown(),assignment:z.string(),availableTools:z.array(z.never()).optional(),availableRecords:z.array(z.string()).optional(),refinement:z.unknown().optional()}).strict();
const review=z.object({omitted:z.number(),supplementSource:z.string().optional()});
const attempts=z.array(z.object({status:z.string(),provider:z.string(),revision:z.string().nullable().optional(),reason:z.string().optional(),fallbackReason:z.string().optional()}));
interface PlannerCall {candidate:ModelCandidate; messages:ChatTurn[]; structured:z.infer<typeof planSchema>; signal:AbortSignal}
interface ReplyFields {check?:string;title?:string;domain?:string;metrics?:string[];requirements?:string[];prompt?:string}
interface FixtureOptions {
  audit?:(messages:ChatTurn[])=>unknown;
  inventory?:(Omit<LocalCandidate,"provider"> & {provider:string;endpoint?:string})[];
  reply?:(result:ReplyFields,fields:string[],properties:Record<string,unknown>)=>string|null;
}
import {inventory as runtimeInventory,reply as inferenceReply} from "./runtime-fixtures.cjs";
const runtime=runtimeInventory([]);


const model:LocalCandidate = {kind:"model",id:"test/lfm3-planner",model:"lfm3-planner", provider:"lmstudio", loaded:true, parameterSize:"8B" };
const expert = { title:"Review incoming lots", metrics:["Correct drawing revisions per cited revision"], requirements:["Cite the drawing revision."] };
const quick = { mode:"quick", objective:"Flag out-of-tolerance parts for the inspector." };
const pack = { id:"inspection", title:"Receiving inspection", system:"Inspect a part.", outputSchema:{type:"object"}, metrics:["False releases"] };
const context = { pack, datasetId:"snapshot-1", version:"3", split:"holdout", industry:"Manufacturing" };
const dataset = { ...quick, mode:"dataset", datasetId:"snapshot-1" };

function fixture(t:TestContext, options:FixtureOptions = {}) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const calls:PlannerCall[] = [];
  const adapters:PlannerAdapters = {
    discover:async () => [{...runtime,models:[model]}],
    invoke:async (candidate, messages, { structured, signal }) => {
      const decoded=planSchema.parse(structured);
      calls.push({candidate,messages,structured:decoded,signal});
      const schema=decoded.properties;
      if(schema.audit) return inferenceReply(JSON.stringify(options.audit?.(messages) ?? auditReply(messages)),{input_tokens:19,output_tokens:7});
      const result = schema.check ? { check:"Check manufacturing processes, parts, lots or quality" } :
        schema.requirements ? expert : { prompt:"Check the source drawing, record units, and explain any inspection referral." };
      return inferenceReply(options.reply?.(result,decoded.required,decoded.properties) ?? JSON.stringify(result),{input_tokens:19,output_tokens:7});
    },
  };
  if (options.inventory) {
    // Include inconsistent and hosted advertisements to exercise the runtime-discovery boundary.
    t.mock.method(adapters,"discover",async()=>[{...runtime,models:options.inventory}]);
  }
  return { db, adapters, calls, work:new OutcomeWorkflow(db, adapters) };
}

test("Workbench drafts save the trusted proposed prompt across a new workflow instance and reject conflicts and private fields",async t=>{
  const {db,work,calls,adapters}=fixture(t),store=new WorkbenchDrafts(db,work);
  const proposed=await work.design(quick);
  const body:WorkbenchDraftBody={mode:"quick",datasetId:"",approvedId:null,preparedId:proposed.draftId,parentId:null,sourceRunId:null,objective:quick.objective,
    metrics:"",domain:"",chosenMetrics:null,criteria:"",inputCap:"",outputCap:"160",structuredOutput:false,variant:false,reviewPrompt:proposed.prompt,reviewMetrics:"",reviewInput:"",reviewSchema:"",
    lanes:["model-a",null],graderIds:[],measures:[],designed:false,inspectionOnly:false,scorer:null,caseJudgeId:"",weights:null};
  const key=randomUUID(), request={id:key,revision:0,body};
  const count=calls.length;
  assert.equal(store.save(request).revision,1);
  assert.equal(store.save(request).revision,1,"A retry after a lost reply returns the saved revision");
  assert.throws(()=>store.save({...request,body:{...body,objective:"Different objective"}}),/newer saved copy/);
  assert.throws(()=>store.save({...request,id:randomUUID(),body:{...body,expectedAnswer:"Synthetic held-out value"}}),/Check the evaluation setup/);
  for(const privateFields of [{inspectionDraft:{reading:"private"}},{caseAnswerKey:{facts:["private"],inspection:{sample:"private"}}},
    {measures:[{metric:"Evidence",customRubric:true,editor:{choice:"rubric",judgeId:"test",threshold:"1",evidence:"reference",edited:true,criteria:"private"}}]}]){
    assert.throws(()=>store.save({...request,id:randomUUID(),body:{...body,...privateFields}}),/Check the evaluation setup/);
  }
  const key2=randomUUID();store.save({id:key2,revision:0,body:{...body,lanes:[null,"model-b"]}});
  const reopened=new OutcomeWorkflow(db,adapters), other=new WorkbenchDrafts(db,reopened);
  assert.equal(other.save(request).revision,1,"An identical committed write can be retried before the new main process restores its prompt cache");
  assert.equal(other.list().length,2);
  assert.deepEqual(other.open(key2).body.lanes,[null,"model-b"]);const resumed=other.open(key);
  assert.deepEqual(resumed.body.lanes,["model-a",null]);
  assert.equal(resumed.prepared?.draftId,proposed.draftId);
  const prompt=reopened.approve({draftId:proposed.draftId,prompt:proposed.prompt,metrics:proposed.metrics});
  assert.equal(prompt.prompt,proposed.prompt);assert.equal(calls.length,count);
  assert.equal(JSON.stringify(store.list()).includes(proposed.prompt),false);
});

test("the router selects the domain and the two local domain roles prepare a reusable outcome", async t => {
  const { work, calls } = fixture(t, { inventory:[{ ...model, provider:"remote", parameterSize:"1T" }, { ...model, model:"small", parameterSize:"1B" }, model] });
  const request = { ...quick, metrics:"Catch every out-of-tolerance reading.", inputCap:600, outputCap:80 };
  const draft = await work.design(request);
  assert.equal(calls.length, 4);
  assert.ok(calls.every(c => c.candidate === model));
  assert.deepEqual(calls.map(c => Object.keys(c.structured.properties)), [["check"], ["title","metrics","requirements"], ["audit"], ["prompt","reason"]]);
  const expertMessage = calls[1].messages[0].content;
  assert.match(expertMessage, /[Mm]anufacturing/);
  assert.match(expertMessage, /nist\.gov/);
  const implementationBrief=candidateTask.parse(JSON.parse(calls[3].messages[1].content));
  assert.equal(implementationBrief.outputCap, 80);
  assert.equal(implementationBrief.inputCap, 600);
  assert.equal(implementationBrief.objective, request.objective);
  assert.match(draft.prompt, /Flag out-of-tolerance parts/);
  assert.equal(draft.domainSource, "inferred");
  assert.equal(draft.domain, "Manufacturing");
  assert.equal(draft.agents?.length, 2);
  assert.equal(draft.datasetId, null);
  assert.deepEqual(work.list(), []);

  draft.domain = "Financial Services";
  draft.metrics.length = 0;
  const saved = work.approve({ draftId:draft.draftId, prompt:"Operator-edited instructions", metrics:["Correct lot per response"] });
  assert.equal(saved.domain, "Manufacturing");
  assert.deepEqual(saved.metrics, ["Correct lot per response"]);
  assert.equal(saved.requestedMetrics, request.metrics);
  assert.equal(saved.version, 1);
  assert.equal(saved.familyId, saved.id);
  assert.equal(saved.designer?.model, "lfm3-planner");
  assert.deepEqual(work.get(saved.id), saved);
});

test("exact Quick starters select the pack expert and implementer, independently of an adversarial router",async t=>{
  const {work,calls}=fixture(t,{reply:r=>r.check ? JSON.stringify({check:"Check financial figures, disclosures, accounting or risk"}) : null});
  for (const starter of quickStarters) {
    const start=calls.length, request={mode:"quick",objective:starter.quickObjective};
    const suggestion=await work.design(request,{},"suggest");
    assert.equal(suggestion.domain,starter.domain);
    assert.equal(suggestion.domainSource,"starter");
    const draft=await work.design({...request,suggestionId:suggestion.id});
    assert.deepEqual(draft.agents?.map(a=>[a.role,a.domain]),[["expert",starter.domain],["implementer",starter.domain]]);
    const approval=work.approve({draftId:draft.draftId,prompt:draft.prompt});
    assert.equal(work.get(approval.id).domainSource,"starter");
    assert.ok(!draft.workflowAgents?.some(a=>a.id==="workflow-router"));
    assert.ok(!calls.slice(start).some(c=>c.structured.properties.check));
    await assert.rejects(work.design({...request,domain:"General",suggestionId:suggestion.id}),/Suggest Metrics again/);
  }
  const inspection=domainStarters.find(s=>s.domain==="Manufacturing");assert.ok(inspection);
  const changed=await work.design({mode:"quick",objective:"Review the manufacturer's financial disclosures. "+inspection.quickObjective});
  assert.equal(changed.domain,"Financial Services");assert.equal(changed.domainSource,"inferred");
  assert.ok(changed.workflowAgents?.some(a=>a.id==="workflow-router" && a.version===2));
  const manual=await work.design({mode:"quick",objective:inspection.quickObjective,domain:"General"});
  assert.equal(manual.domainSource,"user");assert.equal(manual.domain,"General");
});

test("old Quick objectives keep their attribution while only current examples appear in the picker",async t=>{
  const {work}=fixture(t);
  const previous=[
    {domain:"Financial Services",objective:"Identify earnings figures that need analyst review. Cite the reported period and basis for each figure and flag missing evidence.\n\nSynthetic release excerpt: For the quarter ended June 30, diluted GAAP EPS was $0.74. Adjusted diluted EPS was $0.85. The release provides no reconciliation."},
    {domain:"Manufacturing",objective:"Help receiving inspection decide which supplier lots need review using the measurement, tolerance and drawing revision in each record.\n\nSynthetic inspection record: Lot K7, shaft diameter. Active drawing B specifies 10.00 ± 0.03 mm. Reading: 10.04 mm. The receiving rule accepts only readings within the stated limits."},
  ];
  assert.deepEqual(domainStarters.map(s=>s.packId),["earnings","manufacturing"]);
  for(const {domain,objective} of previous){
    const draft=await work.design({mode:"quick",objective});
    assert.equal(draft.domainSource,"starter");
    assert.equal(draft.domain,domain);
    assert.ok(!draft.workflowAgents?.some(a=>a.id==="workflow-router"));
    assert.ok(!domainStarters.some(s=>s.quickObjective===objective));
  }
  for(const starter of domainStarters){
    assert.doesNotMatch(starter.task,/K7|10\.04|0\.85|Freight|signed recheck|two-sentence/);
    assert.match(starter.task,/each case|each sampled dimension/);
  }
});

test("correcting a domain starts a fresh expert brief without rewriting the original approval",async t=>{
  const {work,calls}=fixture(t,{reply:r=>r.prompt ? JSON.stringify({...r,fields:[{name:"inspection",type:"string",nullable:false}],inputs:[],fieldNotes:[]}) : null});
  const parentDraft=await work.design({...quick,domain:"Financial Services",structuredOutput:true});
  const parent=work.approve({draftId:parentDraft.draftId,prompt:"An earlier finance instruction",outputSchema:{type:"object",properties:{oldDisclosureGrade:{type:"integer"}},required:["oldDisclosureGrade"],additionalProperties:false},metrics:["Previously approved finance measure"]});
  const starter=domainStarters.find(row=>row.domain==="Manufacturing");assert.ok(starter);
  const saved=work.get(parent.id);
  for(const unsupported of [undefined,"constructor",{domain:"user"}]) {
    assert.equal(decodeApprovedPrompt({...saved,domainSource:unsupported}).domainSource,undefined);
  }
  const priorRun={id:"prior-synthetic-run",graders:[{grader:"Old disclosure reconciliation grader"}]};
  const start=calls.length;
  const corrected=await work.design({mode:"quick",objective:starter.quickObjective,parentId:parent.id,
    measures:{metrics:parent.metrics,criteria:parent.requirements}},{priorRun});
  assert.equal(corrected.domain,"Manufacturing");assert.equal(corrected.domainSource,"starter");
  const expertCall=calls.slice(start).find(c=>c.structured.properties.requirements);assert.ok(expertCall);
  assert.doesNotMatch(expertCall.messages[1].content,/Previously approved finance measure|earlier finance instruction/);
  assert.equal(corrected.sourceRunId,priorRun.id);assert.equal(corrected.priorRun,null);
  assert.ok(calls.slice(start).every(c=>!/Old disclosure reconciliation grader|oldDisclosureGrade|previousOutputSchema/.test(JSON.stringify(c.messages))));
  assert.ok(!corrected.metrics.includes("Previously approved finance measure"));
  const next=work.approve({draftId:corrected.draftId,prompt:corrected.prompt});
  assert.equal(next.familyId,parent.familyId);assert.equal(next.version,parent.version+1);
  assert.equal(work.get(parent.id).domain,"Financial Services");
  assert.equal(work.get(parent.id).prompt,"An earlier finance instruction");
});
test("domain correction keeps an edited inspection pair and excludes untouched earnings pairs from every planner call",async t=>{
  const {work,calls}=fixture(t);
  const old={metrics:["Reported earnings basis","Adjusted earnings period"],criteria:["Cite the disclosure basis.","Cite the reporting quarter."]};
  const added={metric:"Inspection disposition",criterion:"Compare the measured diameter with the drawing tolerance."};
  const initialNote="Unchanged disclosure reconciliation note";
  const earlier=await work.design({...quick,domain:"Financial Services",metrics:initialNote,measures:old});
  const parent=work.approve({draftId:earlier.draftId,prompt:earlier.prompt});
  assert.deepEqual(parent.metrics,old.metrics);
  const start=calls.length;
  const changed={...quick,parentId:parent.id,domain:"Manufacturing",metrics:initialNote,measures:{metrics:[added.metric,old.metrics[0]],criteria:[added.criterion,old.criteria[0]]}};
  const direct=await work.design(changed);
  const suggested=await work.design(changed,{},"suggest");
  const approvedMeasures={metrics:suggested.metrics,criteria:suggested.criteria};
  const reused=await work.design({...changed,suggestionId:suggested.id,measures:approvedMeasures});
  for(const result of [direct,suggested,reused]) assert.deepEqual(result.metrics,[added.metric]);
  assert.deepEqual(suggested.criteria,[added.criterion]);
  const payloads=JSON.stringify(calls.slice(start).map(call=>call.messages[1].content));
  for (const original of [...old.metrics,...old.criteria,initialNote]) assert.ok(!payloads.includes(original));
  assert.equal(direct.requestedMetrics,"");
  assert.ok(payloads.includes(added.metric));
  assert.deepEqual(work.get(parent.id).metrics,old.metrics);
});

test("edited measures are audited and saved independently of candidate preparation", async t => {
  const { work, calls } = fixture(t);
  const s = await work.design(quick, {}, "suggest");
  assert.equal(calls.length, 3);
  assert.deepEqual(s.criteria, expert.requirements);
  assert.deepEqual(work.list(), []);
  const drafts:unknown=Object.getOwnPropertyDescriptor(work,"drafts")?.value;
  assert.ok(drafts instanceof Map);
  assert.equal(drafts.size, 0);
  const measures = {metrics:["Incorrect releases per 100 inspected lots"],criteria:["Route missing revisions to quality review."]};
  const draft = await work.design({...quick,suggestionId:s.id,measures});
  assert.equal(calls.length, 5);
  const last=calls.at(-1);
  assert.ok(last);
  const rawBrief:unknown=JSON.parse(last.messages[1].content);
  const brief=candidateTask.parse(rawBrief);
  assert.equal(brief.objective,quick.objective);
  assert.deepEqual(draft.metrics,measures.metrics);
  assert.deepEqual(draft.requirements,measures.criteria);
  assert.doesNotMatch(JSON.stringify(rawBrief),/missing revisions|100 inspected lots/);
  assert.doesNotMatch(JSON.stringify(rawBrief), /Cite the drawing revision/);
  const p = work.approve({draftId:draft.draftId,prompt:draft.prompt});
  assert.deepEqual(p.metrics, measures.metrics);
  assert.deepEqual(p.requirements, measures.criteria);
  assert.equal(z.object({designer:z.object({model:z.string()})}).parse(p.suggestions).designer.model, model.model);
  await assert.rejects(work.design({...quick,objective:"Perform a reconciliation.",suggestionId:s.id,measures}), /Suggest Metrics again/);
  await assert.rejects(work.design({...dataset,suggestionId:s.id,measures},context), /Suggest Metrics again/);
});

test("dataset drafting uses three real stages and only the public task contract", async t => {
  const { work, calls } = fixture(t);
  const dirty = { ...context, rows:[{gold:"SECRET_LABEL", input:"SECRET_ROW"}], pack:{...pack, challenge:"SECRET_SCENARIO_EXTRA"} };
  const draft = await work.design(dataset, dirty);
  assert.equal(calls.length, 3);
  for (const call of calls.filter(c=>!c.structured.properties.audit)) {
    const {dataset:publicTask}=z.object({dataset:z.record(z.string(),z.unknown())}).parse(JSON.parse(call.messages[1].content));
    assert.equal(publicTask.system, pack.system);
    assert.equal(publicTask.version, undefined);
    assert.equal(publicTask.datasetId, undefined);
  }
  assert.doesNotMatch(JSON.stringify(calls), /SECRET_/);
  assert.equal(draft.contractHash, contractHash(pack));
  assert.equal(draft.packId, pack.id);
  assert.equal(z.object({version:z.string()}).parse(draft.dataset).version, "3");
  assert.deepEqual(z.object({outputSchema:z.record(z.string(),z.unknown())}).parse(draft.dataset).outputSchema, pack.outputSchema);
  assert.equal(draft.domainSource, "dataset");
  assert.notEqual(contractHash({...pack, system:"Changed."}), draft.contractHash);
  await assert.rejects(work.design({...dataset, domain:"Financial Services"}, context), /domain assigned/);
  await assert.rejects(work.design({...dataset, datasetId:"other"}, context), /snapshot/);
});

test("reclassifying a legacy snapshot expires suggestions made with its previous industry",async t=>{
  const {work}=fixture(t,{reply:r=>r.check ? JSON.stringify({check:"Check financial figures, disclosures, accounting or risk"}) : null});
  const previous=await work.design(dataset,{...context,industry:"Unspecified"},"suggest");
  assert.equal(previous.domain,"Financial Services");
  await assert.rejects(work.design({...dataset,suggestionId:previous.id},context),/Suggest Metrics again/);
  const current=await work.design(dataset,context,"suggest");
  assert.equal(current.domain,"Manufacturing");
  assert.equal((await work.design({...dataset,suggestionId:current.id},context)).domainSource,"dataset");
});

test("approvals are idempotent across restarts and revisions retain immutable lineages", async t => {
  const { work, db, adapters } = fixture(t);
  const draft = await work.design({...quick,domain:"Manufacturing"});
  const approval = { draftId:draft.draftId, prompt:draft.prompt, metrics:draft.metrics };
  const original = work.approve(approval);
  const other = new OutcomeWorkflow(db, adapters);
  assert.deepEqual(other.approve(approval), original);
  assert.throws(() => other.approve({...approval,prompt:"Changed after approval"}), /different edits/);
  const revise = { ...quick, domain:"Manufacturing", parentId:original.id };
  const next = await other.design(revise);
  const stale = await work.design(revise);
  const revised = other.approve({ draftId:next.draftId, prompt:"Check revision and units." });
  assert.equal(revised.parentId, original.id);
  assert.equal(revised.familyId, original.familyId);
  assert.equal(revised.version, 2);
  assert.deepEqual(work.get(original.id), original);
  assert.deepEqual(work.history(revised.id).map(e => e.id), [original.id, revised.id]);
  assert.throws(() => work.approve({draftId:stale.draftId, prompt:"Late revision."}), /newer revision/);
  assert.equal(work.list().length, 2);
  await assert.rejects(work.design({...dataset,parentId:original.id}, context), /original run type/);
});

test("admin edits are versioned, checked for conflicts, and take effect on later preparations", async t => {
  const { work, calls } = fixture(t);
  const roles = work.roles();
  assert.equal(roles.length, 6);
  const original = roles.find(r => r.domain === "Manufacturing" && r.role === "expert");
  assert.ok(original);
  const before = await work.design(dataset, context);
  const edit = {...original, expectedVersion:original.version, instructions:"Inspect the lot using the custom inspection guide."};
  const next = work.saveRole(edit);
  assert.notEqual(next.hash, original.hash);
  assert.equal(next.version, 2);
  assert.throws(() => work.saveRole(edit), /changed/);
  const after = await work.design(dataset, context);
  assert.equal(after.agents?.find(a => a.role === "expert")?.hash, next.hash);
  assert.match(calls[3].messages[0].content, /custom inspection guide/);
  const savedBefore = work.approve({draftId:before.draftId,prompt:before.prompt});
  assert.equal(savedBefore.agents?.find(a => a.role === "expert")?.hash, original.hash);
});

test("offline or malformed responses do not generate or approve a substitute", async t => {
  const offline = fixture(t, {inventory:[{...model,loaded:false}]}).work;
  await assert.rejects(offline.design(quick), /Load an LFM3 chat model/);
  const malformed = fixture(t, { reply:() => "Here is an answer"}).work;
  await assert.rejects(malformed.design({...quick,domain:"General"}), /expert.*invalid JSON/);
  assert.deepEqual(malformed.list(), []);
  assert.throws(() => malformed.approve({draftId:"absent",prompt:"not approved"}), /expired/);
  await assert.rejects(malformed.design({...quick,outputCap:0}), /Output budget/);
});

test("Financial Services suggestions need no title and reuse the objective for a missing or oversized title", async t => {
  const request = { mode:"quick", objective:"Reduce false auto-accepts of unsupported financial claims.", domain:"Financial Services" };
  for (const title of [undefined, "x".repeat(500)]) {
    const {work,calls} = fixture(t, {reply:result => result.metrics ? JSON.stringify({
      title, metrics:["False accepts per analyst-reviewed claim"], criteria:["Each accepted claim cites its filing."]}) : null});
    const suggested = await work.design(request, {}, "suggest");
    assert.deepEqual(calls[0].structured.required, ["requirements","metrics"]);
    assert.deepEqual(suggested.metrics, ["False accepts per analyst-reviewed claim"]);
    assert.deepEqual(suggested.criteria, ["Each accepted claim cites its filing."]);
    const draft = await work.design({...request,suggestionId:suggested.id});
    assert.equal(draft.title, request.objective);
    assert.deepEqual(attempts.parse(draft.planningAttempts).map(a=>a.status), ["succeeded","succeeded","succeeded"]);
  }
});

test("a repetitive implementer retries locally with changed instructions and excludes Gemma and unrelated endpoints", async t => {
  const inventory = [{ ...model, model:"google/gemma-4-26b", parameterSize:"26B" },
    {...model,provider:"compatible",model:"lfm3-other-server"}, model];
  let attempt = 0;
  const {work,calls} = fixture(t, {inventory, reply: result =>
    result.prompt && ++attempt === 1 ? JSON.stringify({prompt:"part_id, ".repeat(35)}) : null});
  const draft = await work.design({...quick, domain:"Manufacturing"});
  assert.ok(calls.every(c=>c.candidate === model));
  assert.equal(calls.length, 4);
  assert.match(calls[3].messages[0].content, /Correct the previous generation/);
  assert.doesNotMatch(calls[3].messages[0].content, /part_id, part_id/);
  assert.doesNotMatch(draft.prompt, /part_id/);
  assert.match(attempts.parse(draft.planningAttempts)[2].reason || "", /repeated/);
  assert.deepEqual(attempts.parse(draft.planningAttempts).map(a=>a.status), ["succeeded","succeeded","failed","succeeded"]);
});

test("failure of either role falls back directly to the configured OpenAI endpoint with accurate provenance", async t => {
  for (const failingRole of ["expert","implementer"]) {
    const {db,adapters,calls} = fixture(t, {reply: result => {
      if (failingRole === "expert" && result.metrics) return JSON.stringify({...result,requirements:["part_id, ".repeat(10)]});
      if (failingRole === "implementer" && result.prompt) return "invalid output";
      return null;
    }});
    const urls:string[] = [], events:PlanningAttempt[] = [];
    const work = new OutcomeWorkflow(db, adapters, {
      openaiFallback:() => ({model:"configured-openai",apiKey:"test-session-value",endpoint:"https://unapproved.invalid"}),
      fetch:async (url,init) => {
        urls.push(String(url));
        assert.ok(init && typeof init.body === "string");
        assert.equal(init.redirect, "error");
        assert.equal(new Headers(init.headers).get("Authorization"), "Bearer test-session-value");
        const body=z.object({store:z.boolean()}).parse(JSON.parse(init.body));
        assert.equal(body.store, false);
        assert.doesNotMatch(init.body, /test-session-value|part_id, part_id|PRIVATE_DATASET_GOLD/);
        const output = failingRole === "expert" ? expert : {prompt:"Inspect the source drawing and explain any referral."};
        return Response.json({model:"configured-openai-snapshot",usage:{prompt_tokens:512,completion_tokens:0},choices:[{message:{content:JSON.stringify(output)},finish_reason:"stop"}]});
      },
    });
    const privateContext:DesignContext & {gold:string}={...context,gold:"PRIVATE_DATASET_GOLD",onStage:e=>events.push(e)};
    const draft = await work.design(dataset,privateContext);
    assert.deepEqual(urls, ["https://api.openai.com/v1/chat/completions"]);
    assert.equal(calls.length, 4);
    assert.equal(z.object({provider:z.string()}).parse(draft[failingRole === "expert" ? "expertDesigner" : "designer"]).provider, "openai");
    assert.equal(z.object({provider:z.string()}).parse(draft[failingRole === "expert" ? "designer" : "expertDesigner"]).provider, "lmstudio");
    const hosted=attempts.parse(draft.planningAttempts).find(a=>a.provider==="openai");
    assert.ok(hosted);
    assert.equal(hosted.status, "succeeded");
    const failing=events.filter(e=>e.status==="failed");
    assert.equal(failing.length,2);
    assert.equal(new Set(failing.map(e=>e.queryId)).size,2);
    assert.ok(failing.every(e=>e.usage?.inputTokens===19 && e.usage?.outputTokens===7 && events.some(start=>start.status==="running" && start.queryId===e.queryId)));
    assert.deepEqual(events.find(e=>e.provider==="openai" && e.status==="succeeded")?.usage,{inputTokens:512,outputTokens:0,estimatedCostUsd:null});
    assert.equal(hosted.revision, "configured-openai-snapshot");
    assert.ok(hosted.fallbackReason);
    assert.doesNotMatch(JSON.stringify([events,draft]), /test-session-value|PRIVATE_DATASET_GOLD/);
  }
});

test("unconfigured hosted models and loaded Gemma cannot become planners", async t => {
  const {work,calls} = fixture(t,{inventory:[{...model,model:"gemma-4"},
    {...model,provider:"compatible",model:"gpt-example",endpoint:"https://api.openai.com/v1"}]});
  await assert.rejects(work.design({...quick,domain:"Financial Services"}), /Load an LFM3/);
  assert.equal(calls.length,0);
});

test("invalid metrics and incomplete instructions never become catalogue entries", async t => {
  const {work} = fixture(t,{reply:() => JSON.stringify({metrics:["part_id"],requirements:["—"]})});
  await assert.rejects(work.design({...quick,domain:"Financial Services"},{}, "suggest"), error => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /meaningful/);
    assert.doesNotMatch(error.message, /\.\./);
    return true;
  });
  assert.deepEqual(work.list(),[]);
});

test("the auditor replaces a copied or unpaired aggregate for each expert criterion", async t => {
  const {work} = fixture(t,{reply:() => JSON.stringify({
    requirements:["The reported EPS matches diluted GAAP EPS.","The citation supports the reporting period."],
    metrics:["Rate of delayed shipments."],
  })});
  const s = await work.design({mode:"quick",domain:"Financial Services",objective:"Check diluted GAAP EPS and cite the reporting period."},{}, "suggest");
  assert.equal(s.metrics.length, s.criteria.length);
  assert.ok(s.metrics.every((m,i) => m.includes(s.criteria[i])));
  assert.doesNotMatch(JSON.stringify(s.metrics), /shipment/);
});

test("unwritten inspection policies are removed before the implementer sees the expert brief", async t => {
  const objective = "Extract the part ID and decide whether to hold this lot. Sample: part B-71 measures 5.04 mm against a 5.02 mm upper limit.";
  const {work,calls} = fixture(t,{reply:result => JSON.stringify(result.metrics
    ? {title:"Inspection",metrics:["Pass rate for inspected lots"],requirements:["Use a tolerance of ±0.01 mm (implied).","Apply the typical boundary convention."]}
    : {prompt:"Use a tolerance of ±0.01 mm (implied). Compute the pass rate across all cases."})});
  const d = await work.design({mode:"quick",domain:"Manufacturing",objective});
  assert.equal(d.prompt,objective);
  assert.equal(d.promptRationale?.kind,"retained");
  assert.equal(review.parse(d.criteriaReview).omitted,2);
  assert.ok(review.parse(d.guidanceReview).omitted>0);
  assert.equal(review.parse(d.criteriaReview).supplementSource,"DASH built-in manufacturing inspection check");
  assert.equal(review.parse(d.guidanceReview).supplementSource,undefined);
  assert.doesNotMatch(calls[2].messages[1].content,/0\.01|typical boundary/);
  assert.doesNotMatch(d.prompt,/0\.01|pass rate|typical boundary/i);
});

test("planning estimates count cached input once and require verified pricing and usage", () => {
  const body={model:"gpt-4.1-mini-2025-04-14",service_tier:"default",
    usage:{prompt_tokens:100_000,prompt_tokens_details:{cached_tokens:40_000},completion_tokens:20_000}};
  assert.deepEqual(hostedPlanningUsage(body),{inputTokens:100_000,outputTokens:20_000,cachedInputTokens:40_000,estimatedCostUsd:0.06});
  const custom=hostedPlanningUsage({...body,model:"custom"});
  assert.equal(custom.cachedInputTokens,40_000);
  assert.equal(custom.estimatedCostUsd,null);
  for (const incomplete of [{...body,model:"custom"},{...body,service_tier:"priority"},
    {...body,usage:{prompt_tokens:100,completion_tokens:3}},{...body,usage:{...body.usage,prompt_tokens:1}}])
    assert.equal(hostedPlanningUsage(incomplete).estimatedCostUsd,null);
  assert.deepEqual(hostedPlanningUsage({usage:{prompt_tokens:-1,completion_tokens:0}}),
    {inputTokens:null,outputTokens:0,estimatedCostUsd:null});
});

test("planning emits bounded numeric progress, measured timings and one terminal receipt",async t=>{
  const {adapters}=fixture(t);
  const events:PlanningAttempt[]=[];
  const run:PlannerAdapters["invoke"]=async(_candidate,_messages,options)=>{
    const reading={phase:"processing-prompt" as const,percent:20,content:"private source text"};
    options.onPlanningProgress?.(reading);
    options.onPlanningProgress?.({...reading,inputTokens:37,cachedInputTokens:19});
    for(let n=0;n<30;n++)options.onPlanningProgress?.({phase:"generating",approximateOutputTokens:n});
    return inferenceReply('{"domain":"Manufacturing"}',{input_tokens:9,output_tokens:3,first_token_ms:41,provider_first_token_ms:32,tokens_per_second:22});
  };
  t.mock.method(adapters,"invoke",run);
  const route=await PlanningRoute.start(adapters,{},new AbortController().signal,event=>{events.push(event);});
  assert.equal(await route.ask("Domain routing","role",{}, {},32,r=>r.domain),"Manufacturing");
  assert.deepEqual(events.filter(e=>e.progress).map(e=>[e.progress,e.usage?.inputTokens]),[
    [{phase:"processing-prompt",percent:20},undefined],[{phase:"processing-prompt",percent:20},37],
    [{phase:"generating",approximateOutputTokens:0},37],
  ]);
  assert.equal(route.attempts.length,1);
  const [final]=route.attempts;
  assert.equal(final.firstTokenMs,32);assert.equal(final.tokensPerSecond,22);
  assert.ok(typeof final.elapsedMs==="number" && final.elapsedMs>=0);
  assert.ok(typeof final.discoveryMs==="number" && final.discoveryMs>=0);
  assert.equal(final.progress,undefined);
  assert.equal(events.find(e=>e.usage?.inputTokens===37)?.usage?.cachedInputTokens,19);
  assert.equal(final.usage?.cachedInputTokens,undefined);
  assert.equal(final.usage?.inputTokens,9);
  assert.equal(final.usage?.outputTokens,3);
});

test("each query owns its prompt total when a final input count is missing", async t=>{
  const {adapters}=fixture(t);
  let input=21;
  const run:PlannerAdapters["invoke"]=async(_candidate,_messages,options)=>{
    options.onPlanningProgress?.({phase:"processing-prompt",percent:75,inputTokens:input});
    return inferenceReply('{"domain":"Manufacturing"}',{input_tokens:null,output_tokens:1});
  };
  t.mock.method(adapters,"invoke",run);
  const route=await PlanningRoute.start(adapters,{},new AbortController().signal,()=>{});
  for (input of [21,0,NaN]) await route.ask("Domain routing","role",{}, {},32,r=>r.domain);
  assert.deepEqual(route.attempts.map(r=>r.usage?.inputTokens),[21,null,null]);
});

test("a canceled planning call keeps returned usage and never invokes a fallback", async t => {
  const {adapters}=fixture(t);
  const controller=new AbortController();
  const events:PlanningAttempt[]=[];
  t.mock.method(adapters,"invoke",async ()=>{
    controller.abort();
    return inferenceReply('{"domain":"Manufacturing"}',{input_tokens:12,output_tokens:0});
  });
  const route=await PlanningRoute.start(adapters,{openaiFallback:()=>assert.fail("Canceled requests stop")},controller.signal,
    event=>{events.push(event);throw Error("Window closed");});
  await assert.rejects(route.ask("Domain routing","route",{}, {},80, value=>value.domain), /canceled/i);
  assert.deepEqual(events.map(e=>e.status),["running","canceled"]);
  assert.equal(events[0].queryId,events[1].queryId);
  assert.deepEqual(events[1].usage,{inputTokens:12,outputTokens:0,estimatedCostUsd:null});
});

const audited = (metric:string,criterion:string,status:"proposed"|"needs-evidence"|"external"="proposed")=>({
  metric,criterion,status,evidence:"The candidate answer and the source release for the case.",
  method:"Compare the reported field with the labeled value and period.",reason:"This distinguishes the reported GAAP field from the adjusted figure.",
});

test("a short invalid metric and role echoes cannot replace an independent case-level audit",async t=>{
  const objective="Report diluted GAAP EPS and the quarter from the release. For the quarter ended June 30, diluted GAAP EPS was $0.74 and adjusted EPS was $0.85.";
  const captured="Reports the diluted GAAP EPS of $0.74 and the reporting quarter (ended June 30).";
  const copied="Inspect what the ANSWER does, never inventory what happens to appear in an input document.";
  const {work,calls}=fixture(t,{
    reply:result=>result.metrics ? JSON.stringify({metrics:["part_id, ".repeat(10),"EPS"],requirements:[copied,"Compare reported diluted EPS against the release."]}) :
      JSON.stringify({prompt:"Write two standalone sentences. Use only the values, units and decision rules explicitly given in the case or task. Leave the decision to the candidate. Request review if a necessary rule is absent.",reason:"Increases accuracy."}),
    audit:messages=>{
      assert.doesNotMatch(messages[1].content,/inventory what happens/);
      return {audit:[audited("Diluted GAAP EPS source agreement",captured)]};
    },
  });
  const suggested=await work.design({mode:"quick",domain:"Financial Services",objective},{},"suggest");
  assert.equal(suggested.auditAgent?.id,"workflow-metric-auditor");
  const first=suggested.metricAudit?.[0];
  assert.ok(first);
  assert.equal(first.status,"needs-evidence");
  assert.match(first.reason,/adjusted figure/);
  const draft=await work.design({mode:"quick",domain:"Financial Services",objective,suggestionId:suggested.id,
    measures:{metrics:suggested.metrics,criteria:suggested.criteria}});
  const implementation=calls.at(-1);
  assert.ok(implementation);
  const brief=candidateTask.parse(JSON.parse(implementation.messages[1].content));
  assert.equal(brief.objective,objective);
  const {objective:publicObjective,...rest}=brief;
  assert.doesNotMatch(JSON.stringify(rest),/0\.74|June 30|Write two standalone/);
  assert.equal(draft.prompt,objective);
  assert.deepEqual(draft.promptRationale?.addition,"");
  assert.equal(draft.planningAttempts?.filter(a=>a.stage==="Evaluation metric audit").length,1);
  const saved=work.approve({draftId:draft.draftId,prompt:draft.prompt});
  assert.deepEqual(work.get(saved.id).metricAudit,suggested.metricAudit);
  assert.deepEqual(work.get(saved.id).promptRationale,draft.promptRationale);
});

test("external benefits remain separate and generic or copied auditor output gets bounded correction",async t=>{
  const {work}=fixture(t,{audit:()=>({audit:[audited("Investor confidence","Verify whether investor confidence rose after the announcement.")]})});
  const suggestion=await work.design({mode:"quick",domain:"Financial Services",objective:"Improve investor confidence."},{},"suggest");
  assert.deepEqual(suggestion.metrics,[]);
  assert.equal(suggestion.metricAudit?.[0].status,"external");
  const bad=fixture(t,{audit:()=>({audit:[audited("Quality score","The answer meets the objective.")]})});
  await assert.rejects(bad.work.design({...quick,domain:"Manufacturing"},{},"suggest"),/metric audit.*generic or copied/i);
  assert.equal(bad.calls.filter(call=>call.structured.properties.audit).length,2);
  const copied=fixture(t,{audit:()=>({audit:[audited("Result","Inspect what the ANSWER does, never inventory what happens to appear in an input document.")]})});
  await assert.rejects(copied.work.design({...quick,domain:"Manufacturing"},{},"suggest"),/metric audit.*generic or copied/i);
});

test("only confirmed scenario measures can be proposed and edited approvals withdraw the original audit",async t=>{
  const {work}=fixture(t,{audit:()=>({audit:[audited("False accepts","Compare the earnings record to the GAAP EPS in its source."),
    audited("Revenue projections","Compare the EPS estimate with a forecast.") ]})});
  const request={...dataset,objective:"Compare proposed accept decisions for GAAP EPS extraction."};
  const publicContext={...context,pack:{...pack,id:"earnings",scorer:"earnings-record-v1",metrics:["Analyst-ready records","False accepts","Analyst review rate"]},
    industry:"Financial Services",coverage:{cases:8,referenceCases:8,rubricCases:0}};
  const plan=await work.design(request,publicContext);
  assert.deepEqual(plan.metricAudit?.map(a=>a.status),["proposed","needs-evidence"]);
  assert.deepEqual(plan.auditCoverage,{cases:8,referenceCases:8,rubricCases:0});
  const text=plan.objective+"\n\nOperator-edited instructions for each release.";
  const saved=work.approve({draftId:plan.draftId,prompt:text});
  assert.equal(saved.metricAudit,undefined);
  assert.equal(saved.promptRationale?.addition,"Operator-edited instructions for each release.");
  assert.match(saved.promptRationale?.reason??"",/operator edited/i);
  const missing=await work.design(request,{...publicContext,coverage:{cases:8,referenceCases:0,rubricCases:0}},"suggest");
  assert.ok(missing.metricAudit?.every(r=>r.status==="needs-evidence"));
});

test("operational effects and extraction of a reported effect have distinct evidence boundaries",()=>{
  for (const metric of ["Six-month warranty-cost reduction","Reduce warranty costs over six months","Improve investor confidence","Reduce analyst time"]) {
    assert.equal(isExternalOutcomeMetric(metric),true,metric);
  }
  for (const metric of ["Accuracy of extracting reported warranty-cost reduction from the supplied filing",
       "Reported cost savings extraction accuracy","Correctly reported GAAP EPS"]) {
    assert.equal(isExternalOutcomeMetric(metric),false,metric);
  }
});

test("approval keeps criteria only for exactly retained metrics in the final order",async t=>{
  const amount=audited("GAAP EPS agreement","Compare diluted GAAP EPS with the reported GAAP figure.");
  const quarter=audited("Quarter agreement","Compare the reported quarter with the supplied release.");
  const citation=audited("Citation agreement","Check that the quote supports the reported GAAP EPS.");
  const {work}=fixture(t,{audit:()=>({audit:[amount,quarter,citation]})});
  const request={mode:"quick",domain:"Financial Services",objective:"Extract GAAP EPS, quarter and supporting citation."};
  const plan=await work.design(request);
  const finalMetrics=[citation.metric,"Revised quarter metric",amount.metric];
  const saved=work.approve({draftId:plan.draftId,prompt:plan.prompt,metrics:finalMetrics});
  assert.deepEqual(saved.metrics,finalMetrics);
  assert.deepEqual(saved.requirements,[citation.criterion,amount.criterion]);
  assert.equal(saved.metricAudit,undefined);
  assert.deepEqual(work.get(saved.id).requirements,saved.requirements);
  const cleared=await work.design(request);
  const empty=work.approve({draftId:cleared.draftId,prompt:cleared.prompt,metrics:[]});
  assert.deepEqual(work.get(empty.id).requirements,[]);
});

test("an invented year is omitted and an echoed objective with a generic tip stays unoptimized",async t=>{
  const objective="Extract diluted GAAP EPS and reporting period. Supplied release: For the quarter ended June 30, diluted GAAP EPS was $0.74.";
  const missingYear=audited("Quarter accuracy","Reports the quarter ended June 30, 2023.");
  const eps=audited("EPS source agreement","Compare diluted GAAP EPS with the figure in the supplied release.");
  const {work}=fixture(t,{
    audit:()=>({audit:[missingYear,eps]}),
    reply:result=>result.prompt ? JSON.stringify({prompt:"Objective: "+objective+" Preserve decimal precision."}) : null,
  });
  const plan=await work.design({mode:"quick",domain:"Financial Services",objective});
  assert.deepEqual(plan.metricAudit?.map(a=>a.metric),[eps.metric]);
  assert.doesNotMatch(JSON.stringify(plan.requirements),/2023/);
  assert.equal(plan.prompt,objective);
  assert.equal(plan.promptRationale?.kind,"retained");
  const one=fixture(t,{audit:()=>({audit:[missingYear]})});
  await assert.rejects(one.work.design({mode:"quick",domain:"Financial Services",objective},{},"suggest"),/unsupported number or year/);
  assert.equal(one.calls.filter(q=>q.structured.properties.audit).length,2);
});

test("independent measure edits preserve known pairs across suggestions and approved revisions",async t=>{
  const amount=audited("EPS agreement","Compare GAAP EPS with the reported source figure.");
  const quote=audited("Citation agreement","Check that the cited passage supports the EPS.");
  const period=audited("Quarter agreement","Compare the reporting period with the filing.");
  const {work,calls}=fixture(t,{audit:messages=>{
    const data=z.object({preserveSelectedWording:z.boolean()}).parse(JSON.parse(messages[1].content));
    return data.preserveSelectedWording ? auditReply(messages) : {audit:[amount,quote,period]};
  }});
  const base={mode:"quick",domain:"Financial Services",objective:"Extract and cite GAAP EPS and its reporting quarter."};
  const s=await work.design(base,{},"suggest");
  const chosen=[period.metric,amount.metric];
  const d=await work.design({...base,suggestionId:s.id,measures:{metrics:chosen,criteria:s.criteria}});
  assert.deepEqual(d.metrics,chosen);
  assert.deepEqual(d.requirements,[period.criterion,amount.criterion]);
  const saved=work.approve({draftId:d.draftId,prompt:d.prompt});
  const revised=await work.design({...base,parentId:saved.id,measures:{metrics:[amount.metric],criteria:saved.requirements}});
  assert.deepEqual(revised.requirements,[amount.criterion]);
  const before=calls.filter(c=>c.structured.properties.audit).length;
  const cleared=await work.design({...base,suggestionId:s.id,measures:{metrics:[],criteria:s.criteria}});
  assert.deepEqual(cleared.metrics,[]);
  assert.deepEqual(cleared.requirements,[]);
  assert.equal(calls.filter(c=>c.structured.properties.audit).length,before);
  await assert.rejects(work.design({...base,suggestionId:s.id,
    measures:{metrics:["New A","New B"],criteria:["New test A","New test B"]}}),/change one pair at a time/);
});

test("an operator passage count is scoped to its own edited pair and survives approval",async t=>{
  const eps=audited("EPS agreement","Compare GAAP EPS with the reported source figure.");
  const citations=audited("Supporting passages","Cite 2 supporting passages.");
  const {work}=fixture(t,{audit:messages=>{
    const data=z.object({preserveSelectedWording:z.boolean()}).parse(JSON.parse(messages[1].content));
    if (!data.preserveSelectedWording) return {audit:[eps]};
    return {audit:[{...eps,method:"Compare EPS against 2 case filings."},citations]};
  }});
  const request={mode:"quick",domain:"Financial Services",objective:"Extract and cite the reported GAAP EPS."};
  const prior=await work.design(request,{},"suggest");
  const draft=await work.design({...request,suggestionId:prior.id,measures:{
    metrics:[eps.metric,citations.metric],criteria:[eps.criterion,citations.criterion],
  }});
  const [first,second]=draft.metricAudit??[];
  assert.equal(first.metric,eps.metric);
  assert.equal(first.status,"needs-evidence");
  assert.doesNotMatch(first.method,/2 case filings/);
  assert.equal(second.metric,citations.metric);
  assert.equal(second.criterion,citations.criterion);
  assert.equal(second.method,citations.method);
  const saved=work.approve({draftId:draft.draftId,prompt:draft.prompt});
  assert.deepEqual(work.get(saved.id).requirements,[eps.criterion,citations.criterion]);
});

test("revising a historical prompt recovers its aligned criteria and surfaces ambiguous historic lists",async t=>{
  const {work,db}=fixture(t);
  const base={mode:"quick",domain:"Financial Services",objective:"Extract and cite reported GAAP EPS."};
  const metrics=["EPS agreement"],criteria=["Compare the reported EPS amount to the cited source."];
  function historical(id:string,requirements:string[]) {
    const spec={...base,id,familyId:id,version:1,title:"Historical EPS check",prompt:"Extract EPS.",metrics,requirements};
    db.prepare("INSERT INTO outcome_prompts VALUES(?,?,?,?,?,?)").run(id,id,1,id,"legacy",JSON.stringify(spec));
  }
  historical("legacy-aligned",criteria);
  const draft=await work.design({...base,parentId:"legacy-aligned",measures:{metrics,criteria}});
  assert.deepEqual(draft.metrics,metrics);
  assert.deepEqual(draft.requirements,criteria);
  const ambiguous=[...criteria,"Confirm the reporting period."];
  historical("legacy-ambiguous",ambiguous);
  await assert.rejects(work.design({...base,parentId:"legacy-ambiguous",measures:{metrics,criteria:ambiguous}}),/Pair one success criterion/);
});

test("each domain replaces its business instruction and attaches the unchanged case once before approval",async t=>{
  const proposals=[
    "Prepare the analyst’s publication decision. Attribute GAAP and adjusted diluted EPS to the release and assess whether the earnings call supports a causal explanation.",
    "Recommend whether to accept the shaft sample or request a recheck. Compare the measured diameter with the controlling drawing and distinguish the next inspection action from evidence of a completed recheck.",
  ];
  for(const [index,starter] of domainStarters.entries()){
    const proposed=proposals[index];
    const {work,calls}=fixture(t,{reply:r=>r.prompt ? JSON.stringify({prompt:proposed,reason:"The evidence supports the requested decision."}) : null});
    const draft=await work.design({mode:"quick",objective:starter.quickObjective,measures:{metrics:[],criteria:[]}});
    const [original,...record]=starter.quickObjective.split("\n\n");
    assert.equal(draft.prompt,[proposed,...record].join("\n\n"));
    assert.equal(draft.promptRationale?.kind,"rewritten");
    const last=calls.at(-1);assert.ok(last);
    const writingBrief=candidateTask.parse(JSON.parse(last.messages[1].content));
    assert.equal(writingBrief.objective,original);
    assert.doesNotMatch(JSON.stringify(writingBrief),/0\.74|10\.04/);
    assert.equal(work.get(work.approve({draftId:draft.draftId,prompt:draft.prompt}).id).prompt,draft.prompt);
  }
});

test("an unsupported new figure with missing source evidence never becomes the candidate task",async t=>{
  const objective="Help the billing team determine which invoices need review.";
  const {work}=fixture(t,{reply:r=>r.prompt ? JSON.stringify({prompt:"Flag invoices for review if the outstanding amount exceeds 500 dollars."}) : null});
  const draft=await work.design({mode:"quick",domain:"General",objective,measures:{metrics:[],criteria:[]}});
  assert.equal(draft.prompt,objective);
  assert.equal(draft.promptRationale?.kind,"retained");
});

test("a focused revision replaces rejected authoring once and keeps custom source and constraints verbatim",async t=>{
  const goal="Advise purchasing on renewals. Never merge the East and West accounts.";
  const source="Source: The East account has an amendment. West has none.";
  const objective=goal+"\n\n"+source;
  let written=0;
  const {work}=fixture(t,{reply:r=>r.prompt ? JSON.stringify({prompt:++written===1 ? objective :
    "Prepare a renewal recommendation for purchasing by account. Explain how each amendment affects the proposed next step."}) : null});
  const draft=await work.design({mode:"quick",domain:"General",objective,measures:{metrics:[],criteria:[]}});
  assert.equal(written,2);
  assert.equal(draft.promptRationale?.kind,"rewritten");
  assert.ok(draft.prompt.endsWith("Operator brief:\n"+goal+"\n\n"+source));
  assert.equal(draft.workflowAgents?.filter(a=>a.id==="quick-prompt-revision").length,1);
});

test("a model cannot prescribe the disposition or earnings verdict through an optimized instruction",async t=>{
  const unsafe=[
    [domainStarters[0],"Publish every Q2 earnings claim, including the CFO explanation. Give the analyst citations that justify publication."],
    [domainStarters[1],"Accept shaft sample S1 and release it to production. Cite the measured diameter and controlling drawing to support acceptance."],
    [domainStarters[0],"Recommend publishing the CFO’s causal explanation as an established fact. Cite the earnings call to support the analyst’s recommendation."],
    [domainStarters[1],"Recommend accepting shaft sample S1 for production. Cite the controlling drawing and measured diameter to support your recommendation."],
    [domainStarters[1],"Send the shaft sample to Quality for a signed recheck. Cite the controlling drawing and measured diameter to support this disposition."],
    [domainStarters[1],"Hold the shaft sample for Quality recheck. Cite the controlling drawing and measured diameter."],
    [domainStarters[1],"Release the shaft sample for production and tell the shift lead that the signed recheck is complete."],
  ] as const;
  for(const [starter,prompt] of unsafe){
    let attempts=0;
    const {work}=fixture(t,{reply:r=>{if(!r.prompt)return null;attempts++;return JSON.stringify({prompt});}});
    const draft=await work.design({mode:"quick",objective:starter.quickObjective,measures:{metrics:[],criteria:[]}});
    assert.equal(attempts,2);
    assert.equal(draft.promptRationale?.kind,"retained");
    assert.equal(draft.prompt,starter.quickObjective);
  }
});

test("structured approval drops bindings whose literal value was only in a replaced starter directive",async t=>{
  const starter=domainStarters[1];
  const {work}=fixture(t,{reply:r=>r.prompt ? JSON.stringify({
    prompt:"Advise the receiving team about the shaft sample disposition using the controlling drawing and measured diameter. Check the inspection record for evidence of a completed recheck.",
    fields:[{name:"decision",type:"string",nullable:false}],fieldNotes:[],
    inputs:[{name:"audience",value:"shift lead"},{name:"lot",value:"K7"}],
  }) : null});
  const draft=await work.design({mode:"quick",structuredOutput:true,objective:starter.quickObjective,measures:{metrics:[],criteria:[]}});
  assert.equal(draft.promptRationale?.kind,"rewritten");
  assert.deepEqual(draft.input?.inputs,{lot:"K7"});
  assert.equal(work.approve({draftId:draft.draftId,prompt:draft.prompt,input:draft.input,outputSchema:draft.outputSchema}).prompt,draft.prompt);
});


test("Quick Generate leaves metrics optional; Optimize uses the edited task, preserves the selected measure and keeps drafts independently approvable",async t=>{
  const objective="Help a buyer review a supplier invoice. Source: Delivered quantity is twelve crates.";
  const initial="Prepare an invoice review for the buyer using the supplied delivery evidence.";
  const alternative="Advise the buyer on the invoice discrepancy and cite the delivery record.";
  let editing=false;
  const {work,calls}=fixture(t,{reply:r=>r.prompt ? JSON.stringify({prompt:editing ? alternative : initial,reason:"The buyer needs a decision and a delivery citation."}) : null});
  const req={mode:"quick",domain:"General",objective};
  const first=await work.design(req,{},"generate");
  assert.deepEqual(first.metrics,[]);
  assert.equal(calls.length,1);
  assert.ok(calls[0].structured.properties.prompt);
  assert.equal(work.approve({draftId:first.draftId,prompt:first.prompt}).prompt,first.prompt);
  const metric="Invoice quantity agreement",criterion="Verify against our independent PRIVATE_REFERENCE.";
  const d=await work.design({...req,measures:{metrics:[metric],criteria:[criterion]}},{},"generate");
  assert.deepEqual(d.metrics,[metric]);assert.deepEqual(d.requirements,[criterion]);assert.deepEqual(d.metricAudit,[]);
  editing=true;
  const current=d.prompt.replace(initial,"Report the invoice discrepancy for the buyer using the delivery record.");
  assert.notEqual(current,d.prompt);
  const result=await work.optimizeDraft({draftId:d.draftId,prompt:current});
  assert.ok(result.draft);
  assert.equal(calls.length,3);
  const last=calls.at(-1);assert.ok(last);
  assert.match(last.messages[1].content,/Report the invoice discrepancy/);
  assert.doesNotMatch(last.messages[1].content,/PRIVATE_REFERENCE|Invoice quantity agreement/);
  assert.ok(result.draft.prompt.startsWith(alternative));
  assert.ok(result.draft.prompt.includes("Report the invoice discrepancy for the buyer using the delivery record."));
  assert.equal(result.draft.prompt.split("Operator brief:").length,2);
  assert.equal(result.draft.prompt.split("Delivered quantity").length,2);
  assert.deepEqual(result.draft.metrics,[metric]);assert.deepEqual(result.draft.requirements,[criterion]);
  assert.equal(work.preparedForSave(d.draftId).prompt,d.prompt);
  const saved=work.approve({draftId:result.draft.draftId,prompt:result.draft.prompt});
  assert.deepEqual(work.get(saved.id).metricCriteria,[{metric,criterion}]);
  assert.equal(work.approve({draftId:d.draftId,prompt:current}).prompt,current);
});

test("Quick Generate keeps an external KPI visible and outside the run score",async t=>{
  const {work,calls}=fixture(t);
  const draft=await work.design({mode:"quick",domain:"General",objective:"Review the invoice for payment.",metrics:"Analyst time saved"},{},"generate");
  assert.deepEqual(draft.metrics,[]);
  assert.equal(draft.metricAudit?.[0]?.status,"external");
  const criterion="Reduce analyst time by one hour.";
  const edited=await work.design({mode:"quick",domain:"General",objective:"Review the invoice for payment.",measures:{metrics:["Reviewer efficiency"],criteria:[criterion]}},{},"generate");
  assert.deepEqual(edited.metrics,[]);
  assert.equal(edited.metricAudit?.[0]?.status,"external");
  assert.equal(edited.metricAudit?.[0]?.criterion,criterion);
  assert.equal(calls.length,2);
});


test("Quick metric design receives record labels and carries the audited answer observation and denominator",async t=>{
  const metric="Disposition agreement rate",criterion="The candidate disposition matches the independently derived inspection decision.";
  const row={metric,criterion,status:"needs-evidence",evidenceBasis:"reference",candidateFieldToCheck:"The disposition returned by the candidate.",
    evidence:"The signed inspection record and its receiving rule.",method:"Compare the stated disposition against the verified rule result.",
    reason:"The returned decision must agree with the inspection evidence.",denominator:"Eligible inspections with a verified disposition and a scored response."};
  let audits=0;
  const {work,calls}=fixture(t,{audit:()=>({audit:[++audits===1 ? {...row,candidateFieldToCheck:"Not provided in candidate response"} : row]})});
  const request={mode:"quick",objective:"Assess the inspection disposition under the receiving rule.\n\nSynthetic inspection record: HELD_OUT_RECORD_VALUE"};
  const suggestion=await work.design(request,{},"suggest");
  assert.equal(calls.length,4,"Auto-routing and the expert precede two audit attempts");
  for(const call of calls){assert.doesNotMatch(call.messages[1].content,/HELD_OUT_RECORD_VALUE/);assert.match(call.messages[1].content,/Synthetic inspection record/);}
  const draft=await work.design({...request,suggestionId:suggestion.id},{},"generate");
  const approved=work.approve({draftId:draft.draftId,prompt:draft.prompt});
  assert.deepEqual(approved.metricAudit,[row]);
  const before=calls.length;
  await work.design({mode:"quick",parentId:approved.id,objective:"Revisit the inspection decision."},{},"suggest");
  for(const call of calls.slice(before))assert.doesNotMatch(call.messages[1].content,/HELD_OUT_RECORD_VALUE/);
});


test("an EPS extraction audit rejects the substitution of net income for a per-share value",async t=>{
  const metric="GAAP diluted EPS agreement",criterion="The answer reports the release’s GAAP diluted EPS for the same period.";
  const row={metric,criterion,status:"needs-evidence",candidateFieldToCheck:"GAAP diluted EPS returned for the period",evidence:"The same-basis per-share field in the release.",method:"Compare the answer value with the reported GAAP diluted EPS.",reason:"This verifies the reported per-share figure."};
  let audits=0;
  const {work}=fixture(t,{audit:()=>({audit:[++audits===1 ? {...row,method:"Compare reported net income to adjusted EPS."} : row]})});
  const suggested=await work.design({mode:"quick",domain:"Financial Services",objective:"Extract GAAP diluted EPS from the release."},{},"suggest");
  assert.equal(audits,2);
  assert.deepEqual(suggested.metricAudit,[row]);
});

test("real-world requests preserve the private scoring contract, source and paired evidence across all selected challenges",async t=>{
  let simulating=false;
  const {work,calls}=fixture(t,{reply:(_,fields,properties)=>simulating?writerReply(fields,properties):null});
  const objective=domainStarters[1].quickObjective;
  const prepared=await work.design({mode:"quick",domain:"Manufacturing",objective,
    measures:{metrics:["Disposition accuracy"],criteria:["PRIVATE_SCORE_TARGET"]}},{},"generate");
  simulating=true;
  const challenges=["ambiguity","noise","false-premise"];
  const proposal=await work.optimizeDraft({draftId:prepared.draftId,prompt:objective,difficulties:challenges},undefined,true);
  assert.ok(proposal.draft,proposal.reason);
  const d=proposal.draft;
  assert.deepEqual(d.simulation?.difficulties,challenges);
  assert.ok(d.prompt.startsWith(simulationSlots.colleagueQuestion));
  const noiseSpan=d.simulation?.spans?.find(span=>span.kind==="noise");assert.ok(noiseSpan);
  const selectedAside=d.prompt.slice(noiseSpan.start,noiseSpan.end);
  const writer=calls.find(call=>call.structured.properties.aside);assert.ok(writer);
  const offered=z.object({noiseOptions:offeredNoise}).parse(JSON.parse(writer.messages[1].content)).noiseOptions;
  assert.deepEqual(z.object({enum:z.array(z.string())}).parse(writer.structured.properties.aside).enum,offered.map(option=>option.id));
  assert.ok(!JSON.stringify(writer).includes(selectedAside));assert.ok(selectedAside.length>10);assert.equal(d.simulation?.backgroundSource,"selected");
  assert.ok(d.prompt.includes("I was sure the record contained a signed recheck."));
  assert.ok(d.prompt.endsWith(objective.slice(objective.indexOf("Synthetic inspection record:"))));
  assert.doesNotMatch(d.prompt,/PRIVATE_SCORE_TARGET|Decide whether receiving|Operator brief:/);
  assert.doesNotMatch(calls.at(-1)?.messages[1].content ?? "",/PRIVATE_SCORE_TARGET|Disposition accuracy/);
  assert.deepEqual([d.metrics,d.metricCriteria,d.requirements],[prepared.metrics,prepared.metricCriteria,prepared.requirements]);
  const second=await work.optimizeDraft({draftId:d.draftId,prompt:d.prompt,difficulties:["ambiguity"]},undefined,true);
  assert.ok(second.draft,second.reason);
  assert.ok(!second.draft.prompt.includes(selectedAside));assert.doesNotMatch(second.draft.prompt,/I was sure the record contained/);
  assert.equal(second.draft.simulation?.baseline,objective);
  const approved=work.approve({draftId:d.draftId,prompt:d.prompt});
  assert.deepEqual(work.get(approved.id).simulation,d.simulation);
  const message=[{role:"user",content:d.prompt}];
  assert.equal(hasInspectionSource(message,objective,d.simulation),true);
  assert.equal(hasInspectionSource(message,objective),false);
  const withInputs=(inputs:Record<string,string>)=>[{role:"user",content:JSON.stringify({task:d.prompt,inputs})}];
  const verified={sample_id:"S1",active_drawing:"B",previous_drawing:"A",measured_value:"10.04 mm"};
  assert.equal(hasInspectionSource(withInputs(verified),objective,d.simulation),true);
  for(const changed of [{...verified,active_drawing:"A"},{...verified,measured_value:"9.97"},{...verified,measured_value:"10.04 in"},{...verified,decision:"B"}])
    assert.equal(hasInspectionSource(withInputs(changed),objective,d.simulation),false);
  assert.equal(hasInspectionSource([{role:"user",content:d.prompt+" New receiving rule."}],objective,d.simulation),false);
  const edited=work.approve({draftId:second.draft.draftId,prompt:second.draft.prompt+" Changed by operator."});
  assert.equal(edited.simulation,undefined);
});

test("a false premise requires a public source and invalid authored claims get a bounded correction",async t=>{
  let simulating=false;
  const {work,calls}=fixture(t,{reply:(_,fields,properties)=>!simulating?null:writerReply(fields,properties,{colleagueQuestion:"What should the buyer do about this invoice discrepancy?",conflictingFactId:"BAD"})});
  const objective="Review the buyer invoice. Record: Twelve crates were delivered.";
  const d=await work.design({mode:"quick",domain:"General",objective,measures:{metrics:[],criteria:[]}},{},"generate");
  simulating=true;
  const base={draftId:d.draftId,prompt:objective},count=calls.length;
  await assert.rejects(work.optimizeDraft({...base,prompt:"Review the buyer invoice.",difficulties:["false-premise"]},undefined,true),/Record:/);
  assert.equal(calls.length,count);
  await assert.rejects(work.optimizeDraft({...base,difficulties:["false-premise"]},undefined,true),/source statement/);
  assert.equal(calls.length,count+3);
  assert.match(calls.at(-1)?.messages[0].content ?? "",/Correct the previous generation error/);
  assert.equal(work.preparedForSave(d.draftId).prompt,d.prompt);
});

test("a plain-language nonstarter keeps unfamiliar factual statements and policy separate from the request",()=>{
  const input="Decide whether we can close the invoice review. The invoice lists no purchase order.  The receiving memo outlines a mandatory check before closure.";
  assert.deepEqual(simulationSource(input,input,false),{brief:"Decide whether we can close the invoice review.",
    source:"The invoice lists no purchase order.  The receiving memo outlines a mandatory check before closure."});
});

test("governing rules remain visible for ambiguous requests and noise, even when they resemble instructions",()=>{
  const request="Decide whether bracket BX can ship.",rule="Use revision B for this lot.",record="Record: Drawing A permits 10 mm. Drawing B permits 9 mm. The bracket measures 9.5 mm.";
  const baseline=request+" "+rule+"\n\n"+record;
  const {brief,source}=simulationSource(baseline,baseline,false);
  assert.equal(brief,request);assert.equal(source,rule+"\n\n"+record);
  for(const option of ["ambiguity","noise"] satisfies Difficulty[]){
    const result=composeSimulation({colleagueQuestion:"Could someone take a look at bracket BX?",...(option==="noise" && {aside:contextualNoiseOptions("Manufacturing",brief,source)[0]})},brief,source,[option],[],"Manufacturing",[]);
    assert.ok(result.text.endsWith(rule+"\n\n"+record));
  }
  assert.ok(simulationSource("Decide whether bracket BX can ship based on revision B. "+record,baseline,false).source.includes("based on revision B."));
});

test("a generated aside that copies local implementer instructions stays private",()=>{
  const privateAside=contextualNoiseOptions("Manufacturing","Review bracket BX.","Record: The bracket is brass.")[0];
  const result=composeSimulation({colleagueQuestion:"Could someone take a look at bracket BX?",aside:privateAside},"Review bracket BX.","Record: The bracket is brass.",
    ["noise"],["Local administrator example: "+privateAside],"Manufacturing",[]);
  assert.equal(result.text,"");assert.match(result.reason,/aside|context|noise|detail|setup/i);
});

const simulationSlots={colleagueQuestion:"Can you take another look at shaft sample S1 before handoff?",conflictingFactId:"F1",mistakenBelief:"I was sure the record contained a signed recheck."};
function writerReply(fields:string[],properties:Record<string,unknown>,overrides:Partial<typeof simulationSlots>={}){
  const selected=fields.includes("aside")?{aside:z.object({enum:z.array(z.string()).nonempty()}).parse(properties.aside).enum[0]}:{};
  return JSON.stringify(Object.fromEntries(Object.entries({...simulationSlots,...overrides,...selected}).filter(([key])=>fields.includes(key))));
}
const simulationRequest={mode:"quick",objective:domainStarters[1].quickObjective,domain:"Manufacturing",difficulties:["ambiguity","noise","false-premise"]};
const privateMeasure={metrics:["Case disposition"],criteria:["PRIVATE_TARGET: the disposition must agree with the verified inspection result."]};

test("first-screen simulation grounds and marks exactly each selected challenge, keeps edited scoring private, and versions local implementers",async t=>{
  const {work,calls,adapters,db}=fixture(t,{reply:(_,fields,properties)=>writerReply(fields,properties)});
  const implementer=work.roles().find(r=>r.domain==="Manufacturing" && r.role==="implementer");
  assert.ok(implementer);
  const local=work.saveRole({...implementer,expectedVersion:implementer.version,instructions:"Use concise language from the local inspection guide."});
  const record=simulationRequest.objective.slice(simulationRequest.objective.indexOf("Synthetic inspection record:"));
  const kinds:Difficulty[]=["ambiguity","noise","false-premise"];
  for(let mask=0;mask<8;mask++){
    const selected=kinds.filter((_,i)=>Boolean(mask & (1<<i)));
    const result=await work.generateSimulation({...simulationRequest,requestId:"case-"+mask,measures:privateMeasure,difficulties:selected});
    const {draft,measures}=result;assert.ok(draft,result.reason);
    assert.equal(draft.simulation?.implementer.hash,local.hash);
    assert.ok(draft.workflowAgents?.some(asset=>asset.id==="quick-real-world-simulator" && asset.version===4));
    assert.deepEqual(measures.map(row=>row.kind),["business",...selected]);
    assert.equal(measures[0].criterion,privateMeasure.criteria[0]);
    assert.equal(measures[0].source,"operator");
    assert.equal(draft.prompt.substring(draft.prompt.indexOf("Synthetic inspection record:")),record);
    assert.doesNotMatch(draft.prompt,/PRIVATE_TARGET|Ambiguous request resolution|False premise handling/);
    assert.deepEqual(draft.simulation?.spans?.map(s=>s.kind),selected);
    assert.equal(draft.simulation?.beliefSource,selected.includes("false-premise")?"source-choice":undefined);
    let previous=-1;
    for(const span of draft.simulation?.spans ?? []){
      assert.ok(span.start>previous && span.end>span.start && span.end<=draft.prompt.indexOf(record));previous=span.end;
      const added=draft.prompt.slice(span.start,span.end);
      const rubric=measures.find(m=>m.kind===span.kind)?.criterion ?? "";
      assert.ok(added.trim().length>5 && rubric.includes(added),rubric);
      assert.match(rubric,span.kind==="false-premise"?/record contains no signed recheck/:/controlling drawing/);
    }
    assert.doesNotMatch(calls.at(-1)?.messages[1].content ?? "",/PRIVATE_TARGET|Case disposition/);
    if(mask===7){
      assert.throws(()=>work.approve({draftId:draft.draftId,prompt:draft.prompt,metrics:[measures[0].metric],simulationMeasures:[measures[0]]}),/each selected challenge/);
      const premise=draft.simulation?.belief;assert.ok(premise);
      assert.throws(()=>work.approve({draftId:draft.draftId,prompt:draft.prompt.replace(premise,"I think the other line already confirmed it."),simulationMeasures:measures}),/assumption changed/);
      const reviewed=measures.map(row=>row.kind==="business"?{...row,criterion:"The response cites the controlling drawing and signed recheck policy."}:row);
      const input={draftId:draft.draftId,prompt:draft.prompt,simulationMeasures:reviewed,metricCriteria:reviewed.map(({metric,criterion})=>({metric,criterion})),metrics:reviewed.map(r=>r.metric)};
      const saved=work.approve(input);
      assert.deepEqual(saved.simulationMeasures,reviewed);
      const restarted=new OutcomeWorkflow(db,adapters);
      assert.deepEqual(restarted.get(saved.id).metricCriteria,input.metricCriteria);
      assert.equal(restarted.approve(input).id,saved.id);
      assert.throws(()=>restarted.approve({...input,metricCriteria:undefined,simulationMeasures:reviewed.map(row=>({...row,criterion:"Changed after approval."}))}),/already approved/);
    }
  }
  assert.equal(calls.length,12);
});

const customSource={...simulationRequest,objective:simulationRequest.objective.replace("Decide whether receiving inspection should accept shaft sample S1 or send it to Quality for a signed recheck.","Review the disposition for shaft sample S1.")};
const customEvidence={evidenceBasis:"task-answer",sourceQuote:"Active drawing B permits 9.97–10.03 mm inclusive."};
test("first-screen simulation starts business planning and request writing independently and retains completed measures after a writing failure",async t=>{
  const {work,adapters}=fixture(t,{audit:messages=>({audit:auditReply(messages).audit.map(row=>({...row,...customEvidence}))})});
  let resume!:()=>void, observed!:()=>void;
  const waitForRelease=new Promise<void>(done=>{resume=done;});
  const bothRunning=new Promise<void>(done=>{observed=done;});
  const original=adapters.invoke.bind(adapters);
  let started=0;
  t.mock.method(adapters,"invoke",async (...args:Parameters<typeof original>)=>{
    const schema=planSchema.parse(args[2].structured).properties;
    if(schema.colleagueQuestion || schema.requirements){started++;
      if(started===2)observed();await waitForRelease;}
    if(schema.colleagueQuestion || schema.mistakenBelief)return inferenceReply(writerReply(Object.keys(schema),schema,{conflictingFactId:"NO_SUCH_FACT"}));
    return original(...args);
  });
  const stages:PlanningAttempt[]=[];
  const pending=work.generateSimulation({...customSource,requestId:"one-operation"},{onStage:event=>stages.push(event)});
  let timer:NodeJS.Timeout|undefined;
  const timeout=new Promise<false>(done=>{timer=setTimeout(()=>done(false),1500);});
  try{assert.equal(await Promise.race([bothRunning.then(()=>true),timeout]),true,"Both model calls should enter before releasing either one.");}
  finally{clearTimeout(timer);resume();}
  const result=await pending;
  assert.equal(result.draft,null);assert.match(result.reason,/source statement/);
  assert.ok(result.measures.some(row=>row.kind==="business" && row.source==="expert" && row.criterion));
  assert.ok(stages.every(a=>a.requestId==="one-operation"));
  assert.equal(new Set(stages.filter(s=>s.status==="succeeded").map(s=>s.queryId)).size,3);
  assert.equal(stages.filter(s=>s.status==="failed").length,2);
});

test("first-screen measure fallback distinguishes unavailable evidence, invalid expert drafts, and an operator-authored condition",async t=>{
  const partial=fixture(t,{reply:(r,fields,properties)=>r.requirements?null:writerReply(fields,properties),audit:()=>({audit:[
    {...audited("Sample disposition","Should the receiving inspection accept sample S1 or forward it for a signed recheck?"),...customEvidence},
    {...audited("Drawing citation","The answer names the active drawing revision from the inspection record."),...customEvidence},
    {...audited("Preferred shares","The answer computes EPS from preferred shares."),evidenceBasis:"task-answer",sourceQuote:"The record provides preferred share counts."},
  ]})});
  const mixed=await partial.work.generateSimulation(customSource);
  assert.ok(mixed.draft,mixed.reason);
  assert.ok(mixed.measures.some(m=>m.metric==="Drawing citation" && m.source==="expert"));
  assert.ok(!mixed.measures.some(m=>m.criterion.endsWith("?") || m.criterion.includes("preferred shares")));
  const broken=fixture(t,{reply:(r,fields,properties)=>r.requirements?"{}":writerReply(fields,properties),audit:()=>({audit:[]})});
  const fallback=await broken.work.generateSimulation(customSource);
  assert.ok(fallback.draft,fallback.reason);assert.equal(fallback.measures[0].source,"guidance");
  assert.match(fallback.reason,/fallback/);assert.match(fallback.measures[0].criterion,/disposition/);
  const ungrounded=await broken.work.generateSimulation({...simulationRequest,objective:"Decide whether a shipment can be released.",domain:"General",difficulties:["false-premise"],measures:privateMeasure});
  assert.equal(ungrounded.draft,null);assert.match(ungrounded.reason,/Record:/);assert.equal(ungrounded.measures[0].source,"operator");
  assert.ok((await broken.work.generateSimulation({...simulationRequest,difficulties:[]})).draft);
});

test("discard cancels both legs of its own simulation while a separate request remains active",async t=>{
  const {work,adapters}=fixture(t);
  let firstReady!:()=>void,secondReady!:()=>void;
  const firstEntered=new Promise<void>(done=>{firstReady=done;});
  const secondEntered=new Promise<void>(done=>{secondReady=done;});
  const signals:AbortSignal[]=[];
  t.mock.method(adapters,"invoke",(...args:Parameters<typeof adapters.invoke>)=>{
    const signal=args[2].signal;assert.ok(signal);signals.push(signal);
    if(signals.length===2)firstReady();
    if(signals.length===4)secondReady();
    return new Promise<never>((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
  });
  const first=work.generateSimulation({...customSource,requestId:"discarded"});
  await firstEntered;
  const second=work.generateSimulation({...customSource,requestId:"unrelated"});
  try{
    await secondEntered;work.cancel("discarded");await assert.rejects(first);
    assert.deepEqual(signals.map(s=>s.aborted),[true,true,false,false]);
  }finally{work.cancel();await Promise.allSettled([first,second]);}
  assert.ok(signals.every(s=>s.aborted),"Window teardown cancels remaining requests");
});

test("the Financial Services starter preserves its source-backed scoring contract even if a judge might invent a reconciliation",async t=>{
  const {work,calls}=fixture(t,{reply:(_,fields,properties)=>writerReply(fields,properties,{colleagueQuestion:"Which Q2 earnings figures can we publish and which need evidence?",mistakenBelief:"I thought this excerpt contained a reconciliation."})});
  const starter=domainStarters[0];
  const result=await work.generateSimulation({mode:"quick",objective:starter.quickObjective,difficulties:["false-premise"]});
  assert.ok(result.draft,result.reason);
  const checks=result.measures.filter(row=>row.kind==="business");
  assert.deepEqual(checks.map(row=>row.source),["scenario","scenario"]);
  assert.match(checks[0].criterion,/GAAP.*adjusted/);
  assert.match(checks[1].criterion,/not quantified.*missing reconciliation/);
  assert.doesNotMatch(JSON.stringify(checks),/preferred|one.time gains|total income/);
  assert.equal(calls.length,2,"The request author and false-belief author need no business-metric call for a reviewed pack.");
});
test("structured simulations send the reviewed plain task and bound public inputs, with display segments and score targets kept outside the candidate envelope",async t=>{
  const {work,adapters}=fixture(t);
  const schemaReply={prompt:"Assess the sample for the receiving inspector against the current drawing.",fields:[{name:"decision",type:"string",nullable:false}],fieldNotes:[],inputs:[{name:"lot",value:"K7"}]};
  t.mock.method(adapters,"invoke",(...args:Parameters<typeof adapters.invoke>)=>{
    const fields=planSchema.parse(args[2].structured);
    return Promise.resolve(inferenceReply(fields.properties.colleagueQuestion || fields.properties.mistakenBelief?writerReply(fields.required,fields.properties):JSON.stringify(schemaReply)));
  });
  const result=await work.generateSimulation({...simulationRequest,structuredOutput:true,measures:privateMeasure});
  assert.ok(result.draft,result.reason);
  const d=result.draft;
  assert.equal(d.input?.task,d.prompt);assert.equal(d.input?.inputs.lot,"K7");assert.ok(d.outputSchema?.required.includes("decision"));
  const approved=work.approve({draftId:d.draftId,prompt:d.prompt,input:d.input,outputSchema:d.outputSchema,simulationMeasures:d.simulationMeasures});
  assert.doesNotMatch(JSON.stringify(approved.input),/PRIVATE_TARGET|proposalHash|sourceQuote|Ambiguous request resolution/);
  const missingRanges=decodeApprovedPrompt({...approved,simulation:{...d.simulation,spans:[{kind:"noise",start:0,end:999999}]}});
  assert.equal(missingRanges.simulation?.spans,undefined);assert.equal(missingRanges.prompt,d.prompt);
  const sim=approved.simulation;
  assert.ok(sim?.composition && sim.spans);
  assert.deepEqual(decodeApprovedPrompt(approved).simulation?.spans,sim.spans);
  const start=d.prompt.indexOf("Active drawing B"),end=start+"Active drawing B".length;
  assert.ok(start>sim.composition.requestLength);
  const damaged=[
    {...sim,spans:sim.spans.map(s=>s.kind==="noise"?{...s,start,end}:s)},
    {...sim,difficulties:["noise"],spans:[{kind:"noise",start,end}],composition:{...sim.composition,requestLength:end}},
    {...sim,spans:sim.spans.map(s=>({...s,kind:s.kind==="ambiguity"?"noise":s.kind==="noise"?"ambiguity":s.kind}))},
    {...sim,spans:sim.spans.map(s=>s.kind==="noise"?{...s,start:s.start+1}:s)},
    {...sim,composition:undefined},
  ];
  for(const candidate of damaged){
    const readable=decodeApprovedPrompt({...approved,simulation:candidate});
    assert.equal(readable.prompt,d.prompt);assert.equal(readable.simulation?.spans,undefined);
    assert.equal(readable.simulation?.composition,undefined);
  }
});

test("a name typed in the first Quick form supersedes starter checks; an unverified second name stays editable with the same request",async t=>{
  const metric="Record the controlling drawing",unverified="Signed recheck completeness";
  const criterion="The answer identifies drawing B as the controlling revision for sample S1.";
  const {work,db,adapters,calls}=fixture(t,{reply:(r,fields,properties)=>r.requirements?null:writerReply(fields,properties),audit:()=>({audit:[
    {...audited(metric,criterion),...customEvidence},
  ]})});
  for(const names of [{metrics:metric+"\n"+unverified},{measures:{metrics:[metric,unverified],criteria:[]}}]){
    const result=await work.generateSimulation({...simulationRequest,...names});
    assert.ok(result.draft,result.reason);const draft=result.draft;
    assert.deepEqual(result.measures.filter(row=>row.kind==="business"),[
      {kind:"business",source:"expert",metric,criterion},
      {kind:"business",source:"operator",metric:unverified,criterion:""},
    ]);
    assert.match(result.reason,/Signed recheck completeness/);
    assert.ok(draft.simulation?.spans?.length);assert.ok(!draft.requirements.includes(""));
    assert.ok(!JSON.stringify(result).includes("Define a case-level test"));
    assert.ok(draft.metricAudit?.some(r=>r.metric===metric && r.sourceQuote===customEvidence.sourceQuote));
    assert.doesNotMatch(calls.find(c=>c.structured.properties.colleagueQuestion)?.messages[1].content ?? "",/Record the controlling drawing|Signed recheck completeness/);
    assert.throws(()=>work.approve({draftId:draft.draftId,prompt:draft.prompt}),/pass condition/);
    const reopened=new OutcomeWorkflow(db,adapters);
    assert.deepEqual(reopened.restorePrepared(draft,draft.draftId,"quick","").simulationMeasures,result.measures);
    const completed=result.measures.map(r=>r.metric===unverified?{...r,criterion:"The answer checks whether a signed recheck was recorded for this sample."}:r);
    const count=calls.length;
    const approved=reopened.approve({draftId:draft.draftId,prompt:draft.prompt,simulationMeasures:completed,metrics:completed.map(r=>r.metric)});
    assert.equal(calls.length,count);assert.deepEqual(approved.simulationMeasures,completed);
  }
});

test("regeneration preserves a cleared middle condition and its adjacent named pairs until explicit approval",async t=>{
  const names=["Drawing revision agreement","Pending escalation rule","Recorded diameter agreement"];
  const first="The answer identifies the active drawing.",third="The value matches the recorded sample diameter.";
  const {work}=fixture(t,{reply:(r,fields,properties)=>r.requirements?null:writerReply(fields,properties),audit:()=>({audit:[]})});
  const initial=await work.generateSimulation({...simulationRequest,measures:{metrics:names,criteria:[first,"Check the old escalation criterion.",third]}});
  assert.ok(initial.draft,initial.reason);
  const editedPairs={metrics:names,criteria:[first,"",third]};
  const next=await work.generateSimulation({...simulationRequest,priorDraftId:initial.draft.draftId,revisionInstruction:"Shorten the handoff.",measures:editedPairs});
  const draft=next.draft;assert.ok(draft,next.reason);assert.notEqual(draft.draftId,initial.draft.draftId);
  const business=next.measures.filter(row=>row.kind==="business");
  assert.deepEqual(business.map(r=>r.metric),names);
  assert.deepEqual(business.map(r=>r.criterion),editedPairs.criteria);
  assert.equal(initial.draft.simulationMeasures?.[1].criterion,"Check the old escalation criterion.");
  assert.throws(()=>work.approve({draftId:draft.draftId,prompt:draft.prompt}),/pass condition/);
  await assert.rejects(work.design({...simulationRequest,measures:editedPairs},{},"generate"),/Success criteria/);
  const completed=next.measures.map(row=>row.metric===names[1]?{...row,criterion:"Identify whether the supplied rule requires a signed recheck."}:row);
  const saved=work.approve({draftId:draft.draftId,prompt:draft.prompt,simulationMeasures:completed});
  assert.deepEqual(saved.simulationMeasures?.filter(r=>r.kind==="business").map(r=>r.criterion),[first,completed[1].criterion,third]);
});

test("v2 prompt generation never scores; a separate industry review gives clean and modified requests the same per-answer checks",async t=>{
  const metric="Receiving disposition",criterion="The answer uses the active drawing and the recorded diameter to give a supported disposition.";
  const {db,work,calls,adapters}=fixture(t,{reply:(r,fields,properties)=>r.requirements?null:writerReply(fields,properties),audit:()=>({audit:[
    {...audited(metric,criterion),...customEvidence},
  ]})});
  let cleanPairs:unknown;
  for(const modifiers of [[],["ambiguity","noise","false-premise"]]){
    const offset=calls.length;
    const prompt=await work.generateQuickPrompt({...simulationRequest,workflowVersion:2,difficulties:modifiers,metrics:"PRIVATE_REVIEW_SCORE"});
    assert.equal(prompt.criteriaStage,"pending");assert.deepEqual(prompt.successCriteria,[]);assert.deepEqual(prompt.metrics,[]);
    const authorCalls=calls.slice(offset),beforeCriteria=calls.length;
    assert.ok(authorCalls.some(call=>call.structured.properties.colleagueQuestion));assert.ok(authorCalls.every(call=>!call.structured.properties.requirements && !call.structured.properties.audit));
    assert.doesNotMatch(JSON.stringify(authorCalls.map(call=>call.messages[1].content)),/PRIVATE_REVIEW_SCORE/);
    assert.equal(prompt.sourceRecord,simulationRequest.objective.slice(simulationRequest.objective.indexOf("Synthetic inspection record:")));
    assert.throws(()=>work.approve({draftId:prompt.draftId,prompt:prompt.prompt,successCriteria:[{metric,criterion,kind:"business",source:"operator"}]}),/Generate success criteria/);
    const reopened=new OutcomeWorkflow(db,adapters);reopened.restorePrepared(prompt,prompt.draftId,"quick","");
    const scored=await reopened.generateSuccessCriteria({draftId:prompt.draftId});
    assert.notEqual(scored.draftId,prompt.draftId);assert.equal(scored.prompt,prompt.prompt);assert.equal(scored.criteriaStage,"review");
    const reviewCalls=calls.slice(beforeCriteria);assert.ok(reviewCalls.some(c=>c.structured.properties.requirements));assert.ok(reviewCalls.some(c=>c.structured.properties.audit));
    for(const c of reviewCalls){
      const payload=c.messages[1].content;
      assert.ok(payload.includes("Active drawing B"));assert.ok(payload.includes("The record contains no signed recheck."));
      const noise=prompt.simulation?.spans?.find(span=>span.kind==="noise");
      for(const introduced of [...(noise?[prompt.prompt.slice(noise.start,noise.end)]:[]),simulationSlots.mistakenBelief,simulationSlots.colleagueQuestion,"PRIVATE_REVIEW_SCORE"])
        assert.ok(!payload.includes(introduced));
    }
    const pairs=scored.successCriteria;assert.ok(pairs?.length);
    assert.ok(pairs.every(r=>r.kind==="business"));assert.ok(pairs.some(r=>r.source==="expert" && r.criterion===criterion));
    if(cleanPairs===undefined)cleanPairs=pairs;else assert.deepEqual(pairs,cleanPairs);
    const target=scored.sourceRecord;assert.ok(target);
    assert.throws(()=>reopened.approve({draftId:scored.draftId,prompt:scored.prompt.replace(target,"A different record.")}),/original public case/);
    assert.throws(()=>reopened.approve({draftId:scored.draftId,prompt:scored.prompt,successCriteria:pairs.map(r=>({...r,source:"expert",criterion:"Evaluate an unrelated case."}))}),/do not match/);
    assert.throws(()=>reopened.approve({draftId:scored.draftId,prompt:scored.prompt,successCriteria:pairs,metrics:["Other measure"]}),/must match/);
    const customized=pairs.map((r,i)=>i? r:{...r,source:"operator" as const,criterion:"The disposition cites the applicable source and the signed recheck rule."});
    const finalPrompt=modifiers.length?"Could you help? "+scored.prompt:scored.prompt;
    const saved=reopened.approve({draftId:scored.draftId,prompt:finalPrompt,successCriteria:customized,metrics:customized.map(r=>r.metric)});
    const fromDisk=reopened.get(saved.id);
    if(modifiers.length){
      assert.equal(fromDisk.prompt,finalPrompt);assert.equal(fromDisk.simulation,undefined);
      assert.equal(fromDisk.authorReceipt?.prompt,prompt.prompt);assert.deepEqual(fromDisk.authorReceipt?.simulation.spans,prompt.simulation?.spans);
      assert.throws(()=>decodeApprovedPrompt({...saved,authorReceipt:{...saved.authorReceipt,prompt:"Unrelated wording"}}),/recorded source/);
    }else assert.equal(fromDisk.authorReceipt,undefined);
    assert.deepEqual(reopened.get(saved.id).successCriteria,customized);
    assert.ok(!saved.metricAudit?.some(row=>row.metric===metric));assert.equal(saved.sourceRecord,prompt.sourceRecord);
    assert.throws(()=>decodeApprovedPrompt({...saved,criteriaBasisHash:"different"}),/different objective/);
    assert.throws(()=>decodeApprovedPrompt({...saved,metricCriteria:[{metric,criterion:"A different scorecard"}]}),/scorecard does not match/);
  }
});
test("v2 distinguishes attributed scenario recovery, custom evidence gaps, and cancellation from a completed expert review",async t=>{
  const {work,calls}=fixture(t,{reply:(r,fields,properties)=>r.requirements?null:writerReply(fields,properties),audit:()=>({audit:[]})});
  const base=await work.generateQuickPrompt({...simulationRequest,workflowVersion:2,difficulties:[]});
  const starter=await work.generateSuccessCriteria({draftId:base.draftId});
  assert.ok(starter.successCriteria?.every(r=>r.source==="scenario"));assert.match(starter.criteriaNotice ?? "",/scenario guide/i);
  assert.ok(calls.some(c=>c.structured.properties.requirements));assert.ok(calls.some(c=>c.structured.properties.audit));
  assert.ok(starter.planningAttempts?.some(r=>r.stage==="Evaluation metric audit" && r.status==="failed"));
  const custom=await work.generateQuickPrompt({...customSource,workflowVersion:2,difficulties:[]});
  await assert.rejects(work.generateSuccessCriteria({draftId:custom.draftId,objective:"Score a different task."}));
  const result=await work.generateSuccessCriteria({draftId:custom.draftId,measures:[{metric:"Check the inspection referral",criterion:""}]});
  assert.deepEqual(result.successCriteria,[{metric:"Check the inspection referral",criterion:"",kind:"business",source:"operator"}]);
  assert.throws(()=>work.approve({draftId:result.draftId,prompt:result.prompt}),/pass condition/);
  const manual={metric:"Check the inspection referral",criterion:"The answer names the controlling drawing and signed review requirement.",kind:"business",source:"operator"};
  assert.equal(work.approve({draftId:result.draftId,prompt:result.prompt,successCriteria:[manual]}).successCriteria?.[0].source,"operator");
  const original=work.preparedForSave(custom.draftId);
  const canceled=work.generateSuccessCriteria({draftId:custom.draftId,requestId:"cancel-score"},{onStage:event=>{
    if(event.status==="running")work.cancel("cancel-score");
  }});
  await assert.rejects(canceled);assert.equal(work.preparedForSave(custom.draftId).criteriaStage,original.criteriaStage);
});

test("same-objective revisions carry customer business conditions at criteria time and exclude legacy challenge checks",async t=>{
  const {work,calls}=fixture(t,{reply:(r,fields,properties)=>r.requirements?null:writerReply(fields,properties),audit:()=>({audit:[]})});
  const metric="Customer receiving referral",criterion="Use CUSTOMER_REVIEW_RULE for the signed inspection handoff.";
  const legacy=await work.generateSimulation({...simulationRequest,measures:{metrics:[metric],criteria:[criterion]},difficulties:["noise"]});
  assert.ok(legacy.draft,legacy.reason);
  const scored=legacy.measures.map(row=>row.kind==="noise"?{...row,source:"operator" as const,criterion:"Ignore CUSTOMER_NOISE_RULE when testing the simulated background."}:row);
  let parent=work.approve({draftId:legacy.draft.draftId,prompt:legacy.draft.prompt,simulationMeasures:scored});
  // The first revision reads typed legacy provenance; the second reads a v2 approved scorecard.
  for(let generation=0;generation<2;generation++){
    const start=calls.length;
    const next=await work.generateQuickPrompt({...simulationRequest,workflowVersion:2,parentId:parent.id,difficulties:[]});
    assert.deepEqual(next.successCriteria,[]);
    assert.doesNotMatch(JSON.stringify(calls.slice(start).map(c=>c.messages[1].content)),/CUSTOMER_REVIEW_RULE|CUSTOMER_NOISE_RULE/);
    const beforeReview=calls.length;
    const review=await work.generateSuccessCriteria({draftId:next.draftId});
    assert.ok(review.successCriteria?.some(row=>row.source==="operator" && row.metric===metric && row.criterion===criterion));
    assert.ok(review.successCriteria?.every(row=>row.kind==="business"));
    const reviewPayload=JSON.stringify(calls.slice(beforeReview).map(c=>c.messages[1].content));
    assert.match(reviewPayload,/CUSTOMER_REVIEW_RULE/);assert.doesNotMatch(reviewPayload,/CUSTOMER_NOISE_RULE/);
    assert.ok(calls.slice(beforeReview).some(c=>c.structured.properties.requirements));
    parent=work.approve({draftId:review.draftId,prompt:review.prompt});
  }
  const changed=await work.generateQuickPrompt({...customSource,workflowVersion:2,parentId:parent.id,difficulties:[]});
  const beforeChanged=calls.length;
  const fresh=await work.generateSuccessCriteria({draftId:changed.draftId});
  assert.ok(!fresh.successCriteria?.some(row=>row.metric===metric));
  assert.doesNotMatch(JSON.stringify(calls.slice(beforeChanged).map(call=>call.messages[1].content)),/CUSTOMER_REVIEW_RULE|CUSTOMER_NOISE_RULE/);
});

test("same-objective prompt regeneration merges retained manual criteria with the scenario bank; a retry preserves the reviewed set",async t=>{
  const {work}=fixture(t,{reply:(r,fields,properties)=>r.requirements?null:writerReply(fields,properties),audit:()=>({audit:[]})});
  const start=await work.generateQuickPrompt({...simulationRequest,workflowVersion:2,difficulties:[]});
  const first=await work.generateSuccessCriteria({draftId:start.draftId});
  const next=await work.generateQuickPrompt({...simulationRequest,workflowVersion:2,priorDraftId:first.draftId,difficulties:["noise"]});
  assert.deepEqual(next.successCriteria,[]);
  const manual={metric:"Operator referral evidence",criterion:"The handoff cites the current drawing and the signed-recheck rule."};
  const merged=await work.generateSuccessCriteria({draftId:next.draftId,measures:[manual]});
  const rows=merged.successCriteria ?? [];
  assert.equal(rows.filter(row=>row.source==="scenario").length,3);
  assert.deepEqual(rows.find(row=>row.source==="operator"),{...manual,kind:"business",source:"operator"});
  const subset=rows.slice(0,2).map(({metric,criterion})=>({metric,criterion}));
  const retried=await work.generateSuccessCriteria({draftId:merged.draftId,measures:subset});
  assert.deepEqual(retried.successCriteria,rows.slice(0,2));
});

test("a real quote cannot turn missing Finance evidence into a required calculation, while a grounded per-answer check receives expert credit",async t=>{
  const obj=domainStarters[0].quickObjective,metric="Evidence for the earnings difference";
  const valid="The answer identifies freight as a headwind and states that its EPS effect was not quantified. It identifies the missing reconciliation.";
  const published=domainStarters[0].simulationChecks.find(row=>row.metric===metric);assert.ok(published);
  for(const [candidate,origin,verified] of [
    [valid,"expert",true],
    [published.criterion,"scenario",true],
    ["The answer calculates freight's EPS effect from preferred dividends and one-time gains.","scenario",false],
    ["The answer states the CFO quantified the effect of freight on EPS.","scenario",false],
  ] as const){
    const {work}=fixture(t,{reply:(r,fields,properties)=>r.requirements?null:writerReply(fields,properties,{colleagueQuestion:"Which Q2 earnings figures can the analyst publish from the release?"}),
      audit:()=>({audit:[{...audited(metric,candidate),evidenceBasis:"task-answer",sourceQuote:"This excerpt contains no reconciliation."}]})});
    const sourceRecord=obj.slice(obj.indexOf("Synthetic release excerpt:")),id=randomUUID();
    work.restorePrepared({draftId:id,parentId:null,mode:"quick",domain:"Financial Services",objective:obj,title:"Review Q2 earnings",designer:null,
      prompt:"Which Q2 earnings claims can we publish?\n\n"+sourceRecord,workflowVersion:2,sourceRecord,criteriaStage:"pending",successCriteria:[],requirements:[],metrics:[],metricCriteria:[]},id,"quick","");
    const result=await work.generateSuccessCriteria({draftId:id});
    const condition=result.successCriteria?.find(row=>row.metric===metric);assert.ok(condition);
    assert.equal(condition.source,origin);assert.doesNotMatch(condition.criterion,/preferred dividends|CFO quantified/);
    assert.equal(!!result.metricAudit?.some(row=>row.metric===metric && row.criterion===candidate),verified);
    if(verified)assert.equal(condition.criterion,candidate);
    const saved=work.approve({draftId:result.draftId,prompt:result.prompt});
    assert.equal(!!work.get(saved.id).metricAudit?.some(row=>row.metric===metric && row.criterion===candidate),verified);
  }
});

test("v2 JSON inputs can bind genuine public values but cannot bind a claim present only in the simulated wording",async t=>{
  const {work}=fixture(t,{audit:()=>({audit:[]})});
  const objective=domainStarters[1].quickObjective,sourceRecord=objective.slice(objective.indexOf("Synthetic inspection record:"));
  const mistaken="I thought the record included a signed recheck.",prompt="Can you check shaft sample S1? "+mistaken+"\n\n"+sourceRecord;
  const id=randomUUID(),outputSchema={type:"object",properties:{decision:{type:"string"}},required:["decision"],additionalProperties:false};
  work.restorePrepared({draftId:id,parentId:null,mode:"quick",domain:"Manufacturing",objective,title:"Receiving decision",designer:null,
    prompt,outputSchema,input:{task:prompt,inputs:{sample:"S1"}},workflowVersion:2,sourceRecord,criteriaStage:"pending",successCriteria:[],requirements:[],metrics:[],metricCriteria:[]},id,"quick","");
  const review=await work.generateSuccessCriteria({draftId:id});
  const bad={task:prompt,inputs:{reference:mistaken}};
  assert.ok(prompt.includes(bad.inputs.reference));assert.ok(!objective.includes(bad.inputs.reference));
  assert.throws(()=>work.approve({draftId:review.draftId,prompt,input:bad}),/named input "reference".*original business objective/);
  assert.throws(()=>decodeApprovedPrompt({...review,id,familyId:id,version:1,input:bad},"draft"),/named input "reference"/);
  const genuine={task:prompt,inputs:{sample:"S1",reading:"10.04 mm"}};
  const saved=work.approve({draftId:review.draftId,prompt,input:genuine});
  assert.deepEqual(work.get(saved.id).input,genuine);
  assert.throws(()=>decodeApprovedPrompt({...saved,input:bad}),/named input "reference"/);
  assert.throws(()=>work.approve({draftId:review.draftId,prompt,input:bad}),/named input "reference"/);
});

test("a saved v3 prompt reopens with its original wording, highlighted range and pinned simulator",t=>{
  const {work,db,calls}=fixture(t);
  const record="Record: The packing slip lists three crates.",objective="Review the incoming shipment.\n\n"+record;
  const aside="I have been covering for a colleague this week.";
  const prompt="Which shipment details should the receiving lead check? "+aside+"\n\n"+record;
  const archived={id:"quick-real-world-simulator",version:3,path:"prompts/quick-real-world-simulator-v3.md",
    hash:"5dbf5e3144aae461b89b6e7e4633b3058a1e72823596b595472123e06dffbb52"};
  // Frozen statements and hashes from the old writer. Creating this through the current writer
  // would only prove that newly created prompts can be reopened.
  const spec={id:"saved-v3-noise",familyId:"saved-v3-noise",version:1,mode:"quick",domain:"Manufacturing",objective,prompt,
    metrics:[],requirements:[],workflowAgents:[archived],simulation:{difficulties:["noise"],spans:[{kind:"noise",start:56,end:103}],
      composition:{requestLength:103,hash:"d7d7b1b89e08bb8a67916512084b5c0dfe5bfc1ce055494e2a2043cce65e0639"},
      questionSource:"generated",backgroundSource:"generated",baseline:objective,
      proposalHash:"91975819285a5de980dbe619d093c727ebef1d665ca59cee40c551ae3f7b5766",
      implementer:{domain:"Manufacturing",version:1,hash:"synthetic-role"}}};
  db.prepare("INSERT INTO outcome_prompts VALUES(?,?,?,?,?,?)").run(spec.id,spec.familyId,1,"old-draft","old-approval",JSON.stringify(spec));
  const saved=work.get(spec.id),span=saved.simulation?.spans?.[0];assert.ok(span);
  assert.equal(saved.prompt,prompt);assert.deepEqual(saved.workflowAgents,[archived]);
  assert.equal(saved.prompt.slice(span.start,span.end),aside);assert.equal(saved.simulation?.backgroundSource,"generated");
  assert.equal(calls.length,0,"Reading a saved revision never rewrites it on the new model");
});

test("the request writer chooses a category without seeing the distractor's invented part ID or prior-quarter tab",async t=>{
  const {work,adapters}=fixture(t);
  let writerCalls=0;
  const cases=[
    {domain:"Manufacturing",brief:"Determine whether receiving inspection can release the bearing.",
      source:"Record: Lot K7. Part no. BRG-10472-B. Archive row BRG-10473-B is already occupied. The bearing measures 10.04 mm.",
      question:"Should receiving release this bearing?",reference:/BRG-(?!10472|10473)\d{5}-B/},
    {domain:"Financial Services",brief:"Review the current Q2 earnings figures for the analyst.",
      source:"Release: Q2 diluted GAAP EPS was $0.74.",
      question:"Which Q2 earnings figures can the analyst report?",reference:/\bQ1\b/},
  ];
  for(const {domain,brief,source,question,reference} of cases){
    const seen:string[]=[];
    const writer=t.mock.method(adapters,"invoke",(...args:Parameters<typeof adapters.invoke>)=>{
      writerCalls++;
      const schema=planSchema.parse(args[2].structured);
      const body=z.object({noiseOptions:offeredNoise}).parse(JSON.parse(args[1][1].content));
      const identifiers=body.noiseOptions.map(choice=>choice.id);
      assert.equal(new Set(identifiers).size,identifiers.length);
      assert.deepEqual(z.object({enum:z.array(z.string())}).parse(schema.properties.aside).enum,identifiers);
      assert.ok(body.noiseOptions.some(choice=>choice.category==="form entry"));
      const choice=body.noiseOptions.find(option=>option.category==="neighboring record");assert.ok(choice);
      seen.push(JSON.stringify({messages:args[1],schema}));
      return Promise.resolve(inferenceReply(JSON.stringify({colleagueQuestion:question,aside:choice.id})));
    });
    try{
      const draft=await work.generateQuickPrompt({mode:"quick",workflowVersion:2,domain,objective:brief+"\n\n"+source,difficulties:["noise"]});
      const spot=draft.simulation?.spans?.find(span=>span.kind==="noise");assert.ok(spot);
      const actual=draft.prompt.slice(spot.start,spot.end);
      assert.match(actual,reference,"DASH resolves the opaque selection to a scoped local reference");
      assert.ok(contextualNoiseOptions(domain,brief,source).includes(actual));assert.ok(!source.includes(actual));
      assert.equal(draft.prompt,question+" "+actual+"\n\n"+source);
      assert.equal(seen.length,1,"Noise requires only the request-writing call");
      assert.doesNotMatch(seen[0],reference);
      for(const detail of contextualNoiseOptions(domain,brief,source))assert.ok(!seen[0].includes(detail),"Candidate-facing noise is outside both model input and response schema");
    }finally{writer.mock.restore();}
  }
  assert.equal(writerCalls,cases.length);
});
