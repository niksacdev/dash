import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {transaction} from "./domain-profiles.cjs";
import {flaggedCases,type ExpertLog} from "./expert-log.cjs";
import {storedAssessment,type RecordedAssessment} from "./grader-types.cjs";
import {agentJudgeConflict,judgeMatchesAgentRuntime} from "./judge-independence.cjs";
import {decodeManifest,decodeResult} from "./run-decode.cjs";
import {analyzeOutputs} from "./run-report.cjs";
import {jsonText,statusValue,type RunData,type RunManifest,type RunStatus} from "./run-types.cjs";
import {captureBatchCi,setupBatchCi,readBatchCi} from "./large-run-ci.cjs";
import {largeRunCaseThreshold,runWindowSize} from "./run-window-limits.cjs";

const tally=z.object({id:z.string(),label:z.string(),candidateId:z.string(),scored:z.int().nonnegative(),passed:z.int().nonnegative(),failed:z.int().nonnegative(),sum:z.number(),policy:z.string().nullable(),mixed:z.boolean()});
const tallies=z.array(tally);
type Tally=z.infer<typeof tally>;
export const isLargeRun=(manifest:Pick<RunManifest,"mode"|"caseIds">)=>manifest.mode==="dataset" && manifest.caseIds.length>largeRunCaseThreshold;

export function setupBatchSummaries(db:DatabaseSync){
  setupBatchCi(db);
  db.exec("CREATE TABLE IF NOT EXISTS batch_evaluation_rollups(run TEXT PRIMARY KEY,case_count INTEGER NOT NULL,cursor INTEGER NOT NULL,metrics TEXT NOT NULL,conflicts TEXT NOT NULL)");
}

/** Available only when every assigned case was visited. Missing grades stay in the denominator. */
export function readBatchSummary(db:DatabaseSync,id:string){
  const row=db.prepare("SELECT case_count,metrics FROM batch_evaluation_rollups WHERE run=? AND cursor=case_count").get(id);
  if(!row)return;
  const caseCount=z.int().nonnegative().parse(row.case_count);
  const totals=tallies.parse(jsonText(row.metrics));
  return {caseCount,metrics:metricTotals(caseCount,totals),ci:readBatchCi(db,id,caseCount)};
}
function metricTotals(caseCount:number,totals:Tally[]){
  const mixed=new Set(totals.filter(t=>t.mixed).map(t=>t.id)),first=new Map<string,string>();
  for(const t of totals)if(t.policy!==null){
    if(first.has(t.id) && first.get(t.id)!==t.policy)mixed.add(t.id);
    first.set(t.id,t.policy);
  }
  return totals.map(({id,label,candidateId,scored,passed,failed,sum})=>({
    id,label,candidateId,scored,passed,failed,unscored:caseCount-scored,
    mean:scored && !mixed.has(id)?sum/scored:null
  }));
}

export function savedBatchConflicts(db:DatabaseSync,id:string):string[]|undefined{
  const row=db.prepare("SELECT conflicts FROM batch_evaluation_rollups WHERE run=?").get(id);
  return row?z.array(z.string()).parse(jsonText(row.conflicts)):undefined;
}

