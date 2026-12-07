import type {ExpertReportHighlight,ExpertCardView, ExpertCategory, ExpertFindingRef, ExpertFindingView, ExpertImprovement, ExpertLogPage, ExpertObservation, ExpertReceiptRef, ExpertReceiptView, ExpertSmeNote} from "../contracts/index.cjs";
import {appMonitor} from "./application-monitor.cjs";
import {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {agentPin,loadAgent} from "../agents/registry.cjs";
import {transaction,type DomainRole} from "./domain-profiles.cjs";
import {isInspectionDecision} from "./inspection-decision.cjs";
import {selectLocalPlanner} from "./planner-routing.cjs";
import {hash} from "./packs.cjs";
import {analyzeOutputs} from "./run-report.cjs";
import {jsonText,type CaseRow,type RunData,type RunResult} from "./run-types.cjs";
import {expertReceiptProjection,expertTargets} from "./expert-receipt.cjs";
import {graderRequiredEvidence,type GraderSpec} from "./grader-types.cjs";
import type {RuntimeAdapters,RuntimeInventory} from "./runtime-types.cjs";
import {isCompleteness} from "./semantic-completeness.cjs";

import type {TraceReviewWorker} from "./trace-review-worker.cjs";
import type {TraceReviewFinding,TraceReviewerReceipt} from "./trace-reviewers.cjs";

const categories=z.enum(["Decision policy","Source grounding","Deliverable coverage","Output contract","Agent actions","Grader calibration","Runtime performance"]);
const filters=z.strictObject({run:z.string().min(1).max(200).optional(),status:z.enum(["pending","approved","dismissed"]),category:categories.optional(),
  trace:z.string().min(1).max(150).optional(),retryUnavailable:z.literal(true).optional(),retryTraceReviews:z.literal(true).optional(),page:z.number().int().nonnegative().max(1000000).optional()});
const review=z.strictObject({decision:z.enum(["approved","dismissed"]),category:categories,focus:z.string().trim().min(1).max(1200),at:z.string()});
const targetKind=z.enum(["model","agent","prompt","judge","grader"]);
const improvement=z.object({target:targetKind,identity:z.string(),observation:z.string(),change:z.string(),retest:z.string()});
const receiptRef=z.strictObject({run:z.string().min(1).max(200),trace:z.string().min(1).max(150),grader:z.string().min(1).max(250)});
const findingRef=receiptRef.omit({grader:true}).extend({findingId:z.string().regex(/^[a-f0-9]{64}$/)});
const sourceRef=z.union([receiptRef,findingRef]);
const noteFields=z.strictObject({target:targetKind,reviewer:z.string().trim().min(1).max(120),
  reason:z.string().trim().min(1).max(1200),expectedScore:z.number().min(0).max(1).optional(),
  nextTest:z.string().trim().min(1).max(1200).optional()});
const noteRequest=noteFields.extend({ref:sourceRef}).refine(note=>"findingId" in note.ref || (note.target!=="judge" && note.target!=="grader") || note.expectedScore!==undefined,
  {message:"Enter the score you expected from this check, from 0 to 1.",path:["expectedScore"]});
const storedNote=noteFields.extend({identity:z.string(),at:z.iso.datetime()});
const maxNotes=100;
type ReadRun=(id:string)=>RunData;
type ReadCase=(run:RunData,caseId:string,graderId:string)=>CaseRow|undefined;
const entry=z.object({id:z.string(),run:z.string(),created:z.string(),trace:z.string(),caseId:z.string(),candidateId:z.string(),model:z.string(),
  revision:z.string().nullable(),industry:z.string(),scenario:z.string(),mode:z.enum(["quick","dataset"]),metric:z.string(),grader:z.string().nullable(),
  graderVersion:z.string().nullable(),score:z.number().min(0).max(1).nullable(),threshold:z.number().nullable(),observation:z.string(),
  evidence:z.array(z.object({id:z.string(),source:z.string(),fact:z.string()})),citations:z.array(z.string()),
  category:categories,focus:z.string(),source:z.string(),expertRevision:z.string().nullable(),review:review.nullable(),improvement:improvement.optional(),
  traceReview:z.object({measuredTurns:z.object({slow:z.number().int().positive(),fast:z.number().int().positive()}).optional(),reviewer:z.string(),version:z.number(),provider:z.string().nullable(),model:z.string().nullable(),revision:z.string().nullable(),source:z.enum(["local","opik"])}).optional()});
const focus:Record<ExpertCategory,string>={
  "Runtime performance":"Compare the measured case timeline before and after one change to the serving configuration.",
  "Decision policy":"Test whether the response applies the controlling rule and states the required decision when a similar case falls on the other side of the boundary.",
  "Source grounding":"Check the answer against the controlling record. Test whether changing a source value changes the corresponding claim.",
  "Deliverable coverage":"Compare each requested deliverable with what the candidate actually supplied. Retest the omitted requirement with a second case.",
  "Output contract":"Inspect the recorded contract check and test the candidate with another input requiring the same output fields.",
  "Agent actions":"Compare the required action with independently recorded tool events. Verify the observed result separately from any claim in the response.",
  "Grader calibration":"Compare this receipt with a human-labeled answer and a known counterexample before attributing the result to the candidate."
};
function choicesFor(grader:GraderSpec|undefined,result:RunResult,builtIn:boolean):ExpertCategory[] {
  const options:ExpertCategory[]=[];
  if(result.structuredOutputCheck?.valid===false)options.push("Output contract");
  if(isInspectionDecision(grader) || result.score?.falseAccept)options.push("Decision policy");
  if(grader && isCompleteness(grader))options.push("Deliverable coverage");
  if(builtIn || grader?.type==="field" || graderRequiredEvidence(grader).includes("reference"))options.push("Source grounding");
  // Current candidate traces record inference milestones, not instrumented tool invocations.
  // Agents may recommend inspecting action evidence; only a human can confirm that finding.
  if(grader?.type==="trajectory")options.push("Agent actions");
  if(!options.length)options.push("Grader calibration","Deliverable coverage","Source grounding");
  return [...new Set<ExpertCategory>([...options,"Grader calibration"])];
}
type Flag={entry:ExpertObservation & {score:number;threshold:number;grader:string};choices:ExpertCategory[];targets:ExpertImprovement[];hasDispatchInput:boolean;trajectory?:{coverage:"complete"|"partial"|"unavailable";count:number}};
export function flaggedCases(run:RunData):Flag[] {
  const m=run.manifest;
  if(m.fixture || run.status==="running" || run.status==="queued")return [];
  const results=new Map(run.results.map(r=>[JSON.stringify([r.candidateId,r.caseId]),r]));
  const pins=new Map(m.graders.map(g=>[g.id,g]));
  const flags:Flag[]=[];
  for(const metric of analyzeOutputs(run,true).metrics){
    if(metric.informational)continue;
    for(const row of metric.caseScores)for(const v of row.values){
      if(v.pass!==false || v.score===null || v.score>=metric.threshold)continue;
      const r=results.get(JSON.stringify([v.candidateId,row.caseId])),candidate=m.candidates.find(c=>c.id===v.candidateId);
      if(!r || !candidate || !r.trace.id || r.dispatchState || r.error || !r.output?.trim() || !r.trace.finished ||
         r.trace.runId!==m.id || r.trace.caseId!==row.caseId || r.trace.candidateId!==v.candidateId)continue;
      const choices=choicesFor(pins.get(metric.id),r,metric.builtIn);
      const targets=expertTargets(m,candidate,r,metric,{...v,score:v.score,pass:v.pass},pins.get(metric.id));
      const version=metric.version===null ? null : String(metric.version);
      const evidence:ExpertObservation["evidence"]=[
        {id:"grade",source:"Grader "+metric.id+" · "+(version ?? "unreported revision"),fact:metric.label+" scored "+v.score+" against a pass threshold of "+metric.threshold+"."},
        {id:"response",source:"Case trace "+r.trace.id,fact:"The candidate response was recorded."},
      ];
      // Map only runner-owned events. Older traces can contain arbitrary provider text at other steps.
      for(const [index,step] of (r.trace.steps ?? []).entries()){
        let id:string,fact:string;
        if(step.action==="Check model capacity"){id="capacity";fact="The runner checked model capacity.";}
        else if(step.action==="Invoke "+candidate.provider){id="dispatch";fact="The runner recorded a candidate invocation.";}
        else if(step.action===(r.structuredOutputCheck?.valid?"Approved JSON contract passed":"Approved JSON contract failed") && r.structuredOutputCheck){
          id="contract";fact=r.structuredOutputCheck.valid?"The trace recorded a passing contract check.":"The trace recorded a failed contract check.";
        }else if(m.pack?.scorer && step.action==="Grade with "+m.pack.scorer){id="scenario";fact="The runner recorded the scenario scoring step.";}
        else continue;
        if(!evidence.some(item=>item.id===id))evidence.push({id,source:"Case trace "+r.trace.id+" · step "+(index+1),fact});
      }
      const trajectory=candidate.kind==="agent" && r.agent?.remoteRunId ? {coverage:r.agent.traceCoverage,count:r.agent.actions.length} : undefined;
      if(trajectory)evidence.push({id:"trajectory",source:"Agent receipt · case trace "+r.trace.id,
        fact:"The agent receipt reports "+trajectory.coverage+" tool-event coverage and contains "+trajectory.count+" recorded events."});
      if(r.structuredOutputCheck)evidence.push({id:"format",source:"Approved output contract · trace "+r.trace.id,
        fact:r.structuredOutputCheck.valid?"The approved output contract passed.":"The approved output contract failed."});
      if(r.score?.falseAccept)evidence.push({id:"disposition",source:"Scenario scorer "+(m.policyHash || m.pack?.scorer || "unreported revision"),
        fact:"The scenario scorer flagged a false acceptance."});
      const category=choices[0],citations=evidence.map(item=>item.id);
      const target=(metric.builtIn ? m.title+" · " : "")+metric.label;
      const proposal="Investigate “"+target+"” for case "+row.caseId+". "+focus[category]+(!r.score?.falseAccept && !r.structuredOutputCheck?" The score alone cannot identify a cause.":"");
      flags.push({choices,targets,hasDispatchInput:!!r.dispatchedMessages?.length,trajectory,entry:{improvement:targets[0],id:hash([m.id,v.candidateId,row.caseId,metric.id,metric.version]),run:m.id,
        created:m.created,trace:r.trace.id,caseId:row.caseId,candidateId:v.candidateId,model:candidate.model,
        revision:candidate.revision ?? null,industry:m.industry || m.approvedPrompt?.domain || m.datasetMetadata?.industry || "Unrecorded",
        scenario:m.approvedPrompt?.title || m.title,mode:m.mode,metric:metric.label,grader:metric.id,
        graderVersion:version,score:v.score,threshold:metric.threshold,
        evidence,citations,observation:evidence.map(item=>item.fact).join(" "),
        category,focus:proposal,source:"Trace and scoring rule",expertRevision:null,review:null}});
    }
  }
  return flags;
}

const evidenceIds=z.enum(["grade","response","format","disposition","capacity","dispatch","contract","scenario","trajectory"]);
const recommended=z.strictObject({id:z.number().int().nonnegative(),target:targetKind,
  citations:z.array(evidenceIds).min(1).max(9),investigation:z.string().trim().min(1).max(360)});
function eligibleExpertTargets(flag:Flag) {
  return flag.targets.filter(item=>item.target!=="prompt" || flag.hasDispatchInput);
}
function proposedInvestigation(flag:Flag,d:z.infer<typeof recommended>,instructions:string) {
  const target=eligibleExpertTargets(flag).find(item=>item.target===d.target);
  if(!target || !d.citations.includes("grade") || new Set(d.citations).size!==d.citations.length ||
    !d.citations.every(id=>flag.entry.evidence.some(e=>e.id===id)))return;
  const category=d.target==="judge" || d.target==="grader" ? "Grader calibration" :
    flag.choices.find(item=>item!=="Grader calibration") ?? flag.choices[0];
  // Preserve the first complete, verbatim proposal when the small local model appends another sentence.
  const q=d.investigation.match(/^.+?[.!?](?=\s+[A-Z]|$)/)?.[0] ?? d.investigation;
  // Numbers are validated against typed measurements, never arbitrary case or metric labels.
  const numbers=q.match(/(?<![\w.])-?(?:\d+(?:\.\d+)?|\.\d+)%?/g) ?? [];
  const supported=[flag.entry.score,flag.entry.threshold,...(d.citations.includes("trajectory") && flag.trajectory?[flag.trajectory.count]:[])].map(String);
  const asksCandidateToGrade=(d.target==="model" || d.target==="agent" || d.target==="prompt") && /(?:model|candidate|agent).{0,70}(?:grader|grade|scor|threshold)|higher capacity|case id/i.test(q);
  const authored=q.length<=240 && !asksCandidateToGrade && !instructions.toLowerCase().includes(q.toLowerCase()) && /[.!?]$/.test(q) && numbers.every(n=>supported.includes(n)) && /^(?:Test whether|Check whether|Compare|Verify whether|Retest) /i.test(q) &&
    !/[@<>\/\[\]{}:\n\r\x00-\x1f]/.test(q) && !/https?|www\.|candidate.{0,40}(?:scor|grad)|caused by|because|due to|proved|proves|root cause|secret|password|credential/i.test(q) &&
    !/\b(?:was|were|had|omitted|ignored|chose|missed|rejected|accepted|skipped|failed)\b|based on (?:a|the|its) (?:false|wrong)/i.test(q) &&
    !/[;“”]|\b(?:lot|part|characteristic) [XYZ]\b|[.!?]\s+\S/.test(q) && !/\btool|\bexecuted|\bcalled an? |\binvoked/i.test(q);
  const retest=authored?target.retest+" "+q:target.retest;
  return {category,improvement:{...target,retest},retest,authored};
}
export async function consultExpert(flags:Flag[],roles:DomainRole[],inventory:RuntimeInventory[],adapters:RuntimeAdapters,signal:AbortSignal):Promise<void> {
  const first=flags[0];
  const model=selectLocalPlanner(inventory.filter(s=>s.online));
  const expert=roles.find(r=>r.role==="expert" && r.domain===first?.entry.industry) ?? roles.find(r=>r.role==="expert" && r.domain==="General");
  const stage=adapters.expertLogStage;
  if(!first || !model || !expert || !stage || signal.aborted)return;
  const profile=loadAgent("expert-log-review");
  // Bound the call independently of dataset size. Only cases actually
  // shown to the model may be attributed to the expert.
  const sample=flags.slice(0,8);
  const schema={type:"object",additionalProperties:false,required:["findings"],properties:{findings:{type:"array",minItems:1,maxItems:sample.length,
    items:{type:"object",additionalProperties:false,required:["id","target","citations","investigation"],properties:{id:{type:"integer",minimum:0,maximum:sample.length-1},
      target:{type:"string",enum:[...new Set(sample.flatMap(flag=>eligibleExpertTargets(flag).map(item=>item.target)))]},
      citations:{type:"array",minItems:1,maxItems:9,items:{type:"string",enum:evidenceIds.options}},
      investigation:{type:"string",minLength:18,maxLength:360}}}}}};
  // A custom rubric name, source field or provider identity can contain private case material.
  // The local expert sees typed signals and anonymous roles. The saved receipt supplies their identities.
  const payload=sample.map((f,id)=>{
    const has=(ref:string)=>f.entry.evidence.some(item=>item.id===ref);
    const testInputs=has("disposition") && f.entry.industry==="Manufacturing" ? ["one verified value on each side of the active acceptance limit","an independent expected disposition for each value"] :
      f.choices.includes("Source grounding") ? ["two source records differing in one verified field","the independently labeled claim for each record"] :
      ["the saved response and a near miss","an independently labeled outcome for each response"];
    return {id,grade:{score:f.entry.score,threshold:f.entry.threshold},testInputs,
      targets:eligibleExpertTargets(f).map(item=>item.target),
      citations:f.entry.evidence.map(item=>item.id).filter(id=>evidenceIds.safeParse(id).success),
      checks:f.choices.filter(category=>category!=="Grader calibration"),
      ...(has("disposition") && {disposition:"The scenario scorer flagged a false acceptance."}),
      ...(has("format") && {format:f.choices.includes("Output contract")?"The output contract failed.":"The output contract passed."}),
      ...(f.trajectory && {trajectory:f.trajectory}),
    };
  });
  const instructions=expert.instructions+"\n\n"+profile.instructions;
  const bounded=AbortSignal.any([signal,AbortSignal.timeout(12000)]);
  const review=async()=>{
    const result=await stage.call(adapters,model,[{role:"system",content:instructions},
      {role:"user",content:JSON.stringify({cases:payload})}],{signal:bounded,structured:schema,maxTokens:1000});
    bounded.throwIfAborted();
    if(result.finishReason==="length" || typeof result.output!=="string" || result.output.length>8000)return false;
    // An invalid finding must not discard independent, valid findings from the batch.
    const {findings}=z.strictObject({findings:z.array(z.unknown()).min(1).max(sample.length)}).parse(JSON.parse(result.output));
    const ids=findings.map(item=>z.object({id:z.number().int()}).safeParse(item).data?.id);
    const pin=agentPin(profile);
    let applied=false;
    for(const raw of findings){
      const decoded=recommended.safeParse(raw);
      if(!decoded.success)continue;
      const d=decoded.data,flag=sample[d.id];
      if(!flag || ids.indexOf(d.id)!==ids.lastIndexOf(d.id))continue;
      const proposal=proposedInvestigation(flag,d,instructions);
      if(!proposal)continue;
      applied=true;
      Object.assign(flag.entry,{category:proposal.category,citations:d.citations,improvement:proposal.improvement,
        focus:"For “"+flag.entry.metric+"” on case "+flag.entry.caseId+": "+proposal.retest,
        source:expert.domain+" expert · "+model.model+(proposal.authored?" · model-authored investigation":" · model-selected target, receipt-based retest"),
        expertRevision:expert.domain+" expert v"+expert.version+" · "+expert.hash+" · "+pin.id+" v"+pin.version+" · "+pin.hash+" · "+model.provider+"/"+model.model+" · "+(model.revision||"model revision unreported")});
    }
    return applied;
  };
  try{await appMonitor.async("expert.review",review,applied=>applied?"success":"failed",signal);}
  catch{ /* Keep the grounded policy suggestion; model output is optional and never a score. */ }
}
function decode(raw:unknown,rawReview:unknown,count:unknown=0):ExpertObservation {
  if(typeof raw!=="string" || (rawReview!==null && typeof rawReview!=="string"))throw Error("This Expert Log entry could not be read.");
  const e=entry.parse(JSON.parse(raw));
  // Older summaries do not identify the candidate kind or the judge runtime. The pinned check is known.
  const legacy:ExpertImprovement={target:"grader",identity:e.grader+" · "+(e.graderVersion ?? "version unreported"),
    observation:e.metric+" returned "+e.score+" against a threshold of "+e.threshold+" for case "+e.caseId+".",
    change:"Check the pinned rule against an independent human label for this case.",
    retest:"Apply the same rule to a known pass and a near miss and compare the scores with the human labels."};
  return {...e,improvement:e.improvement ?? legacy,feedbackCount:Number(count),
    review:rawReview===null?null:review.parse(JSON.parse(rawReview))};
}
function openReceipt(ref:ExpertReceiptRef,read:ReadRun,caseRead:ReadCase) {
  const run=read(ref.run),matches=run.results.filter(result=>result.trace.id===ref.trace);
  const result=matches[0],candidate=run.manifest.candidates.find(c=>c.id===result?.candidateId);
  if(run.manifest.id!==ref.run || matches.length!==1 || !candidate || result.trace.runId!==ref.run ||
    result.trace.candidateId!==candidate.id || result.trace.caseId!==result.caseId || !run.manifest.caseIds.includes(result.caseId))
    throw Error("The selected receipt does not match a recorded case trace.");
  const projection=expertReceiptProjection(run,ref,caseRead(run,result.caseId,ref.grader));
  return {run,result,candidate,...projection};
}
function feedbackObservation({run,result,candidate,view}:ReturnType<typeof openReceipt>,target:ExpertImprovement,id:string,at:string):ExpertObservation {
  const m=run.manifest;
  const category:ExpertCategory=target.target==="grader" || target.target==="judge" ? "Grader calibration" :
    choicesFor(m.graders.find(g=>g.id===view.ref.grader),result,view.ref.grader.startsWith("scenario/"))[0];
  const grade=view.metric+" returned "+view.score+" against a pass threshold of "+view.threshold+".";
  return {id,run:m.id,created:at,trace:result.trace.id,caseId:result.caseId,candidateId:candidate.id,model:candidate.model,
    revision:candidate.revision ?? null,industry:m.industry || m.approvedPrompt?.domain || m.datasetMetadata?.industry || "Unrecorded",
    scenario:m.approvedPrompt?.title || m.title,mode:m.mode,metric:view.metric,grader:view.ref.grader,graderVersion:view.graderVersion,
    score:view.score,threshold:view.threshold,observation:grade+" A reviewer submitted local SME feedback about this receipt.",
    category,focus:target.change+" "+target.retest,improvement:target,source:"SME feedback on saved receipt",expertRevision:null,review:null,
    evidence:[{id:"grade",source:"Pinned check "+view.ref.grader+" · "+(view.graderVersion ?? "version unreported"),fact:grade}],citations:["grade"]};
}
// Reuse the same expression in the bounded page query and its index, including pre-feedback records.
const domainOrder="trim(CASE WHEN json_valid(body) THEN json_extract(body,'$.industry') END) COLLATE NOCASE";
const reportableTraceFinding="CASE WHEN json_valid(body) THEN json_type(body,'$.traceReview')='object' AND "+
  "json_type(body,'$.improvement')='object' AND coalesce(json_extract(body,'$.evidence[0].id'),'')<>'terminal-stop' END";
const countNotes="((SELECT COUNT(*) FROM expert_sme_feedback f WHERE f.observation=expert_observations.id)+(SELECT COUNT(*) FROM expert_finding_feedback n WHERE n.observation=expert_observations.id)) AS notes";
export class ExpertLog {
  traceWorker?:Pick<TraceReviewWorker,"summary"|"retry">;
  constructor(private readonly db:DatabaseSync){
    db.exec(`CREATE TABLE IF NOT EXISTS expert_log_runs(run TEXT PRIMARY KEY,state TEXT NOT NULL,retry_count INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS expert_observations(id TEXT PRIMARY KEY,run TEXT NOT NULL,trace TEXT NOT NULL,created TEXT NOT NULL,
        category TEXT NOT NULL,status TEXT NOT NULL,body TEXT NOT NULL,review TEXT);
      CREATE INDEX IF NOT EXISTS expert_observation_status ON expert_observations(status,created DESC,id);
      CREATE INDEX IF NOT EXISTS expert_observation_report ON expert_observations(run,status,created DESC,id) WHERE ${reportableTraceFinding};
      CREATE INDEX IF NOT EXISTS expert_observation_trace ON expert_observations(trace,status);
      CREATE INDEX IF NOT EXISTS expert_observation_domain ON expert_observations(status,${domainOrder},created DESC,id);
      CREATE TABLE IF NOT EXISTS expert_sme_feedback(id TEXT PRIMARY KEY,observation TEXT NOT NULL REFERENCES expert_observations(id),
        run TEXT NOT NULL,trace TEXT NOT NULL,grader TEXT NOT NULL,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS expert_finding_feedback(id TEXT PRIMARY KEY,observation TEXT NOT NULL REFERENCES expert_observations(id),body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS expert_finding_feedback_observation ON expert_finding_feedback(observation);
      CREATE INDEX IF NOT EXISTS expert_feedback_observation ON expert_sme_feedback(observation);
      CREATE INDEX IF NOT EXISTS expert_feedback_receipt ON expert_sme_feedback(run,trace,grader);`);
    if(!db.prepare("SELECT 1 FROM pragma_table_info('expert_log_runs') WHERE name='retry_count'").get())
      db.exec("ALTER TABLE expert_log_runs ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0");
  }
  /** The report reads already recorded expert advice; opening it must never start a reviewer. */
  reportHighlights(run:string):ExpertReportHighlight[] {
    const highlights:ExpertReportHighlight[]=[];
    for(const status of ["approved","pending"] as const){
      const rows=this.db.prepare(`SELECT id,trace,body,review FROM expert_observations
        WHERE run=? AND status=? AND ${reportableTraceFinding}
        ORDER BY created DESC,id LIMIT ?`).all(run,status,3-highlights.length);
      for(const row of rows){
        try {
          const e=decode(row.body,row.review),action=e.improvement;
          if(!action || e.run!==run || e.id!==row.id || e.trace!==row.trace ||
            (e.review?.decision ?? "pending")!==status)continue;
          highlights.push({id:e.id,candidateId:e.candidateId,caseId:e.caseId,trace:e.trace,category:e.category,status,
            target:action.target,observation:action.observation,change:action.change,retest:e.review?.focus ?? action.retest});
        }catch{/* A damaged optional review must leave the case and its scores readable. */}
      }
      if(highlights.length>=3)break;
    }
    return highlights;
  }
  feedbackTargets(run:string) {
    const rows=this.db.prepare("SELECT DISTINCT trace,grader,CASE WHEN json_valid(body) THEN json_extract(body,'$.target') END AS target FROM expert_sme_feedback WHERE run=? ORDER BY trace,grader,target").all(run);
    return rows.flatMap(row=>{
      const target=targetKind.safeParse(row.target);
      return target.success && typeof row.trace==="string" && typeof row.grader==="string" ?
        [{trace:row.trace,grader:row.grader,target:target.data}] : [];
    });
  }
  capture(run:string,flags:Flag[]){
    transaction(this.db,()=>{
      const insert=this.db.prepare("INSERT OR IGNORE INTO expert_observations VALUES(?,?,?,?,?,'pending',?,NULL)");
      for(const {entry:e} of flags)insert.run(e.id,run,e.trace,e.created,e.category,JSON.stringify(e));
      this.db.prepare("INSERT INTO expert_log_runs(run,state) VALUES(?,'indexed') ON CONFLICT(run) DO UPDATE SET state='indexed'").run(run);
    });
  }
  private latest(ref:ExpertReceiptRef):ExpertObservation|undefined {
    const row=this.db.prepare(`SELECT body,review,${countNotes} FROM expert_observations WHERE run=? AND trace=?
      AND json_extract(body,'$.grader')=? AND json_type(body,'$.traceReview') IS NULL ORDER BY (status='pending') DESC,created DESC,rowid DESC LIMIT 1`).get(ref.run,ref.trace,ref.grader);
    return row && decode(row.body,row.review,row.notes);
  }
  private withFeedback(view:Omit<ExpertReceiptView,"feedback">):ExpertReceiptView {
    const {run,trace,grader}=view.ref;
    const rows=this.db.prepare("SELECT body FROM expert_sme_feedback WHERE run=? AND trace=? AND grader=? ORDER BY rowid LIMIT ?")
      .all(run,trace,grader,maxNotes+1);
    if(rows.length>maxNotes)throw Error("The saved feedback exceeds the receipt limit.");
    return {...view,observation:this.latest(view.ref),feedback:rows.map(row=>storedNote.parse(jsonText(row.body)))};
  }
  /** A trace finding is advisory. Its citations can reference an existing grade, but never create one. */
  captureTraceFinding(run:RunData,result:RunResult,f:TraceReviewFinding,reviewer:TraceReviewerReceipt,source:"local"|"opik",digest:string):boolean {
    const m=run.manifest,candidate=m.candidates.find(c=>c.id===result.candidateId);
    if(!candidate || reviewer.reviewer!==f.reviewer || reviewer.status!=="reviewed" || !f.citations.length)return false;
    const grader=f.graderId ? m.graders.find(g=>g.id===f.graderId) : undefined;
    const grade=grader && run.assessments.find(a=>a.caseId===result.caseId && a.candidate===candidate.id &&
      a.graderId===grader.id && a.version===grader.version);
    let identity:string;
    if(f.target==="judge" || f.target==="grader"){
      if(!grader || !grade || (f.target==="judge" && !grade.judge))return false;
      identity=grader.name+" v"+grader.version+(f.target==="judge"?" · "+grade.judge:"");
    }else if(f.target==="agent" && candidate.kind==="agent"){
      identity=[candidate.flow?.name ?? candidate.model,candidate.flow?.label,candidate.provider,result.agent?.servedRevision?"served "+result.agent.servedRevision:candidate.revision?"selected "+candidate.revision:undefined].filter(Boolean).join(" · ");
    }else if(f.target==="model" && candidate.kind==="model"){
      identity=[candidate.model,candidate.provider,candidate.revision].filter(Boolean).join(" · ");
    }else return false;
    // Local and Opik clocks measure the same two turns at different boundaries.
    // Keep one experiment and attach both measurements without replacing an SME decision.
    const key=f.category==="Runtime performance" && f.measuredTurns ?
      [reviewer.version,f.measuredTurns.slow,f.measuredTurns.fast] : [f.observation.trim(),f.change.trim(),f.retest.trim()];
    const id=hash(["trace finding",m.id,result.trace.id,candidate.id,result.caseId,f.reviewer,f.category,f.target,identity,...key]);
    const metric=f.reviewer==="trace-grounding-reviewer"?"Grounding review":"Performance review";
    const evidence=f.citations.map(c=>({id:c.id,source:c.source,fact:c.quote}));
    const e:ExpertObservation={id,run:m.id,created:new Date().toISOString(),trace:result.trace.id,caseId:result.caseId,candidateId:candidate.id,
      model:candidate.kind==="agent"?(candidate.flow?.name ?? candidate.model):candidate.model,revision:candidate.revision ?? null,
      industry:m.industry || m.approvedPrompt?.domain || m.datasetMetadata?.industry || "Unrecorded",scenario:m.approvedPrompt?.title || m.title,
      mode:m.mode,metric,grader:grader?.id ?? null,graderVersion:grader?String(grader.version):null,score:null,threshold:null,
      observation:f.observation,category:f.category,focus:f.retest,source:source==="opik"?"Review with retrieved Opik evidence":"Review of saved case trace",
      traceReview:{...(f.measuredTurns && {measuredTurns:f.measuredTurns}),reviewer:reviewer.reviewer,version:reviewer.version,provider:reviewer.provider,model:reviewer.model,revision:reviewer.revision,source},
      expertRevision:reviewer.reviewer+" v"+reviewer.version+" · "+reviewer.hash,evidence,citations:f.citations.map(c=>c.id),
      improvement:{target:f.target,identity,observation:f.observation,change:f.change,retest:f.retest},review:null};
    this.db.prepare("INSERT OR IGNORE INTO expert_observations VALUES(?,?,?,?,?,'pending',?,NULL)")
      .run(id,m.id,e.trace,e.created,e.category,JSON.stringify(e));
    const support=this.db.prepare("INSERT OR IGNORE INTO expert_trace_evidence(observation,source,digest,facts,reviewer) VALUES(?,?,?,?,?)")
      .run(id,source,digest,JSON.stringify(evidence),JSON.stringify(reviewer));
    return !!support.changes;
  }
  private findingView(ref:ExpertFindingRef):ExpertFindingView {
    const row=this.db.prepare("SELECT body,review,"+countNotes+" FROM expert_observations WHERE id=? AND run=? AND trace=?").get(ref.findingId,ref.run,ref.trace);
    if(!row)throw Error("This trace finding is unavailable. Reopen the case from the Expert Log.");
    const observation=decode(row.body,row.review,row.notes);
    if(!observation.traceReview || !observation.improvement)throw Error("This review link does not identify a trace finding.");
    const notes=this.db.prepare("SELECT body FROM expert_finding_feedback WHERE observation=? ORDER BY rowid LIMIT ?").all(observation.id,maxNotes);
    const support=this.db.prepare("SELECT source,facts,reviewer FROM expert_trace_evidence WHERE observation=? ORDER BY rowid LIMIT 20").all(observation.id);
    const evidence=support.flatMap(s=>{
      const reused=z.object({reusedFrom:z.literal("local").optional()}).safeParse(jsonText(s.reviewer));
      const label=s.source==="opik"?(reused.success && reused.data.reusedFrom?"Prior local grounding review · Opik facts verified":"Opik-assisted review"):"Local review";
      return entry.shape.evidence.parse(jsonText(s.facts)).map(f=>({label:label+" · "+f.source,value:f.fact}));
    });
    return {ref,caseId:observation.caseId,metric:observation.metric,graderVersion:observation.graderVersion,score:null,threshold:null,
      targets:[observation.improvement],evidence,observation,feedback:notes.map(n=>storedNote.parse(jsonText(n.body)))};
  }
  receipt(raw:unknown,read:ReadRun,caseRead:ReadCase):ExpertCardView {
    const ref=sourceRef.parse(raw);
    if("findingId" in ref)return this.findingView(ref);
    const {view}=openReceipt(ref,read,caseRead);
    return this.withFeedback(view);
  }
  saveFeedback(raw:unknown,read:ReadRun,caseRead:ReadCase):ExpertCardView {
    const {ref,...fields}=noteRequest.parse(raw);
    if("findingId" in ref){
      return transaction(this.db,()=>{
        const view=this.findingView(ref),target=view.targets[0];
        if(fields.expectedScore!==undefined || fields.target!==target.target)throw Error("Save feedback on the target of this trace finding.");
        const id=hash(["trace finding note",ref.findingId,fields.target,fields.reviewer,fields.reason,fields.nextTest ?? null]);
        if(!this.db.prepare("SELECT 1 FROM expert_finding_feedback WHERE id=?").get(id)){
          if(view.feedback.length>=maxNotes)throw Error("This finding already contains "+maxNotes+" SME notes.");
          const note:ExpertSmeNote={...fields,identity:target.identity,at:new Date().toISOString()};
          this.db.prepare("INSERT INTO expert_finding_feedback VALUES(?,?,?)").run(id,ref.findingId,JSON.stringify(note));
        }
        return this.findingView(ref);
      });
    }
    const opened=openReceipt(ref,read,caseRead),{view,run,result}=opened;
    // The open card can quote local evidence. Only its separately projected public target may enter an observation.
    const target=opened.publicTargets.find(t=>t.target===fields.target);
    if(!target)throw Error("Choose an improvement target recorded for this receipt.");
    const noteId=hash([ref.run,ref.trace,ref.grader,result.caseId,result.candidateId,view.graderVersion,target.identity,
      fields.target,fields.reviewer,fields.reason,fields.expectedScore ?? null,fields.nextTest ?? null]);
    return transaction(this.db,()=>{
      if(this.db.prepare("SELECT 1 FROM expert_sme_feedback WHERE id=?").get(noteId))return this.withFeedback(view);
      const count=this.db.prepare("SELECT COUNT(*) AS n FROM expert_sme_feedback WHERE run=? AND trace=? AND grader=?")
        .get(ref.run,ref.trace,ref.grader);
      if(Number(count?.n)>=maxNotes)throw Error("This receipt already contains "+maxNotes+" SME notes.");
      const at=new Date().toISOString(),prior=this.latest(ref);
      let observationId:string;
      if(!prior || prior.review){
        // Match the existing automatic observation key during historical backfill. Once reviewed,
        // a new note gets a separate pending follow-up without modifying the terminal observation.
        const version=run.manifest.graders.find(g=>g.id===ref.grader)?.version ?? view.graderVersion;
        observationId=prior ? hash(["sme-follow-up",noteId]) : hash([ref.run,result.candidateId,result.caseId,ref.grader,version]);
        const e=feedbackObservation(opened,target,observationId,at);
        this.db.prepare("INSERT INTO expert_observations(id,run,trace,created,category,status,body,review) VALUES(?,?,?,?,?,'pending',?,NULL)")
          .run(e.id,e.run,e.trace,e.created,e.category,JSON.stringify(e));
      }else{observationId=prior.id;}
      const note:ExpertSmeNote={...fields,identity:target.identity,at};
      this.db.prepare("INSERT INTO expert_sme_feedback(id,observation,run,trace,grader,body) VALUES(?,?,?,?,?,?)")
        .run(noteId,observationId,ref.run,ref.trace,ref.grader,JSON.stringify(note));
      return this.withFeedback(view);
    });
  }
  private recover(read:(id:string)=>RunData,trace?:string,retryUnavailable=false,run?:string){
    // The trace link can open an older run before the global backfill reaches it.
    const rows=this.db.prepare(`SELECT r.id FROM runs r LEFT JOIN expert_log_runs p ON p.run=r.id WHERE (p.run IS NULL OR (?=1 AND p.state='unreadable'))
      AND r.status NOT IN ('running','queued') ${run?"AND r.id=?":""} ${trace?"AND EXISTS(SELECT 1 FROM results s WHERE s.run=r.id AND CASE WHEN json_valid(s.record) THEN json_extract(s.record,'$.trace.id') END=?)":""}
      ORDER BY COALESCE(p.retry_count,-1), r.created DESC,r.id LIMIT 3`).all(Number(retryUnavailable),...(run?[run]:[]),...(trace?[trace]:[]));
    for(const row of rows){
      if(typeof row.id!=="string")continue;
      let flags:Flag[];
      try{flags=flaggedCases(read(row.id));}
      catch(error){if(error instanceof Error && "code" in error && typeof error.code==="string" && error.code.startsWith("ERR_SQLITE"))throw error;
        this.db.prepare(`INSERT INTO expert_log_runs(run,state) VALUES(?,'unreadable')
          ON CONFLICT(run) DO UPDATE SET retry_count=retry_count+1 WHERE state='unreadable'`).run(row.id);continue;}
      this.capture(row.id,flags);
    }
    return rows.length===3;
  }
  list(raw:unknown,read:(id:string)=>RunData):ExpertLogPage {
    const f=filters.parse(raw);
    const indexing=this.recover(read,f.trace,f.retryUnavailable,f.run);
    const where="WHERE status=?"+(f.category?" AND category=?":"")+(f.trace?" AND trace=?":"")+(f.run?" AND run=?":"");
    const args=[f.status,...(f.category?[f.category]:[]),...(f.trace?[f.trace]:[]),...(f.run?[f.run]:[])];
    const total=Number(this.db.prepare("SELECT COUNT(*) AS n FROM expert_observations "+where).get(...args)?.n);
    const page=Math.min(f.page ?? 0,Math.max(0,Math.ceil(total/20)-1));
    const entries=this.db.prepare("SELECT body,review,"+countNotes+" FROM expert_observations "+where+" ORDER BY "+domainOrder+",created DESC,id LIMIT 20 OFFSET ?")
      .all(...args,page*20).map(r=>decode(r.body,r.review,r.notes));
    const unreadable=Number(this.db.prepare("SELECT COUNT(*) AS n FROM expert_log_runs WHERE state='unreadable'"+(f.run?" AND run=?":"")+
      (f.trace?" AND EXISTS(SELECT 1 FROM results s WHERE s.run=expert_log_runs.run AND CASE WHEN json_valid(s.record) THEN json_extract(s.record,'$.trace.id') END=?)":""))
      .get(...(f.run?[f.run]:[]),...(f.trace?[f.trace]:[]))?.n);
    if(f.retryTraceReviews)this.traceWorker?.retry(f.run,f.trace);
    return {entries,total,page,indexing,unreadable,...(this.traceWorker && {traceReviews:this.traceWorker.summary(f.run,f.trace)})};
  }
  decide(raw:unknown):void {
    const request=review.omit({at:true}).extend({id:z.string().min(1).max(100)}).strict().parse(raw);
    const {id,...change}=request;
    const result=this.db.prepare("UPDATE expert_observations SET status=?,category=?,review=? WHERE id=? AND status='pending'")
      .run(change.decision,change.category,JSON.stringify({...change,at:new Date().toISOString()}),id);
    if(!result.changes){
      const saved=this.db.prepare("SELECT review FROM expert_observations WHERE id=?").get(id)?.review;
      if(typeof saved==="string"){
        const prior=review.parse(JSON.parse(saved));
        if(prior.decision===change.decision && prior.category===change.category && prior.focus===change.focus)return;
      }
      throw Error("This observation was already reviewed or is unavailable. Refresh the Expert Log.");
    }
  }
  approvedText(raw:unknown):string {
    const filter=filters.pick({category:true,trace:true,run:true}).parse(raw);
    const rows=this.db.prepare("SELECT body,review FROM expert_observations WHERE status='approved'"+(filter.category?" AND category=?":"")+
      (filter.trace?" AND trace=?":"")+(filter.run?" AND run=?":"")+" ORDER BY created DESC,id LIMIT 501").all(...(filter.category?[filter.category]:[]),...(filter.trace?[filter.trace]:[]),...(filter.run?[filter.run]:[]));
    if(rows.length>500)throw Error("Choose an improvement category or an individual trace to copy up to 500 approved observations.");
    return rows.map(r=>{const e=decode(r.body,r.review),d=e.review;if(!d)return "";
      return [e.industry+" · "+e.scenario,e.model+(e.revision?" · "+e.revision:"")+" · case "+e.caseId,e.observation,...(e.grader?["Pinned check "+e.grader+" · "+(e.graderVersion ?? "version unreported")]:[]),...(e.traceReview?["Reviewer · "+e.expertRevision]:[]),...(e.improvement?["Improvement target · "+e.improvement.target+" · "+e.improvement.identity,"Suggested change · "+e.improvement.change,"Verification · "+e.improvement.retest]:[]),"Approved investigation · "+d.category+" · "+d.focus,
        "Case trace #run/"+encodeURIComponent(e.run)+"/trace-"+encodeURIComponent(e.trace)+" · reviewed "+d.at].join("\n");}).join("\n\n");
  }
}
