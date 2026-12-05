import type {DatabaseSync} from "node:sqlite";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import {syncReceipt,statusCode} from "./opik-types.cjs";
import {TraceIdentityError,type PublishedCase} from "./opik-review-read.cjs";
import type {OpikExperiments} from "./opik-experiments.cjs";
import type {TraceReviewRemoteFacts} from "./trace-reviewers.cjs";

type Sink=(run:string,trace:string,facts:TraceReviewRemoteFacts)=>unknown;
type ReadService=Pick<OpikExperiments,"config"|"readReviewCase">;

// Expand only this profile's admitted, successfully published runs. The exporter
// already journaled the native IDs, including which spans belonged to each case.
export class OpikTraceReview {
  private timer?:NodeJS.Timeout;
  private active?:Promise<void>;
  private closed=false;
  private readonly controller=new AbortController();
  constructor(private db:DatabaseSync,private service:ReadService,private enqueue:Sink,private enabled:()=>boolean){
    db.exec(`CREATE TABLE IF NOT EXISTS expert_opik_runs(destination TEXT,run TEXT,indexed INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(destination,run));
      CREATE TABLE IF NOT EXISTS expert_opik_cases(destination TEXT,run TEXT,candidate TEXT,case_id TEXT,trace TEXT,
        state TEXT NOT NULL DEFAULT 'queued',due INTEGER NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0,owner TEXT,
        PRIMARY KEY(destination,run,candidate,case_id));
      CREATE INDEX IF NOT EXISTS expert_opik_pending ON expert_opik_cases(destination,state,due);
      CREATE TEMP TRIGGER IF NOT EXISTS expert_opik_after_sync AFTER UPDATE OF state ON opik_export_jobs
      WHEN NEW.state='synced' AND EXISTS(SELECT 1 FROM expert_trace_runs WHERE run=NEW.run)
      BEGIN INSERT OR IGNORE INTO expert_opik_runs(destination,run) VALUES(NEW.destination,NEW.run); END;
      CREATE TEMP TRIGGER IF NOT EXISTS expert_opik_after_admit AFTER INSERT ON expert_trace_runs
      BEGIN INSERT OR IGNORE INTO expert_opik_runs(destination,run) SELECT destination,run FROM opik_export_jobs WHERE run=NEW.run AND state='synced'; END;
      INSERT OR IGNORE INTO expert_opik_runs(destination,run) SELECT j.destination,j.run FROM expert_trace_runs a JOIN opik_export_jobs j ON j.run=a.run WHERE j.state='synced';`);
  }
  wake(){this.schedule(0);}
  stop(){
    this.closed=true;clearTimeout(this.timer);this.controller.abort();
    return this.active ?? Promise.resolve();
  }
  retry(run:string,refreshCompleted=false){
    const config=this.service.config;
    if(!config.configured || !this.enabled())return;
    this.db.prepare("UPDATE expert_opik_runs SET indexed=0 WHERE destination=? AND run=?").run(config.key,run);
    this.db.prepare(`UPDATE expert_opik_cases SET state='queued',due=0,attempts=0 WHERE destination=? AND run=?
      AND trace IS NOT NULL AND (state IN ('retry','unavailable') OR (?=1 AND state='done'))`)
      .run(config.key,run,Number(refreshCompleted));
    this.wake();
  }
  status(run:string){
    const cfg=this.service.config;
    if(!cfg.configured)return {ready:0,pending:0,unavailable:0};
    const row=this.db.prepare(`SELECT COUNT(CASE WHEN state='done' THEN 1 END) AS ready,
      COUNT(CASE WHEN state IN ('queued','retry','reading') THEN 1 END) AS pending,
      COUNT(CASE WHEN state='unavailable' THEN 1 END) AS unavailable FROM expert_opik_cases WHERE destination=? AND run=?`).get(cfg.key,run);
    return {ready:Number(row?.ready ?? 0),pending:Number(row?.pending ?? 0),unavailable:Number(row?.unavailable ?? 0)};
  }
  private schedule(delay:number){
    if(this.closed || this.active)return;
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>{
      this.active=this.step().catch(()=>false).then(worked=>{
        this.active=undefined;this.schedule(worked?6500:15000);
      });
    },delay);this.timer.unref();
  }
  private async step(){
    const cfg=this.service.config;
    if(!cfg.configured || !this.enabled())return false;
    const pending=this.db.prepare("SELECT run FROM expert_opik_runs WHERE destination=? AND indexed=0 LIMIT 1").get(cfg.key);
    if(typeof pending?.run==="string"){
      const run=pending.run;
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.prepare(`INSERT INTO expert_opik_cases(destination,run,candidate,case_id,trace)
          SELECT ?,run,candidate,case_id,json_extract(record,'$.trace.id') FROM results
          WHERE run=? AND CASE WHEN json_valid(record) THEN json_type(record,'$.trace.id')='text'
            AND (json_type(record,'$.output')='text' OR
              (json_extract(record,'$.agent.status')='failed' AND length(json_extract(record,'$.agent.remoteRunId'))>0
               AND length(json_extract(record,'$.agent.servedRevision'))>0 AND json_array_length(record,'$.agent.turns')>0))
            AND json_extract(record,'$.dispatchState') IS NULL ELSE 0 END
          ON CONFLICT(destination,run,candidate,case_id) DO UPDATE SET trace=excluded.trace,state='queued',attempts=0,due=0
          WHERE expert_opik_cases.trace IS NULL`).run(cfg.key,run);
        // A damaged row remains visible as unavailable without blocking its healthy siblings.
        this.db.prepare(`INSERT OR IGNORE INTO expert_opik_cases(destination,run,candidate,case_id,state)
          SELECT ?,run,candidate,case_id,'unavailable' FROM results WHERE run=? AND NOT json_valid(record)`).run(cfg.key,run);
        this.db.prepare("UPDATE expert_opik_runs SET indexed=1 WHERE destination=? AND run=?").run(cfg.key,run);
        this.db.exec("COMMIT");
      }catch(e){this.db.exec("ROLLBACK");throw e;}
    }
    const now=Date.now();
    const token=randomUUID();
    const job=this.db.prepare(`UPDATE expert_opik_cases SET owner=?,state='reading',due=?,attempts=attempts+1 WHERE rowid=(
      SELECT rowid FROM expert_opik_cases WHERE destination=? AND state IN ('queued','retry','reading') AND due<=? ORDER BY due,rowid LIMIT 1)
      RETURNING run,candidate,case_id,trace,attempts`).get(token,now+60000,cfg.key,now);
    if(!job)return Boolean(pending);
    const set=(state:string,due:number)=>this.db.prepare("UPDATE expert_opik_cases SET owner=NULL,state=?,due=? WHERE destination=? AND owner=?").run(state,due,cfg.key,token);
    try{
      const run=String(job.run),candidate=String(job.candidate),caseId=String(job.case_id),localTraceId=String(job.trace);
      const receipt=this.db.prepare("SELECT receipt FROM opik_export_jobs WHERE destination=? AND run=? AND state='synced'").get(cfg.key,run);
      const synced=syncReceipt.parse(JSON.parse(String(receipt?.receipt)));
      const lookup=this.db.prepare("SELECT id FROM opik_export_ids WHERE destination=? AND key=?");
      const experiment=lookup.get(cfg.key,"experiment/"+run+"/"+candidate)?.id;
      if(synced.runId!==run || !synced.experiments.some(e=>e.id===experiment))throw new TraceIdentityError("Unmatched experiment.");
      const prefix="experiment/"+experiment+"/case/"+caseId;
      const traceId=lookup.get(cfg.key,prefix+"/trace")?.id,rootSpan=lookup.get(cfg.key,prefix+"/span")?.id;
      if(typeof traceId!=="string" || typeof rootSpan!=="string")throw new TraceIdentityError("Unmatched case.");
      const spans=new Map<string,string>();
      for(const r of this.db.prepare("SELECT id,key FROM opik_export_ids WHERE destination=? AND key>=? AND key<?").all(cfg.key,prefix+"/",prefix+"0")){
        const suffix=String(r.key).slice(prefix.length+1);
        if(suffix==="span" || /^agent-(?:tool|turn)\/\d+$/.test(suffix))spans.set(String(r.id),suffix);
      }
      const row:PublishedCase={run,candidate,caseId,localTraceId,traceId,rootSpan,project:cfg.project,projectId:synced.projectId,spans};
      const facts=await this.service.readReviewCase(row,AbortSignal.any([this.controller.signal,AbortSignal.timeout(35000)]));
      if(this.closed || !this.enabled()){set("queued",0);return false;}
      // enqueue is idempotent by native evidence digest and owns its transaction.
      // If the process stops before acknowledgement, retrying reuses that evidence.
      if(this.db.prepare("SELECT 1 FROM expert_opik_cases WHERE owner=?").get(token)){
        this.enqueue(run,localTraceId,facts);
        set("done",0);
      }
    }catch(error){
      const code=statusCode(error);
      // A fresh native trace can briefly return 404 or lack spans. Repeated unresolved reads
      // need operator attention; a later explicit retry resets the window.
      const permanentHttp=code!==undefined && code>=400 && code<500 && ![404,408,409,425,429].includes(code);
      const blocked=error instanceof TraceIdentityError || error instanceof z.ZodError || error instanceof SyntaxError ||
        permanentHttp || Number(job.attempts)>=8;
      set(this.closed?"queued":blocked?"unavailable":"retry",this.closed?0:Date.now()+Math.min(3600000,15000*2**Math.min(8,Number(job.attempts)-1)));
    }
    return true;
  }
}