export function batchConflictingGraders(db:DatabaseSync,manifest:Pick<RunManifest,"id"|"graders"|"candidates"|"caseIds">):string[]{
  const saved=savedBatchConflicts(db,manifest.id);
  if(saved)return saved;
  const pinned=manifest.graders.filter(g=>g.judge || g.type==="decision");
  if(!pinned.length || !manifest.candidates.some(c=>c.kind==="agent"))return [];
  const conflicts=new Set<string>();
  const agentIds=JSON.stringify(manifest.candidates.filter(c=>c.kind==="agent").map(c=>c.id));
  const caseIds=JSON.stringify(manifest.caseIds);
  // Match the physical row to its saved result AND trace before trusting an advertised serving model.
  const boundResults=`SELECT r.run,r.candidate,r.case_id,r.record FROM results r WHERE r.run=?
    AND r.candidate IN (SELECT value FROM json_each(?)) AND r.case_id IN (SELECT value FROM json_each(?))
    AND CASE WHEN json_valid(r.record) THEN json_extract(r.record,'$.candidateId')=r.candidate
      AND json_extract(r.record,'$.caseId')=r.case_id AND json_extract(r.record,'$.trace.runId')=r.run
      AND json_extract(r.record,'$.trace.caseId')=r.case_id AND json_extract(r.record,'$.trace.candidateId')=r.candidate END`;
  const runtimeRows=db.prepare(`WITH cases AS NOT MATERIALIZED (${boundResults})
    SELECT DISTINCT json_extract(record,'$.agent.runtime.provider') AS provider,json_extract(record,'$.agent.runtime.model') AS model
      FROM cases WHERE CASE WHEN json_valid(record) THEN json_type(record,'$.agent.runtime')='object' END
    UNION SELECT CASE WHEN turn.type='object' THEN json_extract(turn.value,'$.runtime.provider') END,
      CASE WHEN turn.type='object' THEN json_extract(turn.value,'$.runtime.model') END
      FROM cases,json_each(CASE WHEN json_valid(record) THEN record END,'$.agent.turns') AS turn`);
  const runtimes=runtimeRows.all(manifest.id,agentIds,caseIds).flatMap(row=>
    typeof row.model==="string" && typeof row.provider==="string"?[{model:row.model,provider:row.provider}]:[]);
  if(!runtimes.length)return [];
  for(const grader of pinned)if(runtimes.some(runtime=>judgeMatchesAgentRuntime(grader,runtime)))conflicts.add(grader.id);
  const decisions=new Map(pinned.flatMap(grader=>grader.type==="decision" && !conflicts.has(grader.id)?[[grader.id,grader] as const]:[]));
  if(decisions.size){
    const candidates=JSON.stringify(manifest.candidates.map(c=>c.id));
    // The serving judge belongs to an assessment on a coordinate-verified case. Its JSON id must match its SQLite key.
    const decisionModels=db.prepare(`WITH cases AS NOT MATERIALIZED (${boundResults})
      SELECT DISTINCT json_extract(a.record,'$.graderId') AS grader,json_extract(a.record,'$.version') AS version,
        json_extract(a.record,'$.decision.actualModel') AS model
      FROM assessments a JOIN cases c ON a.run=c.run AND a.candidate=c.candidate AND a.case_id=c.case_id
      WHERE a.run=? AND CASE WHEN json_valid(a.record) THEN json_extract(a.record,'$.id')=a.id
        AND json_extract(a.record,'$.graderId') IN (SELECT value FROM json_each(?))
        AND json_type(a.record,'$.decision.actualModel')='text' END`);
    for(const row of decisionModels.iterate(manifest.id,candidates,caseIds,manifest.id,JSON.stringify([...decisions.keys()]))){
      const grader=typeof row.grader==="string"?decisions.get(row.grader):undefined;
      if(!grader || row.version!==grader.version || typeof row.model!=="string")continue;
      const served={...grader,decision:{...grader.decision,model:row.model}};
      if(runtimes.some(runtime=>judgeMatchesAgentRuntime(served,runtime)))conflicts.add(grader.id);
    }
  }
  return [...conflicts];
}

