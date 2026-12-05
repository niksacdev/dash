import {z} from "zod";
import {registerSource,registerSummary,registerConflict,registerSubjectMatches,unboundedRegisterClaim,type RegisterSource} from "./trace-register-claims.cjs";
import {loadAgent} from "../agents/registry.cjs";
import {hash} from "./content-hash.cjs";
import {opikAgentTools} from "./opik-agent-tools.cjs";
import {localReviewToolProjections,groundingMirrorVerified} from "./trace-review-mirror.cjs";
import {hasPrivateAgentChannel,publicAgentMetadata} from "./agent-public-text.cjs";
import {isInformationalRule} from "./grader-catalog.cjs";
import {simulationSource} from "./quick-simulation.cjs";
import {selectLocalPlanner} from "./planner-routing.cjs";
import {lengthStopExperiment,mostSignificantToolExperiment,measuredTurnDifference,substantialTurnGap} from "./trace-improvement.cjs";
import type {RunData,RunResult} from "./run-types.cjs";
import type {RuntimeAdapters,RuntimeInventory} from "./runtime-types.cjs";

const roles=["trace-grounding-reviewer","trace-performance-reviewer"] as const;
export type TraceReviewerId=typeof roles[number];
const counts=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const traceReviewRemoteSchema=z.strictObject({
  localTraceId:z.string().min(1).max(150),traceId:z.string().min(1).max(150),
  modelSpans:counts,toolSpans:counts,feedbackCount:counts,
  turns:z.array(z.strictObject({turn:counts.positive(),durationMs:z.number().min(0).max(86400000),outputTokens:counts.optional(),lengthLimited:z.literal(true).optional()})).max(64),
  tools:z.array(z.strictObject({eventSequence:counts.optional(),outcome:z.enum(["completed","failed"]),lookup:z.enum(["found","not_found"]).optional(),requiredSigned:z.boolean().optional(),requestTurn:counts.positive().optional(),receivedTurn:counts.positive().optional()})).max(256),
  feedback:z.array(z.strictObject({graderId:z.string().min(1).max(250).optional(),name:z.string().min(1).max(240),value:z.number().finite(),source:z.enum(["online_scoring","sdk","ui","other"])})).max(100),
});
export type TraceReviewRemoteFacts=z.infer<typeof traceReviewRemoteSchema>;
const categories=["Source grounding","Agent actions","Runtime performance","Grader calibration"] as const;
const targets=["agent","model","judge","grader"] as const;
type Category=typeof categories[number];
type Target=typeof targets[number];
export interface TraceReviewFinding {
  measuredTurns?:{slow:number;fast:number};
  reviewer:TraceReviewerId;category:Category;target:Target;observation:string;change:string;retest:string;
  citations:{id:string;source:string;quote:string}[];graderId?:string;
}
export interface TraceReviewerReceipt {
  groundingInputHash?:string;reusedFrom?:"local";
  reviewer:TraceReviewerId;version:number;hash:string;status:"reviewed"|"unavailable";
  model:string|null;provider:string|null;revision:string|null;reason?:string;issue?:"insufficient_evidence"|"model_unavailable"|"invalid_response"|"timeout";
}
export interface TraceReviewProgress {
  localGrounding?:{traceId:string;receipt:TraceReviewerReceipt;finding?:TraceReviewFinding};
  priorGrounding?: "no-finding"|"finding";
  save(receipt:TraceReviewerReceipt,finding?:TraceReviewFinding):void;
}
export interface TraceCaseReview {
  status:"reviewed"|"partial"|"unavailable"; findings:TraceReviewFinding[];reviewers:TraceReviewerReceipt[];
}
type Kind="answer"|"task"|"tool"|"action"|"timing"|"grade"|"feedback"|"coverage";
interface Fact {
  id:string;source:string;text:string;kind:Kind;register?:RegisterSource;narrativeGrade?:boolean;graderId?:string;judged?:boolean;gradeValue?:number;
  durationMs?:number;outputTokens?:number;turn?:number;human?:boolean;scored?:boolean;passed?:boolean;
}
const gateSchema=z.strictObject({
  claim_check:z.string().min(5).max(900).describe("One short comparison of the strongest claim in the final answer with the recorded source. State whether that exact claim is warranted."),
  claimScope:z.enum(["record_limited","broader_or_absolute","no_factual_claim"]),
  classification:z.enum(["supported","overstates_scope","contradicted","insufficient"]),
});
function candidateClauses(answer:string) {
  const normalized=answer.trim();
  let passages=[normalized];
  try {
    const parsed:unknown=JSON.parse(normalized);
    if(parsed && typeof parsed==="object" && !Array.isArray(parsed)){
      const strings=Object.values(parsed).filter((v):v is string=>typeof v==="string" && normalized.includes(v));
      if(strings.length)passages=strings;
    }
  }catch{/* Plain-text answers need no decoding. */}
  const sentences=new Intl.Segmenter("en",{granularity:"sentence"});
  const clauses=passages.flatMap(p=>Array.from(sentences.segment(p),s=>s.segment.trim()).filter(Boolean));
  return sampled(clauses,12).map((text,index)=>({id:"S"+(index+1),text}));
}
const authorSchema=z.strictObject({
  observation:z.string().trim().min(12).max(550),change:z.string().trim().min(12).max(450),
  retest:z.string().trim().min(12).max(500),observed:z.string(),comparison:z.string(),grade:z.string(),
});
function reviewableText(value:string) {
  return !!value.trim() && !hasPrivateAgentChannel(value) &&
    !/(?:authorization\s*[:=]|bearer\s+\S+|sk-[\w-]{10,}|(?:api[_ -]?key|password|access[_ -]?token|secret[_ -]?key|reasoning(?:_content)?|thinking|analysis|chain[_ ]of[_ ]thought)["']?\s*[:=]|-----BEGIN [A-Z ]*PRIVATE KEY-----|data:[^,]*;base64,|https?:\/\/[^\s/]*@|[?&](?:token|sig|signature|key)=)/i.test(value) &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}
function boundedText(value:string,max:number) {
  if(!reviewableText(value))return undefined;
  return value.slice(0,max).trim();
}
function sampled<T>(rows:readonly T[],limit:number) {
  const leading=Math.ceil(limit/2);
  return rows.length<=limit?rows:[...rows.slice(0,leading),...rows.slice(-(limit-leading))];
}
function evidenceFor(run:RunData,r:RunResult,localTools:ReturnType<typeof localReviewToolProjections>,remote?:TraceReviewRemoteFacts) {
  const facts:Fact[]=[];
  const add=(kind:Kind,source:string,text:string,meta:Partial<Pick<Fact,"register"|"narrativeGrade"|"graderId"|"gradeValue"|"judged"|"turn"|"durationMs"|"outputTokens"|"human"|"scored"|"passed">>={})=>{
    // Offer immutable, individually citable excerpts. The reviewer selects their IDs;
    // SQLite and native Opik evidence, never generated quotation text, supply the saved quotes.
    const parts=text.match(/[\s\S]{1,300}(?:\s+|$)|[\s\S]{1,300}/g) ?? [];
    for(const part of sampled(parts,6))if(part.trim())facts.push({id:"E"+(facts.length+1),kind,source,text:part.trim(),...meta});
  };
  // Forward only the final answer and the actual candidate-visible user message.
  // System messages, grading references/reasons and owner-authored commentary can contain private material.
  const answer=boundedText(r.output ?? "",2600);
  if(answer)add("answer","Candidate final answer"+(answer.length<(r.output?.trim().length ?? 0)?" (excerpt)":""),answer);
  const task=r.dispatchedMessages?.filter(turn=>turn.role==="user").at(-1)?.content;
  const publicCase=task && boundedText(task,2000);
  if(publicCase){
    // An operator's question or simulated recollection cannot independently corroborate an answer.
    const pinned=run.manifest.approvedPrompt?.sourceRecord;
    const separated=simulationSource(publicCase,publicCase,false);
    const excerpt=pinned && publicCase.includes(pinned)?pinned:separated.verifiedSource ?? separated.source;
    if(excerpt && publicCase.includes(excerpt))add("task","Public record in the dispatched case",excerpt);
  }
  const agent=r.agent;
  if(agent){
    add("coverage","Agent receipt","Reported tool coverage: "+agent.traceCoverage+". Recorded status: "+agent.status+".");
    for(const event of sampled(agent.actions.filter(action=>action.phase!=="started"),8)){
      if(!publicAgentMetadata(event.tool))continue;
      const source="Tool event "+event.seq+" · "+event.tool;
      const register=registerSource(agent.actions,event);
      if(register)add("tool",source,registerSummary(register),{register});
      else add("action",source,"Recorded "+event.tool+" "+event.phase+".");
    }
    for(const tool of sampled([...localTools.values()],8)){
      if(tool.requestTurn===undefined)continue;
      const receipt="The model requested this tool on turn "+tool.requestTurn+"."+
        (tool.receivedTurn===undefined?"":" The model input on turn "+tool.receivedTurn+" contained this tool result.");
      add("action","Saved model context · tool event "+tool.eventSequence,receipt);
    }
    const timed=(agent.turns ?? []).filter(t=>t.durationMs!==undefined).sort((a,b)=>(b.durationMs ?? 0)-(a.durationMs ?? 0));
    for(const turn of sampled(timed,6))add("timing","Model turn "+turn.turn,"Turn "+turn.turn+" took "+turn.durationMs+" ms."+
      (turn.usage?.outputTokens!==undefined?" Generated "+turn.usage.outputTokens+" output tokens.":""),{turn:turn.turn,durationMs:turn.durationMs,outputTokens:turn.usage?.outputTokens});
  }
  const receipts=run.assessments.filter(a=>a.candidate===r.candidateId && a.caseId===r.caseId);
  for(const a of sampled(receipts,10)){
    const pin=run.manifest.graders.find(g=>g.id===a.graderId && g.version===a.version);
    if(!pin || (pin.type==="catalog" && isInformationalRule(pin.ruleKey)) || !reviewableText(a.name))continue;
    const label=a.name.slice(0,100);
    add("grade","Pinned business check",label+" v"+a.version+" ("+a.engine+"): "+
      (a.value===null?"unscored":"score "+a.value+"; threshold "+a.threshold+"; "+(a.pass===true?"passed":a.pass===false?"below threshold":"threshold verdict unavailable"))+".",
      {graderId:pin.id,gradeValue:a.value ?? undefined,judged:!!a.judge,scored:a.value!==null,passed:a.pass===true,
       narrativeGrade:pin.type==="opik-metric" && pin.metricKey==="hallucination"});
  }
  if(r.score)add("grade","Case scorer","Recorded case verdict: "+(r.score.pass?"pass":"fail")+".");
  if(remote){
    const n=remote;
    add("coverage","Opik trace","Native readback: "+n.modelSpans+" model spans, "+n.toolSpans+" tool spans, "+n.feedbackCount+" feedback scores.");
    for(const t of sampled([...n.turns].sort((a,b)=>b.durationMs-a.durationMs),6))
      add("timing","Opik model span · turn "+t.turn,"Turn "+t.turn+" took "+t.durationMs+" ms."+
        (t.outputTokens===undefined?"":" Generated "+t.outputTokens+" output tokens."),{durationMs:t.durationMs,turn:t.turn,outputTokens:t.outputTokens});
    const hasLocalToolRecord=facts.some(f=>f.kind==="tool");
    for(const tool of sampled(n.tools,4)){
      // The native reader reads this case's own exported spans. A mirrored result
      // cannot serve as a second independent business record. Unbound older
      // readbacks remain capture telemetry, without attributing a particular call.
      const result="Recorded tool "+tool.outcome+"."+(tool.lookup?" Lookup outcome: "+tool.lookup+".":"")+
        (tool.requiredSigned!==undefined?" Required signed revision listed: "+tool.requiredSigned+".":"");
      const expected=tool.eventSequence===undefined?undefined:localTools.get(tool.eventSequence);
      if(expected && (expected.outcome!==tool.outcome || expected.lookup!==tool.lookup || expected.requiredSigned!==tool.requiredSigned))
        add("coverage","Opik readback differs from saved tool event "+tool.eventSequence,result);
      else if(hasLocalToolRecord)add("coverage","Opik readback of this case's exported tool events",result);
      else add("coverage","Opik tool span",result);
      if(tool.requestTurn!==undefined || tool.receivedTurn!==undefined){
        const request=tool.requestTurn!==undefined?"The model requested this tool on turn "+tool.requestTurn+".":"";
        const received=tool.receivedTurn!==undefined?"The model input on turn "+tool.receivedTurn+" contained this tool result.":"";
        add("action","Opik model context · tool handoff",[request,received].filter(Boolean).join(" "));
      }
    }
    for(const score of sampled(n.feedback,6)){
      if(!reviewableText(score.name))continue;
      const matched=facts.find(f=>f.kind==="grade" && score.graderId && f.graderId===score.graderId);
      add("feedback","Opik feedback","Feedback "+score.name+" = "+score.value+" (source: "+score.source+").",
        {human:score.source==="ui" && matched?.gradeValue!==undefined && score.value!==matched.gradeValue,graderId:matched?.graderId});
    }
  }
  return facts;
}
type TimedFact=Fact & {turn:number;durationMs:number};
function isTimedFact(f:Fact):f is TimedFact {return f.turn!==undefined && f.durationMs!==undefined;}
function timingPair(facts:Fact[]):[TimedFact,TimedFact]|undefined {
  // Compare on the same measurement boundary. Prefer the native span pair when available.
  for(const native of [true,false]){
    const timings=facts.filter(isTimedFact).filter(f=>f.source.startsWith("Opik ")===native);
    const rows=timings.filter(f=>timings.filter(row=>row.turn===f.turn).length===1).sort((a,b)=>b.durationMs-a.durationMs);
    const slow=rows[0],fast=rows.at(-1);
    if(slow && fast && substantialTurnGap(slow,fast))return [slow,fast];
  }
  return undefined;
}
const timingTest=z.strictObject({variable:z.enum(["repeat_identical_case","bound_response_length","measure_first_token"])});
function performanceFinding(role:TraceReviewerId,pair:[TimedFact,TimedFact],kind:"agent"|"model",variable:z.infer<typeof timingTest>["variable"]):TraceReviewFinding {
  const experiments={
    repeat_identical_case:["Test whether the turn-duration gap repeats under the same conditions.",
      "Repeat this case with the same agent revision and serving model. Compare the measured durations of the same turns across runs."],
    bound_response_length:["Test response length as a possible contributor to the turn-duration gap.",
      "Repeat the case on the same agent revision and serving model with two output limits. Compare timed turns, output lengths and answer correctness."],
    measure_first_token:["Test how much of the turn-duration gap occurs before the first output token.",
      "Repeat the same case and serving configuration with first-token timing enabled. Compare time before and after the first token for each turn."],
  } as const;
  const [change,retest]=experiments[variable];
  return {reviewer:role,category:"Runtime performance",target:kind,measuredTurns:{slow:pair[0].turn,fast:pair[1].turn},
    observation:measuredTurnDifference(pair),
    change,retest,citations:pair.map(f=>({id:f.id,source:f.source,quote:f.text}))};
}
function applicable(role:TraceReviewerId,facts:Fact[]) {
  const has=(kind:Kind)=>facts.some(f=>f.kind===kind);
  const grounding=has("answer") && (has("task") || has("tool") || has("action"));
  return role===roles[0]?grounding:!!timingPair(facts) || ((facts.some(f=>f.narrativeGrade && f.scored) && grounding) || facts.some(f=>f.human && f.graderId));
}
function assignmentFor(role:TraceReviewerId,facts:Fact[]) {
  const human=role===roles[1]?facts.find(f=>f.human && f.graderId):undefined;
  const timing=role===roles[1] && !human?timingPair(facts):undefined;
  const grade=role===roles[1] && !timing;
  const selected=human?facts.filter(f=>f===human || (f.kind==="grade" && f.graderId===human.graderId)):
    role===roles[0]?facts.filter(f=>f.kind!=="grade" && f.kind!=="feedback" && f.kind!=="timing"):
    timing?facts.filter(f=>f.kind==="timing"):facts.filter(f=>f.kind!=="timing" && (f.kind!=="grade" || f.narrativeGrade));
  const gradeFacts=grade?selected.filter(f=>f.kind==="grade" && f.graderId && f.scored):[];
  const observed=human?[human]:selected.filter(f=>f.kind==="answer");
  const comparison=human?gradeFacts:selected.filter(f=>["task","tool","action"].includes(f.kind));
  return {timing,grade,human,selected,observed,comparison,gradeFacts};
}
function findingFrom(raw:z.infer<typeof authorSchema>,role:TraceReviewerId,assignment:ReturnType<typeof assignmentFor>,kind:"model"|"agent"):TraceReviewFinding {
  const observed=assignment.observed.find(f=>f.id===raw.observed),comparison=assignment.comparison.find(f=>f.id===raw.comparison);
  const grade=assignment.gradeFacts.find(f=>f.id===raw.grade);
  if(!observed || !comparison || observed===comparison || (assignment.grade && !grade) ||
    (observed.human && (observed.graderId!==grade?.graderId || comparison.graderId!==grade?.graderId)) ||
    ![raw.observation,raw.change,raw.retest].every(reviewableText))throw Error("Unsupported review evidence.");
  const cited=[...new Set([observed,comparison,...(grade?[grade]:[])])];
  return {reviewer:role,category:assignment.grade?"Grader calibration":
    comparison.kind==="action" && kind==="agent"?"Agent actions":"Source grounding",
    target:grade?(grade.judged?"judge":"grader"):kind,observation:observed.human?observed.text+" "+comparison.text:raw.observation,change:raw.change,retest:raw.retest,
    citations:cited.map(f=>({id:f.id,source:f.source,quote:f.text})),...(grade?.graderId && {graderId:grade.graderId})};
}
export async function reviewTraceCase(run:RunData,r:RunResult,adapters:Pick<RuntimeAdapters,"expertLogStage">,servers:RuntimeInventory[],
  signal:AbortSignal,remote?:TraceReviewRemoteFacts,skipReviewed:readonly TraceReviewerId[]=[],progress?:TraceReviewProgress):Promise<TraceCaseReview>{
  signal.throwIfAborted();
  const candidate=run.manifest.candidates.find(c=>c.id===r.candidateId);
  const valid=!!candidate && !run.manifest.fixture && r.trace.runId===run.manifest.id && r.trace.candidateId===r.candidateId &&
    r.trace.caseId===r.caseId && run.manifest.caseIds.includes(r.caseId) && run.results.filter(row=>row.trace.id===r.trace.id).length===1 && run.results.includes(r);
  const parsedNative=remote===undefined?undefined:traceReviewRemoteSchema.safeParse(remote);
  const native=parsedNative?.success && parsedNative.data.localTraceId===r.trace.id?parsedNative.data:undefined;
  const localLinks=valid?opikAgentTools(r,"local trace review"):undefined;
  const localTools=valid?localReviewToolProjections(r,localLinks):new Map<number,TraceReviewRemoteFacts["tools"][number]>();
  const localFacts=valid?evidenceFor(run,r,localTools):[];
  const facts=remote===undefined?localFacts:valid && native?evidenceFor(run,r,localTools,native):[];
  const mirror=native!==undefined && groundingMirrorVerified(native,r,localTools);
  const originalGrounding=assignmentFor(roles[0],localFacts).selected;
  const inputHash=hash([run.manifest.id,r.candidateId,r.caseId,r.trace.id,originalGrounding]);
  const model=selectLocalPlanner(servers.filter(s=>s.online));
  const findings:TraceReviewFinding[]=[],reviewers:TraceReviewerReceipt[]=[];
  for(const role of roles.filter(id=>!skipReviewed.includes(id))){
    signal.throwIfAborted();
    const pin=loadAgent(role);
    const receipt:TraceReviewerReceipt={reviewer:role,version:pin.version,hash:pin.hash,status:"unavailable",
      model:null,provider:null,revision:null};
    reviewers.push(receipt);
    try {
    if(valid && role==="trace-performance-reviewer" && candidate?.kind==="agent" && (remote===undefined || native)){
      const limit=lengthStopExperiment(r,native);
      if(limit){
        findings.push(limit);receipt.status="reviewed";receipt.model=null;receipt.provider="dash";receipt.revision="recorded-length-stop-v1";continue;
      }
    }
    if(!candidate || candidate.kind==="fixture" || !applicable(role,facts)){
      // The deterministic score does not assess narrative quality. With a saved
      // answer and an evidentiary record, absence of an actionable signal is settled.
      if(candidate && candidate.kind!=="fixture" && role===roles[1] && facts.some(f=>f.scored) &&
        facts.some(f=>f.kind==="answer") && facts.some(f=>f.kind==="tool" || f.kind==="task" || f.kind==="action")){
        receipt.status="reviewed";receipt.reason="No measured turn gap or attributable score disagreement was found.";
      }else{
        receipt.issue="insufficient_evidence";receipt.reason="The saved evidence cannot support this review.";
      }
      continue;
    }
    if(role===roles[0]){
      const saved=progress?.localGrounding;
      if(!remote)receipt.groundingInputHash=inputHash;
      else if(mirror && saved?.traceId===r.trace.id && saved.receipt.reviewer===role &&
        (saved.receipt.status==="reviewed" || saved.receipt.issue==="insufficient_evidence" && !saved.finding) && !saved.receipt.reusedFrom && saved.receipt.hash===pin.hash &&
        saved.receipt.version===pin.version && saved.receipt.groundingInputHash===inputHash &&
        (!saved.finding || saved.finding.reviewer===role && saved.finding.citations.length>0 && saved.finding.citations.every(c=>
          originalGrounding.some(row=>row.id===c.id && row.source===c.source && row.text===c.quote)))){
        Object.assign(receipt,saved.receipt,{reusedFrom:"local",reason:saved.receipt.reason ?? "Prior local grounding review · Opik facts verified"});
        if(saved.finding)findings.push(structuredClone(saved.finding));
        continue;
      }
    }
    let assignment=assignmentFor(role,facts);
    if(candidate.kind==="agent" && assignment.timing){
      const quality=facts.filter(f=>f.kind==="grade" && f.scored && run.manifest.graders.some(g=>g.id===f.graderId && g.type!=="trajectory"));
      const experiment=mostSignificantToolExperiment(r,facts.filter(isTimedFact),quality,assignment.timing[0].source.startsWith("Opik "),native,localLinks);
      if(experiment){
        findings.push(experiment);receipt.status="reviewed";
        receipt.model=null;receipt.provider="dash";receipt.revision="verified-tool-turns-v1";continue;
      }
    }
    const infer=adapters.expertLogStage;
    if(!infer || !model){receipt.issue="model_unavailable";receipt.reason="Load a local LFM3 chat planner to review this trace.";continue;}
    const kind=candidate.kind;
    const bound=AbortSignal.any([signal,AbortSignal.timeout(20_000)]);
    const wire=assignment.selected.map(({id,kind,source,text})=>({id,kind,source,text}));
    const [screen,author]=pin.instructions.split("\n## Draft a finding\n");
    const [draft,qualifier]=author.split("\n## Check a scope limit\n");
    const ask=async(instructions:string,data:unknown,schema:Record<string,unknown>,maxTokens:number)=>{
      bound.throwIfAborted();
      Object.assign(receipt,{provider:model.provider,model:model.model,revision:model.revision ?? null});
      const response=await infer(model,[{role:"system",content:instructions},{role:"user",content:typeof data==="string"?data:JSON.stringify(data)}],
        {signal:bound,structured:schema,maxTokens});
      bound.throwIfAborted();
      if(response.finishReason==="length" || typeof response.output!=="string" || response.output.length>12000)throw Error("Incomplete reviewer response.");
      return JSON.parse(response.output) as unknown;
    };
    try{
      if(assignment.timing){
        const data={assignment:"Select one controlled diagnostic experiment for these measured model turns.",turns:assignment.timing.map(f=>f.text)};
        const experiment=timingTest.parse(await ask(draft,data,z.toJSONSchema(timingTest),80));
        findings.push(performanceFinding(role,assignment.timing,kind,experiment.variable));
        receipt.status="reviewed";continue;
      }
      let issue:string,exactClaim:string|undefined;
      if(assignment.human)issue="The UI feedback differs from the score on the same verified pinned grader. Propose independent SME calibration on the saved answer and a labeled near miss. Keep the recorded scores unchanged.";
      else {
        const screeningInput={
          publicSources:wire.filter(f=>f.kind==="tool" || f.kind==="task" || f.kind==="action").map(f=>({id:f.id,
            scope:f.kind==="tool"?"This lookup reports only its returned record.":f.kind==="action"?"This event confirms only the reported tool phase.":"This passage reports only its stated observations.",text:f.text})),
          nativeProjection:wire.filter(f=>f.source.startsWith("Opik readback ")).map(f=>({source:f.source,text:"Native telemetry projection only; the saved public record is the business source."})),
          candidateFinalAnswer:wire.filter(f=>f.kind==="answer").map(f=>f.text).join(" "),
          ...(assignment.grade && {recordedScores:wire.filter(f=>f.kind==="grade" || f.kind==="feedback").map(f=>f.text)}),
        };
        const clauses=candidateClauses(screeningInput.candidateFinalAnswer);
        const publicRecords=assignment.comparison.filter(f=>f.kind==="tool" || f.kind==="task");
        const registers=publicRecords.filter((f):f is Fact & {register:RegisterSource}=>!!f.register);
        const mixed=registers.length>0 && publicRecords.length>1;
        const scopedGate=gateSchema.extend({sourceId:z.enum(["none",...publicRecords.map(f=>f.id)]),claimId:z.enum(["none",...clauses.map(c=>c.id)])});
        const schema=mixed?scopedGate:gateSchema;
        const screened=schema.parse(await ask(screen,{...screeningInput,...(mixed && {candidateClauses:clauses})},z.toJSONSchema(schema),240));
        if(!reviewableText(screened.claim_check))throw Error("Invalid review.");
        const businessGrades=facts.filter(f=>f.scored);
        const corroboratedClean=assignment.grade && businessGrades.length>0 && businessGrades.every(f=>f.passed) &&
          !facts.some(f=>f.human && f.graderId) && ((reviewers.some(r=>r.reviewer===roles[0] && r.status==="reviewed") && !findings.length) || progress?.priorGrounding==="no-finding");
        if(screened.classification==="insufficient"){
          receipt.issue="insufficient_evidence";receipt.reason="The recorded evidence does not establish the claim under review.";continue;
        }
        if(screened.classification==="supported" || screened.claimScope==="no_factual_claim" || corroboratedClean){receipt.status="reviewed";continue;}
        const selected=mixed?scopedGate.parse(screened):undefined;
        const record=selected?publicRecords.find(f=>f.id===selected.sourceId):registers[0];
        const claim=selected?clauses.find(c=>c.id===selected.claimId):undefined;
        if(selected && (!record || !claim || !assignment.observed.some(f=>f.text.includes(claim.text)))){
          receipt.issue="insufficient_evidence";receipt.reason="The reviewer could not identify one answer passage and its corresponding source.";continue;
        }
        if(record)assignment={...assignment,comparison:[record]};
        if(claim){
          exactClaim=claim.text;
          assignment={...assignment,observed:assignment.observed.filter(row=>row.text.includes(claim.text))};
        }
        // A typed register can verify its own fields only. Independently cited public
        // records use the general grounding path even if a packet tool also ran.
        const packet=record?.register;
        const subjects=registers.map(f=>f.register.packetId);
        if(packet && screened.classification==="contradicted"){
          const witnessed=(claim?[claim]:clauses).filter(c=>registerSubjectMatches(c.text,r.output ?? "",packet,subjects) && registerConflict(c.text,packet));
          if(witnessed.length!==1){
            receipt.issue="insufficient_evidence";receipt.reason="No definite assertion in the saved answer conflicts with the same subject and field in the register.";continue;
          }
          const [c]=witnessed;
          exactClaim=c.text;
          assignment={...assignment,observed:assignment.observed.filter(row=>row.text.includes(c.text))};
          if(!assignment.observed.length){receipt.issue="insufficient_evidence";receipt.reason="The selected assertion was outside the saved answer excerpt.";continue;}
          issue="Check this exact candidate assertion against the identified register field: "+c.text+" Source: "+record.text;
        }else if(role===roles[0] && screened.classification==="overstates_scope"){
          const options=claim?[claim]:clauses;
          const choice=z.strictObject({comparison:z.string().min(4).max(420),unqualified:z.enum(["none",...options.map(c=>c.id)])});
          const check=choice.parse(await ask(qualifier,{candidateClauses:options,sourceRecords:record?screeningInput.publicSources.filter(f=>f.id===record.id):screeningInput.publicSources},z.toJSONSchema(choice),180));
          if(check.unqualified==="none"){receipt.status="reviewed";continue;}
          const passage=clauses.find(c=>c.id===check.unqualified);
          if(!passage)throw Error("Unknown candidate passage.");
          if(packet && (!registerSubjectMatches(passage.text,r.output ?? "",packet,subjects) || !unboundedRegisterClaim(passage.text))){
            receipt.issue="insufficient_evidence";receipt.reason="The selected passage does not establish an unqualified claim beyond the register.";continue;
          }
          exactClaim=passage.text;
          assignment={...assignment,observed:assignment.observed.filter(f=>f.text.includes(passage.text))};
          if(!assignment.observed.length){receipt.issue="insufficient_evidence";receipt.reason="The original answer excerpt does not contain the selected passage.";continue;}
          issue=screened.claim_check+" Review this specific candidate passage: "+passage.text;
        }else issue=screened.claim_check+(claim && record?" Compare only this passage: "+claim.text+" with "+record.id+".":"");
      }
      const ids=(options:Fact[])=>z.enum(options.map(f=>f.id));
      const schema=authorSchema.extend({observed:ids(assignment.observed),comparison:ids(assignment.comparison),
        grade:assignment.grade?ids(assignment.gradeFacts):z.literal("none")});
      const proposal=schema.parse(await ask(draft,{candidate:kind,issue,evidence:wire},z.toJSONSchema(schema),500));
      const finding=findingFrom(proposal,role,assignment,kind);
      if(exactClaim && !assignment.grade){
        const preview=(quote:string)=>quote.length>200?quote.slice(0,199)+"…":quote;
        finding.observation="The candidate wrote “"+preview(exactClaim)+"” The cited source records “"+preview(finding.citations[1].quote)+"”";
      }
      findings.push(finding);
      receipt.status="reviewed";
    }catch{
      signal.throwIfAborted();
      receipt.issue=bound.aborted?"timeout":"invalid_response";
      receipt.reason=bound.aborted?"The local trace reviewer timed out.":"The local trace reviewer did not return a verifiable review.";
    }
    } finally {
      // The synchronous durable receipt must succeed before another role can use the model.
      if(!signal.aborted && (receipt.status==="reviewed" || receipt.issue))
        progress?.save(receipt,findings.find(item=>item.reviewer===role));
    }
  }
  const completed=reviewers.filter(r=>r.status==="reviewed").length;
  return {findings,reviewers,status:completed===reviewers.length?"reviewed":completed?"partial":"unavailable"};
}
