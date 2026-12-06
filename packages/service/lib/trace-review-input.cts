import type {DatabaseSync} from "node:sqlite";
import {decodeManifest,decodeResult} from "./run-decode.cjs";
import {jsonText,statusValue,type RunData,type RunResult} from "./run-types.cjs";
import {storedAssessment,type RecordedAssessment} from "./grader-types.cjs";
import {excludeAgentJudgeConflicts,reportedAgentRuntimes} from "./judge-independence.cjs";

/** Read only review inputs. A damaged case or grader receipt cannot invalidate its siblings. */
export function readTraceReviewRun(db:DatabaseSync,id:string):RunData {
  const row=db.prepare("SELECT manifest,status FROM runs WHERE id=?").get(id);
  if(!row)throw Error("The saved evaluation could not be found.");
  const manifest=decodeManifest(row.manifest),status=statusValue(row.status);
  if(manifest.id!==id)throw Error("The saved evaluation identity could not be verified.");
  const candidates=new Set(manifest.candidates.filter(c=>c.kind!=="fixture").map(c=>c.id));
  const cases=new Set(manifest.caseIds);
  const byTrace=new Map<string,RunResult|null>();
  // Count claimed IDs even if the rest of that JSON fails decoding. Ambiguous identities
  // cannot support an observation about either case.
  const records=db.prepare(`SELECT candidate,case_id,record,CASE WHEN json_valid(record)
    THEN json_extract(record,'$.trace.id') END AS claimed FROM results WHERE run=? ORDER BY rowid`).iterate(id);
  for(const r of records){
    if(typeof r.claimed!=="string" || !r.claimed)continue;
    const duplicate=byTrace.has(r.claimed);
    byTrace.set(r.claimed,null);
    if(duplicate || typeof r.candidate!=="string" || typeof r.case_id!=="string" ||
       !candidates.has(r.candidate) || !cases.has(r.case_id))continue;
    try {
      const item=decodeResult(r.record,manifest.candidates);
      if(!item.dispatchState && item.trace.runId===id && item.candidateId===r.candidate && item.trace.candidateId===r.candidate &&
         item.caseId===r.case_id && item.trace.caseId===r.case_id)byTrace.set(r.claimed,item);
    }catch{/* This source cannot support a trace review. Other persisted case rows remain independent. */}
  }
  const results=[...byTrace.values()].filter((item):item is RunResult=>item!==null);
  const pairs=new Set(results.map(item=>JSON.stringify([item.candidateId,item.caseId])));
  const assessments:RecordedAssessment[]=[];
  for(const r of db.prepare("SELECT id,candidate,case_id,record FROM assessments WHERE run=? ORDER BY rowid").iterate(id)){
    if(typeof r.candidate!=="string" || typeof r.case_id!=="string" || !pairs.has(JSON.stringify([r.candidate,r.case_id])))continue;
    try {
      const grade=storedAssessment.parse(jsonText(r.record));
      if(grade.id===r.id)assessments.push({...grade,candidate:r.candidate,caseId:r.case_id});
    }catch{/* Omit this unsupported grade; the candidate response and other pinned grades remain reviewable. */}
  }
  return {manifest,status,partial:null,results,assessments:excludeAgentJudgeConflicts(assessments,manifest.graders,reportedAgentRuntimes(results))};
}
