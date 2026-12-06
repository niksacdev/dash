import type {ExpertTraceReviewCounts, ExpertTraceReviewCoverage} from "../contracts/index.cjs";
import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {hash} from "./content-hash.cjs";
import {transaction} from "./domain-profiles.cjs";
import {claimedTrace,ensureTraceIdentityIndex,openTraceReviewSource} from "./trace-review-input.cjs";
import type {ExpertLog} from "./expert-log.cjs";
import {jsonText,type RunData,type RunResult} from "./run-types.cjs";
import {traceReviewRemoteSchema as remoteFacts,type TraceCaseReview,type TraceReviewProgress,type TraceReviewerId,type TraceReviewRemoteFacts} from "./trace-reviewers.cjs";

interface ReviewDependencies {
  busy?:()=>boolean;
  review:(run:RunData,result:RunResult,signal:AbortSignal,remote?:TraceReviewRemoteFacts,skipReviewed?:readonly TraceReviewerId[],progress?:TraceReviewProgress)=>Promise<TraceCaseReview>;
}
const retryDelays=[30_000,300_000];
const reviewerId=z.enum(["trace-grounding-reviewer","trace-performance-reviewer"]);
const statusSchema=z.enum(["reviewed","unavailable"]);
const reviewerReceipt=z.strictObject({reviewer:reviewerId,status:statusSchema,version:z.number().int().positive(),hash:z.string().max(150),
  model:z.string().max(256).nullable(),provider:z.string().max(128).nullable(),revision:z.string().max(256).nullable(),
  groundingInputHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),reusedFrom:z.literal("local").optional(),
  reason:z.string().max(400).optional(),issue:z.enum(["insufficient_evidence","model_unavailable","invalid_response","timeout"]).optional()});
const findingSchema=z.strictObject({reviewer:reviewerId,measuredTurns:z.strictObject({slow:z.number().int().positive(),fast:z.number().int().positive()}).optional(),category:z.enum(["Source grounding","Agent actions","Runtime performance","Grader calibration"]),
  target:z.enum(["agent","model","judge","grader"]),observation:z.string().max(550),change:z.string().max(450),retest:z.string().max(500),
  citations:z.array(z.strictObject({id:z.string().max(30),source:z.string().max(400),quote:z.string().max(3200)})).min(1).max(5),graderId:z.string().max(250).optional()});
const savedReview=z.strictObject({status:z.enum(["reviewed","partial","unavailable"]),findings:z.array(findingSchema).max(2),reviewers:z.array(reviewerReceipt).max(2)});
function mergeReview(earlier:TraceCaseReview|undefined,next:TraceCaseReview):TraceCaseReview {
  if(!earlier)return next;
  const changed=new Set(next.reviewers.map(r=>r.reviewer));
  const reviewers=[...earlier.reviewers.filter(r=>!changed.has(r.reviewer)),...next.reviewers];
  const findings=[...earlier.findings.filter(f=>!changed.has(f.reviewer)),...next.findings];
  const completed=reviewers.filter(r=>r.status==="reviewed").length;
  return {reviewers,findings,status:completed===reviewers.length?"reviewed":completed?"partial":"unavailable"};
}
function settledReview(review:TraceCaseReview|undefined):TraceCaseReview|undefined {
  if(!review)return;
  const reviewers=review.reviewers.filter(r=>r.status==="reviewed" || r.issue==="insufficient_evidence");
  if(!reviewers.length)return;
  return {...review,reviewers,findings:review.findings.filter(f=>reviewers.some(r=>r.reviewer===f.reviewer))};
}
const recordedGrounding=z.strictObject({receipt:reviewerReceipt,finding:findingSchema.optional(),caseFingerprint:z.string().length(64)});
const keySchema=z.object({run:z.string(),trace:z.string(),candidate:z.string(),case_id:z.string(),source:z.enum(["local","opik"]),digest:z.string(),
  attempt:z.number().int().nonnegative(),remote:z.string().nullable()});
type Job=z.infer<typeof keySchema>;
const identity="run=? AND trace=? AND source=? AND digest=?";
const key=(job:Job)=>[job.run,job.trace,job.source,job.digest];
function evidenceDigest(facts:TraceReviewRemoteFacts):string {
  // The SDK can page the same span and feedback collections in different orders.
  function order<T>(rows:T[]):T[] {
    return [...rows].sort((a,b)=>{const left=JSON.stringify(a),right=JSON.stringify(b);return left<right?-1:left>right?1:0;});
  }
  return hash({...facts,turns:order(facts.turns),tools:order(facts.tools),feedback:order(facts.feedback)});
}
const blankCounts=():ExpertTraceReviewCounts=>({pending:0,reviewed:0,noFindings:0,partial:0,unavailable:0,findings:0,modelUnavailable:0,insufficientEvidence:0});

