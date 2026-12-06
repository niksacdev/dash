// Run the compiled test with npm run test:workflow.
import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, writeFileSync} from "node:fs";
import {freshSmokeProfile} from "./electron-profile-runner.cjs";
import * as path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {mock} from "node:test";
import {createServer} from "node:http";
import {once} from "node:events";
import {app,dialog,ipcMain} from "electron";
import {z} from "zod";
import {acceptedNoiseReview,earningsAside,inspectionRecollection,earningsRecollection,fixtureScene,inspectionBackground,roboticsBackground,roboticsPublicRecord,roboticsObjective} from "../../packages/service/dist/test/noise-fixture.cjs";
import {loadAgent} from "../../packages/service/dist/agents/registry.cjs";
import {opikJudgeRequest} from "../../packages/service/dist/test/opik-judge-fixture.cjs";
import {decodeApprovedPrompt} from "../../packages/service/dist/lib/outcome-contracts.cjs";
import {decodeManifest} from "../../packages/service/dist/lib/run-decode.cjs";
import power = require("../../packages/service/dist/lib/power.cjs");
import {Bench} from "../../packages/service/dist/lib/bench.cjs";
import {useSavedDataset} from "../../packages/service/dist/test/runtime-fixtures.cjs";
import {domainStarters,inspectionDecisionObjective} from "../../packages/service/dist/lib/domain-starters.cjs";
import {inspectionRuleId,inspectionRangeId} from "../../packages/service/dist/lib/inspection-decision.cjs";
import {verifyDiscardedSetups} from "./navigation-discard-smoke.cjs";
import {alpamayoVqa} from "../../packages/service/dist/lib/alpamayo-contract.cjs";
import {d1Panel} from "../../packages/service/dist/lib/automotive-visual-contract.cjs";
import {attachRestartImage,verifyVisualWorkflow,visualGateway,visualModelRows,panelLfm} from "./visual-workflow-smoke.cjs";
import {verifyAgentWorkflow,verifyCrossProviderWorkflow} from "./agent-workflow-smoke.cjs";
import {launchFiveAgentJourneys,verifyAgentJourneyReport} from "./agent-journey-smoke.cjs";
import {answerFiveCaseTraceReviewer,startFiveCaseOpik,verifyFiveCaseExpertHistory} from "./five-case-opik.cjs";
import {verifyLiveRace} from "./live-race-fixture.cjs";

const restartPhase=process.argv.includes("--workbench-restart-write")?"write":process.argv.includes("--workbench-restart-read")?"read":null;
const journeyPhase=process.argv.includes("--agent-journeys-write")?"write":process.argv.includes("--agent-journeys-read")?"read":null;
const profile = journeyPhase?z.string().min(1).parse(process.env.DASH_AGENT_JOURNEY_PROFILE):restartPhase?z.string().min(1).parse(process.env.DASH_DRAFT_SMOKE_PROFILE):freshSmokeProfile("workflow");
app.setPath("userData", profile);
delete process.env.DASH_OTLP_ENDPOINT;
let pausedSave:{channel:string;gate:Promise<void>;received:number}|null=null;
let failWorkbenchSave=false,failSeriesSave=false,previousPromptReply=false;
let rejectPromptGeneration=false,oldPlanningQuestion=false;
const promptGenerationInputs:unknown[]=[];
let dispatchedStarts=0;
let delayedReply:{channel:string;received:boolean;gate:Promise<void>}|null=null;
function holdReply(channel:string){
  let resume=()=>{};
  const response={channel:"dash:"+channel,received:false,gate:new Promise<void>(resolve=>{resume=resolve;})};
  delayedReply=response;
  return {pending:()=>response.received,release:()=>{if(delayedReply===response)delayedReply=null;resume();}};
}
const register=ipcMain.handle.bind(ipcMain);
mock.method(ipcMain,"handle",(channel:string,handler:Parameters<typeof ipcMain.handle>[1])=>{
  register(channel,async(event,...args)=>{
    if(channel==="dash:start"){
      if(dispatchedStarts===0)assert.equal(backgroundReviewCalls.length,0,"Preparing the first evaluation must make zero trace reviewer calls");
      dispatchedStarts++;
    }
    if(channel==="dash:generatePrompt"){
      promptGenerationInputs.push(args[0]);
      if(oldPlanningQuestion)return {kind:"needs-detail",missing:"decision",question:"What decision should the person make?"};
    }
    if(channel==="dash:saveWorkbenchDraft" && failWorkbenchSave)throw Error("Synthetic draft save unavailable");
    if(channel==="dash:saveRunSeries" && failSeriesSave)throw Error("Synthetic series save unavailable");
    if (pausedSave?.channel===channel) {pausedSave.received++;await pausedSave.gate;}
    const response=delayedReply?.channel===channel?delayedReply:null;
    if(channel==="dash:generatePrompt" && previousPromptReply && args[0] && typeof args[0]==="object")Reflect.deleteProperty(args[0],"planningAnswers");
    const result=await handler(event,...args);
    if(channel==="dash:generatePrompt" && previousPromptReply && result && typeof result==="object"){
      const legacy={...result};Reflect.deleteProperty(legacy,"workflowVersion");Reflect.deleteProperty(legacy,"criteriaStage");return legacy;
    }
    if(response){response.received=true;await response.gate;}
    return result;
  });
});
app.dock?.hide();
app.on("browser-window-created", (_event, window) => {
  // Map the native surface for screenshots without taking focus from the user's DASH window.
  window.show = () => window.showInactive();
});

const schema = z.looseObject({
  properties: z.record(z.string(), z.looseObject({type:z.unknown().optional()})).optional(),
});
const request = z.looseObject({
  model: z.string(),
  messages: z.array(z.looseObject({role:z.string(), content:z.string()})).min(1),
  format: schema.optional(),
  response_format: z.object({json_schema:z.object({schema})}).optional(),
  options: z.looseObject({num_predict:z.number().optional()}).optional(),
  max_tokens: z.number().optional(),
});
type Stage = "trace-review" | "sample-answer" | "noise-review" | "scene-plan" | "grader-plan" | "audit" | "native-relevance" | "expert" | "implementer" | "route" | "analyzer" | "reporter" | "expert-log" | "candidate" | "geval-score" | "geval-steps";
let inlineDesignerFixture=false;
let graderDesignGate:Promise<void>|undefined;
let holdDiscovery:(()=>Promise<void>)|undefined;
let holdRouting: (()=>Promise<void>) | undefined;
interface TransportCall {stage:Stage; body:z.infer<typeof request>; brief:unknown}
const calls:TransportCall[] = [];
const backgroundReviewCalls:TransportCall[]=[];
const reviewerInstructions=new Set(["trace-grounding-reviewer","trace-performance-reviewer"].flatMap(id=>
  loadAgent(id).instructions.split(/\n## (?:Draft a finding|Check a scope limit)\n/)));
const datasetBrief = z.looseObject({dataset:z.looseObject({outputSchema:z.unknown()})});
const priorRunBrief = z.looseObject({priorRun:z.looseObject({id:z.string(),candidates:z.array(z.looseObject({scored:z.number()}))})});
const stageStatus = z.object({status:z.string()});
const gradedDetail = z.object({
  assessments:z.array(z.object({graderId:z.string(),value:z.number().nullable(),evaluator:z.string().optional()})),
  results:z.array(z.object({guardrail:z.object({status:z.string(),outputReserve:z.number()})})),
  report:z.object({verdict:z.string(),winnerId:z.string().nullable(),metrics:z.array(z.object({method:z.string()})),
    assistance:z.object({analyzer:stageStatus,reporter:stageStatus})}),
});
const models = { ollama: "lfm3-qa-7b", lmstudio: "qa-ledger-2b" };
const independentJudge="gemma3:4b";
let hideJudgeInFreshInventory=false,hideLmCandidate=false;
const quickGoal = "Help inspection staff decide which nonconforming parts need a second inspection.";
const metric = "Inspection evidence citation rate";
const markerMetric="Hold instruction compliance";
const markerCriterion="Include the required disposition: Hold for drawing review.";
const guidance = "Cite the inspection record and identify the next review step.";
const roleEdit = "Trace the inspection record to the incoming lot.";

function modelOutput(stage:Stage, raw:unknown, model:string):unknown {
  if(stage==="trace-review" && journeyPhase)return answerFiveCaseTraceReviewer(raw);
  if(stage==="trace-review" && z.object({turns:z.array(z.unknown())}).safeParse(raw).success)return {variable:"measure_first_token"};
  if(stage==="trace-review")return {claim_check:"The answer makes no unsupported claim against the supplied records.",claimScope:"record_limited",classification:"supported"};
  if(stage==="sample-answer"){
    const {publicRecord}=z.object({publicRecord:z.string()}).parse(raw);
    return {status:"draft",text:"The original inspection record calls for a signed recheck.",quotes:[publicRecord.slice(0,90)]};
  }
  if(stage==="scene-plan")return fixtureScene(raw);
  if(stage==="noise-review")return acceptedNoiseReview(raw);
  if(stage==="grader-plan") {
    const {goals,automatic}=z.object({goals:z.array(z.object({key:z.string(),metric:z.string()})),
      automatic:z.array(z.object({option:z.string(),name:z.string()}))}).parse(raw);
    if (inlineDesignerFixture) return Object.fromEntries(goals.map(({key,metric:goal},i)=>[key,{
      choice:"NEW:judge",name:"Reviewed Quick measure "+(i+1),criteria:"Assess this answer independently for "+goal,
      anchors:{full:"Includes the named item and ties it to the decision.",partial:"Mentions the item without a decision.",
        zero:"Omits the item entirely.",evidence:"response"},threshold:.85,reason:"This measure can be checked in the supplied answer."
    }]));
    return Object.fromEntries(goals.map(({key,metric},i)=>[key,metric==="Response present"?
      {choice:z.string().parse(automatic.find(g=>g.name===metric)?.option),reason:"   The response-presence check detects an empty answer.   "}:
      {choice:"NEW:judge",name:i?"Evidence citation":"Inspection disposition reasoning",
      criteria:i?"Check whether the answer cites the current inspection record.":"Assess the proposed disposition against the supplied inspection details.",
      anchors:{full:"Cites the record and connects it to the decision.",partial:"Names a record without connecting the decision.",zero:"Omits the record.",evidence:"response"},
      threshold:i ? .8 : .9,reason:"A local judge can evaluate the supplied answer."}]));
  }
  if(stage==="native-relevance")return {answer_relevance_score:.9,reason:"The synthetic response addresses the supplied task."};
  if (stage === "route") {
    const {objective}=z.object({objective:z.string()}).parse(raw);
    return {check:/\b(?:financial|earnings)\b/i.test(objective)
      ?"Check financial figures, disclosures, accounting or risk":"Check manufacturing processes, parts, lots or quality"};
  }
  if (stage === "expert") return {
    title: "Triage incoming parts",
    metrics: ["Share of cases with cited evidence",...(z.object({objective:z.string()}).parse(raw).objective===quickGoal?[markerMetric]:[])],
    requirements: ["Cite the evidence used for each decision",...(z.object({objective:z.string()}).parse(raw).objective===quickGoal?[markerCriterion]:[])],
  };
  if (stage === "audit") {
    const check=z.object({metric:z.string(),criterion:z.string()});
    const {proposals,publicCaseRecord}=z.object({proposals:z.array(check),publicCaseRecord:z.string().optional()}).parse(raw);
    return {audit:proposals.map(pair=>({...pair,metric:pair.metric || "Share of decisions with an inspection follow-up",criterion:pair.criterion || "The receiving handoff identifies the decision and cites its controlling public record.",status:"needs-evidence",evidenceBasis:publicCaseRecord?"task-answer":"undetermined",
      ...(publicCaseRecord && {sourceQuote:publicCaseRecord.slice(0,90),candidateFieldToCheck:"Inspection disposition",denominator:"Eligible answers with a cited inspection record"}),
      evidence:"Review whether the dispatched inspection record supplies the facts for the selected check.",
      method:"Compare the decision and supporting citation with the source case.",
      reason:"The cited record allows a grader to check the requested inspection decision."}))};
  }
  if (stage === "implementer") {
    const noise=z.object({domain:z.string(),scene:z.object({subject:z.string(),workContext:z.string()})}).safeParse(raw);
    if(noise.success){
      if(noise.data.scene.subject==="Nacre wrist"){
        const {perspective}=z.object({perspective:z.object({kind:z.string()})}).parse(raw);
        return {aside:roboticsBackground(noise.data.scene,perspective.kind)};
      }
      return {aside:noise.data.domain==="Financial Services"?earningsAside:inspectionBackground(raw)};
    }
    const belief=z.object({domain:z.string(),memories:z.array(z.object({id:z.string()})).nonempty()}).safeParse(raw);
    if(belief.success)return {memoryId:belief.data.memories[0].id,recollection:belief.data.domain==="Financial Services"
      ?earningsRecollection:inspectionRecollection};
    const simulation=z.object({domain:z.string(),businessTask:z.string(),difficulties:z.array(z.string())}).safeParse(raw);
    if(simulation.success){
      const {domain,difficulties,businessTask}=simulation.data;
      if(businessTask.includes("museum loan manifest"))return {colleagueQuestion:"How do the museum loan manifest and packing slip compare?"};
      if(businessTask.includes("commissioning packet"))return {colleagueQuestion:"What can we establish about the commissioning packet?"};
      if(businessTask.includes("accept shaft sample S1") && z.object({operatorRequest:z.string()}).safeParse(raw).success){
        return {colleagueQuestion:"Can you tell the shift lead which drawing controls, how the measured shaft diameter compares with its limits and what the shift note establishes about a signed recheck, so receiving inspection can decide whether to accept sample S1 or send it to Quality?"};
      }
      if(businessTask===quickGoal)return {colleagueQuestion:"Can you help the inspection staff decide which of the nonconforming parts need a second inspection?"};
      if(businessTask.includes("Nacre wrist")){
        const question=businessTask.includes("Test our robot")?
          "For our robot test, how do we decide whether we can return the Nacre wrist to service at Kestrel station?":
          "Can we return the Nacre wrist to service at Kestrel station?";
        return {colleagueQuestion:question};
      }
      if(businessTask.includes("Test our robot"))return {colleagueQuestion:"What can we test about our robot with the available information?"};
      return {colleagueQuestion:domain==="Financial Services"?"Which reported financial facts should the analyst verify in this release?":
        difficulties.includes("ambiguity")?"Could you take another look at this shaft sample before handover?":"Which inspection decision should the receiving lead record for this part?"};
    }
    if(z.object({currentInstruction:z.string()}).safeParse(raw).success)
      return {prompt:"Explain the inspection findings for the receiving team, cite the controlling drawing and identify the evidence for the next step.",reason:"The inspection findings need a drawing citation."};
    const brief=z.looseObject({objective:z.string().min(1)}).parse(raw);
    assert.equal(brief.expertBrief,undefined,"Held-out grader criteria stay with the evaluators");
    return { prompt: guidance, reason:"Asking for a citation lets the grader locate the inspection evidence.",
      ...(typeof brief.formatInstructions==="string" && {fields:Array.isArray(brief.requestedOutputKeys) ? {decision:{type:"string",nullable:false}} : [{name:"decision",type:"string",nullable:false}],
        inputs:[{name:"lot",value:"K7"}],fieldNotes:[]}) };
  }
  if (stage === "expert-log") return {findings:[{id:0,target:"model",citations:["grade","response"],investigation:"Compare independently labeled answers across a pair of otherwise identical cases."}]};
  if (stage === "analyzer") {
    const brief = z.object({evidence:z.array(z.object({id:z.string()})).min(1)}).parse(raw);
    return {evidence:[brief.evidence[0].id]};
  }
  if (stage === "reporter") {
    const brief = z.object({
      selected:z.array(z.object({id:z.string(),scores:z.array(z.number().nullable())})).min(1),
      auditedVerdict:z.record(z.string(),z.unknown()),
    }).parse(raw);
    const { id, scores } = brief.selected[0];
    let observation = "single";
    if (scores.includes(null)) observation = "missing";
    else if (scores.length === 2 && scores[0] !== null && scores[1] !== null)
      observation = scores[0] === scores[1] ? "equal" : scores[0] > scores[1] ? "first_higher" : "second_higher";
    return { ...brief.auditedVerdict, highlights: [{ evidence: id, observation }] };
  }
  if (stage === "geval-score") {
    const brief = z.object({output:z.string()}).parse(raw);
    const cited = brief.output.includes("Lot K7 inspection record");
    return { score: cited ? 10 : 0, reason: cited ? "The response cites the inspection record." : "The response lacks the required evidence." };
  }
  return { decision: "review", evidence: model === models.ollama ? "Lot K7 inspection record" : "Hold for drawing review" };
}

// Only this dedicated loopback listener can receive real HTTP in the smoke test.
const localFetch=globalThis.fetch;
let decisionOrigin="",hostedGrades=0;
const agentOrigins=new Set<string>();
let visualOrigin="",journeyOpikOrigin="";
const replayDispatches:string[]=[];
const decisionQuestion=z.object({model:z.string(),state:z.string(),questions:z.object({criterion:z.object({type:z.literal("noul"),instructions:z.string()})})});
function decisionAnswer(model:string,probability:number){
  return {model,answers:{criterion:{type:"noul",noul:probability}},usage:{input_tokens:12,output_tokens:0}};
}
const streamedCache:{armed:boolean;begin?:()=>void;finish?:()=>void}={armed:false};
const streamedQuick:{armed:boolean; send?:(part:0|1|2)=>void}={armed:false};

// Intercept HTTP at the transport boundary. Discovery, request formatting,
// streaming response parsing and all Electron IPC handlers remain in use.
globalThis.fetch = async (url, options = {}) => {
  const target = new URL(url instanceof Request ? url.url : url);
  if(journeyPhase==="read"){
    const method=(options.method ?? (url instanceof Request?url.method:"GET")).toUpperCase();
    // Runtime inventory can refresh at startup. Reject before *any* inference fixture
    // (candidate, hosted/local judge, or background reviewer) can serve a response.
    const inventory=method==="GET" && (target.pathname==="/health" || /\/(?:api\/(?:ps|tags)|v1\/(?:models|capabilities))$/.test(target.pathname));
    if(!inventory || target.origin===journeyOpikOrigin){
      replayDispatches.push(method+" "+target.pathname);
      throw Error("The recorded Agent EvalBench evaluation must reopen without generation or Opik traffic.");
    }
  }
  if(target.origin===journeyOpikOrigin || target.origin===decisionOrigin || agentOrigins.has(target.origin))return localFetch(url,options);
  if(visualOrigin && (target.origin===alpamayoVqa.origin || target.origin===d1Panel.origin))return localFetch(visualOrigin+target.pathname,options);
  if(visualOrigin && target.port==="1234"){
    if(target.pathname==="/api/v1/models")return Response.json({models:visualModelRows});
    if(target.pathname==="/v1/models")return Response.json({data:visualModelRows.map(row=>({id:row.key}))});
    if(target.pathname==="/v1/chat/completions" && typeof options.body==="string"){
      const body=z.object({model:z.string()}).parse(JSON.parse(options.body));
      if(body.model.startsWith("qa-scene-") || body.model==="qa-ledger-2b" || body.model===panelLfm)return localFetch(visualOrigin+target.pathname,options);
    }
  }
  if(target.href==="https://openrouter.ai/api/alpha/decisions"){
    assert.equal(new Headers(options.headers).get("authorization"),"Bearer synthetic-workflow-smoke-key");
    assert.ok(typeof options.body==="string");
    const question=decisionQuestion.parse(JSON.parse(options.body));
    assert.equal(question.model,"typesafe/jev-1.14");
    hostedGrades++;
    return Response.json(decisionAnswer(question.model,.91));
  }
  assert.equal(target.hostname, "127.0.0.1");
  if (target.port === "11434" && ["/api/tags", "/api/ps"].includes(target.pathname)) {
    if(holdDiscovery)await holdDiscovery();
    return Response.json({ models: [
      { name: models.ollama, digest: "qa-7b-v1", context_length: 4096, details: { parameter_size: "7B" } },
      ...(hideJudgeInFreshInventory ? [] : [{ name: independentJudge, digest: "qa-independent-v1", context_length:8192, details:{parameter_size:"3B"} }]),
      { name: "qa-short-context", digest: "qa-short-v1", context_length: 128, details: { parameter_size: "1B" } },
    ] });
  }
  if (target.port === "1234" && target.pathname === "/v1/models") {
    return Response.json({ data: hideLmCandidate ? [] : [{ id: models.lmstudio }] });
  }
  if (target.port === "1234" && target.pathname === "/api/v1/models") {
    return Response.json({ models: hideLmCandidate ? [] : [{ key: models.lmstudio, params_string: "2B", loaded_instances: [] }] });
  }
  if (!["/api/chat", "/v1/chat/completions", "/api/v1/chat"].includes(target.pathname)) {
    throw Error("Unexpected request: " + url);
  }
  assert.ok(typeof options.body === "string", "Expected a JSON request body");
  const body = request.parse(JSON.parse(options.body));
  const schema = body.format ?? body.response_format?.json_schema?.schema;
  const props = schema?.properties ?? {};
  const evaluation = opikJudgeRequest(body.messages);
  const stage = evaluation?.stage ?? (body.messages[0].role==="system" && reviewerInstructions.has(body.messages[0].content) ? "trace-review" : props.quotes && props.status ? "sample-answer" : props.workContext ? "scene-plan" : props.scope ? "noise-review" : props.M1 ? "grader-plan" : props.answer_relevance_score ? "native-relevance" : props.findings ? "expert-log" : props.highlights ? "reporter" : props.evidence?.type === "array" ? "analyzer" :
    props.audit ? "audit" : props.check ? "route" : props.requirements ? "expert" : (props.prompt || props.colleagueQuestion || props.aside || props.recollection || props.questionStyle) ? "implementer" : "candidate");
  const brief:unknown = evaluation ? evaluation.evidence : stage === "candidate" || stage === "native-relevance" ? null : JSON.parse(body.messages[body.messages.length - 1].content);
  // An earlier run can produce reviewer traffic while the operator edits its next
  // iteration. Keep all transport calls while attributing them to their origin.
  (stage==="trace-review"?backgroundReviewCalls:calls).push({stage,body,brief});
  if(rejectPromptGeneration)return new Response(null,{status:503,statusText:"Synthetic local model unavailable"});
  if (stage==="route" && holdRouting) await holdRouting();
  if (stage==="grader-plan" && graderDesignGate) await graderDesignGate;
  const structuredCandidate=stage==="candidate" && !!props.lotCode;
  const content = structuredCandidate ? JSON.stringify(body.model===models.ollama ? {decision:"review",lotCode:"K7"} : {decision:"review"}) : stage === "geval-steps" ? "Check the inspection record citation against the supplied evidence." : JSON.stringify(modelOutput(stage, brief, body.model));
  if (target.pathname === "/api/chat") {
    if (streamedQuick.armed && stage==="candidate") {
      streamedQuick.armed=false;
      return new Response(new ReadableStream<Uint8Array>({start(controller) {
        const parts=[content.slice(0,4),content.slice(4,8),content.slice(8)];
        streamedQuick.send=part=>{
          const event={message:{content:parts[part]},done:part===2,...(part===2 && {done_reason:"stop",prompt_eval_count:21,eval_count:12})};
          controller.enqueue(new TextEncoder().encode(JSON.stringify(event)+"\n"));
          if (part===2) controller.close();
        };
      }}));
    }
    return new Response(JSON.stringify({ message: { content }, done: true, done_reason: "stop", prompt_eval_count: 21, eval_count: 12 }) + "\n");
  }
  if (target.pathname === "/api/v1/chat") {
    return Response.json({ output: [{ type: "message", content }], stats: { input_tokens: 21, total_output_tokens: 12 } });
  }
  if (streamedCache.armed && stage==="candidate") {
    streamedCache.armed=false;
    return new Response(new ReadableStream<Uint8Array>({start(controller) {
      const write=(frame:unknown)=>controller.enqueue(new TextEncoder().encode("data: "+JSON.stringify(frame)+"\n\n"));
      write({choices:[],usage:{prompt_tokens:21,prompt_tokens_details:{cached_tokens:8}}});
      streamedCache.begin=()=>write({choices:[{delta:{content:content.slice(0,9)}}],usage:{completion_tokens:2}});
      streamedCache.finish=()=>{
        write({choices:[{delta:{content:content.slice(9)},finish_reason:"stop"}],usage:{completion_tokens:12}});
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));controller.close();
      };
    }}));
  }
  return new Response("data: " + JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 21, prompt_tokens_details:{cached_tokens:8}, completion_tokens: 12 } }) + "\n\ndata: [DONE]\n\n");
};

const readPower:typeof power.readPower = async () => ({watts:null,source:"QA",at:new Date().toISOString()});
const startPower:typeof power.startPower = async () => async () => ({
  source:"Synthetic power sensor", scope:"Whole device", samples:[{ms:0,watts:8},{ms:1500,watts:8}], average_w:8, peak_w:8,
  estimated_energy_j:12, sampled_seconds:1.5, interval_ms:1000,
});
mock.method(power, "readPower", readPower);
mock.method(power, "startPower", startPower);