export function readBatchCases(db:DatabaseSync,manifest:RunManifest,status:RunStatus,caseIds:string[],conflicts:readonly string[]):RunData{
  if(caseIds.length>runWindowSize)throw Error("Read a single case page at a time.");
  const page:RunData={manifest:{...manifest,caseIds},status,partial:null,results:[],assessments:[]};
  const keys=JSON.stringify(caseIds);
  const resultQuery=db.prepare("SELECT case_id,record FROM results WHERE run=? AND candidate=? AND case_id IN (SELECT value FROM json_each(?))");
  const gradeQuery=db.prepare("SELECT id,case_id,record FROM assessments WHERE run=? AND candidate=? AND case_id IN (SELECT value FROM json_each(?)) ORDER BY rowid");
  for(const c of manifest.candidates){
    const verified=new Set<string>();
    for(const record of resultQuery.iterate(manifest.id,c.id,keys)){
      try{
        const r=decodeResult(record.record,manifest.candidates);
        if(r.candidateId===c.id && r.caseId===record.case_id && r.trace.runId===manifest.id &&
           r.trace.caseId===r.caseId && r.trace.candidateId===c.id){
          page.results.push(r);verified.add(r.caseId);
        }
      }catch{/* A damaged checkpoint cannot substantiate a score. Other cases remain available. */}
    }
    for(const record of gradeQuery.iterate(manifest.id,c.id,keys)){
      try{
        const a=storedAssessment.parse(jsonText(record.record));
        if(a.id!==record.id || typeof record.case_id!=="string" || !verified.has(record.case_id))continue;
        const receipt:RecordedAssessment={...a,candidate:c.id,caseId:record.case_id};
        page.assessments.push(conflicts.includes(a.graderId)?{...receipt,value:null,pass:null,judgeConflict:true,reason:agentJudgeConflict}:receipt);
      }catch{/* Retain the original row; unverifiable evidence stays unscored. */}
    }
  }
  return page;
}
type Progress={cursor:number;conflicts:string[];metrics:Tally[]};
function readProgress(db:DatabaseSync,manifest:RunManifest):Progress{
  const saved=db.prepare("SELECT cursor,conflicts,metrics FROM batch_evaluation_rollups WHERE run=?").get(manifest.id);
  return saved?{cursor:z.int().nonnegative().max(manifest.caseIds.length).parse(saved.cursor),conflicts:z.array(z.string()).parse(jsonText(saved.conflicts)),metrics:tallies.parse(jsonText(saved.metrics))}:
    {cursor:0,conflicts:batchConflictingGraders(db,manifest),metrics:[]};
}

/** Findings, totals and cursor commit together. A restart continues with the next page. */
export function advanceBatchSummary(db:DatabaseSync,log:ExpertLog,manifest:RunManifest,status:RunStatus){
  if(!isLargeRun(manifest) || status==="queued" || status==="running")throw Error("Choose a finished large dataset run.");
  return transaction(db,()=>{
    const progress=readProgress(db,manifest),count=manifest.caseIds.length;
    if(progress.cursor===count)return true;
    let ids=manifest.caseIds.slice(progress.cursor,progress.cursor+runWindowSize),next=progress.cursor+ids.length;
    // No result means no verifiable grade. Count the unstarted tail exactly on a preflight failure or early stop.
    if(progress.cursor===0 && status!=="completed"){
      const present=db.prepare("SELECT DISTINCT case_id FROM results WHERE run=? LIMIT ?").all(manifest.id,runWindowSize+1);
      if(present.length<=runWindowSize){
        const recorded=new Set(present.map(r=>r.case_id));
        ids=manifest.caseIds.filter(id=>recorded.has(id));
        if(!ids.length)ids=manifest.caseIds.slice(0,1); // Initialize the selected metric names, each with zero scored cases.
        next=count;
      }
    }
    const page=readBatchCases(db,manifest,status,ids,progress.conflicts);
    const analysis=analyzeOutputs(page,true);
    const metrics=analysis.metrics;
    const totals=new Map(progress.metrics.map(t=>[JSON.stringify([t.id,t.candidateId]),t]));
    for(const metric of metrics){
      const field=manifest.graders.find(g=>g.id===metric.id)?.type==="field";
      for(const row of metric.caseScores)for(const grade of row.values){
        const key=JSON.stringify([metric.id,grade.candidateId]);
        let t=totals.get(key);
        if(!t){
          t={id:metric.id,label:metric.label,candidateId:grade.candidateId,scored:0,passed:0,failed:0,sum:0,policy:null,mixed:false};totals.set(key,t);
        }
        if(grade.score===null)continue;
        t.scored++;t.sum+=grade.score;
        if(grade.pass===true)t.passed++;else if(grade.pass===false)t.failed++;
        const policy=grade.decision?.actualModel ?? (field?grade.fieldEvaluator ?? "legacy":null);
        if(policy!==null){if(t.policy!==null && policy!==t.policy)t.mixed=true;t.policy=policy;}
      }
    }
    captureBatchCi(db,manifest,page,analysis,progress.cursor,next,next===count?metricTotals(count,[...totals.values()]):undefined);
    log.capturePage(manifest.id,flaggedCases(page,metrics),next===count);
    db.prepare(`INSERT INTO batch_evaluation_rollups(run,case_count,cursor,metrics,conflicts) VALUES(?,?,?,?,?)
      ON CONFLICT(run) DO UPDATE SET cursor=excluded.cursor,metrics=excluded.metrics`)
      .run(manifest.id,count,next,JSON.stringify([...totals.values()]),JSON.stringify(progress.conflicts));
    return next===count;
  });
}