/** One review at a time in the profile's single Electron main process. Only explicit admissions reach the queue. */
export class TraceReviewWorker {
  private active?:Promise<void>;
  private stopped=false;
  private requested=false;
  private controller=new AbortController();
  private timer?:NodeJS.Timeout;
  private unsaved?:{job:Job;outcome:TraceCaseReview;intermediate?:boolean};
  constructor(private readonly db:DatabaseSync,private readonly log:ExpertLog,private readonly deps:ReviewDependencies){
    db.exec(`CREATE TABLE IF NOT EXISTS expert_trace_runs(run TEXT PRIMARY KEY,indexed INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS expert_trace_jobs(run TEXT NOT NULL,trace TEXT NOT NULL,candidate TEXT NOT NULL,case_id TEXT NOT NULL,
        source TEXT NOT NULL,digest TEXT NOT NULL,remote TEXT,status TEXT NOT NULL DEFAULT 'pending',attempt INTEGER NOT NULL DEFAULT 0,
        due INTEGER,response TEXT,receipts TEXT NOT NULL DEFAULT '[]',findings INTEGER NOT NULL DEFAULT 0,issue TEXT,
        PRIMARY KEY(run,trace,source,digest));
      CREATE INDEX IF NOT EXISTS expert_trace_due ON expert_trace_jobs(due) WHERE due IS NOT NULL;
      CREATE TABLE IF NOT EXISTS expert_trace_evidence(observation TEXT NOT NULL,source TEXT NOT NULL,digest TEXT NOT NULL,
        facts TEXT NOT NULL,reviewer TEXT NOT NULL,PRIMARY KEY(observation,source,digest));`);
    ensureTraceIdentityIndex(db);
    transaction(db,()=>{
      const runColumns=new Set(db.prepare("SELECT name FROM pragma_table_info('expert_trace_runs')").all().map(row=>row.name));
      for(const column of ["after_candidate","after_case"])
        if(!runColumns.has(column))db.exec("ALTER TABLE expert_trace_runs ADD COLUMN "+column+" TEXT NOT NULL DEFAULT ''");
      const existing=new Set(db.prepare("SELECT name FROM pragma_table_info('expert_trace_jobs')").all().map(row=>row.name));
      for(const column of ["response","role_progress","grounding"])
        if(!existing.has(column))db.exec("ALTER TABLE expert_trace_jobs ADD COLUMN "+column+" TEXT");
    });
    log.traceWorker=this;
  }
  admit(runId:string):void {this.db.prepare("INSERT OR IGNORE INTO expert_trace_runs(run) VALUES(?)").run(runId);}
  admitted(runId:string):boolean {return !!this.db.prepare("SELECT 1 FROM expert_trace_runs WHERE run=?").get(runId);}
  private enqueueLocal(run:string,range:string,...bounds:string[]):void {
    this.db.prepare(`INSERT OR IGNORE INTO expert_trace_jobs(run,trace,candidate,case_id,source,digest,due)
      SELECT run,`+claimedTrace+`,candidate,case_id,'local','',0 FROM results WHERE run=? AND `+range+` AND json_valid(record)
      AND json_type(record,'$.trace.id')='text' AND json_extract(record,'$.trace.id')!=''
      AND json_extract(record,'$.trace.runId')=run AND json_extract(record,'$.trace.caseId')=case_id AND json_extract(record,'$.trace.candidateId')=candidate
      AND json_extract(record,'$.dispatchState') IS NULL`).run(run,...bounds);
  }
  private indexPage(run:string):void {
    transaction(this.db,()=>{
      const cursor=this.db.prepare("SELECT after_candidate,after_case FROM expert_trace_runs WHERE run=? AND indexed=0").get(run);
      if(!cursor)return;
      const afterCandidate=String(cursor.after_candidate),afterCase=String(cursor.after_case);
      // Advance over results, including ones that cannot be reviewed. Only read bodies within this key range.
      const page=this.db.prepare(`SELECT candidate,case_id FROM results WHERE run=? AND (candidate,case_id)>(?,?)
        ORDER BY candidate,case_id LIMIT 128`).all(run,afterCandidate,afterCase);
      const last=page.at(-1);
      if(last){
        const candidate=String(last.candidate),caseId=String(last.case_id);
        this.enqueueLocal(run,"(candidate,case_id)>(?,?) AND (candidate,case_id)<=(?,?)",afterCandidate,afterCase,candidate,caseId);
        this.db.prepare("UPDATE expert_trace_runs SET after_candidate=?,after_case=?,indexed=? WHERE run=?")
          .run(candidate,caseId,page.length<128?1:0,run);
      }else this.db.prepare("UPDATE expert_trace_runs SET indexed=1 WHERE run=?").run(run);
    });
  }
  enqueueOpik(run:string,trace:string,raw:TraceReviewRemoteFacts):boolean {
    const facts=remoteFacts.parse(raw);
    if(facts.localTraceId!==trace)throw Error("The Opik readback belongs to a different saved case trace.");
    if(!this.admitted(run))throw Error("Automatic trace review has not been enabled for this run.");
    if(!this.db.prepare("SELECT 1 FROM runs WHERE id=? AND status NOT IN ('running','queued')").get(run))throw Error("Wait for the saved run to finish.");
    if(this.db.prepare("SELECT 1 FROM expert_trace_runs WHERE run=? AND indexed=0").get(run))this.enqueueLocal(run,claimedTrace+"=?",trace);
    const local=this.db.prepare("SELECT candidate,case_id FROM expert_trace_jobs WHERE run=? AND trace=? AND source='local'").get(run,trace);
    if(typeof local?.candidate!=="string" || typeof local.case_id!=="string")throw Error("The remote evidence has no matching saved case trace.");
    const digest=evidenceDigest(facts);
    const insertion=this.db.prepare(`INSERT OR IGNORE INTO expert_trace_jobs(run,trace,candidate,case_id,source,digest,remote,due) VALUES(?,?,?,?,'opik',?,?,0)`)
      .run(run,trace,local.candidate,local.case_id,digest,JSON.stringify(facts));
    this.kick();return !!insertion.changes;
  }
  retry(run?:string,trace?:string):void {
    this.db.prepare("UPDATE expert_trace_jobs SET due=0,attempt=0 WHERE status IN ('partial','unavailable') AND COALESCE(issue,'')!='insufficient_evidence'"+
      (run?" AND run=?":"")+(trace?" AND trace=?":"")).run(...(run?[run]:[]),...(trace?[trace]:[]));
    this.kick();
  }
  kick():void {
    if(this.stopped)return;
    this.requested=true;
    if(this.timer){clearTimeout(this.timer);this.timer=undefined;}
    if(this.active)return;
    this.active=Promise.resolve().then(()=>this.drain()).catch(()=>{
      // A database error is outside the model attempt. A future wake retries durable work.
      if(!this.stopped)this.schedule(30_000);
    }).finally(()=>{this.active=undefined;if(this.requested && !this.stopped)this.kick();});
  }
  private schedule(delay:number):void {
    if(this.timer)clearTimeout(this.timer);
    this.timer=setTimeout(()=>this.kick(),Math.max(1,delay));this.timer.unref();
  }
  async whenIdle():Promise<void>{while(this.active)await this.active;}
  stop():void {this.stopped=true;this.controller.abort();if(this.timer)clearTimeout(this.timer);}
  private checkpoint():void {
    if(!this.unsaved)return;
    const column=this.unsaved.intermediate?"role_progress":"response";
    this.db.prepare("UPDATE expert_trace_jobs SET "+column+"=? WHERE "+identity)
      .run(JSON.stringify(this.unsaved.outcome),...key(this.unsaved.job));
    this.unsaved=undefined;
  }
  private async drain():Promise<void> {
    let cached:ReturnType<typeof openTraceReviewSource>|undefined;
    while(!this.stopped){
      this.requested=false;this.checkpoint();
      const admission=this.db.prepare(`SELECT a.run FROM expert_trace_runs a JOIN runs r ON r.id=a.run
        WHERE a.indexed=0 AND r.status NOT IN ('queued','running') ORDER BY r.created LIMIT 1`).get()?.run;
      if(typeof admission==="string"){this.indexPage(admission);await new Promise<void>(done=>setImmediate(done));continue;}
      const row=this.db.prepare("SELECT rowid AS queueRow,* FROM expert_trace_jobs WHERE due<=? ORDER BY due,rowid LIMIT 1").get(Date.now());
      if(!row){
        const due=this.db.prepare("SELECT MIN(due) AS due FROM expert_trace_jobs").get()?.due;
        if(typeof due==="number")this.schedule(due-Date.now());
        return;
      }
      if(this.deps.busy?.()){this.schedule(2_000);return;}
      let job:Job,prior:TraceCaseReview["reviewers"],progress:TraceCaseReview|undefined;
      try{
        job=keySchema.parse(row);
        prior=z.array(reviewerReceipt).max(2).parse(jsonText(row.receipts));
        if(row.role_progress!==null)progress=savedReview.parse(jsonText(row.role_progress));
      }catch{
        // Isolate an unreadable receipt without disturbing sibling cases or their human decisions.
        this.db.prepare("UPDATE expert_trace_jobs SET status='unavailable',due=NULL,issue='unreadable_receipt' WHERE rowid=?").run(row.queueRow);
        continue;
      }
      let review:TraceCaseReview|undefined,writing=false;
      try{
        if(cached?.id!==job.run)cached=openTraceReviewSource(this.db,job.run);
        const run=cached.read(job.candidate,job.case_id,job.trace);
        if(!run)throw Error("Case trace cannot be verified.");
        const {manifest}=run,result=run.results[0];
        const remote=job.remote===null?undefined:remoteFacts.parse(jsonText(job.remote));
        if(job.source==="opik" && (!remote || remote.localTraceId!==job.trace || evidenceDigest(remote)!==job.digest))throw Error("Opik evidence cannot be verified.");
        const materialize=(outcome:TraceCaseReview)=>{
          let added=0;
          for(const finding of outcome.findings){
            const expert=outcome.reviewers.find(r=>r.reviewer===finding.reviewer && r.status==="reviewed");
            if(expert && this.log.captureTraceFinding(run,result,finding,expert,job.source,job.digest))added++;
          }
          return added;
        };
        if(typeof row.response==="string"){review=savedReview.parse(jsonText(row.response));}
        else{
          // Persist observations independently so an SME can review the first role while the next is running.
          // A journaled response survives even if materializing the Expert Log entry fails.
          let fingerprint:string|undefined;
          const caseFingerprint=()=>fingerprint ??= hash([job.run,job.candidate,job.case_id,result,run.manifest.prompt]);
          const applyProgress=(outcome:TraceCaseReview)=>{
            writing=true;
            transaction(this.db,()=>{
              const added=materialize(outcome);
              const receipt=outcome.reviewers.find(r=>r.reviewer==="trace-grounding-reviewer" && (r.status==="reviewed" || r.issue==="insufficient_evidence"));
              if(job.source==="local" && receipt?.groundingInputHash){
                const finding=outcome.findings.find(f=>f.reviewer===receipt.reviewer);
                this.db.prepare("UPDATE expert_trace_jobs SET grounding=? WHERE "+identity)
                  .run(JSON.stringify({caseFingerprint:caseFingerprint(),receipt,finding}),...key(job));
              }
              if(added)this.db.prepare("UPDATE expert_trace_jobs SET findings=findings+? WHERE "+identity).run(added,...key(job));
            });
            writing=false;
          };
          if(progress)applyProgress(progress);
          const skip=[...new Set([...prior.filter(r=>r.status==="reviewed" || r.issue==="insufficient_evidence").map(r=>r.reviewer),
            ...(progress?.reviewers.map(r=>r.reviewer) ?? [])])];
          const grounded=progress?.reviewers.some(r=>r.reviewer==="trace-grounding-reviewer" && r.status==="reviewed");
          let localGrounding:TraceReviewProgress["localGrounding"];
          if(job.source==="opik"){
            const local=this.db.prepare("SELECT grounding FROM expert_trace_jobs WHERE run=? AND candidate=? AND case_id=? AND trace=? AND source='local'")
              .get(job.run,job.candidate,job.case_id,job.trace)?.grounding;
            if(typeof local==="string"){
              try {
                const saved=recordedGrounding.parse(jsonText(local));
                if(saved.caseFingerprint===caseFingerprint() && saved.receipt.reviewer==="trace-grounding-reviewer" &&
                   (saved.receipt.status==="reviewed" || saved.receipt.issue==="insufficient_evidence" && !saved.finding) && saved.receipt.groundingInputHash && (!saved.finding || saved.finding.reviewer===saved.receipt.reviewer))
                  localGrounding={traceId:job.trace,receipt:saved.receipt,...(saved.finding && {finding:saved.finding})};
              }catch{/* An old or unreadable local receipt supplies no grounding decision for native evidence. */}
            }
          }
          const live:TraceReviewProgress={
            ...(localGrounding && {localGrounding}),
            ...(grounded && {priorGrounding:progress?.findings.some(f=>f.reviewer==="trace-grounding-reviewer")?"finding":"no-finding"}),
            save:(receipt,finding)=>{
              if(this.stopped)return;
              writing=true;
              const part=savedReview.parse({status:receipt.status,reviewers:[receipt],findings:finding?[finding]:[]});
              if(finding && (receipt.status!=="reviewed" || finding.reviewer!==receipt.reviewer))throw Error("Trace finding has no matching confirmed reviewer.");
              progress=mergeReview(progress,part);
              this.unsaved={job,outcome:progress,intermediate:true};
              this.checkpoint();
              applyProgress(part);
            },
          };
          if(progress && skip.length===2)review=progress;
          else {
            const outcome=savedReview.parse(await this.deps.review(run,result,this.controller.signal,remote,skip,live));
            review=mergeReview(progress,outcome);
          }
          if(this.stopped)return;
          this.unsaved={job,outcome:review};
          this.checkpoint();
        }
        const outcome=review;
        transaction(this.db,()=>{
          const receipts=[...prior.filter(p=>!outcome.reviewers.some(r=>r.reviewer===p.reviewer)),...outcome.reviewers];
          const added=materialize(outcome);
          const status=receipts.some(r=>r.status==="unavailable")?(receipts.some(r=>r.status==="reviewed")?"partial":"unavailable"):outcome.status;
          const unavailable=receipts.filter(r=>r.status==="unavailable");
          const issue=unavailable.some(r=>r.issue==="model_unavailable")?"model_unavailable":
            unavailable.length && unavailable.every(r=>r.issue==="insufficient_evidence")?"insufficient_evidence":undefined;
          // A later transient retry needs the completed grounding verdict and its finding context.
          const retained=status==="partial" && issue!=="insufficient_evidence" ? settledReview(outcome) : undefined;
          this.finish(job,status,added,receipts,issue,retained);
        });
      }catch(error){
        if(this.stopped)return;
        if(review || writing || this.unsaved)throw error; // Retry storage from the saved model response; inference already completed.
        // Never propagate private provider or case details into the queue or operator error.
        const retained=settledReview(progress),confirmed=retained?.reviewers ?? [];
        const receipts=[...prior.filter(p=>!confirmed.some(r=>r.reviewer===p.reviewer)),...confirmed];
        this.finish(job,receipts.some(r=>r.status==="reviewed")?"partial":"unavailable",0,receipts,
          "The trace or its local reviewer could not be read.",retained);
      }
      await new Promise<void>(done=>setImmediate(done));
    }
  }
  private finish(job:Job,status:TraceCaseReview["status"],added:number,receipts:TraceCaseReview["reviewers"],issue?:string,progress?:TraceCaseReview){
    const delay=status==="reviewed" || issue==="insufficient_evidence"?undefined:retryDelays[job.attempt];
    this.db.prepare(`UPDATE expert_trace_jobs SET status=?,attempt=attempt+1,due=?,response=NULL,role_progress=?,receipts=?,findings=findings+?,issue=? WHERE `+identity)
      .run(status,delay===undefined?null:Date.now()+delay,progress ? JSON.stringify(progress) : null,JSON.stringify(receipts),added,issue ?? null,...key(job));
  }
  summary(run?:string,trace?:string):ExpertTraceReviewCoverage {
    const coverage={local:blankCounts(),opik:blankCounts()};
    const rows=this.db.prepare(`SELECT source,status,count(*) AS n,SUM(findings) AS findings,SUM(findings=0) AS empty,SUM(issue='model_unavailable') AS missing_model,SUM(issue='insufficient_evidence') AS missing_evidence
      FROM expert_trace_jobs WHERE 1=1`+(run?" AND run=?":"")+(trace?" AND trace=?":"")+" GROUP BY source,status")
      .all(...(run?[run]:[]),...(trace?[trace]:[]));
    for(const row of rows){
      if(row.source!=="local" && row.source!=="opik")continue;
      const counts=coverage[row.source];
      if(row.status==="reviewed")counts.noFindings+=Number(row.empty);
      if(row.status==="pending" || row.status==="reviewed" || row.status==="partial" || row.status==="unavailable")counts[row.status]+=Number(row.n);
      counts.findings+=Number(row.findings);counts.modelUnavailable+=Number(row.missing_model);counts.insufficientEvidence+=Number(row.missing_evidence);
    }
    return coverage;
  }
}
