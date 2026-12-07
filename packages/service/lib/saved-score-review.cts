import {isCompleteness} from "./semantic-completeness.cjs";
import {hash} from "./packs.cjs";
import {randomUUID} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import type {JudgeComparison} from "./judge-independence.cjs";
import type {Graders} from "./graders.cjs";
import {graderEvidence} from "./evaluation-cases.cjs";
import {readGdpvalRubric} from "./gdpval-grading.cjs";
import {savedGrader,graderRequiredEvidence,requireAssessmentEvidence,storedAssessment,type GraderSpec} from "./grader-types.cjs";
import {quickGradingReference,hasExpectedAnswerFor} from "./grader-types.cjs";
import {inspectionCaseReference,isInspectionCheck} from "./inspection-decision.cjs";
import {isInformationalRule} from "./grader-catalog.cjs";
import {jsonText,structuredAnswerPolicy,type CaseRow,type RunDetail,type RunData} from "./run-types.cjs";
import {analyzeOutputs,buildReport,type RunReport} from "./run-report.cjs";
import type {RuntimeAdapters} from "./runtime-types.cjs";

export const reviewRequest=z.strictObject({run:z.string().min(1).max(200),caseId:z.string().min(1).max(200),grader:z.string().min(1).max(200),
  gdpvalJudgeId:z.string().trim().min(1).max(256).optional(),expectedAnswer:z.string().trim().min(1).max(12000).optional(),allowHostedDecision:z.literal(true).optional()});
const record=storedAssessment.extend({candidate:z.string(),caseId:z.string()});
const reviewSchema=z.object({id:z.string(),caseId:z.string(),graderId:z.string(),graderName:z.string(),version:z.number(),created:z.string(),
  source:z.enum(["saved run","dataset case","supplied for review","task and answer"]),status:z.enum(["grading","completed","interrupted"]),
  gdpvalReview:z.object({originalGraderId:z.string(),grader:savedGrader,taskId:z.uuid(),sourceRevision:z.string(),rubricHash:z.string(),criteria:z.number().int().positive(),points:z.number().int().positive()}).optional(),
  checklistHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),comparisonIssue:z.string().optional(),finding:z.object({status:z.enum(["higher","equal","inconclusive"]),candidateId:z.string().optional()}).optional(),grades:z.array(record).max(2)});
export type SavedReview=z.infer<typeof reviewSchema>;
export type ReviewSummary=Pick<RunReport,"verdict"|"winnerId"|"summary">;