/** Resume interrupted and pre-upgrade summaries off the read path. Only one manifest and one page are retained. */
export class BatchSummaryRecovery {
  private timer?:NodeJS.Timeout;
  private closed=false;
  private retryMs=100;
  private current?:{manifest:RunManifest;status:RunStatus};
  constructor(private db:DatabaseSync,private log:ExpertLog,private busy:()=>boolean){}
  wake(delay=0){
    if(this.closed || this.timer)return;
    this.timer=setTimeout(()=>{this.timer=undefined;this.step();},delay);
    this.timer.unref();
  }
  stop(){this.closed=true;clearTimeout(this.timer);this.current=undefined;}
  private step(){
    if(this.busy()){this.wake(1000);return;}
    let id=this.current?.manifest.id;
    try{
      if(!this.current){
        const row=this.db.prepare(`SELECT r.id,r.manifest,r.status FROM runs r
          LEFT JOIN batch_evaluation_rollups b ON b.run=r.id LEFT JOIN expert_log_runs e ON e.run=r.id
          WHERE r.status NOT IN ('queued','running') AND (b.cursor IS NULL OR b.cursor<b.case_count) AND e.state IS NOT 'unreadable'
            AND CASE WHEN json_valid(r.manifest) THEN json_extract(r.manifest,'$.mode')='dataset' AND json_array_length(r.manifest,'$.caseIds')>? END
          ORDER BY r.created,r.id LIMIT 1`).get(largeRunCaseThreshold);
        if(!row){this.retryMs=100;return;}
        id=z.string().parse(row.id);
        const manifest=decodeManifest(row.manifest);
        if(manifest.id!==id)throw Error("Batch manifest identity mismatch.");
        this.current={manifest,status:statusValue(row.status)};
      }
      if(advanceBatchSummary(this.db,this.log,this.current.manifest,this.current.status))this.current=undefined;
      this.retryMs=100;
      this.wake();
    }catch(error){
      const malformed=error instanceof SyntaxError || error instanceof z.ZodError || (error instanceof Error &&
        (error.message==="Batch manifest identity mismatch." || error.message.startsWith("Invalid saved run status")));
      if(!malformed){
        // Storage errors (including SQLITE_BUSY during a checkpoint) leave a durable, retryable cursor.
        const delay=this.retryMs;
        this.retryMs=Math.min(delay*2,30_000);
        this.wake(delay);
        return;
      }
      this.retryMs=100;
      this.current=undefined;
      if(id){
        try{this.db.prepare("INSERT INTO expert_log_runs(run,state) VALUES(?,'unreadable') ON CONFLICT(run) DO UPDATE SET state='unreadable'").run(id);}
        catch{/* The checkpoint can resume after storage becomes available. */}
      }
      console.error("A saved batch summary could not be indexed. Retry indexing from Expert Log after checking workspace storage.");
      this.wake(30000);
    }
  }
}
