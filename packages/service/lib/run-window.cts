export {largeRunCaseThreshold,runWindowSize} from "./run-window-limits.cjs";
import {runWindowSize} from "./run-window-limits.cjs";
import {readBatchSummary,readBatchCases,savedBatchConflicts} from "./large-run-summary.cjs";
import {buildReport} from "./run-report.cjs";

import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {decodeManifest} from "./run-decode.cjs";
import {operatorRunDetail,operatorFailure} from "./export-diagnostics.cjs";
import {jsonText} from "./run-types.cjs";
import type {RunWindow} from "../contracts/run-window-types.cjs";

const key=z.string().min(1).max(200),candidateKey=z.string().min(1).max(400);
export const windowRequest=z.strictObject({id:key,page:z.int().nonnegative()});
export const caseWindowRequest=z.union([
  z.strictObject({id:key,caseId:key,candidateId:candidateKey}),
  z.strictObject({id:key,traceId:key}),
  z.strictObject({id:key,resultIndex:z.int().nonnegative()})
]);
const status=z.enum(["queued","running","completed","failed","interrupted","canceled"]);
const identity=z.object({id:candidateKey,model:z.string(),provider:z.string()});
const header=z.object({id:key,title:z.string(),status,count:z.int().nonnegative(),candidates:z.string(),error:z.string().nullable()});
const nonNegative=z.int().nonnegative();
const observations=z.enum(["waiting","pending","interrupted","canceled","runtime-error","grading-error","response","no-output","unreadable"]);
type VisibleStatus=(id:string,saved:RunWindow["status"])=>RunWindow["status"];
type WindowActivity=Pick<RunWindow,"active"|"stage">;

export function readRunWindow(db:DatabaseSync,raw:unknown,visible:VisibleStatus,activity:WindowActivity):RunWindow {
  const {id,page:requested}=windowRequest.parse(raw);
  const run=header.parse(db.prepare(`SELECT id,status,json_extract(manifest,'$.title') title,
    json_array_length(manifest,'$.caseIds') count,json_extract(manifest,'$.candidates') candidates,
    json_extract(manifest,'$.error') error FROM runs WHERE id=?`).get(id));
  const candidates=z.array(identity).min(1).max(2).parse(jsonText(run.candidates));
  const pageCount=Math.max(1,Math.ceil(run.count/runWindowSize)),page=Math.min(requested,pageCount-1);
  const caseIds=db.prepare("SELECT value FROM runs,json_each(manifest,'$.caseIds') WHERE runs.id=? LIMIT ? OFFSET ?")
    .all(id,runWindowSize,page*runWindowSize).map(row=>key.parse(row.value));
  const tally=db.prepare("SELECT (SELECT COUNT(*) FROM results WHERE run=?) AS records, (SELECT COUNT(*) FROM assessments WHERE run=?) AS assessments").get(id,id);
  const record=db.prepare(`SELECT CASE WHEN NOT json_valid(record) THEN 'unreadable'
      WHEN json_extract(record,'$.candidateId') IS NOT candidate OR json_extract(record,'$.caseId') IS NOT case_id
        OR json_extract(record,'$.trace.runId') IS NOT run OR json_extract(record,'$.trace.candidateId') IS NOT candidate
        OR json_extract(record,'$.trace.caseId') IS NOT case_id THEN 'unreadable'
      WHEN json_extract(record,'$.dispatchState') IN ('pending','interrupted','canceled') THEN json_extract(record,'$.dispatchState')
      WHEN json_extract(record,'$.error') IS NOT NULL THEN 'runtime-error'
      WHEN json_extract(record,'$.gradingError') IS NOT NULL THEN 'grading-error'
      WHEN json_type(record,'$.output')='text' THEN 'response' ELSE 'no-output' END AS observation,
    CASE WHEN json_valid(record) THEN json_type(record,'$.score.pass') END AS pass
    FROM results WHERE run=? AND candidate=? AND case_id=?`);
  const grades=db.prepare("SELECT count(*) n FROM assessments WHERE run=? AND candidate=? AND case_id=?");
  const rows:RunWindow["rows"]=[];
  for(const caseId of caseIds)for(const candidate of candidates){
    const saved=record.get(id,candidate.id,caseId);
    // SQL returns a fixed literal or a dispatch state explicitly matched above.
    const observation=observations.parse(saved?.observation ?? "waiting");
    rows.push({caseId,candidateId:candidate.id,observation,scenarioPass:observation==="unreadable"?null:saved?.pass==="true"?true:saved?.pass==="false"?false:null,
      receipts:nonNegative.parse(grades.get(id,candidate.id,caseId)?.n)});
  }
  const visibleStatus=visible(id,run.status);
  const summary=visibleStatus==="queued" || visibleStatus==="running"?undefined:readBatchSummary(db,id);
  return {id,title:run.title,status:visibleStatus,summary,caseCount:run.count,recordCount:nonNegative.parse(tally?.records),
    assessmentCount:nonNegative.parse(tally?.assessments),page,pageCount,pageSize:runWindowSize,candidates,rows,...activity,
    ...(run.error && {error:operatorFailure(run.error,"candidate")})};
}