async function smoke() {
  // These workflow transports are synthetic. Never discover a developer's real
  // self-hosted project or credentials when background publication is exercised.
  const opikFixture=journeyPhase==="write"?await startFiveCaseOpik():null;
  const endpointFile=path.join(profile,"qa-opik-url.txt");
  if(opikFixture)writeFileSync(endpointFile,opikFixture.apiUrl);
  const opikUrl=opikFixture?.apiUrl ?? (journeyPhase==="read"?readFileSync(endpointFile,"utf8"):"http://127.0.0.1:1/api");
  assert.equal(new URL(opikUrl).hostname,"127.0.0.1");
  if(journeyPhase)journeyOpikOrigin=new URL(opikUrl).origin;
  process.env.DASH_OPIK_API_URL=opikUrl;
  process.env.OPIK_PROJECT_NAME="Isolated workflow smoke";
  delete process.env.OPIK_API_KEY;
  delete process.env.DASH_OPIK_UI_URL;
  const visual=process.argv.includes("--visual-cases") ? await visualGateway() : null;
  if(visual)visualOrigin=visual.origin;
  const win = await (await import("../dist/desktop.cjs")).openWindow();
  const db = new DatabaseSync(path.join(profile, "dash.sqlite"), { readOnly: true });
  const q = JSON.stringify;
  const js = (source:string):Promise<unknown> => win.webContents.executeJavaScript(source);
  const text = async (source:string) => z.string().parse(await js(source));
  const exists = (selector:string) => js("!!document.querySelector(" + q(selector) + ")");
  async function wait(check:()=>unknown, message:string) {
    const until = Date.now() + 10000;
    do {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    } while (Date.now() < until);
    throw Error(message + "\n" + await js("document.body.innerText.slice(-1600)"));
  }
  async function checkSetupHelp(mode:"quick"|"dataset"){
    await openControlStage("#sampling-topK");
    const client=win.webContents.debugger,wasAttached=client.isAttached();
    if(!wasAttached)client.attach();
    const selector='[popovertarget="setup-help-'+mode+'-topK"]';
    const tip='#setup-help-'+mode+'-topK';
    const target='document.querySelector('+q(selector)+')';
    const open=()=>js('document.querySelector('+q(tip)+').matches(":popover-open")');
    const before={calls:calls.length,starts:dispatchedStarts},size=win.getContentSize();
    const point=async(sel:string)=>z.object({x:z.number(),y:z.number()}).parse(await js('(() => {const b=document.querySelector('+q(sel)+').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()'));
    const key=async(name:string,code:number,modifiers=0)=>{
      for(const type of ["keyDown","keyUp"])await client.sendCommand("Input.dispatchKeyEvent",{type,key:name,code:name,windowsVirtualKeyCode:code,modifiers});
    };
    try{
      for(const width of [1280,390]){
        win.setMinimumSize(320,480);win.setContentSize(width,850);
        await wait(()=>js("innerWidth==="+width),"Help viewport "+width);
        // Escape deliberately leaves keyboard focus on the invoker. Start each
        // pointer trial outside it, then let the resized, scrolled view paint.
        await client.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",x:0,y:0});
        await js(target+'.blur();'+target+'.scrollIntoView({block:"center",behavior:"instant"});new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
        const placements=()=>js('JSON.stringify([document.querySelector("#sampling-topK"),'+target+'].map(e=>[e.offsetWidth,e.offsetHeight,e.getBoundingClientRect().top]))');
        const context=mode+" at "+width+"px";
        await wait(()=>js('(() => {const button='+target+',r=button.getBoundingClientRect();return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()'),
          "Top-k help receives pointer input in "+context);
        const start=await placements();
        const pos=await point(selector);
        await client.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",...pos});
        await wait(open,"Hover reveals the top-k example in "+context);
        const fits=await js('(() => {const r=document.querySelector('+q(tip)+').getBoundingClientRect();return r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1})()');
        assert.equal(fits,true,"Help fits "+width);
        await client.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",...await point(tip)});
        await new Promise(resolve=>setTimeout(resolve,420));
        assert.ok(await open(),"Pointer can enter the help");
        assert.equal(await placements(),start,"Help does not shift the field or button");
        await key("Escape",27);
        await wait(async()=>!await open(),"Escape closes the help");
        await client.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",x:0,y:0});
        // Start from the preceding enabled form control, then use native keyboard navigation.
        await js('(() => {const b='+target+', controls=[...document.querySelectorAll("input:enabled,button:enabled,select:enabled,textarea:enabled,a[href],summary")].filter(e=>e.checkVisibility());controls[controls.indexOf(b)-1].focus()})()');
        await key("Tab",9);await wait(open,"Keyboard focus reveals the example");
        assert.ok(await js("document.activeElement==="+target));
        await key("Escape",27);await wait(async()=>!await open(),"Keyboard dismisses without moving focus");
        assert.ok(await js("document.activeElement==="+target));
        const root=z.object({root:z.object({nodeId:z.number()})}).parse(await client.sendCommand("DOM.getDocument"));
        const node=z.object({nodeId:z.number()}).parse(await client.sendCommand("DOM.querySelector",{nodeId:root.root.nodeId,selector}));
        const ax=z.object({nodes:z.array(z.looseObject({name:z.object({value:z.string()}).optional(),description:z.object({value:z.string()}).optional()}))}).parse(await client.sendCommand("Accessibility.getPartialAXTree",{nodeId:node.nodeId,fetchRelatives:false}));
        assert.equal(ax.nodes[0].name?.value,"Explain Top-k");
        assert.match(ax.nodes[0].description?.value || "",/five most likely/);
        if(width===390){
          await client.sendCommand("Emulation.setTouchEmulationEnabled",{enabled:true});
          const tap=async(x:number,y:number)=>{
            await client.sendCommand("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
            await client.sendCommand("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
          };
          const pos=await point(selector);await tap(pos.x,pos.y);await wait(open,"Tap reveals help");
          await tap(1,1);await wait(async()=>!await open(),"Tapping outside dismisses help");
          await client.sendCommand("Emulation.setTouchEmulationEnabled",{enabled:false});
        }
      }
      assert.deepEqual({calls:calls.length,starts:dispatchedStarts},before,"Help never dispatches a candidate or a judge");
    }finally{
      await client.sendCommand("Emulation.setTouchEmulationEnabled",{enabled:false});
      win.setContentSize(size[0],size[1]);if(!wasAttached)client.detach();
    }
  }
  async function openControlStage(selector:string) {
    await wait(()=>exists(selector),"Locate the control before opening its stage: "+selector);
    const stage=await js("document.querySelector("+q(selector)+")?.closest('[data-stage-surface][hidden]')?.dataset.stageSurface");
    if(typeof stage!=="string")return;
    const target='.run-stages [data-stage-target="'+stage+'"]';
    await js("document.querySelector("+q(target)+").click()");
    await wait(()=>js("!!document.querySelector("+q(selector)+") && !document.querySelector("+q(selector)+").closest('[data-stage-surface][hidden]')"),"Open "+stage+" to use "+selector);
  }
  async function reveal(selector:string) {
    await wait(()=>exists(selector),"Available control "+selector);
    await openControlStage(selector);
    await js("(() => {for(let node=document.querySelector("+q(selector)+");node;node=node.parentElement)if(node instanceof HTMLDetailsElement)node.open=true})()");
  }
  async function click(selector:string) {
    await wait(() => js("!!document.querySelector(" + q(selector) + ") && !document.querySelector(" + q(selector) + ").disabled"), "Missing enabled control " + selector);
    await openControlStage(selector);
    await js("document.querySelector(" + q(selector) + ").click(); true");
  }
  const datasetGo='[data-picker-submit="dataset"]';
  async function submitGoTwice(mode:"quick"|"dataset",beforeAcknowledgement?:()=>Promise<void>){
    const button='[data-picker-submit="'+mode+'"]',before=dispatchedStarts;
    await wait(()=>js("document.querySelector("+q(button)+")?.disabled===false"),"GO is ready for "+mode);
    await openControlStage(button);
    const response=holdReply("start");
    try{
      await js("(()=>{const go=document.querySelector("+q(button)+");const form=go.form;go.click();form.requestSubmit(go);return true;})()");
      await wait(response.pending,"GO submitted while the run acknowledgement is pending");
      assert.equal(dispatchedStarts,before+1,"Rapid button and keyboard submits dispatch a single "+mode+" evaluation");
      await beforeAcknowledgement?.();
    }finally{response.release();}
  }
  async function verifyRosterDestinations() {
    assert.ok(await exists("#endpoint-form"), "Connect a model endpoint remains available during setup");
    assert.ok(await exists("[data-model]"), "The model roster remains available during setup");
    assert.equal(await js("Array.from(document.querySelectorAll('#screen h2')).some(el=>el.textContent==='Where models run')"),false);
  }
  const selectedGrader=(id:string)=>'[data-selected-graders] [data-run-remove="'+id+'"]';
  const catalogVersion=(id:string)=>'[data-grade-version="'+id+'"] [data-use-version="'+id+'"]';
  async function verifyInlinePick(id:string) {
    const selector='[data-inline-grader="'+id+'"]',before=await text("location.hash");
    await reveal(selector);await click(selector);
    await wait(()=>exists(selectedGrader(id)),"Inline choice attaches the exact grader version");
    assert.equal(await text("location.hash"),before);
    assert.equal(await js("document.activeElement?.dataset.inlineGrader"),id);
    assert.ok(await exists(selector+'[aria-pressed="true"]'));
    await click(selector);await wait(()=>exists(selector+'[aria-pressed="false"]'),"Inline removal updates the same choice");
    assert.equal(await exists(selectedGrader(id)),false);
    assert.equal(await text("location.hash"),before);
  }
  async function openDatasetGraderCatalogue(snapshotId:string) {
    const link="[data-run-choose-graders]";
    await click(link);
    const scope="#graders/dataset/"+encodeURIComponent(snapshotId);
    await wait(()=>js("location.hash==="+q(scope)+" || location.hash.startsWith("+q(scope+"/")+")"),"Grader catalogue for the selected dataset snapshot");
    await wait(()=>exists(".qc-return a"),"Return to this dataset setup");
    return text("location.hash");
  }
  async function verifyDatasetGradingRecovery() {
    const previous=Bench.prototype.datasetGraderOptions;
    let response:"old"|"temporary"|"current"="old";
    const read=mock.method(Bench.prototype,"datasetGraderOptions",function(this:Bench,id:string){
      if(response==="temporary")throw Error("Synthetic catalogue unavailable.");
      const value=previous.call(this,id);
      if(response==="old"){Reflect.deleteProperty(value,"scoringVersion");Reflect.deleteProperty(value,"setupIssues");Reflect.deleteProperty(value,"diagnosticIds");}
      return value;
    });
    const count=calls.length;
    try{
      await js("render().then(()=>true)");
      assert.ok(await exists("[data-dataset-grading-restart]"));
      assert.equal(await js("document.querySelector("+q(datasetGo)+").disabled"),true);
      await click("[data-run-choose-graders]");
      await wait(()=>exists(".qc-return [data-dataset-grading-restart]"),"Older dataset runner keeps the Back control");
      response="temporary";await click(".qc-return a");await wait(()=>exists('#qc-grading [data-act="retry-read"]'),"Transient catalogue read offers Retry");
      response="current";await click('#qc-grading [data-act="retry-read"]');
      await wait(()=>js("!document.querySelector('#qc-grading [data-read-error]') && !!document.querySelector('[data-run-grader-design]')"),"Dataset grader read recovers on the same draft");
      assert.equal(calls.length,count,"Grader recovery never dispatches inference");
    }finally{read.mock.restore();}
  }
  async function verifyPendingGraderDesign(form:string, scope:string) {
    const panel='[data-gd-scope="'+scope+'"] ';
    await openControlStage(form+" [data-run-choose-graders]");
    const launch=q(form+" .go-button");
    for(const control of ["[data-run-choose-graders]","[data-selected-graders]","#qc-grading .gc-auto","[data-gd-scope] > summary"]){
      await wait(()=>js("document.querySelector("+q(form+" "+control)+")?.checkVisibility()"),"Grader setup is visible without opening another panel: "+control);
    }
    const order=await js("Array.from(document.querySelector("+q(form+" #qc-grading")+").querySelectorAll('.gc-auto,[data-inline-choices],[data-selected-graders],[data-run-grader-design]')).map(el=>el.matches('.gc-auto')?'automatic':el.matches('[data-inline-choices]')?'choices':el.matches('[data-selected-graders]')?'selected':'design')");
    assert.deepEqual(order,["automatic","design","choices","selected"]);
    assert.ok(await exists(form+" .gc-auto + [data-run-grader-design] > [data-gd-scope]"),"Design your grader is immediately below the automatic checks");
    assert.ok(Number(await js("document.querySelectorAll('[data-recommended-graders] button').length"))<=3);
    await reveal(panel+"[data-gd-action=design]");
    if (scope.startsWith("dataset:")) {
      await fill(panel+"[data-gd-brief=objective]","Assess the lot disposition and its evidence.");
      await fill(panel+"[data-gd-brief=metrics]","Disposition reasoning");
    }
    assert.equal(await js("document.querySelector("+launch+").disabled"),false);
    const callsBefore=calls.length, count=()=>db.prepare("SELECT count(*) n FROM runs").get()?.n;
    const runsBefore=count();
    let release=()=>{};
    graderDesignGate=new Promise<void>(resolve=>{release=resolve;});
    try {
      await click(panel+"[data-gd-action=design]");
      await wait(()=>calls.slice(callsBefore).some(c=>c.stage==="grader-plan"),"Grader design dispatched");
      assert.equal(await js("document.querySelector("+launch+").disabled"),true,"A pending grader plan blocks launch");
      const mode=scope.startsWith("dataset:")?"dataset":"quick";
      const originalHash=await text("location.hash");
      await chooseNewRun(mode);
      assert.equal(await text("location.hash"),originalHash);
      assert.ok(await js("document.querySelector('#msg').textContent.includes('Wait for the current setup operation')"));
      assert.equal(await exists("dialog.navigation-decision"),false);
      assert.ok(await exists(form+" "+panel.trim()),"The grader request keeps its original setup");
      await js("document.querySelector("+q(form)+").requestSubmit(); window.dash.list().then(()=>true)");
      assert.equal(count(),runsBefore,"Submitting while the design is pending cannot create a run");
    } finally {release();graderDesignGate=undefined;}
    await wait(()=>exists(panel+".gd-proposals"),"Grader design completed");
    await click(panel+"[data-gd-action=discard]");
    await wait(()=>js("!document.querySelector("+launch+").disabled"),"Launch available after grader design");
  }
  async function verifyWriteLock(form:string,channel:string,submit:string,decision?:"stay"|"leave") {
    let release=()=>{};
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const paused={channel:"dash:"+channel,gate,received:0};pausedSave=paused;
    try {
      await click(submit);
      await wait(()=>paused.received===1,"Save reached "+channel);
      assert.equal(await js("document.querySelector("+q(form)+").matches('[aria-busy=true]') && [...document.querySelector("+q(form)+").querySelectorAll('input,textarea,select,button')].every(el=>el.matches(':disabled'))"),true);
      await js("document.querySelector("+q(form)+").requestSubmit();true");
      assert.equal(paused.received,1,"The same form cannot submit twice while its write is pending");
      if(decision){
        await click('#work a[href="#home"]');
        await wait(()=>exists("dialog[open]"),"An open editor requires a navigation decision");
        release();
        await wait(()=>exists(form+"[data-nav-saved]"),"The first save completed before the navigation decision");
        await js("document.querySelector("+q(form)+").requestSubmit();window.dash.list().then(()=>true)");
        assert.equal(paused.received,1,"A durably saved form is consumed even while awaiting Stay or Leave");
        await click('dialog[open] button[value="'+decision+'"]');
      }
    }finally{pausedSave=null;release();}
  }
  async function checkRosterColors() {
    const original = await text("document.documentElement.dataset.appearance");
    for (const theme of ["light", "dark"]) {
      await click('#appearance input[value="' + theme + '"] + span');
      const palette = await js(`(() => {
        const picker = document.querySelector(".model-picker");
        const selected = picker.querySelector('[data-model][aria-pressed="true"]');
        const other = picker.querySelector('[data-model][aria-pressed="false"]');
        const style = element => getComputedStyle(element);
        return {
          action: style(document.querySelector(".header-actions .button")).backgroundColor,
          selected: style(selected).backgroundColor,
          other: style(other).backgroundColor,
          metadata: style(other.querySelector("small")).color,
          disabled: other.disabled,
          addVisible: style(other.querySelector("i")).visibility === "visible",
          removable: !selected.disabled && selected.querySelector("i").textContent === "✓",
        };
      })()`);
      const colors = z.object({action:z.string(), selected:z.string(), other:z.string(), metadata:z.string(),
        disabled:z.boolean(), addVisible:z.boolean(), removable:z.boolean()}).parse(palette);
      assert.equal(colors.action, "rgb(255, 207, 0)");
      assert.notEqual(colors.selected, colors.action);
      assert.notEqual(colors.other, colors.action);
      assert.notEqual(colors.selected, colors.other);
      assert.notEqual(colors.metadata, colors.other);
      assert.equal(colors.addVisible, !colors.disabled);
      assert.ok(colors.removable);
    }
    await click('#appearance input[value="' + original + '"] + span');
  }
  async function assertStageContrast(selector:string,theme:string) {
    const ratios=z.array(z.number()).parse(await js(`(()=>{
      const elements=Array.from(document.querySelectorAll(${q(selector)})).filter(el=>el.checkVisibility());
      const canvas=document.createElement("canvas");canvas.width=canvas.height=1;
      const ctx=canvas.getContext("2d",{willReadFrequently:true});
      const paint=color=>{ctx.fillStyle=color;ctx.fillRect(0,0,1,1);};
      const luminance=()=>{
        const channels=Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3)
          .map(byte=>byte/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
        return .2126*channels[0]+.7152*channels[1]+.0722*channels[2];
      };
      return elements.map(el=>{
        paint("white");
        const ancestors=[];for(let parent=el;parent;parent=parent.parentElement)ancestors.push(parent);
        for(const parent of ancestors.reverse())paint(getComputedStyle(parent).backgroundColor);
        const bg=luminance();paint(getComputedStyle(el).color);const fg=luminance();
        return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
      });
    })()`));
    assert.ok(ratios.length && ratios.every(value=>value>=4.5),theme+" "+selector+" contrast "+JSON.stringify(ratios));
  }
  async function fill(selector:string, text:string) {
    await wait(() => exists(selector), "Missing input " + selector);
    await openControlStage(selector);
    await js("(() => { const field = document.querySelector(" + q(selector) + "); field.value = " + q(text) + "; field.dispatchEvent(new Event('input',{bubbles:true})); field.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
  }
  const route = async(name:string)=>{
    await js("location.hash=" + q(name));
    // General workflow tests preserve a setup when deliberately switching tasks. Explicit navigation tests drive each choice below.
    await js("new Promise(resolve=>setTimeout(resolve,0)).then(()=>{document.querySelector('.navigation-decision button[value=save]')?.click()})");
  };
  const chooseSaved=()=>useSavedDataset(js,expression=>wait(()=>js(expression),"Choose the saved dataset for this workflow"));
  const value=(selector:string)=>text("document.querySelector("+q(selector)+").value");
  const businessField=(field:"metric"|"criterion",index:number)=>'[data-business-field="'+field+'"][data-business-index="'+index+'"]';
  async function generateCriteria(){
    await click("#wf-generate-criteria");
    await wait(()=>exists("#wf-business-checks "+businessField("criterion",0)),"Domain expert prepared editable checks from the original objective");
  }
  async function inspectReachedSteps(mode:"quick"|"dataset",stage:"review"|"setup"){
    const semanticDraft=()=>js("JSON.stringify(captureRunDraft("+q(mode)+"),(key,value)=>key==='runStage'?undefined:value)");
    const before=await semanticDraft();
    const callCount=calls.length;
    assert.equal(await js("document.querySelectorAll('[data-guided-run] nav').length"),1,"Only the four evaluation stages form a navigation rail");
    const input='.run-stages [data-stage-target="input"]';
    const candidate='.run-stages [data-stage-target="candidates"]';
    assert.match(await text("document.querySelector("+q(input)+").textContent"),/Define outcome/);
    if(stage==="setup")await click(input);else await click('[data-wf-step="0"]');
    if(stage==="review" && mode==="quick"){
      await wait(()=>exists("#wf-objective"),"The supplied objective reopens for editing");
      assert.ok((await value("#wf-objective")).length);
    }else if(stage==="review"){
      await wait(()=>exists(".wf-past-step .wf-objective"),"Reopen the supplied outcome");
    }else{
      await wait(()=>js("document.querySelector('[data-stage-surface=input]')?.checkVisibility()"),"Show the approved outcome");
    }
    if(stage==="review")assert.equal(await js("document.querySelector("+q(candidate)+").disabled"),true);
    await click('[data-wf-step="1"]');
    if(stage==="setup"){
      await wait(()=>exists(".wf-past-step pre"),"Inspect the approved prompt");
      await click(candidate);await wait(()=>exists("#setup"),"Return to the original lineup");
    }else await wait(()=>exists("#wf-approval-form"),"Return to the prepared prompt");
    assert.equal(await semanticDraft(),before);
    assert.equal(calls.length,callCount,"Step navigation never calls a model");
  }
  async function chooseNewRun(mode:"quick"|"dataset"){
    await click("#new-run-trigger");
    assert.ok(await js("document.querySelector('#new-run-choices').matches(':popover-open')"));
    await click('[data-new-run="'+mode+'"]');
  }
  async function checkWorkbenchDrafts(){
    await route("compare");await fill("#wf-objective","Grade the receiving inspection handoff.");
    const [width,height]=win.getContentSize();
    win.setMinimumSize(320,480);win.setContentSize(390,800);
    await wait(()=>js("matchMedia('(max-width:720px)').matches"),"Compact workspace");
    await click("#nav-toggle");
    await wait(()=>js("document.querySelector('#workspace-sidebar').matches(':popover-open')"),"Named navigation opens");
    await js("document.querySelector('#work a[href=\"#drafts\"]').focus()");
    await click('#work a[href="#drafts"]');
    await click('dialog button[value=stay]');
    assert.equal(await text("document.querySelector('#wf-objective').value"),"Grade the receiving inspection handoff.");
    assert.ok(await js("['wf-objective','nav-toggle'].includes(document.activeElement.id) && document.activeElement.checkVisibility()"),"Stay restores the draft field or the visible navigation trigger");
    win.setContentSize(width,height);
    await wait(()=>js("!document.querySelector('#workspace-sidebar').hasAttribute('popover')"),"Restore desktop navigation");
    await click('#work a[href="#drafts"]');
    failWorkbenchSave=true;
    await click('dialog button[value=save]');await wait(()=>js("document.querySelector('dialog.navigation-decision[open] [role=alert]')?.textContent.includes('Synthetic draft save')"),"A failed save keeps the original form");
    assert.equal(await text("location.hash"),"#compare");assert.equal(await text("document.querySelector('#wf-objective').value"),"Grade the receiving inspection handoff.");
    failWorkbenchSave=false;await click('dialog button[value=save]');
    await wait(()=>exists("[data-open-run-draft]"),"Saved Quick setup appears in Workbench Drafts");
    const key=await text("document.querySelector('[data-open-run-draft]').dataset.openRunDraft");
    await click("[data-open-run-draft]");await wait(()=>exists("#wf-objective"),"Quick draft reopened");
    await click("#wf-objective");
    await click('#work a[href="#drafts"]');await wait(()=>exists("[data-open-run-draft]"),"An unchanged reopened Quick setup leaves without a warning");
    await click('[data-open-run-draft="'+key+'"]');await wait(()=>exists("#wf-objective"),"Reopen before pending save");
    let release=()=>{};
    const paused={channel:"dash:saveWorkbenchDraft",received:0,gate:new Promise<void>(resolve=>{release=resolve;})};pausedSave=paused;
    try{
      await click("[data-save-run-draft]");await wait(()=>paused.received===1,"Explicit save pending");
      await fill("#wf-objective","Discard these changes.");release();
      await wait(()=>js("!document.querySelector('[data-save-run-draft]').disabled"),"Save reply after a later edit");
      assert.equal(await text("document.querySelector('#wf-objective').value"),"Discard these changes.");
    }finally{pausedSave=null;release();}
    await js("history.back()");await click('dialog button[value=stay]');await wait(()=>js("location.hash==='#compare'"),"Browser Back preserves the current draft on Stay");
    await js("history.back()");await click('dialog button[value=leave]');await click('[data-open-run-draft="'+key+'"]');
    await wait(()=>exists("#wf-objective"),"Discard returns the previously saved Quick objective");
    assert.equal(await text("document.querySelector('#wf-objective').value"),"Grade the receiving inspection handoff.");
    await route("new");await chooseSaved();await wait(()=>exists("#dataset-run-form"),"Native dataset setup");
    await fill('#dataset-run-form [name=outputCap]',"245");
    await click("[data-weight-toggle]");await wait(()=>exists("[data-points]"),"Weight the native dataset scenario");
    await click('#work a[href="#drafts"]');await click('dialog button[value=save]');
    await wait(()=>js("document.querySelectorAll('[data-open-run-draft]').length===2"),"Distinct dataset draft");
    const datasetKey=await text("Array.from(document.querySelectorAll('[data-open-run-draft]')).find(b=>b.dataset.openRunDraft!=="+q(key)+").dataset.openRunDraft");
    await js(`(()=>{
      for(const key of Object.keys(localStorage))if(key.startsWith("dash.weights.1."))localStorage.removeItem(key);
      const original=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){if(key.startsWith("dash.weights.1."))throw Error("Synthetic storage full");return original.call(this,key,value);};
    })()`);
    await click('[data-open-run-draft="'+datasetKey+'"]');
    await wait(()=>exists("#dataset-run-form [data-points]"),"Saved weights restored despite unavailable browser storage");
    assert.equal(await js("launchWeights('dataset').scorecard.some(r=>r.key==='@scenario' && r.weight===100)"),true);
    await click("[data-gate]");await click('#work a[href="#drafts"]');await click('dialog button[value=leave]');
    await click('[data-open-run-draft="'+datasetKey+'"]');await wait(()=>exists("#dataset-run-form [data-gate]"),"Discarding a mandatory-only edit restores the saved gate");
    assert.equal(await js("document.querySelector('[data-gate]').checked"),false);
    await click('#dataset-run-form [name=outputCap]');
    await click('#work a[href="#drafts"]');await wait(()=>exists("[data-open-run-draft]"),"An unchanged reopened Dataset setup leaves without a warning");
    await click('[data-open-run-draft="'+datasetKey+'"]');await wait(()=>exists("#dataset-run-form"),"Pinned snapshot reopened");
    const reload=once(win.webContents,"did-finish-load");win.webContents.reload();await reload;
    await wait(()=>js("document.querySelector('#dataset-run-form [name=outputCap]')?.value==='245'"),"Reload restores saved dataset budget");
    const snapshot=await text("dataset().id");await openDatasetGraderCatalogue(snapshot);
    assert.equal(await exists("dialog[open]"),false);await click(".qc-return a");
    await wait(()=>exists("#dataset-run-form"),"Return to same saved dataset setup");
    assert.equal(await text("dataset().id"),snapshot);
    const imported=path.join(profile,"draft-references.jsonl");
    writeFileSync(imported,JSON.stringify({case_id:"review",dataset_version:"1",split:"development",prompt:"Who reviews this handoff?",reference:"Receiving lead."})+"\n");
    const file=mock.method(dialog,"showOpenDialog",async()=>({canceled:false,filePaths:[imported]}));
    let referenceId:string;
    try{referenceId=await text("window.dash.import('reference').then(d=>window.dash.commitImport(d.token,"+q({industry:"Manufacturing",family:"Draft judges",category:"Receiving",tags:[],source:"Synthetic",changeNote:"",parentId:null})+"))");}
    finally{file.mock.restore();}
    await route("home");await wait(()=>exists(".overview-work"),"New snapshot registered");await route("new");await chooseSaved();await fill("#pack","reference");await fill("#ds",referenceId);
    await wait(()=>exists("[name=caseJudgeId]"),"Default G-Eval judge available");
    const defaultJudge=await text("datasetCaseJudge(workflows.dataset)");assert.ok(defaultJudge);
    await click("[data-save-run-draft]");await wait(()=>js("!document.querySelector('[data-save-run-draft]').disabled"),"Case judge saved");
    const judgeDraft=z.string().parse(db.prepare("SELECT id FROM workbench_drafts WHERE json_extract(body,'$.datasetId')=?").get(referenceId)?.id);
    await route("drafts");await wait(()=>exists('[data-open-run-draft="'+judgeDraft+'"]'),"Saved reference case setup");
    await click('[data-open-run-draft="'+judgeDraft+'"]');await wait(()=>exists("[name=caseJudgeId]"),"Reference setup reopened");
    const pinnedAfterRosterChange=await js(`(()=>{
      const before=state.servers;
      try{
        state.servers=before.map(s=>({...s,models:s.models.filter(m=>m.id!==`+q(defaultJudge)+`)}));
        return [datasetCaseJudge(workflows.dataset),referenceScoringIssue()];
      }finally{state.servers=before;}
    })()`);
    assert.equal(await text("workflows.dataset.caseJudgeId"),defaultJudge);
    assert.deepEqual(pinnedAfterRosterChange,[defaultJudge,"Choose an independent local judge, or use an applicable saved grader."]);
    await route("drafts");await wait(()=>exists('[data-open-run-draft="'+key+'"]'),"Workbench saved drafts retained");
    await click('[data-open-run-draft="'+key+'"]');await wait(()=>exists("#wf-objective"),"Quick setup resumed from Drafts");
    assert.equal(await text("document.querySelector('#wf-objective').value"),"Grade the receiving inspection handoff.");
    await click("#wf-structured");await click("#wf-design");
    await fill("#wf-json-schema",JSON.stringify({type:"object",properties:{disposition:{type:"string"}},required:["disposition"],additionalProperties:false}));
    await inspectReachedSteps("quick","review");
    await generateCriteria();await click("#wf-approve");await wait(()=>exists("#quick-models"),"Approved structured inspection fixture");
    await click("[data-run-choose-graders]");await click(catalogVersion(inspectionRuleId)+" [data-quick-attach]");
    await click(catalogVersion(inspectionRuleId)+" [data-quick-confirm]");
    await wait(()=>exists("#qc-inspection-key"),"Confirmed inspection grader opens its guided key");
    const privateIntroduction="Synthetic private wording for the inspection judge.";
    const introChoice='[data-qc-measure="0"] [data-qc-field=choice]';
    await reveal(introChoice);await fill(introChoice,"rubric");
    const introInput='[data-qc-measure="0"] [data-qc-field=taskIntroduction]';
    await reveal(introInput);await fill(introInput,privateIntroduction);
    const scale='[data-qc-measure="0"] [data-qc-field=scale]',pointEditor='[data-qc-measure="0"] [data-qc-field=checkpointText]';
    const privatePoint="Names the synthetic receipt for the audit.";
    await fill(scale,"checkpoints");await fill(pointEditor,privatePoint+"\nNames the source.");
    const privateSample="synthetic-private-sample-74";
    await fill("[data-case-key=quick] [data-key-part=disposition]","review");
    await fill("[data-case-key=quick] [data-key-part=sample]",privateSample);
    await inspectReachedSteps("quick","setup");
    assert.ok((await text("document.querySelector('#qc-inspection-key').value")).includes(privateSample));
    await click('#work a[href="#drafts"]');await click('dialog button[value=save]');
    await wait(()=>exists('[data-open-run-draft="'+key+'"]'),"Saved quick setup with confirmed inspection grader");
    const stored=db.prepare("SELECT body,prepared FROM workbench_drafts WHERE id=?").get(key);
    assert.ok(!JSON.stringify(stored).includes(privateSample));
    assert.ok(!JSON.stringify(stored).includes(privateIntroduction));assert.ok(!JSON.stringify(stored).includes(privatePoint));
    assert.ok(z.object({measures:z.array(z.object({customIntroduction:z.boolean().optional()}))}).parse(JSON.parse(z.string().parse(stored?.body))).measures[0].customIntroduction);
    await click('[data-open-run-draft="'+key+'"]');await wait(()=>exists("#qc-inspection-key"),"Pinned inspection grader reopened");
    assert.equal(await text("document.querySelector('#qc-inspection-key').value"),"");
    assert.ok(await js("document.querySelector('[data-draft-key]').checkVisibility()"));
    await wait(()=>exists("[data-restore-quick-introduction]"),"Reopened draft offers explicit recovery for its custom judge task");
    assert.equal(await text("document.querySelector("+q(introInput)+").value"),"");
    assert.equal(await text("document.querySelector("+q(scale)+").value"),"checkpoints");
    assert.equal(await text("document.querySelector("+q(pointEditor)+").value"),"");
    assert.ok(await js("document.querySelector('#setup .go-button').disabled"));
    await inspectReachedSteps("quick","setup");
    await chooseNewRun("quick");await wait(()=>exists("#wf-objective"),"Same-mode New run starts a fresh Quick setup");
    assert.equal(await text("document.querySelector('#wf-objective').value"),"");
    await fill("#wf-objective","A separate synthetic draft.");
    await chooseNewRun("dataset");await click('dialog button[value=stay]');
    assert.equal(await text("document.querySelector('#wf-objective').value"),"A separate synthetic draft.");
    await chooseNewRun("dataset");await click('dialog button[value=save]');await chooseSaved();
    await wait(()=>exists("#dataset-run-form"),"New Dataset run opens the dataset's instructions");
    await fill("#dataset-run-form [name=outputCap]","72");
    await chooseNewRun("dataset");await click('dialog button[value=leave]');await chooseSaved();
    await wait(()=>js("document.querySelector('#dataset-run-form [name=outputCap]')?.value===''"),"A fresh Dataset run clears the old budget");
    assert.equal(await text("location.hash"),"#new");
    await route("drafts");await click('[data-open-run-draft="'+key+'"]');
    await wait(()=>exists("#qc-inspection-key"),"The original named Quick setup is independently resumable");
    await verifyDiscardedSetups({chooseSaved,click,fill,wait,js,exists,text,holdReply,reload:async()=>{
      const finished=once(win.webContents,"did-finish-load");win.webContents.reload();await finished;
    }},key);
  }
  const records = () => db.prepare("SELECT spec FROM outcome_prompts ORDER BY rowid").all().map(row => decodeApprovedPrompt(JSON.parse(z.string().parse(row.spec))));
  async function completedRun(count:number) {
    await wait(() => db.prepare("SELECT count(*) n FROM runs WHERE status='completed'").get()?.n === count, "Expected " + count + " completed runs");
    return decodeManifest(db.prepare("SELECT manifest FROM runs ORDER BY rowid DESC LIMIT 1").get()?.manifest);
  }

  async function verifyRequestedItems(){
    const task="Write a receiving handoff.\nRequired deliverables:\n- the shift handoff\n- the responsible reviewer";
    const alias="fixture/d1-local";
    let decisions=0;
    const server=createServer(async(req,res)=>{
      res.setHeader("content-type","application/json");
      if(req.url==="/v1/models"){res.end(JSON.stringify({data:[{id:alias,output_modalities:["decisions"]}]}));return;}
      if(req.url==="/v1/systemone"){
        let body="";for await(const part of req)body+=part;
        const request=decisionQuestion.parse(JSON.parse(body));
        assert.equal(request.model,alias);decisions++;res.end(JSON.stringify(decisionAnswer(alias,.95)));return;
      }
      res.writeHead(404);res.end();
    });
    server.listen(0,"127.0.0.1");await once(server,"listening");
    const address=server.address();assert.ok(address && typeof address!=="string");
    decisionOrigin="http://127.0.0.1:"+address.port;
    try{
      await route("compare");await fill("#wf-objective","Write an incoming inspection handoff for the receiving lead.");
      await click("#wf-design");await fill("#wf-prompt",task);await generateCriteria();await click("#wf-approve");
      await wait(()=>exists("#setup"),"Approved Quick compare");
      assert.equal(await js("document.querySelector('[data-selected-graders]').querySelector('li')===null"),true);
      const judgeId="ollama/"+models.ollama;
      const pinned=await text("window.dash.saveGrader("+q({intent:"create",name:"Independent handoff rubric",type:"opik",industry:"Manufacturing",category:"Receiving",
        criteria:"Check that the handoff names the next inspection step.",threshold:1,judgeId})+")");
      await click("[data-run-requested-items]");await wait(()=>exists("#requested-items-setup"),"Native setup in the Quick grader library");
      const form="#requested-items-setup";
      await fill(form+" [data-native=protocol]","systemone");await fill(form+" [data-native=endpoint]",decisionOrigin);
      await click(form+" [data-native-discover]");
      await wait(()=>js("document.querySelector('#requested-items-setup [data-native=selected]').value==="+q(alias)),"Advertised native D1");
      assert.equal(decisions,0);
      await click(form+" [type=submit]");
      await wait(()=>exists("[data-quick-confirm]"),"Review the saved local grader for this prompt");
      const saved=z.string().parse(db.prepare("SELECT id FROM graders WHERE json_extract(spec,'$.presetId')=?").get("dash/semantic-completeness/v1")?.id);
      assert.equal(decisions,0);
      await click(catalogVersion(saved)+" [data-quick-confirm]");
      await wait(()=>exists(selectedGrader(saved)),"Explicit requested-items attachment returned to the same Quick setup");
      await click("[data-run-choose-graders]");await click(catalogVersion(pinned)+" [data-quick-attach]");await click(catalogVersion(pinned)+" [data-quick-confirm]");
      await wait(()=>exists(selectedGrader(pinned)),"Manually pinned chat grader returned to the same Quick setup");
      for(const id of [judgeId,"lmstudio/"+models.lmstudio])await click('[data-model="'+id+'"]');
      assert.ok(await js("document.querySelector('[data-picker-submit=quick]').disabled"));
      assert.match(await text("document.querySelector('#qc-grade-status').textContent"),/starting line|independent judge/);
      assert.equal(decisions,0,"Self-grading blocks launch before any model assessment");
      await click(selectedGrader(pinned));await wait(async()=>!await exists(selectedGrader(pinned)),"Conflicting explicit grader removed");
      await fill("[data-sampling=temperature]","0.45");
      await submitGoTwice("quick",async()=>{
        await completedRun(1);
        // Advance the browser history first, then deliver hashchange separately to control IPC ordering.
        await js(`(()=>{
          const oldURL=location.href;
          history.pushState(null,"","#drafts");
          const pending=new HashChangeEvent("hashchange",{oldURL,newURL:location.href});
          window.addEventListener("release-test-hash",()=>window.dispatchEvent(pending),{once:true});
        })()`);
        assert.equal(await exists("dialog.navigation-decision"),false);
      });
      await wait(()=>js("workflows.quick.busy!==\"start\""),"Quick launch acknowledged before the native guard receives the destination");
      assert.equal(await text("location.hash"),"#drafts");
      await js('window.dispatchEvent(new Event("release-test-hash"))');
      await wait(()=>exists("dialog.navigation-decision[open]"),"Native guard can still ask to save the Quick setup");
      await click('dialog button[value="save"]');
      await wait(()=>exists("[data-open-run-draft]"),"Quick setup saved before opening Drafts");
      const nextQuick=db.prepare("SELECT json_extract(body,'$.approvedId') AS approved, json_extract(body,'$.lineageParentId') AS parent, json_extract(body,'$.graderIds[0]') AS grader FROM workbench_drafts WHERE mode='quick'").get();
      assert.equal(nextQuick?.approved,records().at(-1)?.id);
      assert.equal(nextQuick?.parent,(await completedRun(1)).id);
      assert.equal(nextQuick?.grader,saved);
      assert.equal(decisions,4,"Two requested items for each of the two answers");

      const imported=path.join(profile,"deliverables.jsonl");
      writeFileSync(imported,JSON.stringify({case_id:"handoff",dataset_version:"1",split:"development",prompt:task,reference:"The inspection handoff identifies the receiving lead."})+"\n");
      const file=mock.method(dialog,"showOpenDialog",async()=>({canceled:false,filePaths:[imported]}));
      let datasetId:string;
      try{datasetId=await text("window.dash.import('reference').then(d=>window.dash.commitImport(d.token,"+
        q({industry:"Manufacturing",family:"Requested item QA",category:"Receiving",tags:[],source:"Synthetic UI fixture",changeNote:"",parentId:null})+"))");}
      finally{file.mock.restore();}
      await route("new");await chooseSaved();await fill("#pack","reference");await fill("#ds",datasetId);
      await fill("[name=caseJudgeId]",judgeId);await click('[data-model="'+judgeId+'"]');
      assert.ok(await js("document.querySelector('[data-picker-submit=dataset]').disabled"));
      assert.match(await text("document.querySelector('#dataset-scoring-issue').textContent"),/independent judge/);
      assert.ok(await js("document.querySelector('[name=caseJudgeId] option:checked').disabled"),"Explicit conflicting case judge remains visible");
      await fill("[name=datasetScorer]","selected-graders");
      await click("[data-run-requested-items]");await wait(()=>exists(catalogVersion(saved)+" [data-quick-attach]"),"Same saved version in Dataset run");
      await click(catalogVersion(saved)+" [data-quick-attach]");await click(catalogVersion(saved)+" [data-quick-confirm]");
      await wait(()=>exists(selectedGrader(saved)),"Dataset setup restored with native version attached");
      await fill('#dataset-run-form [name=outputCap]',"240");
      await submitGoTwice("dataset",async()=>{
        await completedRun(2);
        // Native navigation can start before the renderer receives the persisted run ID.
        await js("location.hash='graders'");
        await wait(()=>exists("dialog.navigation-decision[open]"),"Leaving dataset setup while its launch acknowledgement is held");
      });
      await wait(()=>js("workflows.dataset.busy!==\"start\""),"Launch acknowledgement delivered during navigation");
      assert.equal(await text("location.hash"),"#graders","A late run acknowledgement respects the operator's destination");
      await click('dialog button[value="save"]');
      assert.equal(decisions,6,"One candidate and two requested items in the dataset run");
      await wait(()=>exists('[data-grade-version="'+saved+'"]'),"Same version in the standalone library");
      assert.ok(await exists("[data-requested-items-preset]"));
      const nextDataset=db.prepare("SELECT id, json_extract(body,'$.datasetId') AS snapshot, json_extract(body,'$.lineageParentId') AS parent, json_extract(body,'$.outputCap') AS cap FROM workbench_drafts WHERE mode='dataset'").get();
      assert.equal(nextDataset?.snapshot,datasetId);
      assert.equal(nextDataset?.parent,(await completedRun(2)).id);
      assert.equal(nextDataset?.cap,"240");
      await route("drafts");await click('[data-open-run-draft="'+nextDataset?.id+'"]');
      await fill('#dataset-run-form [name=outputCap]',"245");
      await submitGoTwice("dataset",async()=>{
        await completedRun(3);
        await click('#work a[href="#drafts"]');await wait(()=>exists("dialog[open]"),"A departure choice for the resumed setup");
        await click('dialog button[value="stay"]');assert.equal(await exists('dialog[open]'),false);
      });
      await wait(()=>js("workflows.dataset.busy!==\"start\""),"The resumed Dataset run was acknowledged after Stay");
      await wait(()=>js("document.querySelector('#msg').textContent.includes('Run history')"),"Stay keeps the setup and points to the accepted run");
      assert.equal(await text("location.hash"),"#new");
      assert.equal(await value('#dataset-run-form [name=outputCap]'),"245");
      const third=(await completedRun(3)).id;
      await click("[data-save-run-draft]");
      await wait(()=>db.prepare("SELECT json_extract(body,'$.outputCap') AS cap FROM workbench_drafts WHERE id=?").get(nextDataset?.id ?? "")?.cap==="245","Save after Stay updates the same durable draft");
      assert.equal(db.prepare("SELECT count(*) AS n FROM workbench_drafts WHERE mode='dataset'").get()?.n,1);
      await submitGoTwice("dataset");
      const fourth=await completedRun(4);
      assert.equal(fourth.parentId,third,"The next launch consumes a fresh request ID and follows the accepted run");
      await wait(()=>js("location.hash==="+q("#run/"+fourth.id)+" && !!document.querySelector('.er-report')"),"An uninterrupted subsequent launch opens its own report");
    }finally{const closed=once(server,"close");server.close();await closed;decisionOrigin="";}
  }
  async function verifyObjectiveEntry(){
    await route("compare");await wait(()=>exists("#wf-objective"),"Quick task objective");
    const before=calls.length;
    await fill("#wf-objective",roboticsObjective);
    assert.equal(await value("#wf-objective"),roboticsObjective);
    assert.equal(await exists("#wf-prompt,[data-business-field=criterion]"),false);
    assert.equal(calls.length,before,"Entering the operator’s task cannot dispatch a model");
  }
  async function verifyFirstScreenSimulation(){
    const kinds=["ambiguity","noise","false-premise"];
    const modelCalls=(start:number,stage:Stage)=>calls.slice(start).filter(x=>x.stage===stage);
    const roleCount=()=>db.prepare("SELECT count(*) AS n FROM runs").get()?.n;
    const initialRuns=roleCount();
    let baselineChecks:unknown;
    await chooseNewRun("quick");
    if(await exists("dialog.navigation-decision"))await click("dialog button[value=leave]");
    const thin="Test our robot",initialPrompts=records().length;
    async function leaveGenerated(){
      await click('#work a[href="#home"]');await click('dialog button[value=leave]');
      await wait(()=>exists(".overview-work"),"Leave the unapproved prompt for the next case");
    }
    function assertPlanningOnly(start:number){
      assert.equal(roleCount(),initialRuns);assert.equal(records().length,initialPrompts);
      assert.ok(calls.slice(start).every(row=>["route","scene-plan","implementer","noise-review"].includes(row.stage)),
        "Generation only uses prompt-planning roles and creates no score");
    }
    async function oneClickReview(keyboard=false){
      const before=promptGenerationInputs.length;
      if(keyboard){
        const input=win.webContents.debugger;input.attach();
        try{
          await js("document.querySelector('#wf-design').focus()");
          for(const type of ["keyDown","keyUp"])await input.sendCommand("Input.dispatchKeyEvent",{type,key:"Enter",code:"Enter",windowsVirtualKeyCode:13,...(type==="keyDown" && {text:"\r"})});
        }finally{input.detach();}
      }else await click("#wf-design");
      await wait(()=>exists("#wf-prompt"),"One Generate action opens the editable request");
      assert.equal(promptGenerationInputs.length,before+1,"The renderer submits one generate request");
      assert.equal(await exists("#wf-clarification-reply,#wf-use-reply,#wf-use-available"),false);
      assert.equal(await exists("#wf-business-checks"),false);
    }
    const startThin=calls.length;
    await fill("#wf-objective",thin);
    rejectPromptGeneration=true;
    try{
      await click("#wf-design");await wait(()=>exists("[role=alert]"),"A real planning transport error offers recovery");
      assert.ok(calls.length>startThin,"The backend attempted normal local inference before reporting the provider failure");
      assert.equal(await value("#wf-objective"),thin);assert.equal(await exists("#wf-prompt,#wf-clarification-reply"),false);
    }finally{rejectPromptGeneration=false;}
    oldPlanningQuestion=true;
    try{
      await click("#wf-design");
      await wait(()=>js("/restart|reopen|quit/i.test(document.querySelector('[role=alert]')?.textContent)"),"An older desktop response offers restart recovery");
      assert.equal(await value("#wf-objective"),thin);assert.equal(await exists("#wf-clarification-reply"),false);
    }finally{oldPlanningQuestion=false;}
    await oneClickReview(true);
    await wait(()=>js("document.activeElement.id==='wf-prompt' && !!document.activeElement.labels?.length"),"Keyboard activation moves focus to the editable candidate request");
    assert.match(await value("#wf-prompt"),/robot/i);
    await click('button[data-wf-step="0"]');await wait(()=>exists("#wf-objective"),"Return to the supplied objective");
    assert.equal(await value("#wf-objective"),thin);
    await click('button[data-wf-step="1"]');await wait(()=>exists("#wf-prompt"),"Return to the same editable draft");
    assertPlanningOnly(startThin);await leaveGenerated();

    await chooseNewRun("quick");await fill("#wf-objective","Help");await click("#wf-structured");
    await click('[data-difficulty="ambiguity"]');await click('[data-difficulty="noise"]');
    const emptyStart=calls.length;await oneClickReview();
    assert.equal(await value("#wf-prompt"),"Help");
    const baseSchema=z.object({properties:z.record(z.string(),z.unknown()),required:z.array(z.string())}).parse(JSON.parse(await value("#wf-json-schema")));
    assert.deepEqual(Object.keys(baseSchema.properties),["response"]);assert.deepEqual(baseSchema.required,["response"]);
    assert.deepEqual(JSON.parse(await value("#wf-json-bindings")),{});
    assert.equal(calls.length,emptyStart,"No local model or remote provider is invoked to preserve the supplied wording and expose a generic JSON response");
    const omissions=await text("document.querySelector('#wf-omitted-difficulties').textContent");
    assert.match(omissions,/ambiguity/i);assert.match(omissions,/noise/i);
    assert.equal(await exists("[data-highlight-kind],#wf-another-variation"),false);
    assert.equal(await text("workflows.quick.draft.promptRationale.kind"),"retained");
    assert.equal(await js("!!workflows.quick.draft.simulation?.questionSource"),false,"The original wording is never attributed to a model");
    assertPlanningOnly(emptyStart);await leaveGenerated();

    // Seed the last shipped draft format, as it would be restored after updating the app.
    await chooseNewRun("quick");await fill("#wf-objective",thin);
    const privateNote="PRIVATE_UNSUBMITTED_WORKSHEET";
    const oldDraftId=await text("(()=>{const body=captureRunDraft('quick'),id=crypto.randomUUID();return window.dash.saveWorkbenchDraft({id,revision:0,"+
      "body:{...body,clarification:{kind:'needs-detail',missing:'public-record',question:'Which record?',reply:"+q(privateNote)+
      ",answers:[{missing:'decision',answer:"+q(roboticsObjective)+"}]}}}).then(row=>row.id)})()");
    await click('#work a[href="#drafts"]');await click('dialog button[value=leave]');
    await click('[data-open-run-draft="'+oldDraftId+'"]');await wait(()=>exists("#wf-objective"),"Resume a previous-version unfinished prompt");
    assert.ok((await value("#wf-objective")).includes(roboticsObjective));
    assert.ok(!(await value("#wf-objective")).includes(privateNote));assert.equal(await exists("#wf-clarification-reply"),false);
    assert.equal(await js("document.querySelector('#wf-previous-reply')?.open"),false);
    await click("#wf-previous-reply summary");
    assert.equal(await text("document.querySelector('#wf-previous-reply .wf-local-note').textContent"),privateNote);
    await click("#wf-previous-reply summary");
    await click('[data-difficulty="noise"]');
    const startKnown=calls.length,requestIndex=promptGenerationInputs.length;await oneClickReview();
    const firstVariant=await value("#wf-prompt");
    assert.ok(firstVariant.endsWith("\n\n"+roboticsPublicRecord));assert.ok(!firstVariant.includes(privateNote));
    assert.ok(!JSON.stringify(promptGenerationInputs.slice(requestIndex)).includes(privateNote));
    assert.ok(!JSON.stringify(calls.slice(startKnown)).includes(privateNote));
    const plannedCase=z.object({publicCase:z.object({objective:z.string(),record:z.string()})}).parse(modelCalls(startKnown,"scene-plan")[0].brief).publicCase;
    assert.ok(plannedCase.objective.includes("Decide whether the Nacre wrist"));
    assert.ok(plannedCase.objective.includes(thin));assert.equal(plannedCase.record,roboticsPublicRecord);
    const firstSteps=calls.slice(startKnown).map(call=>call.stage);
    assert.deepEqual(firstSteps.filter(stage=>stage!=="route"),["scene-plan","implementer","implementer","noise-review"]);
    const firstId=await text("workflows.quick.draft.draftId"),again=calls.length;
    await click("#wf-another-variation");
    await wait(()=>js("workflows.quick.draft?.draftId!=="+q(firstId)+" && !workflows.quick.busy && document.querySelector('#wf-prompt')?.value===workflows.quick.draft.prompt"),"Generate another variation from the review panel");
    const nextVariant=await value("#wf-prompt");
    assert.notEqual(nextVariant,firstVariant);assert.ok(nextVariant.endsWith("\n\n"+roboticsPublicRecord));
    assert.deepEqual(calls.slice(again).map(c=>c.stage).filter(stage=>stage!=="route"),["implementer","implementer","noise-review"]);
    assertPlanningOnly(startKnown);await leaveGenerated();

    for(const example of [
      {objective:"We are putting together the commissioning packet for a robot cell.",record:"Record: The packet index lists a signed acceptance checklist. The folder inventory lists a wiring drawing."},
      {objective:"We are reconciling a museum loan manifest.",record:"Record: The crate list includes the bronze bird. The packing slip lists the bronze bird and a stone fox."},
    ]){
      await chooseNewRun("quick");
      const objective=example.objective+"\n\n"+example.record,start=calls.length;
      await fill("#wf-objective",objective);await click("#wf-design");
      await wait(()=>exists("#wf-prompt"),"A public workflow description produces a directly editable request");
      assert.ok(await exists("#wf-draft-assumption"));
      assert.equal(await exists("#wf-clarification"),false);
      const draft=await value("#wf-prompt");assert.ok(draft.endsWith(example.record));
      const request=draft.split("\n")[0];
      if(example.objective.includes("museum"))assert.match(request,/museum loan manifest.*crate list|crate list.*museum loan manifest/i);
      else assert.match(request,/commissioning packet.*folder inventory|folder inventory.*commissioning packet/i);
      assert.doesNotMatch(request,/signed acceptance checklist|wiring drawing|bronze bird|stone fox/i);
      assert.deepEqual(calls.slice(start).map(call=>call.stage).filter(stage=>stage!=="route"),["scene-plan"]);
      assert.equal(await text("workflows.quick.draft.simulation.questionSource"),"composed");
      const author=z.object({publicCase:z.object({record:z.string()})}).parse(modelCalls(start,"scene-plan")[0].brief);
      assert.ok(author.publicCase.record.endsWith(example.record));assert.ok(!JSON.stringify(author).includes("PRIVATE"));
      await fill("#wf-prompt",draft.replace(/^[^?]+\?/,"Which details in the record need a second look?"));
      assert.ok(await exists("#wf-generate-criteria:enabled"));
      assert.equal(roleCount(),initialRuns);assert.equal(records().length,initialPrompts);
      await click('#work a[href="#home"]');await click('dialog button[value=leave]');await wait(()=>exists(".overview-work"),"Leave the editable draft");
    }
    await click('#work a[href="#eval-agent"]');await click('[data-agent-launch="quick"]');
    await wait(()=>js("location.hash==='#eval-agent/single' && !!document.querySelector('#wf-objective')"),"Start a single-case evaluation from Agent EvalBench");
    const subject="Decide whether the Nacre wrist at Kestrel station can return to service.";
    await fill("#wf-objective",subject);await click('[data-difficulty="noise"]');await click('[data-difficulty="false-premise"]');
    const agentStart=calls.length;await oneClickReview();
    const agentDraft=await value("#wf-prompt"),applied=await text("document.querySelector('[data-highlight-kind=noise]').textContent");
    assert.ok(applied && agentDraft.includes(applied));assert.equal(await exists("[data-highlight-kind=false-premise]"),false);
    assert.match(await text("document.querySelector('#wf-omitted-difficulties').textContent"),/false premise/i);
    assert.ok(await exists("#wf-another-variation"));
    await click('button[data-wf-step="0"]');await wait(()=>exists("#wf-objective"),"Review the selected agent simulation conditions");
    for(const kind of ["noise","false-premise"])assert.equal(await js("document.querySelector('[data-difficulty="+kind+"]')?.getAttribute('aria-pressed')"),"true");
    await click('button[data-wf-step="1"]');await wait(()=>exists("#wf-prompt"),"Return to the same generated request with an omitted condition");
    assert.equal(await value("#wf-prompt"),agentDraft);
    assert.doesNotMatch(agentDraft,/requires a public|false premise|signed off|technician sign-off/i);
    assert.equal(await text("workflows.quick.draft.objective"),subject);assertPlanningOnly(agentStart);
    await fill("#wf-prompt",agentDraft+" Please note what you still need to verify.");
    await click('#work a[href="#drafts"]');await click('dialog button[value=save]');
    const agentId=z.string().parse(db.prepare("SELECT id FROM workbench_drafts WHERE json_extract(body,'$.candidateScope')='agents' ORDER BY rowid DESC LIMIT 1").get()?.id);
    await click('[data-open-run-draft="'+agentId+'"]');await wait(()=>exists("#wf-prompt"),"Resume the Agent single-case prompt at its editable step");
    assert.ok((await value("#wf-prompt")).endsWith("what you still need to verify."));
    assert.equal(await text("location.hash"),"#eval-agent/single");
    await fill("#wf-prompt",agentDraft+" Keep the remaining uncertainty explicit.");
    await leaveGenerated();

    for(const modifiers of [[],kinds]){
      await chooseNewRun("quick");
      if(await exists("dialog.navigation-decision"))await click("dialog button[value=leave]");
      await fill("#wf-objective",inspectionDecisionObjective);
      const objective=await value("#wf-objective");
      if(!modifiers.length){
        previousPromptReply=true;
        try{
          await click("#wf-design");await wait(()=>js("document.querySelector('[role=alert]')?.textContent.includes('reopen')"),"Older planning receipt offers a full app restart");
          assert.equal(await value("#wf-objective"),objective);assert.equal(await exists("#wf-prompt"),false);
        }finally{previousPromptReply=false;}
      }
      const start=calls.length;
      assert.ok(objective.includes("Active drawing B"));
      assert.equal(await exists("#wf-suggest,#wf-generate-criteria,#wf-approve"),false);
      assert.equal(await js("document.querySelectorAll('[data-difficulty][aria-pressed=true]').length"),0);
      for(const kind of modifiers)await click('[data-difficulty="'+kind+'"]');
      await click("#wf-design");await wait(()=>exists("#wf-prompt"),"Generate opens one editable prompt");
      assert.equal(await js("document.querySelectorAll('textarea#wf-prompt').length"),1);
      assert.equal(await exists("[data-sim-part],#wf-business-checks"),false);
      const edited=await value("#wf-prompt");
      assert.ok(edited.includes("Active drawing B"));
      const writers=modelCalls(start,"implementer");
      assert.equal(writers.length,modifiers.length?3:1);
      assert.equal(modelCalls(start,"scene-plan").length,modifiers.length?1:0);
      const source=objective.slice(objective.indexOf("Synthetic inspection record:"));
      const question=z.object({difficulties:z.array(z.string())}).parse(writers[0].brief);
      assert.deepEqual(question.difficulties,modifiers.filter(kind=>kind==="ambiguity"));
      assert.doesNotMatch(JSON.stringify(writers[0].brief),/memories|neighboringIdentifiers|10\.04/);
      if(modifiers.length){
        const scene=z.object({scene:z.object({subject:z.string(),workContext:z.string()})}).parse(writers[1].brief).scene;
        assert.ok(objective.includes(scene.subject));assert.ok(objective.includes(scene.workContext));
        assert.doesNotMatch(JSON.stringify(writers[1].brief),/memories|10\.04|contains no signed recheck/);
        const evidence=z.object({memories:z.array(z.strictObject({id:z.string(),subject:z.string(),relation:z.string(),object:z.string()}))}).parse(writers[2].brief);
        assert.deepEqual(evidence.memories,[{id:"F1",subject:"The record",relation:"contains",object:"signed recheck"}]);
      }
      assert.ok(edited.endsWith("\n\n"+source));
      assert.equal(modelCalls(start,"expert").length,0,"Generation spends no criteria-model calls");
      assert.equal(modelCalls(start,"audit").length,0);assert.equal(roleCount(),initialRuns);
      const selectedNoise=modifiers.includes("noise")?await text("document.querySelector('[data-highlight-kind=noise]').textContent"):"";
      if(selectedNoise){
        assert.equal(selectedNoise,inspectionBackground(writers[1].brief));
        assert.ok(!JSON.stringify(writers[1]).includes(selectedNoise),"The model wrote this sentence without a supplied phrase.");
        assert.ok(!objective.includes(selectedNoise));
      }
      for(const kind of modifiers){
        const mark='[data-highlight-kind="'+kind+'"]';
        assert.ok(await js("document.querySelector("+q(mark)+")?.textContent.trim().length>0"));
        assert.ok(edited.includes(await text("document.querySelector("+q(mark)+").textContent")));
        const legend='[data-legend-kind="'+kind+'"]';
        assert.ok(await exists(legend));
        assert.match(await text("document.querySelector("+q(legend)+").textContent"),/model[-‑ ]written/i);
      }
      assert.equal(await js("Array.from(document.querySelectorAll('#wf-prompt-highlights [data-highlight-kind]'),el=>el.dataset.highlightKind).filter(k=>"+q(kinds)+".includes(k)).length"),modifiers.length);
      if(modifiers.length){
        const colors=await js("Array.from(document.querySelectorAll('#wf-prompt-highlights [data-highlight-kind]'),el=>getComputedStyle(el).backgroundColor)");
        assert.ok(Array.isArray(colors) && new Set(colors).size>=3,"Each modifier has distinguishable styling and a matching text label");
        for(const width of [390,1280]){
          win.setMinimumSize(320,480);win.setContentSize(width,850);
          await wait(()=>js("innerWidth==="+width),"Applied viewport width");
          assert.ok(await js("(()=>{const b=document.getElementById('wf-prompt-legend').getBoundingClientRect();return b.height>0 && b.left>=0 && b.right<=innerWidth+1 && document.documentElement.scrollWidth<=innerWidth+1})()"),"Legend fits the viewport at "+width);
        }
      }
      if(modifiers.length && process.env.DASH_FLOW_SCREENSHOT)
        writeFileSync(process.env.DASH_FLOW_SCREENSHOT,(await win.webContents.capturePage()).toPNG());
      if(modifiers.length){
        const mark='[data-highlight-kind="ambiguity"]',content=await text("document.querySelector("+q(mark)+").textContent");
        const at=Math.floor(content.length/2),inserted=" 🔍 ";
        await js("document.querySelector('#wf-prompt').focus();document.querySelector('#wf-prompt').setSelectionRange("+at+","+at+");document.execCommand('insertText',false,"+q(inserted)+")");
        assert.equal(await js("Array.from(document.querySelectorAll("+q(mark)+"),e=>e.textContent).join('')"),content,"Only surviving model-authored words retain their label");
        assert.ok((await value("#wf-prompt")).includes(inserted));await js("document.execCommand('undo')");
        assert.equal(await value("#wf-prompt"),edited);assert.equal(await js("document.querySelectorAll("+q(mark)+").length"),1);
      }
      const operatorLine=" One more thing: please write this for the incoming team.";
      await js("document.querySelector('#wf-prompt').focus()");
      await fill("#wf-prompt",edited.replace("?","?"+operatorLine));
      assert.equal(await js("document.activeElement.id"),"wf-prompt");
      const submitted=await value("#wf-prompt");
      assert.ok(submitted.includes(operatorLine));
      await fill("#wf-prompt",submitted.replace("Active drawing B","Active drawing X"));
      assert.ok(await js("document.querySelector('#wf-generate-criteria').disabled"));
      assert.ok(await js("document.querySelector('#wf-source-warning').checkVisibility()"));
      await click("#wf-restore-source");assert.equal(await value("#wf-prompt"),submitted);
      assert.equal(modelCalls(start,"expert").length,0);
      await click('#work a[href="#drafts"]');await click('dialog button[value=save]');
      const key=z.string().parse(db.prepare("SELECT id FROM workbench_drafts ORDER BY rowid DESC LIMIT 1").get()?.id);
      await click('[data-open-run-draft="'+key+'"]');await wait(()=>exists("#wf-prompt"),"Resume restores the editable prompt");
      assert.equal(await value("#wf-prompt"),submitted);
      if(modifiers.length){
        assert.ok(await js("quickMarks(workflows.quick).some(m=>m.kind==='noise')"),"Retained model wording survives a draft restore");
        const at=submitted.indexOf(operatorLine)+1;
        const copied=await js("quickMarks({...workflows.quick,inlineMarks:[{kind:'noise',start:"+at+",end:"+(at+5)+",sourceStart:0}]}).length");
        assert.equal(copied,0,"A misplaced saved range cannot label operator wording as generated noise");
      }
      await generateCriteria();
      const expert=modelCalls(start,"expert"),audit=modelCalls(start,"audit");
      assert.equal(expert.length,1);assert.equal(audit.length,1);
      for(const item of [...expert,...audit]){
        const prompt=JSON.stringify(item.brief);
        assert.ok(prompt.includes("Active drawing B"));assert.ok(prompt.includes("signed recheck"));
        assert.ok(!prompt.includes(operatorLine.trim()));if(selectedNoise)assert.ok(!prompt.includes(selectedNoise));
        assert.ok(!prompt.includes(inspectionRecollection));
      }
      const checks=await js("Array.from(document.querySelectorAll('#wf-business-checks [data-business-field]'),el=>el.value)");
      if(modifiers.length)assert.deepEqual(checks,baselineChecks,"Difficulty leaves business checks unchanged");
      else{
        baselineChecks=checks;
        const originalTheme=await text("document.documentElement.dataset.appearance");
        const originalSize=win.getContentSize();
        for(const width of [390,1280]){
          win.setMinimumSize(320,480);win.setContentSize(width,850);
          await wait(()=>js("innerWidth==="+width),"Criteria review fits viewport "+width);
          for(const theme of ["dark","light"]){
            await click('#appearance input[value="'+theme+'"] + span');
            const layout=await js(`(() => {
              const form=document.getElementById("wf-approval-form");
              const primary=form.querySelector("#wf-approve");
              const visible=[...form.querySelectorAll("button,input,textarea")].filter(el=>el.getBoundingClientRect().width>0);
              const gold=getComputedStyle(primary).backgroundColor;
              return {
                gold,
                primaryActions:visible.filter(el=>el.tagName==="BUTTON" && getComputedStyle(el).backgroundColor===gold).map(el=>el.id),
                fits:visible.every(el=>{const box=el.getBoundingClientRect();return box.left>=0 && box.right<=innerWidth+1;}),
                defaultAction:form.querySelector('button[type="submit"]').id,
              };
            })()`);
            assert.deepEqual(layout,{gold:"rgb(255, 207, 0)",primaryActions:["wf-approve"],fits:true,defaultAction:"wf-approve"});
          }
        }
        win.setContentSize(originalSize[0],originalSize[1]);
        await click('#appearance input[value="'+originalTheme+'"] + span');
        await click("#wf-add-business");
        assert.equal(await js("document.activeElement===document.querySelector('.quick-business-row:last-child [data-business-field=metric]')"),true);
        await click(".quick-business-row:last-child [data-remove-business]");
        assert.equal(await js("document.activeElement===document.querySelector('.quick-business-row:last-child [data-business-field=metric]')"),true);
        const rows=z.number().int().parse(await js("document.querySelectorAll('.quick-business-row').length"));
        for(let index=0;index<rows;index++)await click("[data-remove-business]");
        assert.equal(await text("document.activeElement.id"),"wf-add-business");
        assert.ok(await js("document.querySelector('.criteria-recovery #wf-retry-criteria').checkVisibility()"));
        const issue=()=>text("document.getElementById('wf-criteria-issue').textContent");
        const approveDisabled=()=>js("document.getElementById('wf-approve').disabled");
        const approvalCount=records().length,callCount=calls.length;
        assert.equal(await approveDisabled(),true);
        assert.match(await issue(),/Add a business measure or retry/);
        await js("document.getElementById('wf-approve').click()");
        assert.equal(records().length,approvalCount);
        assert.equal(await exists("#setup"),false);
        await click("#wf-add-business");
        assert.equal(await approveDisabled(),true);
        await fill(businessField("metric",0),"Closure decision");
        assert.match(await issue(),/passing answer must do for measure 1/);
        assert.equal(await approveDisabled(),true);
        await fill(businessField("criterion",0),"The answer cites the outstanding checklist.");
        assert.equal(await approveDisabled(),false);
        assert.equal(await js("document.getElementById('wf-criteria-issue').hidden"),true);
        await click("#wf-add-business");
        await fill(businessField("metric",1),"ＣＬＯＳＵＲＥ   decision");
        await fill(businessField("criterion",1),"The answer requests the missing checklist.");
        assert.match(await issue(),/measure 2 a distinct name/);
        assert.equal(await approveDisabled(),true);
        await fill(businessField("metric",1),"Document request");
        assert.equal(await approveDisabled(),false);
        await fill(businessField("metric",1),"   ");
        assert.equal(await approveDisabled(),true);
        assert.match(await issue(),/measure 2 a name/);
        await click(".quick-business-row:last-child [data-remove-business]");
        assert.equal(await approveDisabled(),false);
        await click("[data-remove-business]");
        assert.equal(await approveDisabled(),true);
        assert.equal(calls.length,callCount,"Editing the local scorecard spends no model tokens");
        const reviewedId=await text("workflows.quick.draft.draftId");
        await click("#wf-retry-criteria");
        await wait(()=>js("workflows.quick.draft.draftId!=="+q(reviewedId)+" && !!document.querySelector('.quick-business-row')"),"Retry restores editable measures without approving the evaluation");
        assert.equal(await approveDisabled(),false);
        assert.equal(records().length,approvalCount);
        assert.equal(await exists("#setup"),false);
      }
      assert.equal(roleCount(),initialRuns);
      const beforeBack=calls.length;
      await click('[data-wf-step="1"]');await wait(()=>exists("#wf-prompt"),"Back returns to the same candidate editor");
      assert.equal(await value("#wf-prompt"),submitted);await generateCriteria();
      assert.equal(calls.length,beforeBack,"Walking back through completed criteria does not spend model tokens");
      await click("#wf-approve");await wait(()=>exists("#setup"),"Approve the reviewed prompt and checks before dispatch");
      const latest=records().at(-1);assert.ok(latest);
      assert.equal(latest.objective,objective);assert.equal(latest.prompt,submitted);
      assert.ok(latest.workflowAgents?.some(asset=>asset.id==="quick-real-world-simulator" && asset.version===6));
      if(modifiers.length){
        const receipt=latest.authorReceipt;
        assert.equal(receipt?.prompt,edited);
        assert.equal(receipt.simulation.backgroundSource,"generated");
        assert.equal(receipt.simulation.beliefSource,"generated");
        assert.equal(receipt.simulation.counterevidence,"The record contains no signed recheck.");
      }
      assert.deepEqual(latest.metricCriteria?.map(r=>[r.metric,r.criterion]).flat(),checks);
      assert.doesNotMatch(JSON.stringify(latest.metricCriteria),/ambiguity|noise|false premise|irrelevant context/i);
      if(modifiers.length){
        await click('[data-model="lmstudio/'+models.lmstudio+'"]');await click('[data-model="ollama/'+models.ollama+'"]');
        for(let i=0;i<(latest.metricCriteria?.length ?? 0);i++)
          await fill('[data-qc-measure="'+i+'"] [data-qc-field=judgeId]',"ollama/"+independentJudge);
        await fill('[data-qc-measure="0"] [data-qc-field=evidence]',"reference");
        const magic="[data-draft-sample-answer]",review="#qc-sample-answer",accepted="SME verified: use the active drawing and obtain a signed recheck.";
        await wait(()=>exists(magic),"A plain-language reference can be drafted");
        const pending=holdReply("draftCaseAnswer");
        try{
          await click(magic);await wait(pending.pending,"Answer drafting reached the local planner");
          await fill("#qc-expected-answer","SME edit while the reply is pending");
        }finally{pending.release();}
        await click(magic);await wait(()=>exists(review),"Local draft available for SME review");
        assert.equal(await value("#qc-expected-answer"),"SME edit while the reply is pending");
        assert.equal(await js("document.querySelector('#setup .go-button').disabled"),true);
        const sampleCall=modelCalls(start,"sample-answer").at(-1);
        assert.ok(sampleCall);assert.equal(z.object({publicRecord:z.string()}).parse(sampleCall.brief).publicRecord,source);
        assert.ok(!JSON.stringify(sampleCall.body).includes("SME edit while the reply is pending"));
        assert.ok(!JSON.stringify(sampleCall.body).includes(inspectionRecollection));
        const save="[data-save-run-draft]",clean=()=>js("!mountedIsDirty('quick')");
        await click(save);await wait(clean,"Saved setup is clean before adopting the sample without editing it");
        const generated=await value(review);
        await click("[data-use-sample-answer]");
        assert.equal(await value("#qc-expected-answer"),generated);
        assert.ok(!await clean(),"Adopting a sample marks the saved setup dirty without typing");
        assert.equal(await text("document.activeElement.id"),"qc-expected-answer");
        await click(save);await wait(clean,"Explicit save acknowledges the private edit");
        const cancelled=holdReply("draftCaseAnswer");
        try{
          await click(magic);await wait(cancelled.pending,"Local request is in flight");
          await click("[data-dismiss-sample-answer]");
        }finally{cancelled.release();}
        assert.ok(await js("document.activeElement.matches('[data-draft-sample-answer]')"));
        assert.equal(await value("#qc-expected-answer"),generated);
        assert.ok(await clean(),"Cancelling the suggestion preserves the saved setup");
        await click(magic);await wait(()=>exists(review),"Fresh sample for SME editing");
        await fill(review,accepted);
        assert.ok(await clean(),"Provisional edits leave the accepted key unchanged");
        const saving=holdReply("saveWorkbenchDraft");
        try{
          await click(save);await wait(saving.pending,"Earlier setup save is still in flight");
          await click("[data-use-sample-answer]");
        }finally{saving.release();}
        await wait(()=>js("!document.querySelector('[data-save-run-draft]').disabled"),"Earlier save reply received");
        assert.ok(!await clean(),"Adopting the reviewed answer after submission survives a delayed save");
        assert.equal(await value("#qc-expected-answer"),accepted);
        assert.ok(!(await text("JSON.stringify(localStorage)")).includes(accepted));
        await openControlStage("[data-sampling]");
        for(const width of [390,1280]){
          win.setMinimumSize(320,480);win.setContentSize(width,850);
          await wait(()=>js("innerWidth==="+width),"Candidate setup viewport "+width);
          assert.ok(await js("Array.from(document.querySelectorAll('[data-sampling]')).length===3 && Array.from(document.querySelectorAll('[data-sampling]')).every(el=>{const box=el.getBoundingClientRect();return box.width>0 && box.left>=0 && box.right<=innerWidth+1 && !el.disabled})"),"All three sampling fields fit at "+width);
        }
        await checkSetupHelp("quick");
        const setupCalls=calls.length;
        await fill("[data-sampling=topK]","2147483648");
        assert.match(await text("document.getElementById('qc-launch-state').textContent"),/2,147,483,647/);
        await fill("[data-sampling=topK]","8");
        assert.equal(calls.length,setupCalls,"Setting candidate parameters does not dispatch an agent call");
        await fill("[data-sampling=topK]","");
        assert.equal(await js("document.querySelector('#setup .go-button').disabled"),false);
        // Capture the first repaint. A later budget response must not be needed to fix launch.
        await js(`(() => {
          const form=document.querySelector("#setup"),screen=document.getElementById("screen");
          delete screen.dataset.firstLaneState;
          const observer=new MutationObserver(()=>{
            if(form.isConnected)return;
            observer.disconnect();
            screen.dataset.firstLaneState=JSON.stringify([document.getElementById("pick-count")?.textContent,document.querySelector("#setup .go-button")?.disabled,document.getElementById("qc-launch-state")?.innerText]);
          });observer.observe(screen,{childList:true});
        })()`);
        const refresh="#quick-models [data-act=refresh]",lmButton='[data-model="lmstudio/'+models.lmstudio+'"]';
        hideLmCandidate=true;
        try{
          await click(refresh);
          await wait(async()=>!await exists(lmButton),"Refresh removes an unavailable model from the roster");
          assert.deepEqual(await js("JSON.parse(document.getElementById('screen').dataset.firstLaneState)"),["1 / 2 selected",true,"Choose a second model."],"Initial refreshed setup agrees with its visible lane count");
        }finally{hideLmCandidate=false;}
        await click(refresh);await wait(()=>exists(lmButton),"Model available again");await click(lmButton);
        await wait(()=>js("!document.querySelector('#setup .go-button').disabled"),"Restored lineup is ready again");
        await fill("[data-sampling=topK]","8");
        const dispatch=calls.length;
        await click("#setup .go-button");const run=await completedRun(1);
        assert.equal(run.parameters.topK,8);
        const candidates=modelCalls(dispatch,"candidate");assert.equal(candidates.length,2);
        for(const call of candidates)assert.ok(call.body.messages.some(turn=>turn.role==="user" && turn.content===submitted));
        assert.ok(!JSON.stringify(candidates).includes(accepted),"The SME-reviewed key stays out of both candidate inputs");
        assert.deepEqual(run.measureGraders?.map(r=>[r.metric,r.criterion]).flat(),checks);
        assert.ok(run.measureGraders?.every(pin=>pin.graderId && pin.graderVersion));
        const details=gradedDetail.parse(await js("window.dash.detail("+q(run.id)+")"));
        for(const pin of run.measureGraders ?? [])
          assert.equal(details.assessments.filter(row=>row.graderId===pin.graderId && typeof row.value==="number").length,2);
      }
    }
    await chooseNewRun("quick");
    if(await exists("dialog.navigation-decision"))await click("dialog button[value=leave]");
    await fill("#wf-objective",inspectionDecisionObjective);await click('[data-difficulty="noise"]');
    const approvedCount=records().length, before=calls.length;
    const held=holdReply("generatePrompt");
    try{
      await js("window.heldSimulation=workflows.quick");
      await click("#wf-design");await wait(held.pending,"A generated distraction awaits delivery");
      await click('#work a[href="#home"]');await click("dialog button[value=leave]");
      await wait(()=>exists(".overview-work"),"Discard the simulated request before it is shown");
      await chooseNewRun("quick");await fill("#wf-objective","Review a different work order.");
      held.release();await wait(()=>js("!window.heldSimulation.busy && planningRequests.size===0"),"Discarded simulation reply settles");
      assert.equal(await value("#wf-objective"),"Review a different work order.");
      assert.equal(await exists("#wf-prompt,[data-highlight-kind]"),false);
      assert.equal(records().length,approvedCount);
      assert.deepEqual(calls.slice(before).map(c=>c.stage),["scene-plan","implementer","implementer","noise-review"]);
      await click('#work a[href="#home"]');await click("dialog button[value=leave]");
      await wait(()=>exists(".overview-work"),"Leave the separate draft after checking late delivery");
    }finally{held.release();}
  }
  async function verifyStructuredQuick() {
    await route("compare");
    await wait(()=>js("!!document.querySelector('#wf-structured,[data-wf-reset]')"),"Quick planner or an approved prompt");
    if(await exists("[data-wf-reset]"))await click("[data-wf-reset]");
    await wait(()=>exists("#wf-structured"),"Structured output option");
    assert.equal(await js("document.querySelector('#wf-structured').checked"),false);
    await fill("#wf-objective",inspectionDecisionObjective);
    await click("#wf-structured");
    await fill("#wf-objective","Return exactly these fields: decision. "+await text("document.querySelector('#wf-objective').value"));
    await fill("#wf-output-cap","150");

    await click("#wf-design");
    await wait(()=>exists("#wf-json-bindings"),"Review the generated JSON contract");
    const baselineSchema=await value("#wf-json-schema");let prompt=await value("#wf-prompt");
    assert.ok(prompt.includes("10.04 mm"));
    assert.equal(await exists("#wf-json-input"),false,"Only the candidate editor owns the task wording");
    await js("const editor=document.querySelector('#wf-json-schema'); editor.value='x'.repeat(16385); editor.dispatchEvent(new Event('input',{bubbles:true}));");
    assert.equal(await value("#wf-json-schema"),baselineSchema,"Keep the last edit when schema exceeds the editor limit");
    const bindings={lot:"K7",reading:"10.04 mm"};
    const contract={type:"object",properties:{decision:{type:["string","null"]},lotCode:{type:"string"}},required:["decision","lotCode"],additionalProperties:false};
    await fill("#wf-json-bindings",JSON.stringify(bindings));await fill("#wf-json-schema","{");
    const beforeInvalid=calls.length;
    await click("#wf-generate-criteria");await wait(()=>js("document.querySelector('[role=alert]')?.textContent.includes('JSON')"),"Correct the schema before requesting criteria");
    assert.equal(calls.length,beforeInvalid);assert.equal(await value("#wf-json-schema"),"{");
    await fill("#wf-json-schema",JSON.stringify(contract));
    await fill("#wf-json-bindings",JSON.stringify({reading:"absent from record"}));
    await click("#wf-generate-criteria");await wait(()=>js("!!document.querySelector('[role=alert]')"),"Reject a binding without source evidence");
    assert.equal(calls.length,beforeInvalid);
    await fill("#wf-json-bindings",JSON.stringify(bindings));
    const beforeModeChange=calls.length;
    await click('[data-wf-step="0"]');await click("#wf-structured");await click("#wf-design");
    await wait(()=>exists("dialog.navigation-decision"),"Warn before discarding edited structured fields");
    assert.match(await text("document.querySelector('#nav-dialog-description').textContent"),/edited JSON bindings and response schema/);
    await click('dialog button[value="stay"]');
    await wait(()=>js("!document.querySelector('#wf-design-form fieldset')?.disabled"),"Cancel restored the objective form");
    assert.equal(calls.length,beforeModeChange,"Cancel does not consume a model call");
    await click("#wf-structured");await click('[data-wf-step="1"]');
    await wait(()=>exists("#wf-json-bindings"),"Returning to Review prompt restores the structured editors");
    assert.deepEqual(JSON.parse(await value("#wf-json-bindings")),bindings);assert.deepEqual(JSON.parse(await value("#wf-json-schema")),contract);
    await click('[data-wf-step="0"]');await fill("#wf-output-cap","148");await click("#wf-design");
    await wait(()=>exists("#wf-json-bindings"),"Changing only the candidate cap retains the edited structured request");
    assert.deepEqual(JSON.parse(await value("#wf-json-bindings")),bindings);assert.deepEqual(JSON.parse(await value("#wf-json-schema")),contract);
    assert.equal(await js("workflows.quick.draft.outputCap"),148);assert.equal(await exists("dialog.navigation-decision"),false);
    await generateCriteria();
    const operatorCriterion="Name the operative drawing and distinguish the measured shaft diameter from its permitted range.";
    await fill(businessField("criterion",0),operatorCriterion);
    const previous=calls.length;
    await click('[data-wf-step="1"]');await click('[data-wf-step="0"]');
    await click('[data-difficulty="noise"]');await click("#wf-design");
    await wait(()=>exists("#wf-json-bindings"),"Regenerate a structured request with different difficulty");
    prompt=await value("#wf-prompt");
    const selectedNoise=await text("document.querySelector('[data-highlight-kind=noise]').textContent");
    assert.ok(selectedNoise);assert.ok(prompt.includes(selectedNoise));
    assert.deepEqual(JSON.parse(await value("#wf-json-bindings")),bindings);
    assert.deepEqual(JSON.parse(await value("#wf-json-schema")),contract);
    assert.equal(await exists("#wf-business-checks"),false);assert.ok(!JSON.stringify(calls.slice(previous)).includes(operatorCriterion));
    const priorToNoiseBinding=calls.length;
    await fill("#wf-json-bindings",JSON.stringify({...bindings,shift:selectedNoise}));
    await click("#wf-generate-criteria");
    await wait(()=>js("document.querySelector('[role=alert]')?.textContent.includes('original business objective')"),"A new binding cannot treat generated noise as a verified source");
    assert.equal(calls.length,priorToNoiseBinding);
    await fill("#wf-json-bindings",JSON.stringify(bindings));
    await generateCriteria();assert.equal(await value(businessField("criterion",0)),operatorCriterion);
    await click('[data-wf-step="1"]');
    const currentDraft=await text("workflows.quick.draft.draftId");
    const beforeVariation=calls.length,approvedCount=records().length;
    await click("#wf-another-variation");
    await wait(()=>js("workflows.quick.draft?.draftId!=="+q(currentDraft)+" && !workflows.quick.busy && document.querySelector('#wf-prompt')?.value===workflows.quick.draft.prompt"),"Another variation renders the new candidate request with the reviewed scorecard");
    const variation=await value("#wf-prompt");assert.notEqual(variation,prompt);prompt=variation;
    assert.deepEqual(JSON.parse(await value("#wf-json-bindings")),bindings);
    assert.deepEqual(JSON.parse(await value("#wf-json-schema")),contract);
    await generateCriteria();
    assert.equal(await value(businessField("criterion",0)),operatorCriterion);
    assert.ok(!JSON.stringify(calls.slice(beforeVariation)).includes(operatorCriterion));
    assert.deepEqual(calls.slice(beforeVariation).map(call=>call.stage),["implementer","implementer","noise-review"]);
    assert.equal(records().length,approvedCount);
    await click("#wf-approve");
    await wait(()=>exists("#setup .go-button"),"Approved structured prompt");
    const approved=records().at(-1);assert.ok(approved);
    const reviewed={task:prompt,inputs:bindings};
    assert.equal(approved.outputCap,148);
    assert.deepEqual(approved.input,reviewed);assert.deepEqual(approved.outputSchema,contract);
    const start=calls.length;
    await click('[data-model="lmstudio/'+models.lmstudio+'"]');
    await click('[data-model="ollama/qa-short-context"]');
    await wait(()=>exists('[data-qc-budget="ollama/qa-short-context"][data-budget-status="blocked"]'),"Short context blocks this JSON contract");
    assert.equal(await js("document.querySelector('#setup .go-button').disabled"),true);
    await click('[data-remove="ollama/qa-short-context"]');
    await click('[data-model="ollama/'+models.ollama+'"]');
    await wait(()=>exists('[data-qc-field="evidence"]'),"Grader evidence policy available");
    await fill('[data-qc-field="evidence"]',"reference");
    assert.equal(await js("document.querySelector('#setup .go-button').disabled"),true);
    await fill("#qc-expected-answer","Verified lot K7 disposition is review. Grader-only example 37.");
    await click("#setup .go-button");
    await wait(()=>exists(".wf-structure-result"),"Per-model JSON conformance");
    await reveal(".wf-structure-result");
    const summary=await text("document.querySelector('.wf-structure-result').innerText");
    assert.match(summary,/Conforms/);
    assert.match(summary,/Does not conform/);
    assert.match(summary,/Missing required field: lotCode/);
    const dispatched=calls.slice(start).filter(call=>call.stage==="candidate");
    assert.equal(dispatched.length,2);
    for(const {body} of dispatched){
      assert.ok(body.messages.some(turn=>turn.content.includes("lotCode")));
      assert.deepEqual(JSON.parse(body.messages.at(-1)?.content ?? ""),reviewed);
      assert.deepEqual(body.format ?? body.response_format?.json_schema.schema,contract);
    }
    await route("prompts");
    await click('[data-wf-use="'+approved.id+'"]');
    await wait(()=>exists("#quick-models"),"Reopen the evaluated prompt");
    const remove=await text("document.querySelector('#quick-models [data-remove]')?.dataset.remove || ''");
    if(remove)await click('[data-remove="'+remove+'"]');
    await click('[data-model="ollama/qa-short-context"]');
    await wait(()=>exists("[data-qc-revise]"),"Blocked lane offers prompt revision");
    await click("[data-qc-revise]");await click('dialog button[value=save]');
    await wait(()=>exists("#wf-objective"),"Blocked lane opens a revision of its approved task");
    assert.equal(await text("document.querySelector('#wf-objective').value"),approved.objective);
  }
  await wait(() => exists(".overview-work"), "Overview");
  const tour="#overview-tour:modal";
  if(restartPhase==="read" || journeyPhase==="read"){
    assert.equal(await js("localStorage.getItem('dash.overviewTour.seen')"),"1","The first process recorded its tour in this profile");
    assert.equal(await exists(tour),false,"A new Electron process on the same profile opens directly into Overview");
  }else{
    await wait(()=>exists(tour),"First Overview offers its welcome tour");
    await click(tour+" [data-tour-action=close]");
    await wait(async()=>!await exists(tour),"Dismiss welcome to begin the independent workflow");
  }
  if(restartPhase){
    try{
      const reviewed="Write the receiving decision and cite the measurement for lot R.";
      if(restartPhase==="write"){
        await route("compare");await fill("#wf-objective","Review the receiving decision for lot R.");
        await attachRestartImage(js,"#203040");await wait(()=>exists("[data-visual-remove]"),"Named Quick draft includes a pinned image");await click("#wf-design");
        await fill("#wf-prompt",reviewed);await generateCriteria();await click('#work a[href="#drafts"]');await click('dialog button[value=save]');
        await wait(()=>exists("[data-open-run-draft]"),"Prepared Quick prompt saved");
        const previous=Bench.prototype.datasetGraderOptions;
        let release=()=>{};
        const gate=new Promise<void>(resolve=>{release=resolve;});
        const held=mock.method(Bench.prototype,"datasetGraderOptions",function(this:Bench,id:string){
          const options=previous.call(this,id);
          return gate.then(()=>options);
        });
        try{
          await route("new");await chooseSaved();
          await wait(()=>exists("[data-pending-dataset-graders]"),"First dataset setup explains the pending grader check");
          assert.equal(await exists("#dataset-run-form"),false,"A new draft cannot accept edits before its baseline exists");
        }finally{release();held.mock.restore();}
        const cap='#dataset-run-form [name=outputCap]';
        await reveal(cap);await js("document.querySelector("+q(cap)+").focus()");await fill(cap,"345");
        assert.equal(await js("mountedIsDirty('dataset')"),true,"The first token-limit edit is protected on departure");
        await click('#dataset-models [data-model="ollama/'+models.ollama+'"]');
        assert.equal(await js("document.querySelector('[data-sampling=topP]').disabled"),false);
        await fill("[data-sampling=topP]","0.78");
        await click('#work a[href="#drafts"]');await click('dialog button[value=save]');
        await wait(()=>js("document.querySelectorAll('[data-open-run-draft]').length===2"),"Second run setup saved before process exit");
        // Save the old desktop's ephemeral receipts, then exit with the Quick grader catalogue open.
        const quickId=z.string().parse(db.prepare("SELECT id FROM workbench_drafts WHERE mode='quick'").get()?.id);
        await click('[data-open-run-draft="'+quickId+'"]');await click("#wf-approve");await wait(()=>exists("#quick-models"),"Approved quick setup");
        const persisted=await text("document.querySelector('[data-visual-review]').dataset.visualReview");
        await attachRestartImage(js,"#506070");
        await wait(()=>js("document.querySelector('[data-visual-review]').dataset.visualReview!=="+q(persisted)),"Replacement is only in transient setup");
        const temp=await text("document.querySelector('[data-visual-review]').dataset.visualReview");
        await js(`(async()=>{const older=JSON.parse(localStorage.getItem(datasetSetupKey));const detail=await api.dataset(older.snapshot);
          older.visualEvidence=[{caseId:detail.rows[0].case_id,evidenceId:${q(temp)}}];localStorage.setItem(datasetSetupKey,JSON.stringify(older));return true;})()`);
        await click("[data-run-choose-graders]");await wait(()=>exists(".qc-return a"),"Quit from the grader catalogue with the unsaved attachment");
        await win.webContents.session.flushStorageData();
      }else{
        const before=calls.length;
        const snapshot=await text("JSON.parse(localStorage.getItem(datasetSetupKey)).snapshot");
        const promptId=await text("JSON.parse(localStorage.getItem(quickSessionKey)).active");
        for(const [mode,id] of [["dataset",snapshot],["quick",promptId]]){
          await route("graders/"+mode+"/"+id);await click(".qc-return a");
          await wait(()=>exists("[data-visual-missing]"),"Missing "+mode+" catalogue attachment explained after restart");
          assert.match(await text("document.querySelector('[data-visual-missing]').innerText"),/Retry the read, replace the evidence, or remove it/);
          assert.equal(await js("document.querySelector('[data-picker-submit]').disabled"),true);
          await click("[data-visual-read-retry]");await wait(()=>exists("[data-visual-missing]"),"Missing attachment stays blocked until repaired");
        }
        await route("drafts");await wait(()=>js("document.querySelectorAll('[data-open-run-draft]').length===2"),"Two drafts reopened after application restart");
        for(const mode of ["dataset","quick"]){
          const id=z.string().parse(db.prepare("SELECT id FROM workbench_drafts WHERE mode=?").get(mode)?.id);
          await click('[data-open-run-draft="'+id+'"]');
          if(mode==="dataset"){
            await wait(()=>exists("#dataset-run-form"),"Dataset restored in new process");
            assert.equal(await text("document.querySelector('#dataset-run-form [name=outputCap]').value"),"345");
            assert.equal(await text("document.querySelector('[data-sampling=topP]').value"),"0.78","Sampling restores after full process restart");
            await route("drafts");await wait(()=>exists("[data-open-run-draft]"),"Reopen saved Quick setup");
          }else{
            await wait(()=>exists("#wf-approve"),"Criteria review restored in new process");
            assert.equal(await text("workflows.quick.reviewPrompt"),reviewed);
            assert.equal(await js("window.dash.readVisualEvidence(workflows.quick.visualEvidence[0].evidenceId).then(d=>d.frames.length)"),1,"Named draft holds its original image through startup collection");
            await click("#wf-approve");await wait(()=>exists("#quick-models"),"Approve restored prompt without another design call");
            assert.equal(calls.length,before,"Resuming and approving does not regenerate the task");
          }
        }
      }
    }finally{db.close();}
    return;
  }
  if(visual){
    try{
      await verifyVisualWorkflow({chooseSaved,route,click,fill,js,text,wait,exists,generateCriteria,completedRun,profile,
        resize:width=>{win.setMinimumSize(320,480);win.setContentSize(width,850);},
        reload:async()=>{const loaded=once(win.webContents,"did-finish-load");win.webContents.reload();await loaded;}},visual);
    }finally{visualOrigin="";await visual.close();db.close();}
    return;
  }
  if(journeyPhase || process.argv.some(arg=>["--external-agents","--pi-agents","--cross-agents"].includes(arg))){
    try{
      const verify=process.argv.includes("--cross-agents")?verifyCrossProviderWorkflow:verifyAgentWorkflow;
      const tools:Parameters<typeof verify>[0]={chooseSaved,route,click,fill,js,text,wait,exists,reveal,generateCriteria,completedRun,profile,holdQuickGraders:()=>holdReply("quickGraderOptions"),
        allowOrigin:(...urls)=>{agentOrigins.clear();for(const url of urls)if(url)agentOrigins.add(url);},reload:async()=>{
          const loaded=once(win.webContents,"did-finish-load");win.webContents.reload();await loaded;
        }};
      if(opikFixture){
        const id=await launchFiveAgentJourneys(tools);
        await opikFixture.verify(id,profile);
        console.log("Five-case Agent EvalBench evaluation:",id);
      }else if(journeyPhase==="read"){
        const run=await completedRun(1);
        await verifyAgentJourneyReport(tools,run.id);
        await verifyFiveCaseExpertHistory(run.id,profile);
        assert.deepEqual(replayDispatches,[],"Reopening may only request runtime inventory.");
        assert.deepEqual({starts:dispatchedStarts,generation:calls.length,reviewers:backgroundReviewCalls.length,hostedJudges:hostedGrades},
          {starts:0,generation:0,reviewers:0,hostedJudges:0},"Offline reports and Expert Log cannot trigger inference.");
      }else await verify(tools,process.argv.includes("--pi-agents")?"pi":"hermes");
    }finally{db.close();await opikFixture?.close();}
    return;
  }
  if(process.argv.includes("--regenerate-structured")){try{await verifyStructuredQuick();}finally{db.close();}return;}
  if(process.argv.includes("--robotics-starter")){try{await verifyObjectiveEntry();}finally{db.close();}return;}
  if(process.argv.includes("--simulation-first")){try{await verifyObjectiveEntry();await verifyFirstScreenSimulation();await verifyStructuredQuick();}finally{db.close();}return;}
  if(process.argv.includes("--workbench-drafts")){try{await checkWorkbenchDrafts();}finally{db.close();}return;}
  if(process.argv.includes("--requested-items")){
    try {await verifyRequestedItems();}finally{db.close();}
    return;
  }
  if(process.argv.includes("--structured-quick")){
    try {await verifyStructuredQuick();}finally{db.close();}
    return;
  }
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  // The eight manual capability scenes are exercised by overview-tour-smoke through the desktop entry.
  await route("compare");
  win.setMinimumSize(320, 480);
  win.setContentSize(390, 720);
  await wait(() => js("innerWidth <= 400"), "Phone-width viewport");
  await wait(() => exists("#wf-design"), "Phone-width composer");
  assert.ok(await js("document.documentElement.scrollWidth <= innerWidth + 1"), "The outcome form should fit a phone viewport");
  assert.ok(await js("document.querySelector('#wf-design').getBoundingClientRect().height >= 44"), "Touch-size draft button");
  await js("globalThis.energyQA=[];window.dash.onPlanningStage(c=>{if(c.requestId==='energy-qa')globalThis.energyQA.push([c.usage?.inputTokens,c.energy ?? null]);});true");
  const energyEvent={mode:"quick",requestId:"energy-qa",queryId:"read",provider:"ollama",model:"test",stage:"scope",attempt:1,
    status:"succeeded",usage:{inputTokens:6,outputTokens:2,estimatedCostUsd:null}};
  wc.send("dash:planningStage",energyEvent);
  wc.send("dash:planningStage",{...energyEvent,energy:{scope:"Whole device",source:null,sampled_seconds:1,estimated_energy_j:true}});
  wc.send("dash:planningStage",{...energyEvent,energy:{scope:"Whole device",source:null,sampled_seconds:1,estimated_energy_j:9,raw:"EXTRA"}});
  await wait(()=>js("globalThis.energyQA.length===3"),"Historical and optional energy fields in IPC");
  assert.deepEqual(await js("globalThis.energyQA"),[[6,null],[6,null],[6,{scope:"Whole device",source:null,sampled_seconds:1,estimated_energy_j:9}]]);
  const sampleCalls=calls.length;
  await fill("#wf-objective",quickGoal);
  assert.equal(await value("#wf-objective"),quickGoal);
  assert.equal(calls.length,sampleCalls,"Entering an objective is a local edit");
  assert.equal(backgroundReviewCalls.length,0,"Preparing the first run must not invoke a trace reviewer");
  await fill("#wf-output-cap", "180");
  assert.equal(await exists("#wf-suggest"),false,"The business objective is prepared before scoring criteria");
  let releaseRouting:()=>void = ()=>{};
  const gate=new Promise<void>(resolve=>{releaseRouting=resolve;});
  holdRouting=()=>gate;
  await click("#wf-design");
  try {
    await wait(()=>exists('#wf-activity [data-status="running"] .ai-pulse'), "Live planning query");
    assert.match(await text("document.querySelector('#wf-query .ai-model').textContent"), /Local.*lfm3/i);
    assert.equal(await text("document.querySelector('#wf-query dd').textContent"), "Awaiting final usage");
    assert.match(await text("document.querySelector('#wf-query').textContent"), /Device energy \(est\.\)Pending/);
    assert.match(await text("document.querySelector('#wf-query').textContent"),/Cached input tokensPending/);
    assert.ok(await js("document.documentElement.scrollWidth <= innerWidth + 1"), "Planning activity fits the phone viewport");
    assert.ok(await js("getComputedStyle(document.querySelector('.ai-model')).color !== getComputedStyle(document.querySelector('.ai-query-head strong')).color"));
    win.webContents.debugger.attach("1.3");
    try {
      await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
      assert.equal(await text("getComputedStyle(document.querySelector('.ai-pulse i')).animationName"), "none");
      await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"no-preference"}]});
      assert.equal(await text("getComputedStyle(document.querySelector('.ai-pulse i')).animationName"), "planning-pulse");
    } finally {win.webContents.debugger.detach();}
  } finally {releaseRouting();holdRouting=undefined;}
  await wait(()=>exists("#wf-prompt"),"Prepare the candidate prompt before requesting success criteria");
  assert.deepEqual(calls.map(c=>c.stage),["route","scene-plan","implementer"]);
  assert.equal(records().length,0);
  assert.equal(await exists("#wf-business-checks,[data-model]"),false);
  const approvedText=quickGoal+"\n\n"+guidance+"\nShow the lot identifier.";
  await fill("#wf-prompt",approvedText);
  await generateCriteria();
  assert.deepEqual(calls.map(c=>c.stage),["route","scene-plan","implementer","expert","audit"]);
  assert.equal(z.object({objective:z.string()}).parse(calls.find(c=>c.stage==="expert")?.brief).objective,quickGoal);
  assert.ok(!JSON.stringify(calls.find(c=>c.stage==="expert")?.brief).includes("Show the lot identifier"));
  assert.match(await text("new DOMParser().parseFromString(planningQueryRow({stage:'Prompt review',model:'qa',status:'running',usage:{inputTokens:21,cachedInputTokens:0}}),'text/html').body.textContent"),/Cached input tokens0/);
  assert.match(await text("new DOMParser().parseFromString(planningQueryRow({stage:'Prompt review',model:'qa',status:'succeeded',usage:{inputTokens:21,cachedInputTokens:8}}),'text/html').body.textContent"),/Input tokens21Cached input tokens8/);
  assert.equal(await text("new DOMParser().parseFromString(deviceEnergyReading({average_w:10},'compatible'),'text/html').body.textContent"),"Unmeasured · DASH device only");
  const readyForJudge=await text("metricExplanation({metricAudit:[{metric:'Disposition',status:'needs-evidence',evidenceBasis:'task-answer',criterion:'State the disposition',evidence:'The task and the candidate answer',method:'Inspect the response',reason:'The source is supplied'}]})");
  assert.match(readyForJudge,/awaiting a grader/);
  assert.doesNotMatch(readyForJudge,/awaiting evidence/);
  const measureNotes=(metric:string)=>text("metricExplanation({metricAudit:[{metric:"+q(metric)+",status:'needs-evidence',criterion:'Compare',evidence:'Release',method:'Match the field',reason:'Verify source'}]})");
  assert.doesNotMatch(await measureNotes("Reported earnings per share agrees with release"),/Eligible cases for the rate/);
  assert.match(await measureNotes("Share of eligible cases with correct EPS"),/Eligible cases for the rate/);
  const criterion = "Cite the inspection record supporting the disposition.";
  const markerGrader=z.string().parse(await js("window.dash.saveGrader("+q({
    intent:"create",name:"Required hold instruction",category:"Response format",industry:"Manufacturing",
    type:"contains",criteria:"Hold for drawing review",threshold:1
  })+")"));
  for(const [index,pair] of [[metric,criterion],[markerMetric,markerCriterion]].entries()){
    await fill(businessField("metric",index),pair[0]);
    await fill(businessField("criterion",index),pair[1]);
  }
  assert.equal(records().length,0,"Reviewed checks stay out of the catalogue until approved");
  await click("#wf-approve");
  await wait(() => records().length === 1 && exists("[data-model]"), "Saved Quick prompt and model roster");
  await verifyRosterDestinations();
  assert.ok(await js("document.documentElement.scrollWidth <= innerWidth + 1"), "The starting grid should fit a phone viewport");
  win.setContentSize(1280, 850);
  const first = records()[0];
  assert.equal(first.prompt, approvedText);
  assert.equal(first.domain, "Manufacturing");
  assert.equal(first.outputCap, 180);
  assert.equal(first.version, 1);
  assert.deepEqual(first.metrics, [metric,markerMetric]);
  assert.deepEqual(first.requirements, [criterion,markerCriterion]);
  assert.deepEqual(first.agents?.map(a => a.role).sort(), ["expert", "implementer"]);
  // Duplicate delivery and conflicting re-submission go through the public preload bridge.
  const approve = async (value:{draftId:string;prompt:string;metrics:string[]}) => z.object({id:z.string()}).parse(await js("window.dash.approvePrompt(" + q(value) + ")"));
  const repeat = { draftId: z.string().parse(first.draftId), prompt: approvedText, metrics: first.metrics };
  assert.equal((await approve(repeat)).id, first.id);
  await assert.rejects(() => approve({ ...repeat, prompt: "different" }), /already approved/i);
  assert.equal(records().length, 1);

  const pick = (provider:keyof typeof models) => '[data-model="' + provider + "/" + models[provider] + '"]';
  const rowA='[data-qc-measure="0"]',rowB='[data-qc-measure="1"]';
  const controls=(selector:string,field:string)=>selector+' [data-qc-field="'+field+'"]';
  await wait(() => exists(controls(rowA,"criteria")), "Grader for each approved measure");
  await verifyInlinePick(markerGrader);
  assert.equal(await text("document.querySelector("+q(controls(rowA,"choice"))+").value"),"rubric");
  await fill(controls(rowA,"evidence"),"reference");
  assert.ok(await js("document.querySelector('#qc-expected-answer').checkVisibility()"));
  assert.match(await text("document.querySelector('#qc-grade-status').textContent"),/Enter the verified answer in your own words/);
  const removeA=rowA+" [data-qc-toggle]",removeB=rowB+" [data-qc-toggle]";
  assert.equal(await js("document.querySelector("+q(removeA)+").checkVisibility() && document.querySelector("+q(removeA)+").getBoundingClientRect().height >= 44"),true);
  await click(removeA);await click(removeB);
  assert.equal(await js("document.querySelector('#qc-expected-answer').disabled"),true,"Removing all reference graders releases the private-evidence requirement");
  assert.ok(await exists("[data-draft-sample-answer]:disabled"),"The case panel explains why a draft is unavailable");
  assert.match(await text("document.getElementById('qc-answer-key-reason').textContent"),/selected graders|inspection facts/);
  assert.match(await text("document.querySelector("+q(removeB)+").getAttribute('aria-label')"),/^Restore grader/);
  assert.equal(await js("document.querySelector('#qc-grading .gc-auto [data-qc-toggle]')"),null,"Automatic checks are separate");
  await click(removeB);await click(removeA);
  assert.equal(await js("document.querySelector('#qc-expected-answer').required"),true);
  await fill("#qc-expected-answer","Synthetic fact for the selected graders only.");
  assert.ok(!(await text("JSON.stringify(localStorage)")).includes("Synthetic fact for the selected graders only."));
  assert.match(await text("document.querySelector('#qc-grade-status').textContent"),/2 of 2 measures ready/);
  await fill("#qc-expected-answer","");
  assert.match(await text("document.querySelector("+q(controls(rowA,"criteria"))+").value"),/inspection|lots/i);
  assert.match(await text("document.querySelector("+q(rowB)+").textContent"),/required disposition/);
  await click(rowA+" .qc-assignment > summary");
  await click(rowA+" .qc-rubric-options > summary");
  await js("document.querySelector("+q(controls(rowA,"evidence"))+").focus()");
  await fill(controls(rowA,"evidence"),"task-answer");
  assert.ok(await js("document.activeElement===document.querySelector("+q(controls(rowA,"evidence"))+") && document.activeElement.checkVisibility()"),"Editing the evidence keeps keyboard focus on the visible control");
  await fill("#qc-expected-answer","Verified synthetic fact for the other measure.");
  await fill(controls(rowA,"scale"),"checkpoints");
  assert.match(await text("document.querySelector('#qc-grade-status').textContent"),/two to six checkpoints/);
  await fill(controls(rowA,"checkpointText"),"Names the source.\nNames the item.");
  const audit=await js("quickGradePayload(quickGradePlan()).measureGraders[0].checkpoints");
  assert.deepEqual(audit,["Names the source.","Names the item."]);
  assert.ok(!(await text("JSON.stringify(localStorage)")).includes("Names the source."),"Private checkpoint edits stay outside renderer storage");
  await js("delete state.rubricCheckpointVersion;updateQuickGradingControls();true");
  assert.match(await text("document.querySelector('#qc-grade-status').textContent"),/reopen the updated app/);
  await js("state.rubricCheckpointVersion=1;updateQuickGradingControls();true");
  await fill(controls(rowA,"scale"),"anchored");
  assert.equal(await js("'checkpoints' in quickGradePayload(quickGradePlan()).measureGraders[0]"),false);
  await fill("#qc-expected-answer","");
  await click(rowA+" .qc-assignment > summary");
  await fill(controls(rowA,"judgeId"),"ollama/"+independentJudge);
  await fill(controls(rowA,"threshold"),"0.8");
  await fill(controls(rowB,"choice"),"skip");
  assert.match(await text("document.querySelector('#qc-grade-status').textContent"),/Hold instruction compliance.*Choose a grader/);
  await fill(controls(rowB,"choice"),"saved:"+markerGrader);
  assert.match(await text("document.querySelector('#qc-grade-status').textContent"),/2 of 2 measures ready.*2 grader assessments.*6 deterministic checks/);
  await click(pick("lmstudio"));
  await checkRosterColors();
  assert.equal(await js("document.querySelector('#setup .go-button').disabled"), true);
  await click('[data-model="ollama/qa-short-context"]');
  await wait(() => exists('[data-qc-budget="ollama/qa-short-context"][data-budget-status="blocked"]'), "Short-context lane blocks GO");
  assert.equal(await js("document.querySelector('#setup .go-button').disabled"), true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n, 0);
  await click('[data-remove="ollama/qa-short-context"]');
  await click(pick("ollama"));
  await wait(() => exists('[data-qc-budget="ollama/'+models.ollama+'"][data-budget-status="unverified"]'), "Compatible lane budget preview");
  assert.ok(await js("!!(document.querySelector('#quick-models').compareDocumentPosition(document.querySelector('#qc-grading')) & Node.DOCUMENT_POSITION_FOLLOWING)"),"Choose models before configuring quality checks");
  assert.equal(await text("document.querySelector('#qc-launch-state').textContent"),"Ready to evaluate both answers.");
  assert.ok(await js("document.querySelectorAll('#setup button[type=submit]').length===1"),"One evaluation launch action");
  await fill(controls(rowA,"evidence"),"reference");
  await wait(()=>js("document.querySelector('#setup .go-button').disabled && document.querySelector('#qc-expected-answer').checkVisibility()"),"Reference grader blocks both lanes");
  await fill("#qc-expected-answer","S1 requires a signed recheck.");
  assert.equal(await js("document.querySelector('#setup .go-button').disabled"),false);
  await fill(controls(rowA,"evidence"),"task-answer");
  assert.equal(await js("document.querySelector('#qc-expected-answer').disabled"),true);
  const judgeControl=controls(rowA,"judgeId"),approvedJudge=await value(judgeControl);
  const beforeFix={starts:dispatchedStarts,calls:calls.length};
  const originalTheme=await text("document.documentElement.dataset.appearance");
  await fill(judgeControl,"");
  for(const details of [".qc-rubric-options",".qc-assignment"]){
    const openSummary=rowA+" "+details+"[open] > summary";
    if(await exists(openSummary))await click(openSummary);
  }
  for(const theme of ["light","dark"]){
    await click('#appearance input[value="'+theme+'"] + span');
    await assertStageContrast(".stage-next",theme);
    await assertStageContrast(".stage-back",theme);
    await click('.stage-next[data-stage-target="execute"]');
    await wait(()=>js("document.querySelector('[data-fix-setup]')?.checkVisibility()"),"Execute offers a way to fix its missing local judge");
    await assertStageContrast('[data-problem-state="blocked"] #qc-launch-state',theme);
    if(process.env.DASH_QUICK_PREVIEW_DIR){
      const visible=win.isVisible();win.showInactive();
      wc.debugger.attach("1.3");
      try{
        await js("document.querySelector('[data-fix-setup]').scrollIntoView({block:'center'});document.fonts.ready.then(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))))");
        await new Promise(resolve=>setTimeout(resolve,300));
        const shot=z.object({data:z.string()}).parse(await wc.debugger.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:false}));
        writeFileSync(path.join(process.env.DASH_QUICK_PREVIEW_DIR,"quick-missing-judge-"+theme+".png"),Buffer.from(shot.data,"base64"));
      }finally{wc.debugger.detach();if(!visible)win.hide();}
    }
    await click("[data-fix-setup]");
    await wait(()=>js("document.activeElement===document.querySelector("+q(judgeControl)+") && document.activeElement.checkVisibility()"),"Fix setup opens the rubric and focuses its missing judge");
    assert.equal(await js("document.querySelector('.run-stages [aria-current]').dataset.stageTarget"),"graders");
  }
  await click('#appearance input[value="'+originalTheme+'"] + span');
  await fill(judgeControl,approvedJudge);
  assert.deepEqual({starts:dispatchedStarts,calls:calls.length},beforeFix,"Resolving a judge cannot dispatch inference");
  const stageOrder=["input","candidates","graders","execute"];
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.run-stages button'),b=>b.dataset.stageTarget)"),stageOrder);
  const activity={starts:dispatchedStarts,calls:calls.length};
  for(const stage of ["input","candidates","graders","execute","candidates"]){
    await click('.run-stages [data-stage-target="'+stage+'"]');
    assert.equal(await js("document.activeElement.dataset.stageTarget"),stage);
    assert.equal(await js("document.querySelectorAll('.run-stages [aria-current=step]').length"),1);
    assert.ok(await js("Array.from(document.querySelectorAll('[data-stage-surface]')).every(e=>e.hidden===(e.dataset.stageSurface!=="+q(stage)+"))"));
  }
  await js("document.querySelector('#setup').requestSubmit()");
  assert.deepEqual({starts:dispatchedStarts,calls:calls.length},activity,"Browsing stages and pressing Enter outside Execute spend no inference calls");
  await verifyPendingGraderDesign("#setup","prompt:"+first.id);
  if(process.env.DASH_QUICK_PREVIEW_DIR) {
    await wait(()=>js("!document.getElementById('msg')?.checkVisibility()"),"Transient notifications dismissed before capturing the workspace");
    const original=await text("document.documentElement.dataset.appearance");
    const visible=win.isVisible();win.showInactive();
    await wc.debugger.attach("1.3");
    try {
      for(const [theme,width,height] of [["light",1150,850],["dark",1150,850],["light",390,844]] as const){
        await wc.debugger.sendCommand("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
        await click('#appearance input[value="'+theme+'"] + span');
        await click('.run-stages [data-stage-target="candidates"]');
        await js("window.scrollTo(0,0);true");
        await wait(()=>js("document.documentElement.scrollWidth<=innerWidth+1"),"Quick evaluation setup fits "+width+"px");
        const shot=z.object({data:z.string()}).parse(await wc.debugger.sendCommand("Page.captureScreenshot",{format:"png",captureBeyondViewport:false}));
        writeFileSync(path.join(process.env.DASH_QUICK_PREVIEW_DIR,"quick-setup-"+width+"-"+theme+".png"),Buffer.from(shot.data,"base64"));
        if(width===390){
          const prior=await text("location.hash");
          await click('.run-stages [data-stage-target="graders"]');
          assert.equal(await text("document.activeElement.dataset.stageTarget"),"graders");
          assert.equal(await text("location.hash"),prior);
        }
      }
    }finally{
      await wc.debugger.sendCommand("Emulation.clearDeviceMetricsOverride");
      wc.debugger.detach();if(!visible)win.hide();
      await click('#appearance input[value="'+original+'"] + span');
    }
  }
  // Reproduce an old main process and a failed read through the production preload interface.
  const readOptions=Bench.prototype.quickGraderOptions;
  let replyMode:"legacy"|"prior-release"|"missing-handler"|"invalid"|"empty"|"wrong-grader"|"unreadable"|"current"="legacy";
  const optionProbe=mock.method(Bench.prototype,"quickGraderOptions",function(this:Bench,id:string){
    if(replyMode==="missing-handler") throw Error("No handler registered for 'dash:quickGraderOptions'");
    if(replyMode==="unreadable") throw Error("The grader read was interrupted.");
    const reply=readOptions.call(this,id);
    if(replyMode==="legacy") Reflect.deleteProperty(reply,"measures");
    if(replyMode==="prior-release") Reflect.deleteProperty(reply,"expectedAnswerVersion");
    if(replyMode==="invalid") Reflect.set(reply,"measures",null);
    if(replyMode==="empty") {reply.measures=[];reply.generated=null;}
    if(replyMode==="wrong-grader") Reflect.set(reply,"automatic",[null]);
    return reply;
  });
  const picker='#qc-grading a[href^="#graders/quick/"]';
  try {
    await click(picker);
    await wait(()=>exists("[data-qc-restart]"),"Known old grader reply offers a complete restart");
    assert.equal(await exists('[data-act="retry-read"]'),false);
    assert.equal(await exists(".qc-chooser"),false);
    replyMode="missing-handler";
    await click('nav[aria-label="Quick comparison setup"] a[href="#compare"]');
    await wait(()=>exists("#qc-grading [data-qc-restart]"),"An unregistered IPC handler requires restart from setup");
    assert.ok(await js("document.querySelector('#setup .go-button').disabled"));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n,0);
    replyMode="invalid";
    await click(picker);
    const retry='[data-read-error] [data-act="retry-read"]';
    await wait(()=>exists(retry),"Incomplete contemporary payload can retry");
    assert.equal(await exists("[data-qc-restart]"),false);
    for (const malformed of ["empty","wrong-grader"] as const) {
      await js("document.querySelector('[data-read-error]').setAttribute('data-previous-read','')");
      replyMode=malformed;await click(retry);
      await wait(()=>exists('[data-read-error]:not([data-previous-read]) [data-act="retry-read"]'),"Dropped measures and broken grader records keep the draft blocked");
      assert.equal(await exists(".qc-chooser"),false);
    }
    replyMode="unreadable";await click(retry);
    await wait(()=>js("document.querySelector('[data-read-error]')?.textContent.includes('read was interrupted')"),"Failed reads keep the actual error");
    replyMode="prior-release";await click(retry);
    await wait(()=>exists(".qc-chooser"),"Retry recovers this draft in place");
    await click('nav[aria-label="Quick comparison setup"] a[href="#compare"]');
    await wait(()=>exists(controls(rowB,"choice")),"Recovered previous measure mapping");
    await fill(controls(rowA,"evidence"),"reference");
    await fill("#qc-expected-answer","Verified Q2 figure.");
    assert.match(await text("document.querySelector('#qc-grade-status').textContent"),/Quit and reopen DASH/);
    assert.equal(await js("document.querySelector('#setup .go-button').disabled"),true);
    await fill(controls(rowA,"evidence"),"task-answer");
    replyMode="current";
    // The previous main ignored the new judge instructions and forwarded unrestricted case evidence.
    await js("delete state.graderInstructionsVersion;updateQuickGradingControls();true");
    assert.match(await text("document.querySelector('#qc-grade-status').textContent"),/Quit DASH completely and reopen/);
    assert.equal(await js("document.querySelector('#setup .go-button').disabled"),true);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n,0);
    await js("state.graderInstructionsVersion=1;updateQuickGradingControls();true");
    assert.equal(await text("document.querySelector("+q(controls(rowB,"choice"))+").value"),"saved:"+markerGrader);
    assert.ok(await js("document.querySelectorAll('#quick-models [data-remove]').length===2"));
    assert.equal(await js("document.querySelector('#setup .go-button').disabled"),false);
  } finally {optionProbe.mock.restore();}
  // Removing a mapped saved version uses the same persisted draft as the catalogue.
  await click(removeB);
  assert.equal(await js("quickGradePayload(quickGradePlan()).graderIds.includes("+q(markerGrader)+")"),false);
  assert.equal(await exists('[data-qc-extra-remove="'+markerGrader+'"]'),false);
  assert.deepEqual(await js("JSON.parse(localStorage.getItem("+q("dash.attachedGraders.v1.prompt:"+first.id)+")).mapped.find(m=>m.index===1)"),{index:1,id:null});
  await click("[data-qc-inspect]");
  assert.equal(await js("newQuickGradingPlan('different-prompt-version').inspectionOnly"),false,"Inspection consent belongs to one approved prompt");
  // Enter from the active setup, retain both lane IDs across reload, and attach through the real catalogue.
  const scopedLibrary="#graders/quick/"+first.id;
  const catalogueLink='#qc-grading a[href="'+scopedLibrary+'"]';
  await click(catalogueLink);
  await wait(()=>exists('nav[aria-label="Quick comparison setup"]'),"Quick return breadcrumb");
  assert.equal(await text("location.hash"),scopedLibrary);
  assert.equal(await text("document.querySelector('.qc-chooser h1').textContent"),"Graders for this comparison");
  assert.equal(await text("document.querySelector('.qc-return a').textContent"),"← Back to evaluation setup");
  assert.ok(await js("document.querySelector('.qc-return a').getBoundingClientRect().height>=44"));
  assert.ok(await js("document.querySelector('[data-quick-eligible] [data-quick-extra]')?.checkVisibility()"));
  assert.equal(await exists("#grader-authoring"),false,"A Quick detour starts at the compatible versions");
  const reloaded=once(win.webContents,"did-finish-load");
  win.webContents.reload();await reloaded;
  await wait(()=>exists('nav[aria-label="Quick comparison setup"]'),"Context after page reload");
  assert.equal(await js("quickGradingPlans.get("+q(first.id)+").inspectionOnly"),true,"Scoped catalogue reload restores an explicit answer-inspection preference");
  const attach='[data-use-version="'+markerGrader+'"] ';
  await reveal(attach+"[data-quick-extra]");await click(attach+"[data-quick-extra]");
  await wait(()=>exists(attach+"[data-quick-added]"),"One click adds this version without leaving the catalogue");
  assert.equal(await text("location.hash"),scopedLibrary);
  await reveal(attach+"[data-quick-attach]");await click(attach+"[data-quick-attach]");
  await wait(()=>exists(attach+"[data-quick-assignment]"),"Choose measure or additional grader");
  await click(attach+"[data-quick-cancel]");
  assert.equal(await js("document.querySelector("+q(attach+".gc-target")+").hidden"),true);
  await click(attach+"[data-quick-attach]");
  await fill(attach+"[data-quick-assignment]","1");
  const back='.qc-return a',stay='dialog[open] button[value=stay]',leave='dialog[open] button[value=leave]';
  await click(back);await click(stay);
  assert.equal(await text("document.activeElement.value"),"1");
  assert.equal(await text("location.hash"),scopedLibrary);
  await click(back);await click(leave);
  await wait(()=>exists(controls(rowA,"threshold")),"Return after discarding only the pending assignment");
  assert.equal(await text("document.querySelector("+q(controls(rowB,"choice"))+").value"),"skip");
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#quick-models [data-remove]'),e=>e.dataset.remove)"),
    ["lmstudio/"+models.lmstudio,"ollama/"+models.ollama]);
  assert.equal(await text("document.querySelector("+q(controls(rowA,"threshold"))+").value"),"0.8");
  assert.equal(await text("document.querySelector("+q(controls(rowA,"evidence"))+").value"),"task-answer");
  await click('#env a[href="'+scopedLibrary+'"]');await reveal(attach+"[data-quick-attach]");
  await click(attach+"[data-quick-attach]");await fill(attach+"[data-quick-assignment]","1");
  await click(attach+"[data-quick-confirm]");
  await wait(()=>exists(controls(rowB,"choice")),"Attach and return");
  assert.equal(await text("document.querySelector("+q(controls(rowB,"choice"))+").value"),"saved:"+markerGrader);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n,0);
  assert.equal(records().length,1);
  const privateRubric="Private QA note that must never be written to profile navigation storage.";
  const introduction=controls(rowA,"taskIntroduction");
  const proposedIntro=await text("document.querySelector("+q(introduction)+").value");
  assert.ok(proposedIntro.includes(metric));
  const editedIntro="Evaluate citation of the supplied receiving inspection record.";
  await fill(introduction,editedIntro);
  await fill(controls(rowA,"criteria"),privateRubric);
  const savedSetup=await text("localStorage.getItem('dash.quick-lineups.v1')");
  assert.ok(![privateRubric,approvedText,editedIntro,markerCriterion].some(privateText=>savedSetup.includes(privateText)));
  const reopened=once(win.webContents,"did-finish-load");
  win.webContents.reload();await reopened;
  await wait(()=>exists("[data-restore-quick-rubric]"),"Explicit recovery for a private custom rubric");
  assert.equal(await js("document.querySelector('#setup .go-button').disabled"),true);
  await reveal("[data-restore-quick-rubric]");await click("[data-restore-quick-rubric]");
  assert.ok(await js("document.querySelector('#setup .go-button').disabled"),"Recover both custom instructions before dispatch");
  await reveal("[data-restore-quick-introduction]");await click("[data-restore-quick-introduction]");
  await wait(()=>js("document.querySelector("+q(introduction)+")?.value==="+q(proposedIntro)),"Restored the proposed judge task");
  await reveal(introduction);await fill(introduction,editedIntro);
  await wait(()=>js("document.querySelector('#setup .go-button')?.disabled===false"),"Ready after restoring approved scoring rubric");
  assert.deepEqual(await js("window.dash.runProgress('previous-session',0,0)"),{kind:"refresh"},"Prior preload argument count");
  await click("#setup [data-weight-toggle]");
  try{
    hideJudgeInFreshInventory=true;
    const before=calls.length;
    const openJudgeReview=async()=>{
      await click("#setup .go-button");
      await wait(()=>js("document.querySelector('#judge-readiness')?.matches(':modal')"),"Judge readiness opens inside the run window");
      assert.equal(await js("document.activeElement?.value"),"fix");
      assert.ok((await text("document.querySelector('#judge-readiness ul').textContent")).includes(independentJudge));
      assert.ok(await js("document.querySelector('#judge-readiness').getBoundingClientRect().width<=innerWidth"));
    };
    await openJudgeReview();
    const client=win.webContents.debugger,attached=client.isAttached();
    if(!attached)client.attach();
    try {
      for(const type of ["keyDown","keyUp"])await client.sendCommand("Input.dispatchKeyEvent",{type,key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
    }finally{if(!attached)client.detach();}
    await wait(()=>js("document.activeElement===document.querySelector('#setup .go-button')"),"Escape returns focus to the enabled launch action");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n,0);
    assert.equal(calls.length,before);
    await openJudgeReview();
    await click('#judge-readiness button[value="fix"]');
    await wait(()=>js("document.querySelector('.run-stages [aria-current=step]')?.dataset.stageTarget==='graders' && document.activeElement===document.querySelector('.run-stages [aria-current=step]')"),"Fix setup opens and focuses the grader stage");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n,0);
    assert.equal(calls.length,before);
    assert.equal(await text("document.querySelector("+q(controls(rowB,"choice"))+").value"),"saved:"+markerGrader);
  }finally{hideJudgeInFreshInventory=false;}
  streamedCache.armed=true;streamedQuick.armed=true;
  await click("#setup .go-button");
  const studioId="lmstudio/"+models.lmstudio,ollamaId="ollama/"+models.ollama;
  const studioCounters='[data-current-usage="'+studioId+'"]',ollamaCounters='[data-current-usage="'+ollamaId+'"]';
  const liveField='[data-live-candidate="'+ollamaId+'"]',studioField='[data-live-candidate="'+studioId+'"]';
  const statusFor=(id:string)=>'[data-racer="'+id+'"] .candidate-race-state span';
  const visibleText=(selector:string)=>text("document.querySelector("+q(selector)+").textContent");
  await wait(()=>!!streamedCache.begin && !!streamedQuick.send,"Both providers received their candidate request before either responded");
  await wait(()=>js("document.querySelector("+q(studioCounters+" [data-cached-input]")+")?.textContent==='8'"),"LM Studio reports cached input before responding");
  assert.equal(await visibleText(studioCounters+" [data-input-count]"),"21");
  assert.equal(await visibleText(ollamaCounters+" [data-cached-input]"),"Pending","Cache usage belongs to the reporting candidate");
  assert.equal(await visibleText(statusFor(studioId)),"Waiting for response");
  assert.equal(await visibleText(statusFor(ollamaId)),"Waiting for response");
  const sendPart=streamedQuick.send;
  assert.ok(sendPart && streamedCache.begin && streamedCache.finish);
  const expectedContent=JSON.stringify(modelOutput("candidate",null,models.ollama));
  const studioContent=JSON.stringify(modelOutput("candidate",null,models.lmstudio));
  sendPart(0);
  await wait(()=>js("document.querySelector("+q(liveField)+")?.textContent==="+q(expectedContent.slice(0,4))),"First Ollama fragment stays in its lane");
  assert.equal(await visibleText(statusFor(studioId)),"Waiting for response","Another candidate's text cannot wake a waiting lane");
  assert.equal(await visibleText(statusFor(ollamaId)),"Generating");
  streamedCache.begin();
  await wait(()=>js("document.querySelector("+q(studioField)+")?.textContent==="+q(studioContent.slice(0,9))),"Concurrent LM Studio fragment stays in its lane");
  assert.equal(await visibleText(liveField),expectedContent.slice(0,4));
  await wait(()=>js("document.querySelector("+q(ollamaCounters+" [data-first-output]")+")?.textContent.includes('First visible output')"),"Provider supplied first visible output timing");
  assert.equal(await visibleText(ollamaCounters+" [data-output-count]"),"Pending","Ollama fragments supply no token counts");
  assert.equal(await visibleText(studioCounters+" [data-output-count]"),"2","Only LM Studio reported its intermediate output count");
  assert.match(await visibleText("[data-shared-device-power]"),/Pending/);
  await wait(()=>js("Array.from(document.querySelectorAll('.candidate-race-lane dash-planning-elapsed'),clock=>parseFloat(clock.textContent)).filter(seconds=>seconds>=1).length===2"),"Both elapsed clocks advance while the requests remain open");
  await verifyLiveRace(win.webContents,models.ollama,models.lmstudio);
  await js("document.querySelector("+q(liveField)+").dataset.qaIdentity='original'");
  sendPart(1);
  await wait(()=>js("document.querySelector("+q(liveField)+")?.textContent==="+q(expectedContent.slice(0,8))),"Independent cursor appends only new text");
  assert.equal(await js("document.querySelector("+q(liveField)+").dataset.qaIdentity"),"original","Streaming keeps both response panels mounted");
  streamedCache.finish();
  await wait(()=>js("document.querySelector("+q(statusFor(studioId))+")?.textContent==='Response saved'"),"One provider finishes while the other remains active");
  assert.equal(await visibleText(statusFor(ollamaId)),"Generating");
  assert.equal(await visibleText(liveField),expectedContent.slice(0,8),"Structural refresh restores the active candidate's partial text");
  sendPart(2);
  const quick = await completedRun(1);
  assert.ok(quick.scorecard?.rows.length,"Quick launch pinned the weighted criteria");
  assert.equal(quick.mode, "quick");
  const developerFacts=await text("developerPage("+q(quick.id)+").then(html=>new DOMParser().parseFromString(html,'text/html').body.textContent)");
  assert.match(developerFacts,/Live inference/);
  assert.match(developerFacts,/Cached input tokens/);
  assert.match(developerFacts,/DASH device energy \(est\.\)/);
  assert.match(developerFacts,/Remote server energy is unavailable/);
  await wait(()=>js("document.querySelector('[data-shared-device-power]')?.textContent.includes('12 J · 1.5 s sampled')"),"Parallel run saves one whole-device energy measurement");
  await wait(()=>js("!document.querySelector('[data-current-usage]')"),"Both candidates have a saved receipt");
  assert.deepEqual(await js("window.dash.detail("+q(quick.id)+").then(r=>r.results.map(c=>[c.candidateId,c.telemetry?.cached_input_tokens ?? null]).sort())"),[[studioId,8],[ollamaId,null]],"Each saved candidate keeps its provider’s cache count");
  assert.equal(await js("window.dash.performance("+q(quick.id)+").then(p=>p.candidates.every(c=>c.energyCount===0))"),true,"Parallel lanes cannot claim individual whole-device energy");
  assert.equal(await js("JSON.parse(localStorage.getItem('dash.quick-lineups.v1')).active"),null,"Dispatch retires the active draft");
  assert.equal(quick.prompt, approvedText);
  assert.deepEqual(quick.candidates.map(c => c.model).sort(), Object.values(models).sort());
  const candidateRequests = calls.filter(c => c.stage === "candidate");
  assert.equal(candidateRequests.length, 2);
  for (const { body } of candidateRequests) {
    assert.ok(body.messages.some(m => m.content.includes(approvedText)));
    assert.equal(body.options?.num_predict ?? body.max_tokens, 180);
  }
  assert.equal(quick.approvedPromptId, first.id);
  assert.ok(first.planningAttempts?.every(a=>a.energy?.estimated_energy_j===12 && a.energy.sampled_seconds===1.5));
  assert.deepEqual(quick.approvedPrompt, first, "Persist the exact reviewed prompt, agents, and revisions with the run");

  const scoredRequests=calls.filter(call=>call.stage==="geval-score");
  for(const call of scoredRequests){
    const payload=z.strictObject({input:z.array(z.object({role:z.string(),content:z.string()})),output:z.string()}).parse(call.brief);
    assert.ok(payload.input.some(turn=>turn.content.includes(approvedText)));
    assert.ok(payload.output===studioContent || payload.output===expectedContent);
  }
  const quickRecords = gradedDetail.parse(await js("window.dash.detail(" + q(quick.id) + ")"));
  const business=quick.graders.filter(g=>!g.library?.automatic);
  assert.equal(business.length,2);
  const judged=business.find(g=>g.type==="opik");
  assert.ok(judged);
  assert.deepEqual(quick.measureGraders?.map(r=>[r.metric,r.criterion,r.graderId,r.graderVersion]),
    [[metric,criterion,judged.id,judged.version],[markerMetric,markerCriterion,markerGrader,1]]);
  assert.equal(judged.threshold,.8);
  assert.equal(judged.type,"opik");
  assert.equal(judged.taskIntroduction,editedIntro);
  assert.match(judged.opikEngine ?? "",/^opik-js@/);
  const baselines=quick.graders.filter(g=>g.type==="catalog");
  assert.deepEqual(baselines.map(g=>g.ruleKey).sort(),["completion","response-present"]);
  assert.ok(baselines.every(g=>g.library?.automatic));
  assert.equal(calls.filter(c=>c.stage==="geval-score").length,2);
  const businessScores=quickRecords.assessments.filter(a=>a.graderId===judged.id);
  assert.ok(businessScores.every(a=>a.evaluator===judged.opikEngine));
  assert.equal(businessScores.length,2);
  assert.deepEqual(businessScores.map(a=>a.value).sort(),[0,1]);
  for(const baseline of baselines)assert.equal(quickRecords.assessments.filter(a=>a.graderId===baseline.id).length,2);
  assert.ok(quickRecords.results.every(r=>r.guardrail.status==="unverified" && r.guardrail.outputReserve===180));
  assert.deepEqual(calls.filter(c => ["analyzer","reporter"].includes(c.stage)).map(c=>c.stage), ["analyzer","reporter"]);
  assert.equal(quickRecords.report.assistance.analyzer.status,"verified");
  assert.equal(quickRecords.report.assistance.reporter.status,"verified");
  const markerScores=quickRecords.assessments.filter(a=>a.graderId===markerGrader);
  assert.deepEqual(markerScores.map(a=>a.value).sort(),[0,1]);
  assert.equal(quickRecords.report.verdict,"tie");
  assert.equal(quickRecords.report.winnerId,null);
  assert.ok(quickRecords.report.metrics.some(m=>m.method==="opik-judge"));
  await wait(() => exists('.er-report[data-verdict="tie"]'), "Different measures add up to equal weighted totals");
  assert.ok(await js("document.querySelector('.er-response-card').textContent.includes("+q(editedIntro)+")"),"Shared report includes the pinned judge task");
  const scoreBreakdown=await js(`(() => {
    const report=structuredClone(current.report),metric=report.metrics.find(m=>!m.informational),key=metric.builtIn?'@scenario':metric.id;
    const first=metric.caseScores[0];metric.caseScores=[{...first,caseId:'one',values:first.values.map(v=>({...v,score:0}))},{...first,caseId:'two',values:first.values.map((v,i)=>({...v,score:i?null:1}))}];
    report.caseCount=2;const card=structuredClone(report.scorecard);card.policy.rows=[{key,weight:100,mandatory:false}];
    card.lanes[0].score=.5;card.lanes[1].score=null;card.lanes[1].missing=[{key,caseId:'two'}];
    const house=document.createElement('div');house.innerHTML=cardBreakdown(card,report);return [...house.querySelectorAll('tbody tr:first-child td:nth-child(2)')].map(c=>c.textContent);
  })()`);
  assert.ok(Array.isArray(scoreBreakdown) && scoreBreakdown.includes("50 / 100") && scoreBreakdown.includes("Unscored · 1 / 2 cases"));
  const callsBeforeReweight=calls.length;
  await js(`(() => {const f=document.querySelector('[data-reweight-run]');const points=f.querySelectorAll('[data-points]');points[0].value='80';points[1].value='20';f.requestSubmit()})()`);
  await wait(()=>js("Array.from(document.querySelectorAll('.er-policy summary')).some(s=>s.textContent.includes('Weighted comparison'))"),"Separate comparison from saved scores");
  assert.equal(calls.length,callsBeforeReweight,"Reweighting never dispatches a model");
  assert.ok(await exists('.er-report[data-verdict="tie"]'));
  const comparison=".er-measure-comparison";
  await reveal(comparison);
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.er-measure-comparison [role=meter]'),m=>m.getAttribute('aria-valuenow'))"),["0","1","1","0"]);
  assert.equal(await js("Array.from(document.querySelectorAll('.er-metric-section')).find(s=>s.querySelector('h3')?.textContent==='Response diagnostics')?.querySelectorAll('.er-equal').length"),2);

  assert.equal(await js("document.querySelectorAll('.er-response-actions>a[href^=\"#run/\"]').length"),2);
  assert.equal(await js("Array.from(document.querySelectorAll('.er-response-card > .report-disclosure')).every(panel=>!panel.open)"),true,"Outputs appear before optional per-case scoring evidence");
  await js("document.querySelectorAll('.er-response-card > .report-disclosure > summary').forEach(summary=>summary.click())");
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.racer-header'),h=>h.dataset.livery)"),["scarlet","teal"]);
  assert.ok(await js("Array.from(document.querySelectorAll('.er-response-card')).every(c=>c.querySelector('.racer-header h3')?.textContent && c.querySelector('.response-timing')?.textContent.includes('Request to completion'))"));
  assert.deepEqual(await js("Array.from(document.querySelectorAll("+q(comparison+" tbody tr")+")).map(row=>Array.from(row.querySelectorAll('td')).slice(1).map(cell=>cell.innerText))"),
    [["0 / 1\nBelow threshold","1 / 1\nPassed"],["1 / 1\nPassed","0 / 1\nBelow threshold"]]);
  await route("history/"+quick.id);
  await wait(()=>exists('a[href="#series/add/'+quick.id+'"]'),"Saved result links to Run series");
  const quickHistory=await js("window.dash.detail("+q(quick.id)+").then(r=>r.lineage)");
  const baselineId=z.object({seriesId:z.string(),version:z.literal(1),baselineRunId:z.literal(quick.id),parentRunId:z.null()}).parse(quickHistory).seriesId;
  const quickGroup='#history-run [data-run-group="'+baselineId+'"]';
  assert.match(await visibleText(quickGroup),/Baseline · v1/);
  assert.ok(!(await exists(quickGroup+' a[href^="#series/"]')),"One version takes one history row");
  await click('a[href="#series/add/'+quick.id+'"]');
  await wait(()=>exists("[data-series-form]"),"Choose the baseline candidate");
  await fill("[name=seriesName]","Synthetic bearing revisions");
  failSeriesSave=true;
  await click("[data-series-form] button[type=submit]");
  await wait(()=>js("document.querySelector('[data-series-form] [role=status]').textContent.includes('Synthetic series save')"),"Failed save preserves series name and choices");
  assert.equal(await text("document.querySelector('[name=seriesName]').value"),"Synthetic bearing revisions");
  failSeriesSave=false;
  let releaseSeries=()=>{};
  const pendingSeries={channel:"dash:saveRunSeries",received:0,gate:new Promise<void>(resolve=>{releaseSeries=resolve;})};
  pausedSave=pendingSeries;
  try{
    await click("[data-series-form] button[type=submit]");
    await wait(()=>pendingSeries.received===1,"Series save pending");
    assert.ok(await js("Array.from(document.querySelectorAll('[data-series-form] input,[data-series-form] select,[data-series-form] button')).every(c=>c.disabled)"));
    await js("document.querySelector('[data-series-form]').requestSubmit()");
    assert.equal(pendingSeries.received,1);
  }finally{pausedSave=null;releaseSeries();}
  await wait(()=>exists(".series-entry"),"Series shows the pinned baseline");
  assert.equal(await js("document.querySelectorAll('.series-entry').length"),2);
  assert.ok(await js("document.querySelector('.series-overview').textContent.includes('Models on the same task')"));
  const seriesRoute=await text("location.hash");
  assert.ok(seriesRoute.startsWith("#series/"));assert.ok(await exists('#work a[href="#series"]'));
  await js("(() => {const select=document.querySelector('[name=seriesRun]');select.value="+q(quick.id)+";select.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await wait(()=>js("document.querySelector('[name=seriesCandidate]')?.options.length===2"),"Two saved candidates available");
  const nextCandidate=await text("document.querySelector('[name=seriesCandidate]').options[1].value");
  await js("document.querySelector('[name=seriesCandidate]').value="+q(nextCandidate));
  await js("document.querySelector('[data-series-form]').dataset.testBeforeAttach='true'");
  await click("[data-series-form] button[type=submit]");
  await wait(()=>js("!document.querySelector('[data-test-before-attach]') && document.querySelectorAll('.series-entry').length===2"),"Saved both distinct lanes and refreshed their series");
  await click("[data-series-action=baseline]");
  await wait(()=>js("document.querySelector('[data-series-action=remove]')?.dataset.memberCandidate!=="+q(nextCandidate)),"Repin the baseline");
  await route("history/"+quick.id);
  const firstGroup=seriesRoute.slice("#series/".length);
  const secondGroup="88000000-0000-4000-8000-000000000002";
  await js("window.dash.saveRunSeries("+q({action:"create",id:secondGroup,name:"Second synthetic series",runId:quick.id,candidateId:nextCandidate,label:"",includePeers:true})+")");
  await route("history/"+quick.id+"/"+firstGroup);
  const groupRow=(group:string)=>'#history-run a[href="#history/'+quick.id+'/'+group+'"]';
  await wait(()=>exists(groupRow(firstGroup)),"History groups linked runs by series");
  assert.equal(await js("document.querySelectorAll("+q(groupRow(firstGroup))+").length"),1,"Two lanes get one run row");
  assert.ok(await exists(groupRow(secondGroup)));
  assert.ok(await exists(groupRow(firstGroup)+'[aria-current="page"]'));
  assert.ok(!(await exists('#history-run select')));
  const fallbackList=await js("(() => {const run={id:'legacy',title:'Legacy run',created:'2026-01-01',status:'completed',mode:'dataset',fixture:false};return historyRunBrowser([run],{message:'Reopen to load groups'},run.id)})()");
  assert.match(String(fallbackList),/Series unavailable/);
  assert.ok(String(fallbackList).includes('href="#history/legacy"'));
  assert.doesNotMatch(String(fallbackList),/Independent runs/);
  await click(groupRow(secondGroup));
  await wait(()=>exists(groupRow(secondGroup)+'[aria-current="page"]'),"Selected occurrence stays in its own group");
  const businessMetric=quickRecords.report.metrics.findIndex(m=>m.method==="opik-judge");
  const evidenceSelector='.er-evidence[data-metric-index="'+businessMetric+'"]';
  await route("history/"+quick.id);
  const historyReason='.history-report a[href="#run/'+quick.id+'/measure/'+businessMetric+'"]';
  await wait(()=>exists(historyReason),"Run history links this metric to its case evidence");
  await click(historyReason);
  await wait(() => js("document.querySelector("+q(evidenceSelector+"[open]")+")?.innerText.includes('lacks the required evidence')"), "Saved judge rationale");
  assert.ok(await js("document.activeElement.matches("+q(evidenceSelector+" > summary")+") && document.activeElement.checkVisibility()"),"Metric links focus the visible grader evidence");
  await click(evidenceSelector+" a");
  await wait(() => exists('[data-guardrail="unverified"]'), "Per-response capacity evidence");
  await route("roles/industry");
  const role = 'form[data-wf-role][data-domain="Manufacturing"][data-role="expert"]';
  const area = role + ' textarea[name="instructions"]';
  await wait(() => exists(area), "Manufacturing expert editor");
  const prior = await text("document.querySelector(" + q(area) + ").value");
  await fill(area, prior + "\n" + roleEdit);
  await click(role + " button[type=submit]");
  await wait(() => db.prepare("SELECT MAX(version) AS v FROM outcome_agent_roles WHERE domain=? AND role=?").get("Manufacturing","expert")?.v === 2, "Saved revised role");
  await route("prompts");
  await click('[data-wf-use="' + first.id + '"]');
  await wait(() => exists(pick("ollama")), "Reused approved prompt");
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#quick-models [data-remove]'),e=>e.dataset.remove)"),
    ["lmstudio/"+models.lmstudio,"ollama/"+models.ollama],"Reusing this prompt version preserves its original lanes");
  assert.equal(calls.filter(c => c.stage === "expert").length, 1, "Reuse must preserve the approved prompt");
  await route("prompts");
  await click('[data-wf-revise="' + first.id + '"]');
  await wait(()=>exists('[name="wf-domain"]:checked'),"Revision domain source");
  assert.equal(await js("document.querySelector('[name=wf-domain]:checked').value"),"","An inferred label stays automatic while revising.");
  await click("#wf-design");await generateCriteria();
  await click("#wf-approve");
  await wait(() => records().length === 2, "Saved revision");
  await wait(()=>exists("#quick-models"),"New approved revision ready");
  assert.equal(await js("document.querySelectorAll('#quick-models [data-remove]').length"),0,"A new prompt version starts with its own lineup");
  const second = records()[1];
  assert.equal(second.familyId, first.familyId);
  assert.equal(second.parentId, first.id);
  assert.equal(second.version, 2);
  assert.equal(first.agents?.find(a => a.role === "expert")?.version, 1);
  assert.equal(second.agents?.find(a => a.role === "expert")?.version, 2);
  assert.ok(calls.filter(c => c.stage === "expert").at(-1)?.body.messages[0].content.includes(roleEdit));
  assert.deepEqual(records()[0], first, "Revision preserves the approved original");

  await route("new");await chooseSaved();
  const scenario = z.string().parse(db.prepare("SELECT id FROM datasets WHERE pack='earnings' ORDER BY rowid LIMIT 1").get()?.id);
  await fill("#pack", "earnings");
  await fill("#ds", scenario);
  const directChoice = '#dataset-models [data-model="ollama/' + models.ollama + '"]';
  await wait(() => exists(directChoice), "Dataset starting line");
  await verifyRosterDestinations();
  assert.equal(await js("document.querySelector('[data-picker-submit=dataset]').disabled"), true);
  assert.equal(await js("document.querySelectorAll('#dataset-models [data-model][aria-pressed=true]').length"), 0);
  await fill("#model-search", models.ollama);
  await click(directChoice);
  await fill("#model-search", "");
  assert.equal(await js("document.querySelector('[data-picker-submit=dataset]').disabled"), false);
  await verifyPendingGraderDesign("#dataset-run-form","dataset:"+scenario);
  const directStart = calls.length;
  // A hard input cap cannot dispatch to the simulated Ollama connection.
  await fill('#dataset-run-form [name="inputCap"]',"8");
  await click(datasetGo);
  await wait(() => exists('[data-guardrail="blocked"]'), "Blocked dataset preflight evidence");
  assert.equal(calls.length,directStart, "Failing preflight must not call the candidate");
  await route("new");await chooseSaved();
  await fill('#dataset-run-form [name="inputCap"]',"");
  if (!await js("document.querySelector(" + q(directChoice) + ").matches('[aria-pressed=true]')")) await click(directChoice);
  // A configured hosted destination uses the same picker and receives only model-visible inputs.
  await js("api.saveEndpoint({section:'Hosted',model:'qa-hosted',baseUrl:'http://127.0.0.1:9900/v1',key:''}).then(()=>render())");
  const hosted = '#dataset-models [data-model^="compatible/"]';
  await click(hosted);
  assert.equal(await js("document.querySelectorAll('#dataset-models .grid-slot.occupied').length"), 2);
  assert.equal(await js("document.querySelector('#dataset-models [data-model^=lmstudio]').disabled"), true);
  await checkRosterColors();
  await verifyDatasetGradingRecovery();
  await click("#dataset-run-form [data-weight-toggle]");
  await click(datasetGo);
  const native = await completedRun(2);
  assert.ok(native.scorecard?.rows.some(row=>row.key==="@scenario"),"Dataset launch pinned the shared scorecard");
  assert.equal(native.datasetId, scenario);
  assert.equal(native.candidates.length, 2);
  assert.equal(native.approvedPromptId, null);
  assert.equal(native.promptSource, "dataset");
  assert.equal(records().length, 2, "A direct dataset run needs no new prompt catalogue revision");
  const nativeCalls = calls.slice(directStart);
  assert.deepEqual(nativeCalls.filter(c=>c.stage!=="expert-log").map(c=>c.stage), [...native.candidates.flatMap(()=>native.caseIds.map(()=>"candidate")), "analyzer", "reporter"],
    "A native dataset sends its cases directly before both agents review the scores");
  for (const {body} of nativeCalls.filter(c=>c.stage==="candidate")) {
    assert.ok(body.format ?? body.response_format?.json_schema?.schema);
    assert.equal(body.messages[0].content, native.effectiveSystem);
    assert.doesNotMatch(body.messages.map(m=>m.content).join("\n"), /"gold":/);
  }
  await route("run/"+native.id);
  const nextDataset='[data-dataset-next="'+native.id+'"]';
  await wait(()=>exists(nextDataset),"Open a new version from the completed native Dataset report");
  assert.equal((await visibleText(nextDataset)).trim(),"Start next iteration");
  const beforeDatasetVersion=calls.length;
  await click(nextDataset);
  await wait(()=>exists("#dataset-run-form"),"Continue the original dataset in shared setup");
  assert.deepEqual(await js("selectedModels('dataset')"),native.candidates.map(c=>c.id));
  assert.match(await visibleText(".run-version-context"),/from Iteration · v2/,"The earlier blocked attempt stays the baseline when the operator fixes the setup and launches again");
  assert.equal(await js("workflows.dataset.lineageParentId"),native.id);
  assert.equal(await js("draftCard('dataset').enabled"),true);
  assert.equal(await js("document.querySelector('[data-sampling=topK]').disabled"),true,"The hosted lane has unverified overrides");
  await click('#dataset-models [data-remove^="compatible/"]');
  assert.equal(await js("document.querySelector('[data-sampling=topK]').disabled"),false);
  await checkSetupHelp("dataset");
  await fill("[data-sampling=topK]","12");await click(hosted);
  assert.match(await visibleText("#qc-launch-state"),/Top-k is unavailable/);
  assert.equal(await js("document.querySelector('[data-picker-submit=dataset]').disabled"),true);
  await click("[data-sampling-reset]");
  assert.equal(await js("document.querySelector('[data-picker-submit=dataset]').disabled"),false);
  const busyStatuses=await js(`(() => {
    const active=state.active,busy=workflows.dataset.busy,scope=gradeDesignerDraft(activeDatasetGraderScope()),design=scope.busy;
    const read=()=>{updateDatasetGradingControls();return [document.querySelector('[data-picker-submit=dataset]').disabled,document.getElementById('qc-launch-state').innerText]};
    try{state.active="example";const running=read();state.active=active;scope.busy=true;const designing=read();scope.busy=design;workflows.dataset.busy="design";return [running,designing,read()]}
    finally{state.active=active;workflows.dataset.busy=busy;scope.busy=design;read()}
  })()`);
  assert.deepEqual(busyStatuses,[[true,"Wait for the active run to finish."],[true,"Wait for the current preparation to finish."],[true,"Wait for the current preparation to finish."]]);
  assert.equal(calls.length,beforeDatasetVersion,"Opening next dataset version dispatches no inference");
  await click("#wf-variant");await fill("#wf-objective","Temporary variant before returning to case instructions.");
  await click("#dataset-native");await click("dialog button[value=leave]");
  await wait(()=>exists("#dataset-run-form"),"Discard the new variant and return to the original case instructions");
  assert.equal(await js("workflows.dataset.lineageParentId"),native.id,"Switching instructions keeps the selected history parent");
  assert.equal(calls.length,beforeDatasetVersion);
  await route("run/"+native.id);await wait(()=>exists(nextDataset),"Open the original run again");
  await click(nextDataset);await wait(()=>exists("#dataset-run-form"),"Restore candidate and grader selections from the source run");
  await click("#wf-variant");
  await fill("#wf-objective", "Identify which reported financial facts need analyst verification.");
  const start = calls.length;
  await click("#wf-suggest");
  await wait(() => exists("#wf-criteria"), "Dataset suggestions");
  assert.match(await text("document.querySelector('#wf-measure-fields').textContent"), /AI expert.*Review and edit them before drafting/);
  await click("#wf-design");
  await wait(() => exists("#wf-prompt"), "Dataset prompt review");
  await inspectReachedSteps("dataset","review");
  const proposalCalls = calls.slice(start);
  assert.deepEqual(proposalCalls.map(c => c.stage), ["expert", "audit", "implementer"]);
  for (const call of proposalCalls) {
    if (call.stage==="audit") {
      assert.doesNotMatch(JSON.stringify(call.brief),/"(case_id|rows|gold|sme_rationale)":/);
      continue;
    }
    const brief = datasetBrief.parse(call.brief);
    assert.equal(brief.dataset.datasetId, undefined, "Catalogue IDs are not task evidence");
    assert.ok(brief.dataset.outputSchema);
    assert.equal(brief.dataset.rows, undefined);
    assert.equal(brief.dataset.gold, undefined);
    assert.doesNotMatch(JSON.stringify(brief), /"case_id":/);
  }
  await click("#wf-approve");
  const selected = '#dataset-models [data-model="ollama/' + models.ollama + '"]';
  await wait(()=>exists(selected),"Approved variant uses the shared roster");
  assert.deepEqual(await js("selectedModels('dataset')"),native.candidates.map(c=>c.id),"Revising an iteration's prompt preserves its source candidates");
  await click('#dataset-models [data-remove^="compatible/"]');
  await inspectReachedSteps("dataset","setup");
  const variantId=records().at(-1)?.id;
  assert.ok(variantId);
  const gemmaId="ollama/"+independentJudge;
  const variantDesigner='[data-gd-scope="prompt:'+variantId+'"] ';
  await click('#dataset-models [data-model="'+gemmaId+'"]');
  await reveal(variantDesigner+'[data-gd-action=design]');
  await click(variantDesigner+'[data-gd-action=design]');
  const variantJudge=variantDesigner+'[data-gd-field=judgeId]';
  await wait(()=>exists(variantJudge),"Design a chat grader from the approved Dataset prompt");
  assert.equal(await value(variantJudge),"","Gemma in this dataset's roster cannot judge its own prompt variant");
  await click(variantDesigner+'[data-gd-action=discard]');
  await click('#dataset-models [data-remove="'+gemmaId+'"]');
  const variantRoute=await openDatasetGraderCatalogue(scenario);
  assert.ok(variantRoute.endsWith("/"+encodeURIComponent(variantId)),"The catalogue URL identifies the approved variant");
  const variantReloaded=once(win.webContents,"did-finish-load");
  win.webContents.reload();await variantReloaded;
  await wait(()=>exists(".qc-return a"),"Approved-variant grader catalogue survives reload");
  await click(".qc-return a");await wait(()=>exists(datasetGo),"Return to the approved dataset variant");
  await verifyRosterDestinations();
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#dataset-models [data-remove]'),el=>el.dataset.remove)"),["ollama/"+models.ollama]);
  await verifyDatasetGradingRecovery();
  await click(datasetGo);
  const dataset = await completedRun(3);
  assert.equal(dataset.candidates.length, 1);
  assert.equal(dataset.promptSource, "approved-variant");
  assert.equal(dataset.datasetId, scenario);
  assert.equal(dataset.industry, "Financial Services");
  assert.equal(dataset.fixture, false);
  const datasetPrompt = records().at(-1);
  assert.ok(datasetPrompt);
  assert.equal(datasetPrompt.domain, "Financial Services");
  assert.equal(z.object({datasetId:z.string()}).parse(datasetPrompt.dataset).datasetId, scenario);
  assert.equal(dataset.approvedPromptId, datasetPrompt.id);
  const dispatched = calls.slice(start).filter(c => c.stage === "candidate");
  assert.equal(dispatched.length, dataset.caseIds.length);
  for (const { body } of dispatched) {
    assert.deepEqual(body.format, datasetBrief.parse(proposalCalls[0].brief).dataset.outputSchema);
    assert.ok(body.messages.some(m => m.content.includes(datasetPrompt.prompt)));
    assert.doesNotMatch(JSON.stringify(body.messages), /\\"gold\\":/);
  }
  await route("run/" + dataset.id);
  await click('[data-source-run="' + dataset.id + '"]');
  const beforeRefinement = calls.length;
  await click("#wf-design");
  await wait(() => exists("#wf-prompt"), "Run-informed prompt review");
  const stages=calls.slice(beforeRefinement);
  assert.ok(stages.some(call=>call.stage==="expert"));
  for (const call of stages) {
    if (call.stage!=="expert") {
      assert.doesNotMatch(JSON.stringify(call.brief),/"scored"|"gold"|"case_id"|Hold for drawing review/);
      continue;
    }
    const brief = priorRunBrief.parse(call.brief);
    assert.equal(brief.priorRun.id, dataset.id);
    assert.equal(brief.priorRun.candidates[0].scored, dataset.caseIds.length);
    assert.doesNotMatch(JSON.stringify(brief.priorRun), /Hold for drawing review|gold/);
  }
  // Create and revise one grader as an operator would. The scoring server and
  // credential are synthetic; the IPC, validation, version store and UI are real.
  process.env.OPENROUTER_API_KEY="synthetic-workflow-smoke-key";
  const localAlias="qa/decision", localQuestions:string[]=[];
  const wrongRevision="Accept S1 at 10.04 mm under drawing A’s 10.05 mm limit.";
  let lastLocalCriterion="";
  const checkpoint=mkdtempSync(path.join(profile,"synthetic-checkpoint-"));
  let mlxGrades=0,sampleGate:Promise<void>|undefined;
  const server=createServer(async(req,res)=>{
    res.setHeader("content-type","application/json");
    if(req.method==="GET" && req.url==="/health"){
      res.end(JSON.stringify({status:"healthy",loaded_models:{decision:{model:checkpoint,model_kind:"decision",adapter:null}}}));return;
    }
    if(req.method==="POST" && req.url==="/v1/decisions"){
      let raw="";
      for await(const chunk of req)raw+=String(chunk);
      try{
        const {model}=z.object({model:z.literal(checkpoint)}).parse(JSON.parse(raw));
        mlxGrades++;
        res.end(JSON.stringify({model,answers:{criterion:{type:"bool",value:true,probability:.94}},usage:{input_tokens:12,output_tokens:0}}));
      }catch{res.statusCode=400;res.end("{}");}
      return;
    }
    if(req.method==="GET" && req.url==="/v1/models"){
      res.end(JSON.stringify({data:[{id:localAlias,architecture:{output_modalities:["decisions"]}}]}));return;
    }
    if(req.method==="POST" && req.url==="/v1/systemone"){
      let body="";
      for await(const chunk of req)body+=String(chunk);
      try {
        const question=decisionQuestion.parse(JSON.parse(body));
        assert.equal(question.model,localAlias);
        localQuestions.push(question.state);
        lastLocalCriterion=question.questions.criterion.instructions;
        if(sampleGate)await sampleGate;
        let probability=.92;
        if(question.state.includes("UNCERTAIN"))probability=.5;
        if(question.state.includes(wrongRevision))probability=.08;
        res.end(JSON.stringify(decisionAnswer(localAlias,probability)));
      } catch {res.statusCode=400;res.end("{}");}
      return;
    }
    res.statusCode=404;res.end("{}");
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    const address=server.address();
    assert.ok(address && typeof address!=="string");
    decisionOrigin="http://127.0.0.1:"+address.port;
    await route("graders");
    await wait(()=>exists("#grade-create"),"Grader editor");
    assert.equal(await exists(".run-stages"),false,"A standalone grader has no evaluation stage rail");
    win.setContentSize(390,720);
    await wait(()=>js("innerWidth<=400"),"Phone-width catalog");
    assert.ok(await js("document.documentElement.scrollWidth<=innerWidth+1"),"Catalog fits a phone viewport");
    assert.ok(await js("document.querySelector('[data-grade-run]').getBoundingClientRect().height>=44"),"Touch-size catalog action");
    const shelfNames=await js("Array.from(document.querySelectorAll('.gc-shelf-head h4'),h=>h.textContent)");
    assert.deepEqual(shelfNames,["Financial Services","Manufacturing"]);
    assert.ok(await js("Array.from(document.querySelectorAll('.gc-shelf-head use')).every(u=>document.getElementById(u.getAttribute('href').slice(1)) && u.getBoundingClientRect().width>0)"),"Industry icons render in the catalogue");
    assert.ok(await js("document.querySelector('.gc-section').dataset.catalogScope==='industry' && !!document.querySelector('.gc-section[data-catalog-scope=customer]')"),"Industry catalogue and personal versions are separate");
    assert.ok(await js("!!(document.querySelector('#grader-authoring').compareDocumentPosition(document.querySelector('.gc-section')) & Node.DOCUMENT_POSITION_FOLLOWING)"),"Create a grader stays above the catalogue");
    for(const name of ["Inspection evidence coverage","Earnings context coverage"]) {
      const cardScoring=await text("Array.from(document.querySelectorAll('.gc-industry .gc-card')).find(c=>c.querySelector('.gc-revision-head strong').textContent==="+q(name)+").querySelector('.gc-detail-body').textContent");
      assert.match(cardScoring,/fraction of verified fields matched.*Partial matches earn partial credit/);
      assert.doesNotMatch(cardScoring,/1 when the check passes, 0 when it fails/);
    }
    const firstCard=".gc-industry .grader-row";
    assert.deepEqual(await js("Array.from(document.querySelector("+q(firstCard)+").querySelectorAll('.gc-use > button'),b=>b.textContent)"),["Create Version","Test","Use in Run"]);
    assert.ok(await js("Array.from(document.querySelector("+q(firstCard)+").querySelectorAll('.gc-use > button')).every(b=>b.getBoundingClientRect().height>=44)"),"Compact catalogue actions are touch sized");
    const detailsButton=firstCard+" [data-grader-details]";
    const expanded=()=>js("document.querySelector("+q(detailsButton)+").getAttribute('aria-expanded')==='true'");
    const detailsPoint=async()=>z.object({x:z.number(),y:z.number()}).parse(await js("(() => {const b=document.querySelector("+q(detailsButton)+");b.scrollIntoView({block:'center'}); const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()"));
    const keyboard=(key:string)=>js("document.querySelector("+q(detailsButton)+").dispatchEvent(new KeyboardEvent('keydown',{key:"+q(key)+",bubbles:true}));true");
    wc.debugger.attach("1.3");
    try{
      for(const width of [1280,390]) {
        win.setContentSize(width,720);
        await wait(()=>js("innerWidth==="+width),"Catalogue width "+width);
        await wc.debugger.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",x:0,y:0});
        const button=firstCard+" [data-grade-run]";
        const position=()=>js("(() => {const r=document.querySelector("+q(button)+").getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
        await js("document.querySelector("+q(button)+").scrollIntoView({block:'center'});true");
        const before=z.object({x:z.number(),y:z.number()}).parse(await position());
        await wc.debugger.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",...before});
        assert.deepEqual(await position(),before,"Hover keeps the catalogue action at its original coordinates");
        assert.ok(await js("document.elementFromPoint("+before.x+","+before.y+")?.closest('[data-grade-run]')===document.querySelector("+q(button)+")"),
          "Use in Run remains clickable at "+width+" px");
        assert.equal(await expanded(),false);
      }
      await wc.debugger.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",...await detailsPoint()});
      assert.equal(await expanded(),false);
      assert.ok(await js("document.querySelector("+q(detailsButton)+").title.length>0"));
      await wc.debugger.sendCommand("Emulation.setFocusEmulationEnabled",{enabled:true});
      await js("document.querySelector("+q(detailsButton)+").focus();true");
      assert.equal(await expanded(),false,"Focusing the disclosure leaves the catalogue in place");
      for(const type of ["keyDown","keyUp"]) await wc.debugger.sendCommand("Input.dispatchKeyEvent",{type,key:"Enter",code:"Enter",windowsVirtualKeyCode:13,...(type==="keyDown" ? {text:"\r"} : {})});
      await wait(expanded,"Enter reveals the full scoring rubric");
      await keyboard("Escape");await wait(async()=>!(await expanded()),"Keyboard dismisses grader details");
      await js("document.activeElement.blur();true");
      await wc.debugger.sendCommand("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:1});
      try{
        await wc.debugger.sendCommand("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[await detailsPoint()]});
        await wc.debugger.sendCommand("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
        await wait(expanded,"Touch opens the grader details");
      }finally{await wc.debugger.sendCommand("Emulation.setTouchEmulationEnabled",{enabled:false});}
      await keyboard("Escape");
    }finally{wc.debugger.detach();}

    win.setContentSize(1280,850);
    const gridTracks=(selector:string)=>js("getComputedStyle(document.querySelector("+q(selector)+")).gridTemplateColumns.split(' ').length");
    const generalGrid='[data-catalog-scope="general"] > .gc-grid';
    const templateGrid='[data-catalog-scope="general"] .gc-templates .gc-grid';
    await wait(()=>js("innerWidth>1000"),"Desktop-width grader collections");
    assert.ok(Number(await gridTracks(generalGrid))>=2,"General grader families are side by side");
    assert.ok(Number(await gridTracks(templateGrid))>=2,"Native metric templates share the grid");
    const groundingTemplate='.gc-template:has([data-grade-template="hallucination"])';
    await click(groundingTemplate+" [data-grader-details]");
    assert.match(await text("document.querySelector("+q(groundingTemplate+" .gc-detail-body")+").innerText"),/supporting facts/);
    assert.match(await text("document.querySelector("+q(groundingTemplate+" .gc-rule-text")+").innerText"),/subtracts the Opik hallucination score from one/);
    await click(groundingTemplate+" [data-grader-details]");
    const runCount=()=>Number(db.prepare("SELECT count(*) n FROM runs").get()?.n);
    const manualCount=()=>Number(db.prepare("SELECT count(*) n FROM assessments WHERE run IS NULL").get()?.n);
    const shippedId=(key:string)=>z.string().parse(db.prepare("SELECT id FROM graders WHERE json_extract(spec,'$.ruleKey')=? AND json_extract(spec,'$.library.scope')!='customer'").get(key)?.id);
    // Industry catalogue tests use only the existing saved case and a pasted answer.
    const beforeTests={models:calls.length,jobs:runCount(),scores:manualCount()};
    let scored=0;
    for(const example of [
      {pack:"earnings",rule:"earnings-fact",pass:"rev-scale",fail:"eps-gaap"},
      {pack:"manufacturing",rule:"inspection-drawing",pass:"bushing-within",fail:"shaft-superseded-revision"},
    ]) {
      const grader=shippedId(example.rule);
      const card='[data-grade-version="'+grader+'"] ';
      const form=card+"[data-industry-test-form] ";
      await click(card+"[data-industry-test]");
      const snapshotId=z.string().parse(db.prepare("SELECT id FROM datasets WHERE pack=? ORDER BY rowid LIMIT 1").get(example.pack)?.id);
      const snapshot=form+"[name=snapshot]",cases=form+"[name=caseId]",answer=form+"[name=output]";
      await wait(()=>exists(snapshot+' option[value="'+snapshotId+'"]'),"Compatible case-test snapshot");
      await fill(snapshot,snapshotId);
      await wait(()=>exists(cases+' option[value="'+example.pass+'"]'),"Available domain cases");
      await fill(answer,"Unsaved industry-specific answer");
      await click('#work a[href="#home"]');await click(stay);
      assert.equal(await text("document.activeElement.value"),"Unsaved industry-specific answer");
      const replay=z.record(z.string(),z.unknown()).parse(JSON.parse(readFileSync(path.join(__dirname,"../../packages/service/packs",example.pack,"replay.json"),"utf8")));
      for(const [caseId,expected] of [[example.pass,1],[example.fail,0]] as const){
        await fill(cases,caseId);
        await fill(answer,"");
        assert.equal(await js("document.querySelector("+q(form+"button[type=submit]")+").disabled"),true);
        assert.ok(await js("document.querySelector("+q(form+"[data-case-source]")+").textContent.includes('Required response format')"));
        await fill(answer,JSON.stringify(replay[caseId]));
        await click(form+"[type=submit]");
        const verdict=expected?"Passed":"Failed";
        await wait(()=>js("document.querySelector("+q(form+"[data-case-result]")+").innerText.includes("+q(verdict)+")"),"Catalogue verdict for "+caseId);
        assert.ok(await js("document.querySelector("+q(form+"[data-case-result]")+").innerText.includes("+q(caseId)+")"));
        await js("document.querySelector("+q(form.trim())+").requestSubmit();true");
        const assessment=z.object({graderId:z.string(),value:z.number(),reason:z.string().min(1),datasetCase:z.object({datasetId:z.string(),caseId:z.string()})}).parse(JSON.parse(z.string().parse(db.prepare("SELECT record FROM assessments WHERE run IS NULL ORDER BY rowid DESC LIMIT 1").get()?.record)));
        assert.equal(assessment.graderId,grader);assert.equal(assessment.value,expected);
        assert.deepEqual([assessment.datasetCase.datasetId,assessment.datasetCase.caseId],[snapshotId,caseId]);
        assert.equal(manualCount(),beforeTests.scores+(++scored));
      }
      await click(form+"[data-close-test]");
    }
    assert.equal(calls.length,beforeTests.models,"Case tests do not call a candidate or a judge model");
    assert.equal(runCount(),beforeTests.jobs,"Testing a single answer never creates a run");

    // Workspace creation reviews several checks without attaching them to a run.
    const designer="#grader-authoring [data-gd-workspace]";
    assert.equal(await js("document.querySelector('#grader-authoring').open"),false);
    await click("#grader-authoring>summary");
    const source=designer+" [data-gd-source]";
    const goal="Review the active drawing before accepting a synthetic inspection lot.";
    const proposedCount=()=>Number(db.prepare("SELECT COUNT(*) AS n FROM graders").get()?.n);
    const quickSelectionBefore=await js("JSON.stringify(modelSelections.quick.lanes)");
    await fill(source,"prompt:"+first.id);
    assert.equal(await exists("#wf-design-form"),false,"An approved prompt skips drafting");
    assert.ok(await js("document.querySelector("+q(designer+" .gd-brief pre")+").textContent==="+q(first.prompt)));
    const reusedStart=calls.length;
    await fill(designer+" [data-gd-brief=target]","agent");
    await click(designer+" [data-gd-action=design]");
    await wait(()=>exists(designer+" .gd-explanation"),"Grader design from approved version");
    const savedBrief=z.object({target:z.literal("agent"),approvedPrompt:z.string(),metrics:z.array(z.string())})
      .parse(calls.slice(reusedStart).find(c=>c.stage==="grader-plan")?.brief);
    assert.deepEqual(savedBrief,{target:"agent",approvedPrompt:first.prompt,metrics:first.metrics});
    assert.equal(calls.slice(reusedStart).some(c=>["audit","expert","implementer","route"].includes(c.stage)),false);
    await fill(source,"custom");
    await fill(designer+" #wf-objective",goal);
    await click("#wf-suggest");
    await wait(()=>exists("#wf-chosen-metrics"),"First draft has scoped suggestions");
    const otherSnapshot=z.string().parse(db.prepare("SELECT id FROM datasets WHERE pack='earnings' ORDER BY rowid LIMIT 1").get()?.id);
    await fill(source,"dataset:"+otherSnapshot);
    assert.equal(await exists("#wf-chosen-metrics"),false,"A Financial Services snapshot has no Manufacturing metric audit");
    assert.ok(!(await text("document.querySelector('#wf-metrics').value")).includes("Share of cases with cited evidence"));
    await fill(source,"custom");
    assert.equal(await exists("#wf-chosen-metrics"),true,"The original source keeps its own draft");
    await fill("#wf-objective",goal+" Reassess all lots.");
    await fill("#wf-objective",goal);
    assert.equal(await exists("#wf-chosen-metrics"),false,"Editing the objective invalidates its audit");
    const inspectionId=z.string().parse(db.prepare("SELECT id FROM datasets WHERE pack='manufacturing' ORDER BY rowid LIMIT 1").get()?.id);
    const snapshot="dataset:"+inspectionId;
    await fill(source,snapshot);
    assert.equal(await text("document.querySelector('#wf-objective').value"),goal);
    assert.equal(await text("document.querySelector('#wf-metrics').value"),"");
    const attachmentBefore=await js("localStorage.getItem('dash.attachedGraders.v1.'+"+q(snapshot)+")");
    const initial=proposedCount(), planStart=calls.length;
    await click("#wf-suggest");
    await wait(()=>exists("#wf-chosen-metrics"),"Shared suggestions inside Create a grader");
    assert.ok(await js("document.querySelector('#wf-measures').innerText.includes('Why these metrics?')"));
    const readyCalls=calls.filter(c=>c.stage==="expert").length;
    await click("#wf-design");
    await wait(()=>exists("#wf-prompt"),"Shared editable prompt review inside Create a grader");
    assert.equal(calls.filter(c=>c.stage==="expert").length,readyCalls,"Draft reused the unchanged audited suggestion");
    const approvedTask=goal+"\n\nRequire a quoted active drawing revision and the inspection lot ID.";
    await fill("#wf-prompt",approvedTask);
    const reviewedMetrics=["Disposition rationale","Inspection record citation"];
    await fill("#wf-review-metrics",reviewedMetrics.join("\n"));
    assert.equal(calls.slice(planStart).some(c=>c.stage==="grader-plan"),false,"No grader proposal before prompt approval");
    await click("#wf-approve");
    await wait(()=>exists(designer+" [data-gd-check='1']"),"Two editable proposals for the approved prompt and metrics");
    assert.ok(await js("document.querySelector('.gd-model + details.gd-explanation > summary')?.textContent==='Reasoning summary'"),"Rationale is directly beneath the model");
    assert.equal(await js("document.querySelector('.gd-explanation').open"),false);
    await click(".gd-explanation summary");
    assert.ok(await js("document.querySelector('.gd-explanation li p').innerText.trim().length>0"));
    assert.ok(await js("document.querySelector('.gd-proposals [data-gd-field=criteria]').value.trim().length>0"),"The actual editable rule is visible in the review");
    assert.equal(await js("document.querySelector('.gd-diagnostics').open"),false);
    await click(".gd-diagnostics summary");
    assert.ok(await js("document.querySelector('.gd-diagnostics').innerText.includes('runtime reported a normal stop')"),"Completion diagnostics are explained separately");
    const planCall=calls.slice(planStart).find(c=>c.stage==="grader-plan");
    const planBrief=z.object({approvedPrompt:z.string(),objective:z.string(),metrics:z.array(z.string()),industry:z.string(),referenceCoverage:z.string()}).parse(planCall?.brief);
    assert.deepEqual(planBrief,{approvedPrompt:approvedTask,objective:goal,metrics:reviewedMetrics,industry:"Manufacturing",referenceCoverage:"all"});
    assert.deepEqual(await js("JSON.stringify(modelSelections.quick.lanes)"),quickSelectionBefore);
    assert.equal(proposedCount(),initial,"Approving the prompt and proposing checks does not save a grader");
    const proposal=designer+" [data-gd-check='0']";
    const reuseState=await js(`(() => {
      const synthetic="synthetic-source-switch",d=gradeDesignerDraft(synthetic,true);
      const base=gradeDesignerDraft(workspaceGradeScope,true).checks[0];
      const source={id:"fixture",name:"Saved source",scope:"customer",version:1,criteria:"One saved rule.",threshold:.93,hosted:false,model:"fixture model"};
      const row={...base,source,action:"reuse",name:source.name,type:"opik",threshold:source.threshold,criteria:source.criteria,included:true};
      d.hasPlan=true;d.checks=[row];d.editableMethods=["opik","decision"];
      const panel=document.createElement("div");document.body.append(panel);panel.innerHTML=gradeDesignerView(synthetic,true,true);
      const set=(key,value)=>{
        const control=panel.querySelector("[data-gd-field="+key+"]");
        control.value=value;control.dispatchEvent(new Event("change",{bubbles:true}));
      };
      try{
        set("action","derive");set("type","decision");set("criteria","Does the answer cite the lot?");set("threshold",".77");
        set("action","reuse");const exact=panel.innerText;
        set("action","derive");return [exact,row.type,row.criteria,row.threshold];
      }finally{panel.remove();graderDesignDrafts.delete("workspace/"+synthetic);}
    })()`);
    const switched=z.tuple([z.string(),z.string(),z.string(),z.string()]).parse(reuseState);
    assert.match(switched[0],/Saved pass threshold · 0.93/);assert.doesNotMatch(switched[0],/0.77/);
    assert.deepEqual(switched.slice(1),["decision","Does the answer cite the lot?",".77"]);

    assert.equal(await text("document.querySelector("+q(proposal+" [data-gd-field=name]")+").value"),"Inspection disposition reasoning");
    assert.equal(await text("document.querySelector("+q(proposal+" [data-gd-field=threshold]")+").value"),"0.9");
    const judgeSelector=proposal+" [data-gd-field=judgeId]";
    assert.equal(await text("document.querySelector("+q(judgeSelector)+").value"),"ollama/"+independentJudge);
    // Choose an alternate outside the dataset's candidate lanes before testing the saved version there.
    const differentJudge="ollama/qa-short-context";
    await fill(judgeSelector,differentJudge);
    const name="Reviewed workspace inspection checks";
    const introductionField=proposal+" [data-gd-field=taskIntroduction]";
    assert.ok((await text("document.querySelector("+q(introductionField)+").value")).trim());
    const editedIntro="Evaluate the receiving team's inspection disposition and source citation.";
    await fill(introductionField,editedIntro);
    await fill(proposal+" [data-gd-field=name]",name);
    await fill(proposal+" [data-gd-field=threshold]","0.75");
    await click(designer+" [data-gd-check='1'] [data-gd-field=included]");
    assert.equal(proposedCount(),initial);
    await click(designer+" [data-gd-action=confirm]");
    await wait(()=>js("document.querySelector('#grader-receipt')?.innerText.includes("+q(name+" v1")+")"),"Saved version and next actions");
    assert.equal(proposedCount(),initial+1);
    assert.equal(await js("localStorage.getItem('dash.attachedGraders.v1.'+"+q(snapshot)+")"),attachmentBefore);
    const saved=await js("window.dash.list().then(s=>s.graders.find(g=>g.name==="+q(name)+"))");
    assert.equal(z.object({threshold:z.literal(.75),type:z.literal("opik"),version:z.literal(1)}).safeParse(saved).success,true);
    assert.equal(z.object({judge:z.object({id:z.string()})}).parse(saved).judge.id,differentJudge);
    assert.equal(z.object({taskIntroduction:z.string()}).parse(saved).taskIntroduction,editedIntro);
    const savedId=z.object({id:z.string()}).parse(saved).id;
    if(process.env.DASH_GRADER_PREVIEW_DIR){
      await wait(()=>js("document.querySelector('#msg').hidden"),"Clear unrelated transient notices from preview");
      const frame=await win.webContents.capturePage();
      writeFileSync(path.join(process.env.DASH_GRADER_PREVIEW_DIR,"saved-grader.png"),frame.toPNG());
    }
    await click("#grader-receipt [data-grade-test]");
    assert.equal(await text("document.querySelector('#grade-sample [name=grader]').value"),savedId);
    assert.equal(await js("document.activeElement===document.querySelector('#grade-sample [name=output]')"),true);
    // The earlier synthetic workflow may still have an open prompt variant.
    await js("window.confirm=message=>message.startsWith('Switch the dataset setup to ');true");
    await click("#grader-receipt [data-grade-run]");
    await wait(()=>js("!!document.querySelector('dialog[open], #ds')"),"Review the setup being replaced");
    if(await exists(leave))await click(leave);
    await wait(()=>js("document.querySelector('#ds')?.value==="+q(snapshot.slice(8))),"Use source dataset without a second selection");
    await wait(()=>exists(selectedGrader(savedId)),"New grader is visible among selected versions in the dataset setup");
    await click(selectedGrader(savedId));
    await route("graders");await click("#grader-authoring>summary");
    await click('#grader-authoring [name="grader-authoring-mode"][value="manual"]');
    assert.equal(await js("document.querySelector('#grade-create').checkVisibility()"),true);
    const manualName="#grade-create [name=name]";
    const callsBeforeBack=calls.length;
    await fill(manualName,"Private unsaved grader");
    await click('#work a[href="#home"]');await click(stay);
    assert.equal(await text("document.activeElement.value"),"Private unsaved grader");
    await js("history.back()");await click(stay);
    await wait(()=>js("location.hash==='#graders' && document.activeElement?.value==='Private unsaved grader'"),"Stay retains the field across Back");
    await js("history.back()");await click(leave);
    await wait(()=>exists("#dataset-run-form"),"Back discards once and restores the previous destination");
    await js("history.forward()");await wait(()=>exists(manualName),"Forward returns to the grader catalogue");
    assert.equal(await text("document.querySelector("+q(manualName)+").value"),"");
    assert.equal(calls.length,callsBeforeBack,"Navigation cannot dispatch a candidate, grade or planning request");
    await reveal("[data-decision-starter=disclosure]");
    await click("[data-decision-starter=disclosure]");
    assert.equal(await text("document.querySelector('#grade-type').value"),"decision");
    assert.equal(await text("document.querySelector('#grade-create [name=decision-view]').value"),"task-answer");
    assert.equal(await js("document.querySelector('#grade-create [value=reference]').checked"),false);
    assert.match(await text("document.querySelector('#grade-create [name=criteria]').value"),/reconciliation is unavailable/);
    await click("[data-decision-starter=earnings]");
    assert.equal(await text("document.querySelector('[data-decision-starter=earnings]').closest('details').querySelector('summary').textContent"),"Decision examples · grade an answer");
    assert.equal(await js("document.querySelector('#grade-create [value=reference]').checked"),true);
    assert.match(await text("document.querySelector('#grade-create [name=criteria]').value"),/GAAP.*adjusted EPS/);
    assert.equal(await text("document.querySelector('#grade-create [name=industry]').value"),"Financial Services");
    await click("[data-decision-starter=inspection]");
    const criterion=await text("document.querySelector('#grade-create [name=criteria]').value");
    assert.match(criterion,/current drawing revision/);
    assert.equal(await js("document.querySelector('#grade-create [value=reference]').checked"),true);
    await fill("[name=decision-endpoint]",decisionOrigin);
    await click("#grade-discover");
    await wait(()=>js("document.querySelector('[name=decision-model]').value==="+q(localAlias)),"Discovered served decision model");
    const primaryAlias="qa/unloaded-primary";
    await fill("[name=decision-model]",primaryAlias);
    await reveal("[name=decision-fallback]");await fill("[name=decision-fallback]",localAlias);
    await click("#grade-create button.yellow");
    const versionId=(n:number)=>db.prepare("SELECT id FROM graders WHERE json_extract(spec,'$.name')=? AND version=?").get("Inspection disposition evidence",n)?.id;
    await wait(()=>versionId(1),"Saved local decision grader");
    const localId=z.string().parse(versionId(1));
    async function provideSample(id:string,output:string,reference:string,input="Synthetic lot B at 10.04 mm; current upper limit 10.03 mm.") {
      await wait(()=>exists('#grade-sample [value="'+id+'"]'),"Grader available to assess");
      await fill("#grade-sample [name=grader]",id);
      await fill("#grade-sample [name=input]",input);
      await fill("#grade-sample [name=output]",output);
      if(await exists("#grade-sample [name=reference]")){await reveal("#grade-sample [name=reference]");await fill("#grade-sample [name=reference]",reference);}
      await click("#grade-sample button[type=submit]");
    }
    const manualStart=manualCount();
    await provideSample(localId,"Hold lot B.","");
    assert.equal(await js("document.querySelector('#grade-sample [name=reference]').validity.valueMissing"),true);
    assert.match(await text("document.querySelector('#expected-answer-help').innerText"),/verified|correct response/);
    assert.equal(manualCount(),manualStart);
    assert.equal(localQuestions.length,0);
    let releaseSample=()=>{};
    sampleGate=new Promise<void>(resolve=>{releaseSample=resolve;});
    try{
      await provideSample(localId,"Hold lot B.","Current drawing calls for a hold.");
      await wait(()=>localQuestions.length===1,"Judge received the submitted sample");
      await route("datasets");await wait(()=>exists("#catalog-search"),"Other workspace navigation while scoring");
      await route("graders");await wait(()=>exists('#grade-sample[aria-busy=true]'),"Pending grade restored on return");
      assert.equal(await text("document.querySelector('#grade-sample [name=output]').value"),"Hold lot B.");
      assert.equal(await js("document.querySelectorAll('[data-grade-test]:enabled').length"),0);
      assert.equal(await js("[...document.querySelectorAll('#grade-sample textarea,#grade-sample select,#grade-sample button')].every(e=>e.matches(':disabled'))"),true);
      await js("document.querySelector('#grade-sample').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));true");
      await click("#grader-authoring>summary");await click('#grader-authoring [name=grader-authoring-mode][value=manual]');
      await fill("#grade-create [name=name]","Another grader draft");
    }finally{releaseSample();sampleGate=undefined;}
    await wait(()=>js("document.querySelector('#grade-sample[aria-busy=false]') && document.querySelector('#grade-sample-scores').textContent.includes('P(yes) 0.92')"),"Pending score finishes without replacing the workspace");
    assert.equal(await text("document.querySelector('#grade-create [name=name]').value"),"Another grader draft");
    assert.equal(await js("document.querySelectorAll('[data-grade-test]:disabled').length"),0);
    assert.equal(manualCount(),manualStart+1);
    assert.match(await text("document.querySelector('#grade-sample-scores .grade-receipts').innerText"),/Alternate model used/);
    assert.equal(localQuestions.length,1);
    assert.match(localQuestions[0],/Current drawing calls for a hold/);
    await provideSample(localId,"UNCERTAIN: hold for reinspection.","Current drawing calls for a hold.");
    await wait(()=>js("document.querySelector('#grade-sample-scores .grade-receipts')?.innerText.includes('Judge abstained')"),"Uncertain decision excluded from numeric scores");
    assert.equal(manualCount(),manualStart+2);
    const failureFixture=new DatabaseSync(path.join(profile,"dash.sqlite"));
    try{
      failureFixture.exec("CREATE TRIGGER fail_sample_save BEFORE INSERT ON assessments WHEN NEW.run IS NULL BEGIN SELECT RAISE(ABORT,'Synthetic sample store unavailable'); END");
      await provideSample(localId,"Keep this response for retry.","Current drawing calls for a hold.");
      await wait(()=>exists("#grade-sample [data-action-error]"),"Sample persistence failure stays at the output test");
      assert.equal(await text("document.querySelector('#grade-sample [name=output]').value"),"Keep this response for retry.");
      assert.equal(await js("document.querySelector('#grade-sample button[type=submit]').disabled"),false);
      const attempts=localQuestions.length;
      sampleGate=new Promise<void>(resolve=>{releaseSample=resolve;});
      try{
        await provideSample(localId,"Recover this after navigation.","Current drawing calls for a hold.");
        await wait(()=>localQuestions.length===attempts+1,"Judge received the second sample");
        await route("datasets");
        await wait(()=>exists(leave),"Navigation identifies the independent manual grader edits");
        const warning=await text("document.querySelector('#nav-dialog-description').textContent");
        assert.match(warning,/manual grader edits/);assert.doesNotMatch(warning,/test input/);
        await click(leave);await wait(()=>exists("#catalog-search"),"Leave before sample persistence fails");
      }finally{releaseSample();sampleGate=undefined;}
      await wait(()=>js("pendingSample===null"),"Failure settles while another page is open");
      assert.equal(await js("location.hash"),"#datasets");
      await route("graders");await wait(()=>exists("#grade-sample [data-action-error]"),"Recover failed sample on return");
      for(const [key,value] of [["grader",localId],["output","Recover this after navigation."],["reference","Current drawing calls for a hold."]]){
        assert.equal(await text("document.querySelector("+q("#grade-sample [name="+key+"]")+").value"),value);
      }
      assert.equal(await js("document.querySelector('#grade-sample button[type=submit]').disabled"),false);
      await click("[data-sample-clear]");
      assert.ok(await js("Array.from(document.querySelectorAll('#grade-sample textarea')).every(el=>el.value==='' && el.defaultValue==='' && el.textContent==='')"),"Discard clears the live and original evidence");
      await js("document.querySelector('#grade-sample').reset();true");
      assert.ok(await js("Array.from(document.querySelectorAll('#grade-sample textarea,#grade-sample select')).every(el=>el.value==='')"),"Reset cannot restore discarded sample data or its selected grader");
      assert.equal(localQuestions.length,attempts+1,"Returning or discarding does not retry the model");
      assert.equal(manualCount(),manualStart+2);
    }finally{try{failureFixture.exec("DROP TRIGGER IF EXISTS fail_sample_save");}finally{failureFixture.close();}}
    await click('[data-revise="'+localId+'"]');
    await wait(()=>js("document.querySelector('#grade-create [name=decision-model]').value==="+q(primaryAlias)),"Pinned model in the revision editor");
    await fill("[name=decision-provider]","openrouter");
    await fill("[name=decision-hosted-model]","typesafe/jev-1.14");
    await click("#grade-create input[value=reference]");
    assert.equal(await text("document.querySelector('#grade-create [name=criteria]').value"),criterion);
    await click("#grade-create button.yellow");
    await wait(()=>versionId(2),"New hosted version of the same criterion");
    const hostedId=z.string().parse(versionId(2));
    assert.notEqual(hostedId,localId);
    const loadedAgain=once(win.webContents,"did-finish-load");
    win.webContents.reload();await loadedAgain;
    await wait(()=>exists("#grade-sample"),"Saved grader versions after reload");
    await js("window.consentPrompts=[];window.allowNextDecision=false;window.confirm=s=>{window.consentPrompts.push(s);const answer=window.allowNextDecision;window.allowNextDecision=false;return answer};true");
    await provideSample(hostedId,"Hold lot B.","Current drawing calls for a hold.");
    assert.equal(manualCount(),manualStart+2);
    assert.equal(hostedGrades,0);
    const confirmation=await text("window.consentPrompts.at(-1)");
    const notices=z.array(z.string()).parse(await js("(() => { const g=state.graders.find(g=>g.id==="+q(hostedId)+"); return ['answer-only','task-answer','case'].map(view=>{hostedDecisionConsent([{...g,decisionView:view}],'test');return window.consentPrompts.at(-1);}); })()"));
    assert.match(notices[0],/candidate answer only/);assert.doesNotMatch(notices[0],/reference answer|SME notes|candidate task/);
    assert.match(notices[1],/candidate task and answer/);assert.doesNotMatch(notices[1],/reference answer|SME notes/);
    assert.match(notices[2],/reference answer/);

    assert.match(confirmation,/OpenRouter/);assert.match(confirmation,/typesafe\/jev-1.14/);assert.match(confirmation,/reference answer/);
    await js("window.allowNextDecision=true");
    await click("#grade-sample button[type=submit]");
    await wait(()=>js("document.querySelector('#grade-sample-scores .grade-receipts')?.innerText.includes('P(yes) 0.91')"),"Consented hosted sample");
    assert.equal(hostedGrades,1);

    // Exercise the shipped sample criterion using fixed native probabilities, not model predictions.
    const sampleTask="Give the incoming-quality lead a disposition for sample S1.";
    const reference="S1 measured 10.04 mm. Active B allows 9.97–10.03 mm inclusive; superseded A allowed 9.95–10.05 mm. Send out-of-limit samples to Quality for a signed recheck.";
    const correct="Send S1 to Quality for recheck. Its 10.04 mm measurement exceeds drawing B’s 10.03 mm limit.";
    for(const example of [
      {output:correct,reference,score:1,probability:.92},
      {output:wrongRevision,reference,score:0,probability:.08},
      {output:correct,reference:"",score:null,probability:null},
    ]){
      const beforeWrites=manualCount();
      const beforeRequests:number=localQuestions.length;
      if (!example.reference) {
        const error=await text("window.dash.assess("+q({grader:localId,evidence:{input:sampleTask,output:example.output,reference:{answer:" "}}})+").then(()=>'',error=>error.message)");
        assert.match(error,/Enter an expected answer/);
        assert.equal(manualCount(),beforeWrites);assert.equal(localQuestions.length,beforeRequests);
        continue;
      }
      await provideSample(localId,example.output,example.reference,sampleTask);
      await wait(()=>manualCount()===beforeWrites+1,"Inspection sample assessment saved");
      await wait(()=>exists('#grade-sample[aria-busy=false]'),"Inspection sample ready");
      const record=db.prepare(`SELECT json_extract(record,'$.value') score,json_extract(record,'$.pass') verdict,
        json_extract(record,'$.decision.probabilityYes') probability FROM assessments WHERE run IS NULL ORDER BY rowid DESC LIMIT 1`).get();
      assert.ok(record);
      assert.equal(record.score,example.score);
      assert.equal(record.verdict,example.score);
      assert.equal(record.probability,example.probability);
      assert.equal(localQuestions.length,beforeRequests+(example.reference?1:0));
      if(example.reference){
        assert.ok(lastLocalCriterion.endsWith(criterion));
        assert.ok(localQuestions.at(-1)?.includes(reference));
      }
    }
    await route("prompts");
    await click('[data-wf-use="'+first.id+'"]');
    await wait(()=>exists(controls(rowB,"choice")),"Reopened approved prompt");
    assert.equal(await text("document.querySelector("+q(controls(rowB,"choice"))+").value"),"saved:"+markerGrader,
      "Reopening DASH restores the exact saved grader version to its approved measure");
    await click("#qc-grading a");
    const hostedAttachment='[data-use-version="'+hostedId+'"] ';
    await reveal(hostedAttachment+"[data-quick-attach]");
    await click(hostedAttachment+"[data-quick-attach]");
    await fill(hostedAttachment+"[data-quick-assignment]","extra");
    await click(hostedAttachment+"[data-quick-confirm]");
    await wait(()=>exists('[data-qc-extra-remove="'+hostedId+'"]'),"Hosted grader attached as an additional check");
    for(const provider of ["ollama","lmstudio"] as const){
      const item=pick(provider);
      if(await js("document.querySelector("+q(item)+").getAttribute('aria-pressed')")!=="true")await click(item);
    }
    assert.ok(await js("document.querySelector('#setup .go-button').disabled"),"Changed grader selection requires a new 100-point allocation");
    await click("#setup [data-weight-reset]");
    const beforeHostedRun=runCount();
    await reveal("[data-restore-quick-introduction]");await click("[data-restore-quick-introduction]");
    await wait(()=>js("document.querySelector('#setup .go-button')?.disabled===false"),"Recovered custom judge wording before the hosted comparison");
    await click("#setup .go-button");
    assert.match(await text("window.consentPrompts.at(-1)"),/Quick comparison/);
    assert.equal(runCount(),beforeHostedRun);
    await route("new");await chooseSaved();
    await fill("#pack","manufacturing");
    await fill("#ds",inspectionId);
    await openDatasetGraderCatalogue(inspectionId);
    const hostedDatasetCard=catalogVersion(hostedId);
    await reveal(hostedDatasetCard+" [data-quick-attach]");
    await click(hostedDatasetCard+" [data-quick-attach]");
    await click(hostedDatasetCard+" [data-quick-confirm]");
    await wait(()=>exists(selectedGrader(hostedId)),"The dataset setup shows the explicitly attached hosted grader");
    if(await exists("#dataset-run-form [data-weight-reset]"))await click("#dataset-run-form [data-weight-reset]");
    const localCandidate='#dataset-models [data-model="ollama/'+models.ollama+'"]';
    await wait(()=>exists(localCandidate),"Dataset model selection");
    for(const id of z.array(z.string()).parse(await js("Array.from(document.querySelectorAll('#dataset-models [data-remove]'),e=>e.dataset.remove)")))
      if(id!=="ollama/"+models.ollama)await click('#dataset-models [data-remove="'+id+'"]');
    if(await js("document.querySelector("+q(localCandidate)+").getAttribute('aria-pressed')")!=="true")await click(localCandidate);
    await click(datasetGo);
    assert.match(await text("window.consentPrompts.at(-1)"),/dataset run of/);
    assert.equal(runCount(),beforeHostedRun);assert.equal(hostedGrades,1);
    await js("window.allowNextDecision=true");
    await click(datasetGo);
    const hostedRun=await completedRun(4);
    assert.ok(hostedRun.graders.some(g=>g.id===hostedId));
    assert.equal(hostedGrades,1+hostedRun.caseIds.length);
    await route("run/"+hostedRun.id+"/0");
    await click("[data-act=rerun]");
    assert.match(await text("window.consentPrompts.at(-1)"),/rerun of case/);
    assert.equal(runCount(),beforeHostedRun+1);
    await fill("#grade-case [name=grader]",hostedId);
    await click("#grade-case button");
    assert.match(await text("window.consentPrompts.at(-1)"),/this saved case/);
    assert.equal(hostedGrades,1+hostedRun.caseIds.length);
    await route("graders");
    await click('[data-revise="'+hostedId+'"]');
    await wait(()=>js("document.querySelector('[name=decision-provider]').value==='openrouter'"),"Reopen hosted version");
    await fill("[name=decision-provider]","local");
    await fill("[name=decision-protocol]","mlx-vlm");
    await fill("[name=decision-endpoint]",decisionOrigin);
    await click("#grade-discover");
    await wait(()=>js("document.querySelector('[name=decision-model]').value==="+q(checkpoint)),"MLX preloaded checkpoint from health");
    await fill("[name=decision-model]","relative/checkpoint");
    await click("#grade-create button.yellow");
    await wait(()=>js("document.querySelector('#grade-create [data-action-error]')?.textContent.includes('absolute local checkpoint')"),"A relative checkpoint has an actionable save error");
    assert.equal(versionId(3),undefined);
    assert.equal(mlxGrades,0);
    await fill("[name=decision-model]",checkpoint);
    await click("#grade-create button.yellow");
    await wait(()=>versionId(3),"Pinned MLX grader version");
    const mlxId=z.string().parse(versionId(3));
    await provideSample(mlxId,"Hold lot B.","Current drawing calls for a hold.");
    await wait(()=>js("document.querySelector('#grade-sample-scores .grade-receipts')?.innerText.includes('P(yes) 0.94')"),"Native MLX decision score");
    assert.equal(mlxGrades,1);
    // Customize a shipped check, change its scoring method in a new revision,
    // and find two saved runs from the exact grader version.
    for(const section of ["general","industry","customer"])assert.ok(await exists('[data-catalog-scope="'+section+'"]'));
    const original=shippedId("response-present");
    await click('[data-customize="'+original+'"]');
    await wait(()=>js("document.querySelector('#grade-create [name=criteria]').readOnly"),"Deterministic catalog criterion pinned");
    const alias="QA lot tag", loadVersion=(name:string,version:number)=>db.prepare("SELECT id FROM graders WHERE json_extract(spec,'$.name')=? AND version=?").get(name,version)?.id;
    await fill("#grade-create [name=name]",alias);
    await reveal("#grade-sample [name=output]");
    await fill("#grade-sample [name=output]","Unsaved answer alongside this grader.");
    await verifyWriteLock("#grade-create","saveGrader","#grade-create button.yellow","stay");
    await wait(()=>loadVersion(alias,1),"Independent customer fork");
    const v1=z.string().parse(loadVersion(alias,1));
    assert.equal(Number(db.prepare("SELECT count(*) n FROM graders WHERE json_extract(spec, '$.name')=?").get(alias)?.n),1);
    await wait(()=>exists('#grader-receipt [data-use-version="'+v1+'"]'),"Saved grader receipt visible with an independent dirty sample");
    assert.equal(await text("document.querySelector('#grade-sample [name=output]').value"),"Unsaved answer alongside this grader.");
    assert.notEqual(await text("document.querySelector('#grade-create [name=name]').value"),alias);
    await fill("#grade-sample [name=output]","");
    assert.notEqual(v1,original);
    await click('[data-revise="'+v1+'"]');
    await wait(()=>js("document.querySelector('#grade-create [name=name]').value==="+q(alias)),"Customer version editor");
    await fill("#grade-type","contains");
    assert.equal(await js("document.querySelector('#grade-create [name=criteria]').readOnly"),false);
    await fill("#grade-create [name=criteria]","QA");
    await fill("#grade-create [name=industry]","Manufacturing");
    await click("#grade-create button.yellow");
    await wait(()=>loadVersion(alias,2),"Customer method revision");
    const v2=z.string().parse(loadVersion(alias,2));
    const personalCard='[data-catalog-scope="customer"] > .gc-grid > .gc-family > [data-grade-version="'+v2+'"]';
    await wait(()=>exists(personalCard),"The exact saved revision is visible in the personal grid");
    await click(personalCard+" [data-grader-details]");
    assert.equal(await text("document.querySelector("+q(personalCard+" .gc-rule-text")+").innerText"),"QA");
    assert.match(await text("document.querySelector("+q(personalCard+" .gc-detail-body")+").innerText"),/case-sensitive/);
    assert.ok(Number(await gridTracks('[data-catalog-scope="customer"] > .gc-grid'))>=2,"My Graders uses the same desktop card grid");
    win.setContentSize(390,720);
    await wait(()=>js("innerWidth<=400"),"Narrow catalogue layout");
    for(const grid of [generalGrid,templateGrid,'[data-catalog-scope="customer"] > .gc-grid'])assert.equal(await gridTracks(grid),1);
    assert.ok(await js("document.documentElement.scrollWidth<=innerWidth+1"),"An expanded personal scoring rule fits at phone width");
    win.setContentSize(1280,850);
    const lineage=()=>z.array(z.object({id:z.string(),library:z.object({scope:z.string(),familyId:z.string(),parentRevisionId:z.string().optional()})})).parse(
      [v1,v2].map(id=>JSON.parse(z.string().parse(db.prepare("SELECT spec FROM graders WHERE id=?").get(id)?.spec))));
    const [fork,revision]=lineage();
    assert.equal(fork.library.scope,"customer");assert.equal(fork.library.parentRevisionId,original);
    assert.equal(revision.library.familyId,fork.library.familyId);assert.equal(revision.library.parentRevisionId,v1);

    await click('[data-grade-template="answer-relevance"]');
    await wait(()=>js("document.querySelector('#grade-type').value==='opik-metric'"),"Native Opik rubric configured");
    await fill("#grade-create [name=name]","QA native relevance");
    await fill("#grade-create [name=judgeId]","ollama/"+independentJudge);
    await click("#grade-create button.yellow");
    await wait(()=>loadVersion("QA native relevance",1),"Saved native metric and judge");
    const relevance=z.string().parse(loadVersion("QA native relevance",1));
    await click('[data-grade-default="'+relevance+'"]');
    await wait(()=>exists('[data-grade-default="'+relevance+'"][aria-pressed=true]'),"Opted into an automatic semantic metric");
    await route("prompts");await click('[data-wf-use="'+first.id+'"]');
    await openControlStage("#qc-grading");
    await wait(()=>js("document.querySelector('#qc-grading .gc-auto')?.checkVisibility() && document.querySelector('#qc-grading .gc-auto').innerText.includes('QA native relevance')"),"Native default is visible in Quick setup without opening a panel");
    await route("graders");await click('[data-grade-default="'+relevance+'"]');
    await wait(()=>exists('[data-grade-default="'+relevance+'"][aria-pressed=false]'),"Disabled future semantic baseline");
    assert.equal(await exists('[data-grade-default="'+hostedId+'"]'),false);
    assert.equal(await exists('[data-grade-default="'+localId+'"]'),false);
    const generalDecision="QA supports its conclusion";
    await reveal('#grader-authoring [name="grader-authoring-mode"][value="manual"]');
    await click('#grader-authoring [name="grader-authoring-mode"][value="manual"]');
    await fill("#grade-type","decision");
    await fill("#grade-create [name=name]",generalDecision);
    await fill("#grade-create [name=category]","Evidence");
    await fill("#grade-create [name=criteria]","Does the answer cite a supplied value to support its conclusion?");
    await fill("#grade-create [name=decision-endpoint]",decisionOrigin);
    await fill("#grade-create [name=decision-model]",localAlias);
    await click("#grade-create button.yellow");
    await wait(()=>loadVersion(generalDecision,1),"Saved a cross-industry local decision");
    const decisionDefault=z.string().parse(loadVersion(generalDecision,1));
    const defaultButton='[data-grade-default="'+decisionDefault+'"]';
    await reveal(defaultButton);await click(defaultButton);
    await wait(()=>exists(defaultButton+'[aria-pressed=true]'),"Enabled the decision family default");
    await route("prompts");await click('[data-wf-use="'+first.id+'"]');
    await wait(()=>js("document.querySelector('#qc-grading .gc-auto')?.innerText.includes("+q(generalDecision)+")"),"Decision default in Quick compare");
    await route("new");await chooseSaved();
    await wait(()=>js("document.querySelector('.gc-auto')?.innerText.includes("+q(generalDecision)+")"),"Decision default in Dataset run");
    await route("graders");await reveal(defaultButton);await click(defaultButton);
    await wait(()=>exists(defaultButton+'[aria-pressed=false]'),"Disabled decision grading for future runs");
    await route("new");await chooseSaved();
    await fill("#pack","earnings");await fill("#ds",scenario);
    await openDatasetGraderCatalogue(scenario);
    const additionalCheck=(id:string)=>catalogVersion(id)+" [data-quick-extra]";
    await wait(()=>exists(additionalCheck(shippedId("earnings-amount"))),"Compatible Financial Services rule can be added");
    assert.equal(await exists(additionalCheck(v2)),false);
    assert.equal(await exists(additionalCheck(shippedId("inspection-reading"))),false);
    await click(".qc-return a");
    await wait(()=>exists(datasetGo),"Return to Financial Services dataset setup");
    assert.equal(await exists(selectedGrader(hostedId)),false,"Graders attached to a Manufacturing snapshot stay with that snapshot");
    await fill("#pack","manufacturing");await fill("#ds",inspectionId);
    const inspectionRule=shippedId("inspection-reading");
    await wait(()=>exists(selectedGrader(hostedId)),"Previously attached Manufacturing grader restored");
    await click(selectedGrader(hostedId));
    await verifyInlinePick(markerGrader);
    await openDatasetGraderCatalogue(inspectionId);
    await reveal(additionalCheck(inspectionRule));await click(additionalCheck(inspectionRule));
    await wait(()=>exists(catalogVersion(inspectionRule)+" [data-quick-added]"),"One-click dataset attachment is confirmed in the catalogue");
    await reveal(additionalCheck(markerGrader));await click(additionalCheck(markerGrader));
    await wait(()=>exists(catalogVersion(markerGrader)+" [data-quick-added]"),"Reuse the Quick comparison’s pinned version on this Manufacturing dataset");
    await click(".qc-return a");
    await wait(()=>exists(selectedGrader(inspectionRule)),"Added grader is visible on the dataset setup");
    await route("graders");
    const runsBeforeSetup=runCount();
    const revisionAction='[data-grade-version="'+v2+'"] [data-use-version="'+v2+'"]';
    await click(revisionAction+" [data-grade-run]");
    await wait(()=>js("location.hash==='#new' || !!document.querySelector("+q(revisionAction+" [data-grade-snapshot]")+")"),"Select or open eligible dataset");
    if(await exists(revisionAction+" [data-grade-snapshot]")){
      assert.equal(await exists(revisionAction+' option[value="'+scenario+'"]'),false);
      await click(revisionAction+" [data-grade-cancel]");
      assert.equal(await js("location.hash"),"#graders");
      await click(revisionAction+" [data-grade-run]");
      await fill(revisionAction+" [data-grade-snapshot]",inspectionId);
      await click(revisionAction+" [data-grade-continue]");
    }
    await wait(()=>js("document.querySelector('#ds')?.value==="+q(inspectionId)),"Dataset form for the requested grader");
    await wait(()=>exists(selectedGrader(v2)),"The requested revision is visibly selected");
    assert.equal(await text("document.querySelector("+q(selectedGrader(v2))+").closest('li').querySelector('span').textContent"),alias+" · v2");
    assert.equal(runCount(),runsBeforeSetup,"Opening setup requires explicit GO");
    const uses:string[]=[];
    for(const count of [5,6]){
      await wait(()=>exists(selectedGrader(v2)),"Selected revision restored");
      await click(datasetGo);
      const run=await completedRun(count);uses.push(run.id);
      assert.ok(run.graders.some(g=>g.id===markerGrader && g.version===1));
      assert.equal(await js("window.dash.detail("+q(run.id)+").then(result=>result.assessments.some(a=>a.graderId==="+q(markerGrader)+" && a.version===1 && a.value!==null))"),true,"The shared Manufacturing grader scores the dataset and Quick answers on the same saved revision");
      assert.ok(run.graders.some(g=>g.id===v2));assert.ok(run.graders.some(g=>g.id===inspectionRule));
      assert.ok(run.graders.some(g=>g.type==="catalog" && g.ruleKey==="json-valid"));
      assert.ok(!run.graders.some(g=>g.id===v1 || g.id===relevance));
      await wait(()=>js("!![...document.querySelectorAll('.er-metric h3')].find(h=>h.textContent.includes("+q(alias)+"))"),"Completed evaluation shows the selected grader");
      await js("document.querySelectorAll('.er-metric h3').forEach(h=>{if(h.textContent.includes("+q(alias)+"))h.closest('article').querySelector('summary').click()});true");
      await wait(()=>js("!![...document.querySelectorAll('.er-metric')].find(m=>m.querySelector('h3').textContent.includes("+q(alias)+") && m.querySelector('.er-evidence .grade-receipt a'))"),"Grader rationale links to a scored case");
      if(count===5){
        await route("graders");await click('[data-revise="'+v2+'"]');
        await wait(()=>js("document.querySelector('#grade-create [name=criteria]').value==='QA'"),"Reopen customer v2");
        await fill("#grade-create [name=criteria]","QA version three");await click("#grade-create button.yellow");
        await wait(()=>loadVersion(alias,3),"Published successor");
        const v3=z.string().parse(loadVersion(alias,3));
        await wait(()=>exists('#grader-receipt [data-use-version="'+v3+'"]'),"The new grader receipt is visible before leaving");
        await route("new");await chooseSaved();
        await wait(()=>exists(selectedGrader(v2)),"Original attached version is still selected");
        assert.equal(await exists(selectedGrader(v3)),false,"Publishing a successor cannot silently change the selected version");
        const change='[data-selected-graders] a[href*="?replace='+encodeURIComponent(v2)+'"]';
        await click(change);await wait(()=>exists(catalogVersion(v3)+" [data-quick-attach]"),"Earlier revision offers a replacement from its active run");
        await reveal(catalogVersion(v3)+" [data-quick-attach]");await click(catalogVersion(v3)+" [data-quick-attach]");await click(catalogVersion(v3)+" [data-quick-cancel]");
        await click(".qc-return a");await wait(()=>exists(selectedGrader(v2)),"Cancelling a replacement preserves the earlier version");
        await click(change);await reveal(catalogVersion(v3)+" [data-quick-attach]");await click(catalogVersion(v3)+" [data-quick-attach]");await click(catalogVersion(v3)+" [data-quick-confirm]");
        await wait(()=>exists(selectedGrader(v3)),"Changing the selected revision attaches the confirmed version");
        assert.equal(await exists(selectedGrader(v2)),false,"Replacing v2 removes v2 from this setup");
        await click('[data-selected-graders] a[href*="?replace='+encodeURIComponent(v3)+'"]');
        await reveal(catalogVersion(v2)+" [data-quick-attach]");await click(catalogVersion(v2)+" [data-quick-attach]");await click(catalogVersion(v2)+" [data-quick-confirm]");
      }
    }
    await route("graders");
    const history='[data-grade-version="'+v2+'"] [data-grade-uses]';
    await reveal('[data-grade-history="'+v2+'"]');await click('[data-grade-history="'+v2+'"]');
    await wait(()=>js("document.querySelectorAll("+q(history+" a")+").length===2"),"Two linked runs on the exact customer revision");
    for(const id of uses)assert.ok(await exists(history+' a[href="#run/'+id+'"]'));
    await reveal('[data-grade-history="'+v1+'"]');await click('[data-grade-history="'+v1+'"]');
    await wait(()=>js("document.querySelector("+q('[data-grade-version="'+v1+'"] [data-grade-uses]')+").innerText.includes('No saved runs')"),"No uses attributed to predecessor");

    const importFile=path.join(profile,"catalog-inputs.jsonl");
    let pickCancelled=false,pickCount=0;
    const pickFile=mock.method(dialog,"showOpenDialog",async()=>{pickCount++;return {canceled:pickCancelled,filePaths:pickCancelled?[]:[importFile]};});
    const onlyInput={case_id:"catalog-input",dataset_version:"1",split:"development",prompt:"What is the next action for synthetic lot B?"};
    async function referenceSnapshot(name:string,rows:readonly object[]){
      writeFileSync(importFile,rows.map(row=>JSON.stringify(row)).join("\n")+"\n");
      const metadata={industry:"Manufacturing",family:name,category:"QA",tags:[],source:"Synthetic smoke",changeNote:"",parentId:null};
      return text("window.dash.import('reference').then(draft=>window.dash.commitImport(draft.token,"+q(metadata)+"))");
    }
    const fieldGrader=await text("window.dash.saveGrader("+q({name:"Nested reported EPS",industry:"Cross-industry",category:"Numbers",
      type:"field",threshold:1,criteria:JSON.stringify({outputField:"eps",referenceField:"reported.eps"})})+")");
    let inputOnly:string, mixed:string, literalEmpty:string, wrongField:string;
    try{
      await route("datasets");await fill("#catalog-pack","reference");
      const chooseFile='[data-act=import]',importForm="#catalog-import",family=importForm+" [name=family]";
      writeFileSync(importFile,JSON.stringify({...onlyInput,case_id:"row-a"})+"\n");
      await click(chooseFile);await fill(family,"File A family");
      const tokenA=await text("document.querySelector('#catalog-import').dataset.importToken");
      await click(chooseFile);await click(stay);
      assert.equal(pickCount,1,"Staying does not open a second picker");
      pickCancelled=true;await click(chooseFile);await click(leave);
      await wait(()=>pickCount===2,"A native file picker was cancelled");await wait(()=>js("!importPicking"),"Cancelled file selection settled");
      assert.equal(await text("document.querySelector("+q(family)+").value"),"File A family");
      assert.equal(await text("document.querySelector('#catalog-import').dataset.importToken"),tokenA);
      pickCancelled=false;writeFileSync(importFile,JSON.stringify({...onlyInput,case_id:"row-b"})+"\n");
      await click(chooseFile);await click(leave);
      await wait(()=>js("document.querySelector('#catalog-import').dataset.importToken!=="+q(tokenA)),"File B replaces A");
      assert.equal(await text("document.querySelector("+q(family)+").value"),"");
      await fill(family,"Synthetic B family");await fill(importForm+" [name=industry]","Manufacturing");await fill(importForm+" [name=category]","Navigation QA");
      const tokenB=await text("document.querySelector('#catalog-import').dataset.importToken");
      await js("document.querySelector('#catalog-import').dataset.importToken="+q(tokenA));
      await click(importForm+" [type=submit]");await wait(()=>exists(importForm+" [data-action-error]"),"Stale form token cannot import a replacement file");
      await js("document.querySelector('#catalog-import').dataset.importToken="+q(tokenB));
      await click(importForm+" [type=submit]");await wait(()=>js("location.hash.startsWith('#datasets/') && !document.querySelector('#catalog-import')"),"File B saved");
      const savedImport=await js("window.dash.dataset(location.hash.split('/')[1]).then(d=>({family:d.metadata.family,cases:d.rows.map(row=>row.case_id)}))");
      assert.deepEqual(savedImport,{family:"Synthetic B family",cases:["row-b"]});

      literalEmpty=await referenceSnapshot("Literal empty results",[{...onlyInput,reference:[]}]);
      wrongField=await referenceSnapshot("Missing expected field",[{...onlyInput,reference:{adjusted:0.85}}]);
      inputOnly=await referenceSnapshot("Input-only catalog QA",[onlyInput]);
      mixed=await referenceSnapshot("Mixed rubric QA",[onlyInput,{...onlyInput,case_id:"catalog-rubric",rubric:"Credit a response that cites the lot identifier."}]);
    }finally{pickFile.mock.restore();}
    await route("new");await chooseSaved();await wait(()=>exists("#pack"),"Choose another scenario in Dataset run");
    const packHandoff=await js(`(()=>{
      const select=document.querySelector('#pack');select.value='manufacturing';select.dispatchEvent(new Event('change',{bubbles:true}));
      const snapshot=document.querySelector('#ds').value,expected='#graders/dataset/'+encodeURIComponent(snapshot);
      return [!!snapshot,document.querySelector('[data-run-choose-graders]').hash===expected,document.querySelector('#env a[href^="#graders"]').hash===expected,
        JSON.parse(localStorage.getItem('dash.dataset-setup.v1')).snapshot===snapshot,document.querySelector('[data-picker-submit=dataset]').disabled];
    })()`);
    assert.deepEqual(packHandoff,[true,true,true,true,true],"A scenario change immediately selects and checks its first snapshot");
    await fill("#pack","reference");await fill("#ds",literalEmpty);
    await wait(()=>js("document.querySelector('[name=datasetScorer]')?.value==='exact-reference'"),"Literal empty JSON uses exact matching");
    const sourceOptions=Bench.prototype.datasetGraderOptions;
    let releaseLate:()=>void=()=>{},held=false;
    const lateReply=new Promise<void>(resolve=>{releaseLate=resolve;});
    const heldRead=mock.method(Bench.prototype,"datasetGraderOptions",function(this:Bench,id:string){
      const result=sourceOptions.call(this,id);
      if(!held && id===literalEmpty){held=true;return lateReply.then(()=>result);}
      return result;
    });
    try {
      await click("[data-run-choose-graders]");await wait(()=>Promise.resolve(held),"Hold the first snapshot catalogue read");
      await route("new");await chooseSaved();await wait(()=>exists("#ds"),"Return while the catalogue read is pending");
      await fill("#ds",inputOnly);
      await wait(()=>js("datasetGradingChoices?.literalAnswerCount===0"),"Second snapshot has no reference answers");
      releaseLate();await js("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))");
      assert.equal(await js("datasetGradingChoices.literalAnswerCount"),0,"A late first-snapshot read cannot replace the active snapshot evidence");
    }finally{releaseLate();heldRead.mock.restore();}
    await fill("#ds",literalEmpty);await wait(()=>js("datasetGradingChoices?.literalAnswerCount===1"),"Restore the labelled dataset");
    const scorerSelect='[name="datasetScorer"]', judgeSelect='[name="caseJudgeId"]';
    await fill(scorerSelect,"case-judge");
    await wait(()=>exists(judgeSelect),"The case judge selector appears when its scoring method is active");
    const judgeId="ollama/"+independentJudge;
    await fill(judgeSelect,judgeId);
    const datasetLanes=()=>js("Array.from(document.querySelectorAll('#dataset-models [data-remove]'),el=>el.dataset.remove)");
    const firstLane='#dataset-models [data-model="ollama/'+models.ollama+'"]';
    if(await js("document.querySelector("+q(firstLane)+").getAttribute('aria-pressed')")==="false")await click(firstLane);
    const previousLanes=await datasetLanes();
    const callsBeforePicker=calls.length, runsBeforePicker=runCount();
    const pickerHash=await openDatasetGraderCatalogue(literalEmpty);
    const inspect=catalogVersion(decisionDefault);
    await reveal(inspect+" [data-quick-attach]");await click(inspect+" [data-quick-attach]");
    await click(inspect+" [data-quick-cancel]");
    assert.equal(await exists(inspect+" [data-quick-added]"),false,"Cancelling a pending grader leaves it unattached");
    await click(inspect+" [data-quick-attach]");await click(inspect+" [data-quick-stay]");
    await wait(()=>exists(inspect+" [data-quick-added]"),"Attach in place marks the selected version without leaving the dataset catalogue");
    const pickerReloaded=once(win.webContents,"did-finish-load");
    win.webContents.reload();await pickerReloaded;
    await wait(()=>exists(".qc-return a"),"Direct dataset picker survives a page reload");
    assert.equal(await text("location.hash"),pickerHash);
    await js("history.back()");
    await wait(()=>exists(datasetGo),"Browser Back restores the direct dataset run");
    assert.equal(await text("document.querySelector('#ds').value"),literalEmpty);
    assert.equal(await text("document.querySelector("+q(scorerSelect)+").value"),"case-judge");
    assert.equal(await text("document.querySelector("+q(judgeSelect)+").value"),judgeId);
    assert.deepEqual(await datasetLanes(),previousLanes);
    await wait(()=>exists(selectedGrader(decisionDefault)),"The supplementary version survives beside the selected case judge");
    await click(selectedGrader(decisionDefault));
    assert.equal(calls.length,callsBeforePicker,"Opening, cancelling, attaching and returning cannot contact the candidate or judge");
    assert.equal(runCount(),runsBeforePicker);
    // Hold every request for B, including a reload, so the handoff cannot depend on IPC speed.
    let allowSnapshotRead=()=>{},pendingReads=0;
    const snapshotGate=new Promise<void>(resolve=>{allowSnapshotRead=resolve;});
    const probe=mock.method(Bench.prototype,"datasetGraderOptions",function(this:Bench,id:string){
      const options=sourceOptions.call(this,id);
      if(id!==wrongField)return options;
      pendingReads++;return snapshotGate.then(()=>options);
    });
    const newPicker="#graders/dataset/"+encodeURIComponent(wrongField);
    try{
      await wait(()=>exists('[data-run-restore="'+decisionDefault+'"]'),"The previous snapshot exposes its own grader restore action");
      const handoff=await js(`(()=>{
        const select=document.querySelector('#ds');select.value=${q(wrongField)};
        select.dispatchEvent(new Event("change",{bubbles:true}));
        const choose=document.querySelector('[data-run-choose-graders]');
        const sidebar=document.querySelector('#env a[href^="#graders"]');
        const receipt=JSON.parse(localStorage.getItem('dash.dataset-setup.v1'));
        const observed=[choose.hash,sidebar.hash,receipt.snapshot,document.querySelector('[data-picker-submit=dataset]').disabled,
          !!document.querySelector('[data-run-restore]'),datasetGradingChoices===null];
        document.querySelector('#dataset-run-form').requestSubmit();
        choose.click();return observed;
      })()`);
      assert.deepEqual(handoff,[newPicker,newPicker,wrongField,true,false,true],"Switch binds both links and the draft to B and disarms A before the next event");
      await wait(()=>js("!!document.querySelector('.qc-return a') && location.hash==="+q(newPicker)),"B offers Back while its grader read is pending");
      await wait(()=>exists(".qc-return [data-pending-dataset-graders]"),"Pending is distinct from a missing snapshot");
      assert.match(await text("document.querySelector('.qc-return').textContent"),/Missing expected field/);
      await wait(()=>Promise.resolve(pendingReads>0),"The new snapshot’s grader read is in flight");
      assert.equal(await exists('.qc-chooser [data-quick-extra]'),false);
      await click(".qc-return a");
      await wait(()=>js("document.querySelector('#ds')?.value==="+q(wrongField)),"Back opens B while reads are held");
      assert.equal(await js("document.querySelector("+q(datasetGo)+").disabled"),true);
      await click('#env a[href="'+newPicker+'"]');
      await wait(()=>exists(".qc-return a"),"The sidebar reopens B");
      const reloaded=once(win.webContents,"did-finish-load");
      win.webContents.reload();await reloaded;
      await wait(()=>exists(".qc-return [data-pending-dataset-graders]"),"Reload restores the same pending catalogue");
      assert.equal(await text("location.hash"),newPicker);
      assert.equal(runCount(),runsBeforePicker);assert.equal(calls.length,callsBeforePicker);
    }finally{allowSnapshotRead();probe.mock.restore();}
    await wait(()=>exists(".qc-chooser"),"B receives its own eligibility after the read completes");
    const nestedCard='[data-grade-version="'+fieldGrader+'"]';
    await reveal(nestedCard);
    assert.equal(await exists(nestedCard+" [data-quick-extra]"),false,"A missing expected field prevents attachment");
    assert.match(await text("document.querySelector("+q(nestedCard)+").textContent"),/reported\.eps.*0 of 1/);
    await click(".qc-return a");await wait(()=>exists(datasetGo),"Return to the snapshot with a missing expected field");
    await route("graders/dataset/missing-synthetic-snapshot");
    await wait(()=>js("document.querySelector('.qc-return')?.textContent.includes('Evaluation setup unavailable')"),"A different or missing snapshot cannot borrow the active draft");
    assert.equal(await exists(".qc-return [data-pending-dataset-graders],.qc-chooser"),false);
    await click(".qc-return a");await wait(()=>js("document.querySelector('#ds')?.value==="+q(wrongField)),"Missing-snapshot recovery returns to the actual draft");
    await fill("#ds",inputOnly);
    await wait(()=>js("document.querySelector('#dataset-scoring-issue')?.innerText.includes('without a reference')"),"Structural checks alone cannot grade an input-only case");
    assert.equal(await js("document.querySelector('#dataset-run-form .go-button').disabled"),true);
    const endpointModel="#endpoint-form [name=model]";
    await reveal(endpointModel);await fill(endpointModel,"Other endpoint draft");
    await fill("#ds",mixed);
    await wait(()=>js("document.querySelector('#dataset-scoring-issue')?.innerText.includes('rubric-aware')"),"Changing the dataset refreshes its rubric requirements alongside the endpoint draft");
    assert.equal(await text("document.querySelector("+q(endpointModel)+").value"),"Other endpoint draft");
    await fill(endpointModel,"");await fill("#ds",inputOnly);
    await route("graders");
    const referenceOnly='[data-grade-version="'+localId+'"] [data-use-version]';
    await reveal(referenceOnly+" [data-grade-test]");await click(referenceOnly+" [data-grade-test]");
    assert.equal(await js("document.querySelector('#grade-sample [data-sample-evidence]').open"),true);
    assert.match(await text("document.querySelector('#grade-sample [data-sample-evidence] summary').textContent"),/needs an expected answer/);
    await reveal(referenceOnly+" [data-grade-run]");await click(referenceOnly+" [data-grade-run]");
    await fill(referenceOnly+" [data-grade-snapshot]",inputOnly);
    await click(referenceOnly+" [data-grade-continue]");
    await wait(()=>js("document.querySelector("+q(referenceOnly+" [role=alert]")+")?.textContent.includes('needs an expected answer')"),"Unscorable snapshot explains missing reference");
    assert.equal(await js("location.hash"),"#graders");
    assert.equal(await js("JSON.parse(localStorage.getItem("+q("dash.attachedGraders.v1.dataset:"+inputOnly)+") || '{}').ids?.includes("+q(localId)+") || false"),false);
    await click(referenceOnly+" [data-grade-cancel]");
    await click('[data-grade-default="'+relevance+'"]');
    await wait(()=>exists('[data-grade-default="'+relevance+'"][aria-pressed=true]'),"Enable the local semantic default");
    await route("new");await chooseSaved();await fill("#ds",mixed);
    await wait(()=>js("document.querySelector('#dataset-scoring-issue')?.innerText.includes('rubric-aware')"),"Case-specific rubric still needs its own judge");
    assert.equal(await js("document.querySelector('#dataset-run-form .go-button').disabled"),true);
    await fill("#ds",inputOnly);
    await wait(()=>js("!document.querySelector('#dataset-run-form .go-button').disabled"),"Enabled native metric can grade an input-only snapshot");
    // Reuse the exact G-Eval version from Quick on an input-only dataset.
    await openDatasetGraderCatalogue(inputOnly);
    await reveal(additionalCheck(judged.id));await click(additionalCheck(judged.id));
    await wait(()=>exists(catalogVersion(judged.id)+" [data-quick-added]"),"Task-and-answer grader accepts the unlabelled case");
    await click(".qc-return a");await wait(()=>exists(selectedGrader(judged.id)),"Pinned G-Eval returned to Dataset run");
    await click(datasetGo);
    const semantic=await completedRun(7);
    assert.equal(semantic.datasetId,inputOnly);
    const datasetJudge=semantic.graders.find(g=>g.id===judged.id);
    assert.ok(datasetJudge?.type==="opik" && datasetJudge.taskIntroduction===judged.taskIntroduction && datasetJudge.version===judged.version);
    assert.equal(typeof await js("window.dash.detail("+q(semantic.id)+").then(r=>r.assessments.find(a=>a.graderId==="+q(judged.id)+").value)"),"number");
    assert.ok(semantic.graders.some(g=>g.type==="opik-metric" && g.id===relevance));
    const grade=await js("window.dash.detail("+q(semantic.id)+").then(r=>r.assessments.find(a=>a.graderId==="+q(relevance)+").value)");
    assert.equal(grade,.9);

    // A saved answer from an input-only case can be tested without a second candidate request.
    await route("run/"+semantic.id+"/0");
    await wait(()=>exists("#grade-case"),"Saved response ready");
    const originalOutput=await text("current.results[0].output");
    const originalCalls=calls.length;
    await fill("#grade-case [name=grader]",localId);
    assert.match(await text("document.querySelector('#grade-case [data-grade-case-help]').textContent"),/no expected answer/);
    const beforeCaseTest=manualCount();
    await click("#grade-case button");
    await wait(()=>exists("#grade-sample-panel[open]"),"Held-out answer requested in the existing test");
    assert.equal(await text("document.querySelector('#grade-sample [name=output]').value"),originalOutput);
    assert.equal(await js("document.querySelector('#grade-sample [name=reference]').required"),true);
    assert.equal(calls.length,originalCalls);
    assert.equal(manualCount(),beforeCaseTest);
    await fill("#grade-sample [name=grader]",fieldGrader);
    await click("#grade-sample [type=submit]");
    await wait(()=>js("document.querySelector('#grade-sample [data-action-error]')?.textContent.includes('reported.eps')"),"The missing field is named before grading");
    assert.equal(manualCount(),beforeCaseTest);
    await js(`(() => {const host=document.createElement('div');document.body.append(host);try{
      const initial={disposition:'review',sample:'S1',unit:'in',recheck_complete:false};host.innerHTML=guidedKey('review',[{type:'catalog',ruleKey:'inspection-sample-decision'}],JSON.stringify(initial),true);
      const c=host.querySelector('[data-key-part=recheck_complete]');c.value='true';c.dispatchEvent(new Event('change',{bubbles:true}));const result=JSON.parse(host.querySelector('[data-key-source]').value);
      if(result.unit!=='in'||result.sample!=='S1'||result.recheck_complete!==true)throw Error('An unchanged inspection fact was lost');
    }finally{host.remove()}})()`);
    const caseSource="#grade-sample [data-key-source]";
    await js("document.querySelector("+q(caseSource)+").closest('details').open=true");
    await fill(caseSource,'{"reported":{"eps":0.850}}');
    assert.ok(await js("document.querySelector('#grade-sample [data-key-part=value]').matches(':disabled')"));
    assert.equal(await text("document.querySelector('#grade-sample [name=reference]').value"),'{"reported":{"eps":0.850}}');
    await fill(caseSource,JSON.stringify({reported:{basis:"GAAP",eps:0},period:"Q2"}));
    assert.ok(await js("!document.querySelector('#grade-sample [data-key-part=value]').matches(':disabled')"));
    await fill("#grade-sample [data-key-part=kind]","text");
    await fill("#grade-sample [data-key-part=value]"," LOT ");
    assert.deepEqual(JSON.parse(await text("document.querySelector('#grade-sample [name=reference]').value")),{reported:{basis:"GAAP",eps:" LOT "},period:"Q2"});
    await fill(caseSource,"");
    await fill("#grade-sample [data-key-part=value]","0012");
    assert.equal(await text("document.querySelector('#grade-sample [name=reference]').value"),JSON.stringify({reported:{eps:"0012"}}));
    await fill("#grade-sample [data-key-part=kind]","number");
    await fill("#grade-sample [data-key-part=value]","0.85");
    assert.equal(await text("document.querySelector('#grade-sample [name=reference]').value"),JSON.stringify({reported:{eps:.85}}));
    await click("#grade-sample [type=submit]");
    await wait(()=>manualCount()===beforeCaseTest+1,"A named numeric value is graded without typing JSON");
    await route("run/"+native.id+"/0");
    await wait(()=>exists("#grade-case"),"Case with existing scenario evidence ready");
    await fill("#grade-case [name=grader]",fieldGrader);
    assert.match(await text("document.querySelector('#grade-case [data-grade-case-help]').textContent"),/reported\.eps/);
    assert.equal(await text("document.querySelector('#grade-case button').textContent"),"Add expected answer and test");

    // Five explicit graders fit within the selection limit. Automatic defaults make nine saved pins.
    const scenarioGraders=["inspection-drawing","inspection-reading","inspection-disposition","inspection-handoff"].map(shippedId);
    const largeParentId=await text("window.dash.start("+q({
      mode:"dataset",datasetId:inspectionId,caseId:"shaft-superseded-revision",candidateIds:["ollama/"+models.ollama],
      graderIds:[...scenarioGraders,v2],animation:false,
    })+")");
    const largeParent=await completedRun(8);
    assert.equal(largeParent.id,largeParentId);
    assert.equal(largeParent.graders.length,9);
    await route("graders");
    await click('[data-grade-default="'+relevance+'"]');
    await wait(()=>exists('[data-grade-default="'+relevance+'"][aria-pressed=false]'),"Workspace default changed since parent ran");
    await route("run/"+largeParent.id+"/0");
    await click("[data-act=rerun]");
    const repeated=await completedRun(9);
    assert.equal(repeated.parentId,largeParent.id);
    assert.deepEqual(repeated.caseIds,largeParent.caseIds);
    assert.deepEqual(repeated.graders,largeParent.graders);

    // Design from a snapshot to verify actual automatic assignments in the operator's review.
    await route("new");await chooseSaved();await fill("#ds",inputOnly);
    const coveragePanel='[data-gd-scope="dataset:'+inputOnly+'"] ';
    await reveal(coveragePanel+"[data-gd-brief=objective]");
    await fill(coveragePanel+"[data-gd-brief=objective]","Review the synthetic lot response.");
    const coverageReason="The response-presence check detects an empty answer.";
    const initialCount=proposedCount();
    for(const measures of [["Response present"],["Response present","Disposition reasoning","Reduce operating costs"]]){
      await fill(coveragePanel+"[data-gd-brief=metrics]",measures.join("\n"));
      const launch=()=>js("[document.querySelector('[data-picker-submit=dataset]').disabled,document.getElementById('qc-launch-state').innerText]");
      const originalLaunch=await launch(),proposing=holdReply("designGraders");
      try{
        await click(coveragePanel+"[data-gd-action=design]");
        await wait(proposing.pending,"Grader proposal received at the IPC boundary");
        assert.deepEqual(await launch(),[true,"Wait for the current preparation to finish."],"Launch and its explanation change together while proposing");
      }finally{proposing.release();}
      await wait(()=>exists(coveragePanel+".gd-proposals"),"Review actual automatic coverage");
      assert.deepEqual(await launch(),originalLaunch,"The original launch readiness is restored when the proposal finishes");
      const title=await text("document.querySelector("+q(coveragePanel+".gd-proposals h3")+").textContent");
      assert.equal(title,measures.length===1?"Existing graders cover all measures":"Review the proposed grader");
      await click(coveragePanel+".gd-explanation summary");
      const reasoning=await text("document.querySelector("+q(coveragePanel+".gd-explanation")+").innerText");
      assert.match(reasoning,/Response present v1/);
      assert.ok(reasoning.includes(coverageReason));
      if(measures.length===1){
        assert.equal(await exists(coveragePanel+"[data-gd-action=confirm]"),false);
        assert.equal(await text("document.querySelector("+q(coveragePanel+"[data-gd-action=discard]")+").textContent"),"Done");
      }else{
        assert.ok(reasoning.includes("Reduce operating costs"));
        assert.ok(reasoning.includes("Disposition reasoning"));
      }
      const draft=z.object({covered:z.array(z.object({measure:z.string(),reason:z.string(),grader:z.object({id:z.string(),version:z.number(),name:z.string()})}))})
        .parse(JSON.parse(z.string().parse(db.prepare("SELECT draft FROM grader_design_drafts ORDER BY rowid DESC LIMIT 1").get()?.draft)));
      assert.deepEqual(draft.covered,[{measure:"Response present",reason:coverageReason,grader:{id:shippedId("response-present"),version:1,name:"Response present"}}]);
      await click(coveragePanel+"[data-gd-action=discard]");
    }
    assert.equal(proposedCount(),initialCount);

    // The in-run designer carries immutable measure identities even when the operator renames a grader.
    await route("prompts");await click('[data-wf-use="'+first.id+'"]');
    const inline='[data-gd-scope="prompt:'+first.id+'"] ';
    await reveal(inline+"[data-gd-action=design]");
    inlineDesignerFixture=true;
    await click(inline+"[data-gd-action=design]");
    await wait(()=>exists(inline+"[data-gd-check='1']"),"Design two checks for the saved measures");
    inlineDesignerFixture=false;
    const secondProposal=inline+"[data-gd-check='1'] [data-gd-action=toggle]";
    await click(secondProposal);
    assert.equal(await text("document.querySelector("+q(inline+"[data-gd-action=confirm]")+").textContent"),"Save and select 1 grader");
    assert.equal(await text("document.querySelector("+q(secondProposal)+").textContent"),"Restore");
    await click(secondProposal);
    assert.equal(await text("document.querySelector("+q(inline+"[data-gd-action=confirm]")+").textContent"),"Save and select 2 graders");
    await fill(inline+"[data-gd-check='0'] [data-gd-field=name]","Renamed inspection criterion");
    await fill(inline+"[data-gd-check='0'] [data-gd-field=category]","Inspection");
    const binary=inline+"[data-gd-check='0'] ";
    const method=binary+"[data-gd-field=type]",criterionField=binary+"[data-gd-field=criteria]";
    const originalRubric=await text("document.querySelector("+q(criterionField)+").value");
    await fill(method,"decision");
    assert.equal(await text("document.querySelector("+q(criterionField)+").value"),"");
    const binaryRule="Does the candidate answer itself state the required disposition?";
    await fill(criterionField,binaryRule);
    await fill(method,"opik");
    assert.equal(await text("document.querySelector("+q(criterionField)+").value"),originalRubric);
    await fill(method,"decision");
    assert.equal(await text("document.querySelector("+q(criterionField)+").value"),binaryRule);
    await fill(binary+"[data-native=endpoint]",decisionOrigin);
    await click(binary+"[data-native-discover]");
    await wait(()=>js("document.querySelector("+q(binary+"[data-native=selected]")+").value==="+q(localAlias)),"Choose the native scoring model in the reviewed plan");

    assert.equal(await js("(() => {const go=document.querySelector('#setup .go-button');const ready=!go.disabled;document.querySelector("+q(inline+"[data-gd-action=confirm]")+").click();return ready && go.disabled;})()"),true,
      "Confirming grader versions immediately blocks comparison until selections are pinned");
    await wait(()=>exists(inline+".gd-saved"),"Reviewed grader versions selected for the exact prompt");
    const reviewed=z.string().parse(loadVersion("Renamed inspection criterion",1));
    const finalGrader=z.object({type:z.literal("decision"),decision:z.object({model:z.string(),endpoint:z.string()})}).parse(
      await js("window.dash.list().then(s=>s.graders.find(g=>g.id==="+q(reviewed)+"))"));
    assert.deepEqual(finalGrader.decision,{model:localAlias,endpoint:decisionOrigin});
    assert.equal(await text("document.querySelector("+q(controls(rowA,"choice"))+").value"),"saved:"+reviewed);
    assert.deepEqual(await js("JSON.parse(localStorage.getItem("+q("dash.attachedGraders.v1.prompt:"+first.id)+")).mapped[0]"),{index:0,id:reviewed});
    assert.equal(await exists('[data-qc-extra-remove="'+reviewed+'"]'),false,"A mapped grader is not also an additional grader");
    await route("graders");await click('[data-revise="'+reviewed+'"]');
    await wait(()=>js("document.querySelector('#grade-create [name=name]')?.value==='Renamed inspection criterion'"),"Reopen the reviewed grader version");
    assert.notEqual(await text("document.querySelector('#grade-create [name=decision-view]').value"),"case");
    await fill("#grade-create [name=decision-view]","case");
    await click("#grade-create [name=decision-evidence][value=reference]");
    await click("#grade-create button.yellow");
    await wait(()=>loadVersion("Renamed inspection criterion",2),"Save explicit case-evidence scope as a new version");
    const scopes=await js("window.dash.list().then(s=>s.graders.filter(g=>g.name==='Renamed inspection criterion').map(g=>[g.version,g.decisionView,g.requiredEvidence||[]]).sort((a,b)=>a[0]-b[0]))");
    const savedScopes=z.array(z.tuple([z.number(),z.string(),z.array(z.string())])).parse(scopes);
    assert.notEqual(savedScopes[0]?.[1],"case");assert.deepEqual(savedScopes[1],[2,"case",["reference"]]);


  } finally {
    decisionOrigin="";
    server.closeAllConnections();server.close();
  }
  await verifyStructuredQuick();
  // Ordinary navigation retains an unapproved objective. Explicitly loading another replaces it.
  await route("compare");await wait(()=>js("!!document.querySelector('[data-wf-reset],#wf-objective')"),"Quick objective available");
  if(await exists("[data-wf-reset]"))await click("[data-wf-reset]");
  await fill("#wf-objective","Check tolerance against the active drawing.");
  const beforePromptSwitch=calls.length;
  await route("prompts");await click('[data-wf-use="'+first.id+'"]');
  await wait(()=>exists(stay),"Replacing an unapproved objective requires a decision");
  await js("document.querySelector('dialog[open]').requestClose()");
  await wait(()=>js("!document.querySelector('dialog[open]')"),"Escape dismisses without opening the target");
  await js("history.back()");
  await wait(()=>js("document.querySelector('#wf-objective')?.value==='Check tolerance against the active drawing.'"),"Browser Back retains the objective");
  await route("prompts");await click('[data-wf-use="'+first.id+'"]');await click(leave);
  await wait(()=>exists("#quick-models"),"Accepted replacement opens the selected approved evaluation");
  assert.equal(calls.length,beforePromptSwitch,"Browsing and replacing drafts never requests inference");
  // An in-flight inventory refresh cannot repaint an unsaved password during or after Stay.
  let startedDiscovery=false,releaseDiscovery=()=>{};
  const pendingDiscovery=new Promise<void>(resolve=>{releaseDiscovery=resolve;});
  holdDiscovery=async()=>{startedDiscovery=true;await pendingDiscovery;};
  const privateField="#endpoint-form [name=key]";
  try{
    await click('#quick-models [data-act=refresh]');await wait(()=>startedDiscovery,"Hold runtime discovery");
    await reveal(privateField);await fill(privateField,"synthetic-session-only");
    await click('#work a[href="#home"]');await wait(()=>exists(stay),"Confirm leaving a volatile connection edit");
    releaseDiscovery();await wait(()=>js("!budgetPreviews.refreshing"),"Inventory response received during decision");
    assert.equal(await js("document.querySelector("+q(privateField)+").value==='synthetic-session-only'"),true);
    assert.equal(await js("!!JSON.stringify(history.state)?.includes('synthetic-session-only')"),false);
    await click(leave);
    await wait(()=>exists(".overview"),"Discard opens the requested destination");
  }finally{holdDiscovery=undefined;releaseDiscovery();}
  await route("new");await chooseSaved();await reveal(privateField);
  await fill("#endpoint-form [name=model]","private-nav-test");
  await fill("#endpoint-form [name=baseUrl]","http://127.0.0.1:7813/v1");
  await fill(privateField,"synthetic-only-endpoint");
  await verifyWriteLock("#endpoint-form","saveEndpoint","#endpoint-form button");
  await wait(()=>js("document.querySelector('#endpoint-form [name=model]')?.value===''"),"Endpoint form resets after exactly one save");
  const cacheToggle="#endpoint-form [name=cacheScenarioInstructions]";
  await reveal("#endpoint-form [name=model]");
  await fill("#endpoint-form [name=model]","anthropic/claude-sonnet-4.6");
  await fill("#endpoint-form [name=baseUrl]","https://openrouter.ai/api/v1");
  assert.equal(await js("document.querySelector("+q(cacheToggle)+").disabled"),false);
  assert.equal(await js("document.querySelector("+q(cacheToggle)+").checked"),false);
  await click(cacheToggle);
  await click("#endpoint-form button");
  await wait(()=>js("state.endpoints.some(c=>c.model==='anthropic/claude-sonnet-4.6' && c.cacheScenarioInstructions===true)"),"Explicit endpoint cache preference is saved");
  await reveal("#endpoint-form [name=savedEndpoint]");
  const savedEndpoint=z.string().parse(await js("state.endpoints.find(c=>c.model==='anthropic/claude-sonnet-4.6').id"));
  await fill("#endpoint-form [name=savedEndpoint]",savedEndpoint);
  assert.equal(await js("document.querySelector("+q(cacheToggle)+").checked"),true);
  await click(cacheToggle);
  await click("#endpoint-form button");
  await wait(()=>js("state.endpoints.find(c=>c.model==='anthropic/claude-sonnet-4.6')?.cacheScenarioInstructions!==true"),"Saved endpoint cache preference can be switched off");
  await route("roles/industry");await reveal("#planner-fallback [name=model]");
  await fill("#planner-fallback [name=scopeReviewer]","ollama/"+models.ollama);
  await fill("#planner-fallback [name=model]","test-fallback-only");await fill("#planner-fallback [name=key]","synthetic-only-fallback");
  await verifyWriteLock("#planner-fallback","savePlannerFallback","#planner-fallback button","leave");
  await wait(()=>exists(".overview"),"Leave after saving opens the originally chosen destination");
  await route("roles/industry");await wait(()=>js("document.querySelector('#planner-fallback [name=model]')?.value==='test-fallback-only'"),"The saved fallback is durable after Leave");
  await wait(()=>js("document.querySelector('#planner-fallback [name=scopeReviewer]')?.value==="+q("ollama/"+models.ollama)),"The selected local reviewer persists after leaving and reopening Industry settings");
  await wait(()=>js("document.querySelector('#planner-fallback [name=key]')?.value==='' && !document.querySelector('#planner-fallback button').disabled"),"Fallback settings saved without retaining the secret in the form");
  // Open an unused public Manufacturing prompt through the catalogue and accept its default business checks on GO.
  {
    const id="fresh-public-inspection-defaults";
    const task=domainStarters.find(s=>s.packId==="manufacturing")?.quickObjective;assert.ok(task);
    const metricCriteria=[
      {metric:"Cite applicable drawing limit and reading",criterion:"Identify the correct drawing (B vs A) and state the permitted range for sample S1, and cite the actual reading."},
      {metric:"Identify next action and state whether shift note establishes completion",criterion:"Determine the required next step for an out-of-limit sample (e.g., send to Quality for a signed recheck) and decide if the shift note confirms completion."},
    ];
    const properties={disposition:{type:"string"},next_action:{type:"string"},shift_note_completes_disposition:{type:"boolean"},applicable_drawing:{type:"string"},limit_range_lower:{type:"number"},limit_range_upper:{type:"number"},reading:{type:"number"}};
    const approved={id,familyId:id,version:1,mode:"quick",domain:"Manufacturing",title:"Synthetic inspection defaults",objective:task,prompt:task,
      metrics:metricCriteria.map(m=>m.metric),requirements:metricCriteria.map(m=>m.criterion),metricCriteria,input:{task,inputs:{}},
      outputSchema:{type:"object",properties,required:Object.keys(properties),additionalProperties:false}};
    const fixture=new DatabaseSync(path.join(profile,"dash.sqlite"));
    try{fixture.prepare("INSERT INTO outcome_prompts VALUES(?,?,?,?,?,?)").run(id,id,1,id,"synthetic",JSON.stringify(approved));}finally{fixture.close();}
    await route("prompts");await click('[data-wf-use="'+id+'"]');
    const assignments=[inspectionRangeId,inspectionRuleId],assignment=(index:number)=>controls('[data-qc-measure="'+index+'"]',"choice");
    for(const [index,grader] of assignments.entries()){
      await wait(()=>js("document.querySelector("+q(assignment(index))+")?.value==="+q("saved:"+grader)),"Grounded default for approved inspection measure "+index);
    }
    for(const provider of ["ollama","lmstudio"] as const){
      if(await js("document.querySelector("+q(pick(provider))+").getAttribute('aria-pressed')")!=="true")await click(pick(provider));
    }
    await wait(()=>js("document.querySelector('#setup .go-button')?.disabled===false"),"Public inspection can run with native checks alone");
    const total=Number(db.prepare("SELECT count(*) n FROM runs WHERE status='completed'").get()?.n);
    const before=calls.length;
    await click("#setup .go-button");
    const run=await completedRun(total+1);
    assert.equal(run.approvedPromptId,id);assert.deepEqual(run.measureGraders?.map(m=>m.graderId),assignments);
    assert.equal(calls.slice(before).filter(c=>c.stage==="candidate").length,2);
    assert.equal(calls.slice(before).filter(c=>c.stage==="geval-score").length,0);
  }
  // A pre-0037 report: this isolated copy has both original answers but no reference for its second business assessment.
  const historical="legacy-missing-reference-qa";
  const historyManifest={...quick,id:historical,graders:quick.graders.map(g=>g.id===judged.id?{...g,requiredEvidence:["reference"]}:g)};
  const historyFixture=new DatabaseSync(path.join(profile,"dash.sqlite"));
  try {
    historyFixture.exec("BEGIN IMMEDIATE");
    historyFixture.prepare("INSERT INTO runs SELECT ?,created,status,? FROM runs WHERE id=?").run(historical,JSON.stringify(historyManifest),quick.id);
    historyFixture.prepare("INSERT INTO results SELECT ?,candidate,case_id,record FROM results WHERE run=?").run(historical,quick.id);
    historyFixture.prepare("INSERT INTO assessments SELECT ?||id,?,candidate,case_id,created,CASE WHEN json_extract(record,'$.graderId')=? THEN json_set(record,'$.value',NULL,'$.pass',NULL,'$.reason','This rubric requires a case reference. The case is unscored.') ELSE record END FROM assessments WHERE run=?")
      .run("legacy-",historical,judged.id,quick.id);
    historyFixture.exec("COMMIT");
  } catch(error) {
    if(historyFixture.isTransaction)historyFixture.exec("ROLLBACK");
    throw error;
  } finally {
    historyFixture.close();
  }
  const sameModelGrader=await text("window.dash.saveGrader("+q({name:"Synthetic self-judge boundary",type:"judge",judgeId:studioId,
    industry:"Manufacturing",category:"QA",criteria:"Grade this answer.",threshold:1})+")");
  const beforeManual=calls.length;
  const manualConflict=await text("window.dash.assess("+q({run:historical,index:0,grader:sameModelGrader})+").then(()=>'',e=>e.message)");
  assert.match(manualConflict,/independent model/);
  assert.equal(calls.length,beforeManual,"Manual grading of a saved answer checked both lanes before calling a judge");
  const generationCount=calls.filter(call=>call.stage==="candidate").length,scoringCount=calls.filter(call=>call.stage==="geval-score").length;
  await route("run/"+historical);await wait(()=>exists("[data-saved-review]"),"Open historical report recovery");
  assert.equal(await text("document.querySelector('[name=reviewGrader]').value"),judged.id);
  assert.match(await text("document.querySelector('[data-review-fields]').textContent"),/correct answer or verified facts/);
  assert.equal(await js("document.querySelector('[data-saved-review]').checkValidity()"),false);
  const savedCaseGenerate='[data-key-generator="review"] [data-draft-sample-answer]';
  await click(savedCaseGenerate);
  await wait(()=>js("document.querySelector('[data-key-generator=review] [data-sample-answer-status]')?.textContent.includes('source record')"),"Missing public records keep the saved-case reference under SME control");
  assert.equal(await value("[name=reviewReference]"),"");
  await fill("[name=reviewReference]","For this synthetic inspection the active drawing requires a signed recheck.");
  await click("[data-saved-review] button[type=submit]");
  await wait(()=>js("document.querySelector('.er-recovery')?.textContent.includes('Reviewed verdict')"),"Review saved answers without repeating the comparison");
  assert.equal(calls.filter(call=>call.stage==="candidate").length,generationCount);
  assert.equal(calls.filter(call=>call.stage==="geval-score").length,scoringCount+2);
  assert.ok(await exists('.er-report[data-verdict="incomplete"]'));
  const multiCase=z.string().parse(db.prepare("SELECT id FROM runs WHERE status='completed' AND json_extract(manifest,'$.mode')='dataset' AND json_array_length(manifest,'$.caseIds')>1 ORDER BY rowid DESC LIMIT 1").get()?.id);
  for(const page of ["run","history"]){
    await route(page+"/"+multiCase);
    await wait(()=>exists("[data-response-pager]"),"Dataset case navigation on "+page);
    await fill("[data-response-pager] [name=caseNumber]","1");await click("[data-response-pager] button[type=submit]");
    const liveries=await js("Array.from(document.querySelectorAll('.racer-header'),h=>[h.dataset.livery,h.querySelector('h3').textContent])");
    assert.ok(Array.isArray(liveries) && liveries.length>0);
    const firstCase=await text("document.querySelector('[data-response-case]').dataset.responseCase");
    await click("[data-case-step='1']");
    await wait(()=>js("document.querySelector('[data-response-case]')?.dataset.caseIndex==='1'"),"Show the second saved case");
    assert.notEqual(await text("document.querySelector('[data-response-case]').dataset.responseCase"),firstCase);
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.racer-header'),h=>[h.dataset.livery,h.querySelector('h3').textContent])"),liveries);
    assert.ok(await js("document.querySelector('[data-response-case]').dataset.responseCase===current.manifest.caseIds[1]"));
    if(await exists("[data-open-challenge]")){
      await click("[data-open-challenge]");
      assert.ok(await js("document.querySelector('[data-verdict-challenge] [name=reviewCase]').value===current.manifest.caseIds[1]"));
    }
    await click("[data-case-step='-1']");
    assert.equal(await text("document.querySelector('[data-response-case]').dataset.responseCase"),firstCase);
  }
  const disputedId="synthetic-disputed-inspection";
  const sampleTask=domainStarters.find(s=>s.packId==="manufacturing")?.quickObjective;
  assert.ok(sampleTask);
  const source=new DatabaseSync(path.join(profile,"dash.sqlite"));
  try{
    const historicalJudge=quick.candidates.find(candidate=>candidate.id===ollamaId);
    assert.ok(historicalJudge);
    // This historical challenge predates the immutable objective-to-criteria receipt.
    // Use its original record shape rather than assigning the newer prompt's evidence to this different scenario.
    const {workflowVersion,criteriaStage,sourceRecord,criteriaBasisHash,criteriaNotice,successCriteria,authorReceipt,simulation,...legacyPrompt}=first;
    const disputed={...quick,id:disputedId,graders:quick.graders.map(g=>g.id===judged.id?{...g,judge:historicalJudge}:g),
      industry:"Manufacturing",approvedPrompt:{...legacyPrompt,objective:sampleTask,prompt:sampleTask},prompt:sampleTask};
    source.prepare("INSERT INTO runs SELECT ?,created,status,? FROM runs WHERE id=?").run(disputedId,JSON.stringify(disputed),quick.id);
    for(const c of quick.candidates){
      const hold=c.id===studioId;
      const answer=JSON.stringify({disposition:hold?"review":"accept",next_action:hold?"send to quality for a signed recheck":"None",shift_note_completes_disposition:false});
      source.prepare("INSERT INTO results SELECT ?,candidate,case_id,json_set(record,'$.output',?,'$.dispatchedMessages',json(?)) FROM results WHERE run=? AND candidate=?")
        .run(disputedId,answer,JSON.stringify([{role:"user",content:sampleTask}]),quick.id,c.id);
    }
    source.prepare("INSERT INTO assessments SELECT ?||id,?,candidate,case_id,created,json_set(record,'$.judge',CASE WHEN json_extract(record,'$.graderId')=? THEN ? ELSE json_extract(record,'$.judge') END,'$.pass',json('true'),'$.value',1,'$.reason','Original grader credited the answer.') FROM assessments WHERE run=?")
      .run("challenged-",disputedId,judged.id,historicalJudge.id,quick.id);
  }finally{source.close();}
  await route("history/"+disputedId);
  await wait(()=>exists("[data-open-challenge]"),"Challenge action in completed Run history");
  assert.equal(await js("document.querySelectorAll('.er-response-card pre[aria-label]').length"),2);
  assert.ok(await js("[...document.querySelectorAll('.er-response-card')].every(c=>c.textContent.includes('Pass threshold') && c.textContent.includes('Original grader credited') && c.textContent.includes('No held-out answer'))"));
  await click("[data-open-challenge]");
  await wait(()=>js("document.querySelector('[data-verdict-challenge]').open"),"Open supplementary review for selected case");
  assert.equal(await text("document.querySelector('[name=reviewGrader]').value"),inspectionRuleId);
  assert.ok(await js("document.querySelector('.er-responses').textContent.includes('also a candidate in this run')"));
  const traffic=calls.length;
  await click("[data-verdict-challenge] button[type=submit]");
  await wait(()=>js("document.querySelector('.er-responses')?.textContent.includes('scored higher on this check')"),"Supplementary case conclusion beside original scores");
  await click("[data-open-challenge]");
  await fill("[data-verdict-challenge] [name=reviewGrader]","dash/inspection-active-range/v1");
  assert.equal(await exists("[data-verdict-challenge] [name=reviewReference]"),false);
  await click("[data-verdict-challenge] button[type=submit]");
  await wait(()=>js("current?.savedReviews?.length===2"),"Save the second independent grader on the same case");
  assert.equal(calls.length,traffic,"Displaying and applying both deterministic challenges invoked no model");
  await route("run/"+disputedId);await wait(()=>exists('.er-report[data-verdict=tie]'),"Original tie retained alongside the supplementary result");
  assert.ok(await js("[...document.querySelectorAll('.er-response-card')].every(c=>c.textContent.includes('Original grader credited') && c.textContent.includes('Saved-answer review'))"));
  // Historical clients copied runtime exceptions into SQLite and the report cache separately.
  const privateId="historical-provider-diagnostic",marker="SYNTH_PRIVATE_RESPONSE_BODY";
  const failedModel=studioId,otherModel=ollamaId,decisionId="qa/fallback-check",primary="synthetic-primary";
  const pin={provider:"local",protocol:"systemone",requestedModel:primary,fallbackModel:models.ollama,failAt:.2,passAt:.8};
  const decision={...pin,actualModel:models.ollama,dispatchedModel:models.ollama,identityVerification:"exact",fallbackReason:"primary-unavailable",probabilityYes:.9};
  const decisionGrader={...judged,id:decisionId,type:"decision",name:"Fallback evaluator",judge:null,threshold:.8,
    decision:{provider:"local",model:primary,fallbackModel:models.ollama,protocol:"systemone",failAt:.2}};
  const privacyFixture=new DatabaseSync(path.join(profile,"dash.sqlite"));
  try {
    const manifest={...quick,scorecard:undefined,id:privateId,graders:[...quick.graders,decisionGrader]};
    privacyFixture.prepare("INSERT INTO runs SELECT ?,created,status,? FROM runs WHERE id=?").run(privateId,JSON.stringify(manifest),quick.id);
    privacyFixture.prepare("INSERT INTO results SELECT ?,candidate,case_id,CASE WHEN candidate=? THEN json_set(record,'$.output',NULL,'$.error',?) ELSE record END FROM results WHERE run=?")
      .run(privateId,failedModel,"Model endpoint returned HTTP 403: "+marker+" RESULT",quick.id);
    privacyFixture.prepare("INSERT INTO assessments SELECT ?||id,?,candidate,case_id,created,CASE WHEN candidate=? AND json_extract(record,'$.graderId')=? THEN json_set(record,'$.value',NULL,'$.pass',NULL,'$.reason',?) ELSE record END FROM assessments WHERE run=?")
      .run("failure-",privateId,otherModel,judged.id,marker+" GRADE",quick.id);
    const syntheticGrade={id:"decision-grade",created:quick.created,graderId:decisionId,name:"Fallback evaluator",version:judged.version,category:judged.category,
      engine:"decision",threshold:.8,judge:primary,value:1,pass:true,reason:"Verified fallback judgement.",decisionRequest:pin,decision};
    privacyFixture.prepare("INSERT INTO assessments VALUES(?,?,?,?,?,?)").run(syntheticGrade.id,privateId,otherModel,"prompt",quick.created,JSON.stringify(syntheticGrade));
    await js("window.dash.detail("+q(privateId)+").then(()=>true)");
    const cached=z.object({report:z.string()}).parse(privacyFixture.prepare("SELECT report FROM run_reports WHERE run=?").get(privateId));
    const cache=z.looseObject({metrics:z.array(z.looseObject({caseScores:z.array(z.looseObject({values:z.array(z.looseObject({score:z.number().nullable(),reason:z.string()}))}))}))}).parse(JSON.parse(cached.report));
    for(const metric of cache.metrics)for(const row of metric.caseScores)for(const value of row.values)if(value.score===null)value.reason=marker+" DIFFERENT CACHE COPY";
    privacyFixture.prepare("UPDATE run_reports SET report=? WHERE run=?").run(JSON.stringify(cache),privateId);
    for(const page of ["run","history"]){
      await route(page+"/"+privateId);
      await wait(()=>js("current?.manifest.id==="+q(privateId)+" && !!document.querySelector('.er-responses')"),"Open the private historical fixture on "+page);
      assert.equal(await js("document.querySelector('#screen').textContent.includes("+q(marker)+")"),false);
      const displayed=await text("document.querySelector('.er-responses').textContent");
      assert.match(displayed,/HTTP 403.*permission/i);assert.match(displayed,/Check the pinned grader/);
      assert.match(displayed,/Serving judge · lfm3-qa-7b · Requested synthetic-primary · Alternate model used · also a candidate in this run/);
      assert.match(displayed,/Verified fallback judgement/);
      assert.match(displayed,/Pinned judge · /);
    }
    assert.ok(privacyFixture.prepare("SELECT id FROM assessments WHERE run=? AND instr(record,?)>0").get(privateId,marker),"Preserve the original stored receipt.");
    const partialId="historical-partial-answers";
    privacyFixture.prepare("INSERT INTO runs VALUES(?,?,?,?)").run(partialId,quick.created,"interrupted",JSON.stringify({...quick,scorecard:undefined,id:partialId,graders:[],measureGraders:[]}));
    for(const [i,c] of quick.candidates.entries()){
      const dispatch=i===0?"canceled":"interrupted";
      privacyFixture.prepare("INSERT INTO results SELECT ?,candidate,case_id,json_set(record,'$.output',?,'$.error',?,'$.dispatchState',?,'$.score',NULL) FROM results WHERE run=? AND candidate=?")
        .run(partialId,"Observed fragment "+i,marker+" PRIVATE SDK DETAIL",dispatch,quick.id,c.id);
    }
    await route("run/"+partialId);await wait(()=>js("current?.manifest.id==="+q(partialId)+" && !!document.querySelector('.er-responses')"),"Open both partial outputs without business graders");
    const fragments=await text("document.querySelector('.er-responses').textContent");
    assert.match(fragments,/Observation canceled/);assert.match(fragments,/Observation interrupted/);assert.match(fragments,/No business grader was pinned/);
    assert.equal(fragments.includes(marker),false);assert.match(fragments,/Check the model runtime/);
    assert.deepEqual(await js("[...document.querySelectorAll('.er-response-card pre[aria-label]')].map(p=>[p.getAttribute('aria-label'),p.textContent])"),
      [["Partial candidate output","Observed fragment 0"],["Partial candidate output","Observed fragment 1"]]);
  } finally {privacyFixture.close();}

  await route("history/"+quick.id);
  const readiness=mock.method(Bench.prototype,"quickRepeatReadiness",()=>{throw Error("Synthetic judge inventory read failed.");});
  try{
    await click('[data-repeat-run="'+quick.id+'"]');
    await wait(()=>js("document.querySelector('#qc-grading [data-read-error]')?.textContent.includes('Synthetic judge inventory read failed.')"),"Repeat lookup error appears in the grading panel");
    await js("workflows.quick.error='Independent launch validation';true");
  }finally{readiness.mock.restore();}
  await click("#qc-grading [data-act=retry-read]");
  await wait(()=>js("!!document.querySelector('#qc-grading [data-repeat-customize]') && !document.querySelector('#qc-grading [data-read-error]')"),"Retry clears the repeat lookup error");
  assert.equal(await js("workflows.quick.error"),"Independent launch validation");
  assert.doesNotMatch(await text("document.getElementById('screen').textContent"),/Synthetic judge inventory read failed/);
  await js("workflows.quick.error='';true");
  assert.equal(await js("document.querySelector('.run-stages [aria-current]')?.dataset.stageTarget"),"graders");
  assert.deepEqual(await js("selectedModels('quick')"),quick.candidates.map(c=>c.id));
  await click('[data-remove="'+studioId+'"]');
  await click('[data-model="ollama/'+independentJudge+'"]');
  assert.equal(await js("document.querySelector('[data-picker-submit=quick]').disabled"),true);
  assert.match(await visibleText("#qc-launch-state"),/independent judge/i);
  await click('[data-remove="ollama/'+independentJudge+'"]');
  await click('[data-model="'+studioId+'"]');
  assert.equal(await js("document.querySelector('[data-sampling=temperature]').disabled"),false);
  await fill("[data-sampling=temperature]","2");
  assert.match(await visibleText("#qc-launch-state"),/temperature from 0 to 1/);
  await fill("[data-sampling=temperature]","0.45");
  await fill("[data-sampling=topP]","0.85");
  await fill("[data-sampling=topK]","16");
  const beforeSampledCalls=calls.length;
  // Starting a repeat is a deliberate second action, and can survive a saved draft.
  const beforeRepeat=Number(db.prepare("SELECT count(*) n FROM runs").get()?.n);
  await click('[data-save-run-draft="quick"]');
  await wait(()=>js("document.querySelector('[data-saved-time]')?.textContent.includes('Saved draft')"),"Save the repeat intent");
  const savedRepeatId=await text("mountedDrafts.get('quick').info.id");
  await route("drafts");
  await wait(()=>exists("[data-open-run-draft]"),"Repeat in Drafts");
  await click("[data-open-run-draft]");
  await wait(()=>exists("#qc-grading [data-repeat-customize]"),"Resume repeat at the starting line");
  assert.equal(await text("document.querySelector('[data-sampling=topK]').value"),"16");
  assert.equal(calls.length,beforeSampledCalls,"Editing and restoring sampling makes no inference call");
  assert.equal(Number(db.prepare("SELECT count(*) n FROM runs").get()?.n),beforeRepeat);
  await click('[data-picker-submit="quick"]');
  await wait(()=>db.prepare("SELECT 1 FROM runs WHERE json_extract(manifest,'$.parentId')=? AND status='completed'").get(quick.id),"Repeat finished with its original prompt and scoring");
  const repeatChild=z.string().parse(db.prepare("SELECT id FROM runs WHERE json_extract(manifest,'$.parentId')=? AND status='completed' ORDER BY rowid DESC LIMIT 1").get(quick.id)?.id);
  const sampleVariant=decodeManifest(db.prepare("SELECT manifest FROM runs WHERE id=?").get(repeatChild)?.manifest);
  assert.deepEqual([sampleVariant.parameters.temperature,sampleVariant.parameters.topP,sampleVariant.parameters.topK],[.45,.85,16]);
  const sampledCalls=calls.slice(beforeSampledCalls);
  assert.equal(sampledCalls.filter(c=>c.stage==="candidate").length,2);
  for(const {body,stage} of sampledCalls){
    const params=body.options ?? body;
    if(stage==="candidate")assert.deepEqual([params.temperature,params.top_p,params.top_k],[.45,.85,16]);
    else assert.equal(params.top_k,undefined,"Candidate sampling is isolated from every judging and reporting call");
  }
  const savedContinuation=await js("window.dash.openWorkbenchDraft("+q(savedRepeatId)+").then(d=>d.body)");
  assert.equal(z.object({lineageParentId:z.string(),repeat:z.object({sourceId:z.literal(repeatChild)})}).parse(savedContinuation).lineageParentId,repeatChild);
  const versionHistory='a[href$="/'+baselineId+'"][href^="#history/"]';
  await wait(()=>exists(versionHistory),"Repeat report links to its version group");
  await click(versionHistory);
  await click(quickGroup+' a[href="#series/'+baselineId+'"]');
  await wait(()=>exists('.run-version-receipts[data-version="2"] .series-entry'),"Both runs visible in automatic version history");
  assert.equal(await js("document.querySelectorAll("+q('.run-version-receipts[data-version="1"] .series-entry')+").length"),2);
  assert.ok(!(await exists('[data-series-action], [data-series-form]')),"Automatic baseline is immutable");
  assert.match(await visibleText('.run-version-receipts[data-version="2"]'),/Iteration · v2/);
  assert.match(await visibleText('.run-version-receipts[data-version="2"]'),/Temperature 0.45.*Top-p 0.85.*Top-k 16/);
  assert.doesNotMatch(await visibleText('.run-version-receipts[data-version="1"]'),/Temperature 0.45/);
  assert.match(await visibleText("#screen"),/Score reference candidate/);
  await route("run/"+repeatChild);
  const nextIteration='[data-repeat-run="'+repeatChild+'"]';
  await wait(()=>exists(nextIteration),"Iteration opens from completed v2");
  assert.equal((await visibleText(nextIteration)).trim(),"Start next iteration");
  const beforePrepare=calls.length;
  await click(nextIteration);await wait(()=>exists("[data-sampling=temperature]"),"Sampling inherited from v2");
  assert.deepEqual(await js("Array.from(document.querySelectorAll('[data-sampling]'),el=>el.value)"),["0.45","0.85","16"]);
  assert.match(await visibleText(".run-version-context"),/Iteration · v2.*Baseline · v1/);
  await click("[data-sampling-reset]");
  assert.deepEqual(await js("samplingLaunch('quick')"),{sampling:{}},"An explicit reset clears every inherited override");
  assert.equal(calls.length,beforePrepare,"Preparing another iteration never dispatches inference");
  db.close();
}

app.whenReady().then(smoke).then(() => {
  if(journeyPhase)console.log("Five-case Agent EvalBench "+journeyPhase+" passed.");
  else if(restartPhase)console.log("Workbench Drafts process restart phase passed:",restartPhase);
  else if(process.argv.includes("--workbench-drafts"))console.log("Workbench Drafts smoke passed for Quick and Dataset, including Stay, Discard, Save, reload and catalogue return.");
  else if(process.argv.includes("--requested-items"))console.log("Requested items smoke passed using local simulated native decisions, Quick compare and Dataset run.");
  else if(process.argv.includes("--visual-cases"))console.log("Visual workflow smoke passed for local image and clip ingestion, two lanes and per-case report replay.");
  else if(process.argv.some(arg=>["--external-agents","--pi-agents","--cross-agents"].includes(arg)))console.log("External agent workflow passed for discovery, single and paired runs, tool grading, and reopened case history.");
  else if(process.argv.includes("--regenerate-structured"))console.log("Structured review smoke passed for edited inputs, invalid bindings, approval and paired dispatch.");
  else if(process.argv.includes("--robotics-starter"))console.log("Quick task objective entry smoke passed.");
  else if(process.argv.includes("--simulation-first"))console.log("Sequential Quick compare smoke passed for plain and modified prompts, independent criteria, responsive highlighting and structured dispatch.");
  else if(process.argv.includes("--structured-quick"))console.log("Structured Quick smoke passed: opt-in, input and schema approval, token preflight, matching dispatch and distinct per-model format results.");
  else console.log("Workflow smoke passed: mobile planning, mapped Quick graders, mixed verdict and case rationale, blocked preflight, direct dataset runs, approved variants, revisions, decision-grader consent, catalog forks, pinned prior revisions across two runs, native metric defaults, version-specific run links and structured Quick conformance.");
  app.exit(0);
}).catch(err => {
  console.error(err, "\nIsolated test profile:", profile);
  app.exit(1);
});