// Reuse the verdict's pinned-receipt validation, including served revision and decision abstention.
function reviewMetric(run:RunData,review:SavedReview,grader:GraderSpec) {
  return analyzeOutputs({
    manifest:{...run.manifest,skippedJudges:undefined,...(review.checklistHash && !run.manifest.deliverableChecklistHashes?.[review.caseId] && {deliverableChecklistHashes:{[review.caseId]:review.checklistHash}}),caseIds:[review.caseId],graders:[grader],pack:null},
    results:run.results.filter(result=>result.caseId===review.caseId),assessments:review.grades,
  }).metrics[0];
}
type CaseScores=RunReport["metrics"][number]["caseScores"][number];
// Called on scores the report has already validated against the pinned grader.
function completeRevision(cell:CaseScores):string|null|undefined {
  if(!cell.values.length || cell.values.some(v=>v.score===null))return undefined;
  const revisions=new Set(cell.values.map(v=>v.decision?.actualModel ?? v.fieldEvaluator ?? null));
  return revisions.size===1 ? revisions.values().next().value : undefined;
}
function reviewCoverage(run:RunData,original:RunReport,history:SavedReview[],grader:GraderSpec) {
  const check=original.metrics.find(m=>m.id===grader.id && !m.informational);
  const originals=new Map<string,string|null>();
  for(const cell of check?.caseScores ?? []) {
    const revision=completeRevision(cell);
    if(revision!==undefined)originals.set(cell.caseId,revision);
  }
  const qualified:{review:SavedReview;revision:string|null}[]=[];
  for(const review of history) {
    if(review.status!=="completed" || review.graderId!==grader.id || review.version!==grader.version ||
       review.grades.length!==run.manifest.candidates.length)continue;
    const metric=reviewMetric(run,review,grader);
    if(metric?.pairedCases!==1)continue;
    const revision=completeRevision(metric.caseScores[0]);
    if(revision!==undefined)qualified.push({review,revision});
  }
  // Pick a comparable revision independently of who passed. Keep historical field comparisons
  // available until a current-policy pair can be used to review the remaining cases.
  const originalRevisions=new Set(originals.values());
  let revision=originals.values().next().value ?? qualified[0]?.revision ?? null;
  if(grader.type==="decision" && originalRevisions.has(grader.decision.model))revision=grader.decision.model;
  if(grader.type==="field" && (originalRevisions.has(structuredAnswerPolicy) || qualified.some(pair=>pair.revision===structuredAnswerPolicy)))
    revision=structuredAnswerPolicy;
  const covered=new Set([...originals].filter(([,served])=>served===revision).map(([id])=>id));
  const selected:SavedReview[]=[];
  for(const pair of qualified) {
    if(pair.revision!==revision || covered.has(pair.review.caseId))continue;
    selected.push(pair.review);covered.add(pair.review.caseId);
  }
  return {revision,covered,selected};
}
export interface DecisionReviewTarget {model:string;caseIds:string[]}
export function reviewResults(run:RunData,original:RunReport|null,history:SavedReview[]) {
  const evidence=history.length ? {savedReviews:history} : {};
  if(!original || original.verdict!=="incomplete" || run.status!=="completed" || run.manifest.inspectionOnly)return evidence;
  const targets:Record<string,DecisionReviewTarget>={};
  const replacements=new Map<string,SavedReview>();
  for(const grader of run.manifest.graders) {
    if(grader.type!=="decision" && !history.some(r=>r.graderId===grader.id))continue;
    const coverage=reviewCoverage(run,original,history,grader);
    if(grader.type==="decision" && coverage.revision)targets[grader.id]={model:coverage.revision,caseIds:run.manifest.caseIds.filter(id=>!coverage.covered.has(id))};
    for(const r of coverage.selected)replacements.set(JSON.stringify([r.caseId,r.graderId]),r);
  }
  const decisionReviewTargets=Object.keys(targets).length ? targets : undefined;
  if(!replacements.size)return {...evidence,decisionReviewTargets};
  const unchanged=run.assessments.filter(a=>!replacements.has(JSON.stringify([a.caseId,a.graderId])));
  // Launch-time skips describe the first attempt. Only a verified supplemental
  // receipt can restore that criterion in this separate review projection.
  const reviewedGraders=new Set([...replacements.values()].map(r=>r.graderId));
  const manifest={...run.manifest,skippedJudges:run.manifest.skippedJudges?.filter(g=>!reviewedGraders.has(g.graderId))};
  const revised=buildReport({...run,manifest,assessments:[...unchanged,...[...replacements.values()].flatMap(r=>r.grades)]});
  const reviewedVerdict:ReviewSummary|undefined=revised && revised.verdict!=="incomplete" ?
    {verdict:revised.verdict,winnerId:revised.winnerId,summary:revised.summary} : undefined;
  return {...evidence,decisionReviewTargets,reviewedVerdict};
}

export function canChallengeVerdict(report:RunReport,run:RunData) {
  return run.status==="completed" && report.candidates.length===2 && ["tie","winner","mixed","unsafe"].includes(report.verdict);
}

