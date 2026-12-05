import type {DatabaseSync} from "node:sqlite";
import {unsafeReasoningText} from "./reasoning-privacy.cjs";
import type {RunResult} from "./run-types.cjs";

export interface SavedProviderReasoning {text:string;truncated:boolean}

export function boundedReasoningPassage(text:string,truncated=false):SavedProviderReasoning|null {
  if(typeof text!=="string" || !text.trim() || unsafeReasoningText(text))return null;
  let end=Math.min(text.length,8192);
  if(end<text.length && /[\uD800-\uDBFF]/u.test(text[end-1]))end--;
  const passage=text.slice(0,end);
  if(/[\uD800-\uDFFF\u0000]/u.test(passage))return null;
  return {text:passage,truncated:truncated || end<text.length};
}

/** Only the local trace inspector reads this table. Public results, sync and grading use separate projections. */
export class ProviderReasoningStore {
  constructor(private readonly db:DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS provider_reasoning(
      run TEXT NOT NULL, trace TEXT NOT NULL, candidate TEXT NOT NULL, case_id TEXT NOT NULL,
      turn INTEGER NOT NULL CHECK(turn BETWEEN 1 AND 1024), passage TEXT NOT NULL, truncated INTEGER NOT NULL,
      PRIMARY KEY(run,trace,turn), FOREIGN KEY(run,candidate,case_id) REFERENCES results(run,candidate,case_id) ON DELETE CASCADE
    )`);
  }
  save(trace:RunResult["trace"],turn:number,text:string,truncated=false):void {
    const saved=boundedReasoningPassage(text,truncated);
    if(!saved || !Number.isInteger(turn) || turn<1 || turn>1024)return;
    // One immutable receipt per turn. Guard the association even if a case is ever replaced.
    this.db.prepare(`INSERT OR IGNORE INTO provider_reasoning(run,trace,candidate,case_id,turn,passage,truncated)
      SELECT run,?,candidate,case_id,?,?,? FROM results
      WHERE run=? AND candidate=? AND case_id=? AND json_extract(record,'$.trace.id')=?`)
      .run(trace.id,turn,saved.text,Number(saved.truncated),trace.runId,trace.candidateId,trace.caseId,trace.id);
  }
  read(run:string,trace:string,turn:number):SavedProviderReasoning|null {
    const row=this.db.prepare(`SELECT p.passage,p.truncated FROM provider_reasoning p
      JOIN results r ON r.run=p.run AND r.candidate=p.candidate AND r.case_id=p.case_id
      WHERE p.run=? AND p.trace=? AND p.turn=? AND json_extract(r.record,'$.trace.id')=p.trace
        AND length(CAST(p.passage AS BLOB))<=32768`).get(run,trace,turn);
    return typeof row?.passage==="string" && row.passage.length<=8192 && !unsafeReasoningText(row.passage)?{text:row.passage,truncated:row.truncated===1}:null;
  }
}