export function readRunWindowCase(db:DatabaseSync,raw:unknown,visible:VisibleStatus) {
  const selected=caseWindowRequest.parse(raw),id=selected.id;
  const run=db.prepare(`SELECT status,json_extract(manifest,'$.executionMode') AS ordering,
    json_remove(manifest,'$.caseIds','$.gdpvalVariationPairs','$.deliverableChecklistHashes','$.visualEvidence') AS metadata FROM runs WHERE id=?`).get(id);
  if(!run)throw Error("Run not found.");
  const liveStatus=visible(id,status.parse(run.status)),live=liveStatus==="queued" || liveStatus==="running";
  const confirmed=live?" AND CASE WHEN json_valid(record) THEN json_extract(record,'$.dispatchState') END IS NOT 'pending'":"";
  let rawResult;
  if("caseId" in selected){
    rawResult=db.prepare("SELECT candidate,case_id FROM results WHERE run=? AND candidate=? AND case_id=?").get(id,selected.candidateId,selected.caseId);
  }else if("traceId" in selected){
    const matches=db.prepare("SELECT candidate,case_id FROM results WHERE run=? AND CASE WHEN json_valid(record) THEN json_extract(record,'$.trace.id') END=? LIMIT 2").all(id,selected.traceId);
    if(matches.length>1)throw Error("This trace belongs to more than one saved response. Choose the case and candidate in the results list.");
    rawResult=matches[0];
  }else{
    // Numeric links from earlier releases use finalizedIndex order for concurrent runs.
    const order=run.ordering==="parallel-lanes" || run.ordering==="parallel-cases" ? "COALESCE(CASE WHEN json_valid(record) THEN json_extract(record,'$.finalizedIndex') END,9223372036854775807),rowid":"rowid";
    rawResult=db.prepare("SELECT candidate,case_id FROM results WHERE run=?"+confirmed+" ORDER BY "+order+" LIMIT 1 OFFSET ?").get(id,selected.resultIndex);
  }
  if(!rawResult)throw Error("No saved response is available for this case.");
  const caseId=key.parse(rawResult.case_id),candidate=candidateKey.parse(rawResult.candidate);
  if(!db.prepare("SELECT 1 FROM runs,json_each(manifest,'$.caseIds') WHERE runs.id=? AND value=? LIMIT 1").get(id,caseId))
    throw Error("The saved response is outside this run’s assigned cases.");
  const visual=db.prepare("SELECT value FROM runs,json_each(manifest,'$.visualEvidence') WHERE runs.id=? AND json_extract(value,'$.caseId')=?").all(id,caseId);
  const pairs=db.prepare("SELECT value FROM runs,json_each(manifest,'$.gdpvalVariationPairs') WHERE runs.id=? AND (json_extract(value,'$.controlCaseId')=? OR json_extract(value,'$.variationCaseId')=?)").all(id,caseId,caseId);
  const metadata=z.record(z.string(),z.unknown()).parse(jsonText(run.metadata));
  const checklist=db.prepare("SELECT value FROM runs,json_each(manifest,'$.deliverableChecklistHashes') WHERE runs.id=? AND key=? LIMIT 1").get(id,caseId)?.value;
  const manifest=decodeManifest(JSON.stringify({...metadata,caseIds:[caseId],
    ...(visual.length && {visualEvidence:visual.map(row=>jsonText(row.value))}),
    ...(pairs.length && {gdpvalVariationPairs:pairs.map(row=>jsonText(row.value))}),
    ...(typeof checklist==="string" && {deliverableChecklistHashes:{[caseId]:checklist}})}));
  if(manifest.id!==id || !manifest.candidates.some(c=>c.id===candidate))throw Error("The saved result does not match the selected run.");
  const conflicts=savedBatchConflicts(db,id);
  const pending=!conflicts && manifest.candidates.some(c=>c.kind==="agent")
    ?new Set(manifest.graders.filter(g=>g.judge || g.type==="decision").map(g=>g.id)):undefined;
  const page=readBatchCases(db,manifest,liveStatus,[caseId],conflicts ?? []);
  if(pending?.size)page.assessments=page.assessments.filter(a=>!pending.has(a.graderId));
  for(const result of page.results)if(!live && result.dispatchState==="pending"){
    result.dispatchState="interrupted";
    result.error="Dispatch was recorded without a confirmed final response.";
  }
  if(!page.results.some(row=>row.caseId===caseId && row.candidateId===candidate))throw Error("The saved response could not be verified.");
  return {caseId,candidateId:candidate,...(pending?.size && {judgeVerificationPending:true}),detail:operatorRunDetail({...page,report:buildReport(page),liveRevision:null})};
}