export class SavedScoreReviews {
  private readonly active=new Set<string>();
  get busy() {return this.active.size>0;}
  constructor(private readonly db:DatabaseSync) {
    db.exec("CREATE TABLE IF NOT EXISTS saved_score_reviews(id TEXT PRIMARY KEY,run TEXT NOT NULL,record TEXT NOT NULL,expected_answer TEXT); CREATE INDEX IF NOT EXISTS score_reviews_by_run ON saved_score_reviews(run)");
    db.prepare("UPDATE saved_score_reviews SET record=json_set(record,'$.status','interrupted') WHERE CASE WHEN json_valid(record) THEN json_extract(record,'$.status')='grading' END").run();
  }
  list(run:string):SavedReview[] {
    return this.db.prepare("SELECT record FROM saved_score_reviews WHERE run=? ORDER BY rowid").all(run).map(r=>reviewSchema.parse(jsonText(r.record)));
  }
  async assess(request:z.infer<typeof reviewRequest>,run:RunDetail,g:GraderSpec,row:CaseRow,
    originalAnswer:string|null,graders:Graders,adapters:RuntimeAdapters,comparison:JudgeComparison,shutdown:AbortSignal) {
    shutdown.throwIfAborted();
    if(this.busy)throw Error("A saved-answer review is already running. Wait for it to finish.");
    if(!run.report || (!["incomplete","ungraded"].includes(run.report.verdict) && !canChallengeVerdict(run.report,run)))
      throw Error("Open a finished comparison with saved answers before requesting a review.");
    if(g.type==="catalog" && isInformationalRule(g.ruleKey))throw Error("Choose a business quality grader for the saved answers.");
    if(g.type==="decision" && g.decision.provider==="openrouter" && !request.allowHostedDecision)
      throw Error("Confirm the hosted decision grader before sending saved answers and any grading facts.");
    if(!request.gdpvalJudgeId && !graders.appliesToDataset(g,run.manifest.industry ?? "",run.manifest.pack?.id ?? "") && !run.manifest.graders.some(pin=>pin.id===g.id))
      throw Error("Choose a grader for this run’s industry and scenario.");
    const needs=graderRequiredEvidence(g).includes("reference");
    const captured=run.manifest.mode==="quick" ? quickGradingReference(g,originalAnswer) :
      isInspectionCheck(g) ? inspectionCaseReference(g,row,run.manifest.pack) : row.reference ?? row.gold;
    const sourced=isInspectionCheck(g) && run.hasSourcedInspectionDecision;
    if(request.expectedAnswer && (!needs || sourced || hasExpectedAnswerFor(g,captured)))
      throw Error("This check uses the evidence already saved for the case. Clear the additional expected answer.");
    const reference=request.expectedAnswer ? quickGradingReference(g,request.expectedAnswer) : captured;
    const rubric=request.gdpvalJudgeId?readGdpvalRubric(reference):undefined;
    const prepared=run.manifest.candidates.map(c=>{
      const result=run.results.find(r=>r.caseId===request.caseId && r.candidateId===c.id);
      if(!result || result.dispatchState || result.error || !result.output?.trim())throw Error("A candidate has no saved answer for this case. Open its trace and rerun that candidate if you need its response.");
      const evidence=graderEvidence(run.manifest,row,result,g.type==="catalog",g.id);
      if(needs)evidence.reference=reference;
      requireAssessmentEvidence(g,evidence);
      return {candidate:c.id,evidence};
    });
    const id=randomUUID(),created=new Date().toISOString();
    const review:SavedReview={id,created,caseId:request.caseId,graderId:g.id,graderName:g.name,version:g.version,
      ...(rubric && {gdpvalReview:{originalGraderId:request.grader,grader:g,taskId:rubric.taskId,sourceRevision:rubric.revision,
        rubricHash:hash(rubric),criteria:rubric.items.length,points:rubric.items.reduce((sum,item)=>sum+item.points,0)}}),
      ...(isCompleteness(g) && prepared[0]?.evidence.completenessChecklist && {checklistHash:hash(prepared[0].evidence.completenessChecklist)}),
      status:"grading",source:request.expectedAnswer?"supplied for review":!needs?"task and answer":run.manifest.mode==="quick"?"saved run":"dataset case",grades:[]};
    const prior=this.list(run.manifest.id);
    const coverage=reviewCoverage(run,run.report,prior,g);
    if(coverage.covered.has(request.caseId))throw Error("The original run or a completed review already scores this case with that grader"+
      (coverage.revision?" using "+coverage.revision:"")+". See the recorded grades and review a case still missing a comparable score.");
    this.db.prepare("INSERT INTO saved_score_reviews VALUES(?,?,?,?)").run(id,run.manifest.id,JSON.stringify(review),request.expectedAnswer ?? null);
    this.active.add(run.manifest.id);
    const save=()=>this.db.prepare("UPDATE saved_score_reviews SET record=? WHERE id=?").run(JSON.stringify(review),id);
    try {
      for(const {candidate,evidence} of prepared) {
        shutdown.throwIfAborted();
        const signal=AbortSignal.any([shutdown,AbortSignal.timeout(190000)]);
        const grade=await graders.assess(g,evidence,adapters,signal,!!request.allowHostedDecision,comparison);
        // The grader converts a cancelled transport to an unscored observation. A closing review keeps only finished candidates.
        shutdown.throwIfAborted();
        review.grades.push({...grade,id:randomUUID(),created:new Date().toISOString(),candidate,caseId:request.caseId});
        save();
      }
      review.status="completed";
      const metric=reviewMetric(run,review,g);
      review.comparisonIssue=metric?.comparisonIssue;
      if(run.manifest.candidates.length===2 && metric) {
        const [a,b]=metric.values;
        if(metric.pairedCases!==1 || a.score===null || b.score===null)review.finding={status:"inconclusive"};
        else if(Math.abs(a.score-b.score)<=1e-12)review.finding={status:"equal"};
        else review.finding={status:"higher",candidateId:a.score>b.score ? a.candidateId : b.candidateId};
      }
      save();
    } catch(error) {
      review.status="interrupted";save();throw error;
    } finally {this.active.delete(run.manifest.id);}
    return id;
  }
}
