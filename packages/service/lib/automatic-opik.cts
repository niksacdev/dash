import {randomUUID} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {transaction} from "./domain-profiles.cjs";
import {isRecord} from "./runtime-types.cjs";
import {OpikSyncFailure,type OpikConfiguration,type SyncControl} from "./opik-types.cjs";

export interface AutomaticOpikSettings {
  enabled:boolean;
  configured:boolean;
  apiUrl?:string;
  workspace?:string;
  project?:string;
}

export type AutomaticOpikState="not-enrolled"|"queued"|"syncing"|"retrying"|"synced"|"paused"|"action-required"|"destination-changed";
export interface AutomaticOpikStatus {
  state:AutomaticOpikState;
  attempts:number;
  nextAttemptAt:string|null;
  message:string;
}

interface Publisher {
  readonly config:OpikConfiguration;
  sync(run:string,control:SyncControl):Promise<unknown>;
}
interface Options {now?:()=>number;pollIntervalMs?:number;attemptTimeoutMs?:number}

const messages:Record<AutomaticOpikState,string>={
  "not-enrolled":"This run was not scheduled for automatic delivery.",
  queued:"Waiting to publish the saved evaluation.",
  syncing:"Publishing the saved evaluation to Opik.",
  retrying:"Opik delivery will resume from its saved checkpoints.",
  synced:"Opik confirmed delivery of the saved evaluation.",
  paused:"Automatic delivery was turned off for this run. You can publish it manually.",
  "action-required":"Inspect the Opik sync details before manually resuming delivery.",
  "destination-changed":"This run is pinned to another Opik destination. Restore that destination to resume automatic delivery.",
};

function retryDelay(attempts:number):number {
  return Math.min(3600000,15000 * 2 ** Math.min(8,attempts-1));
}

function persistedState(value:unknown):AutomaticOpikState {
  switch(value) {
    case "queued": case "syncing": case "retrying": case "synced": case "paused": case "action-required":return value;
    default:throw Error("Unknown automatic Opik delivery state.");
  }
}

export class AutomaticOpik {
  private readonly owner=randomUUID();
  private readonly now:()=>number;
  private readonly pollIntervalMs:number;
  private readonly attemptTimeoutMs:number;
  private started=false;
  private interval?:ReturnType<typeof setInterval>;
  private pending?:Promise<void>;
  private current?:{run:string;controller:AbortController};
  constructor(private readonly db:DatabaseSync,private readonly publisher:Publisher,options:Options={}) {
    this.now=options.now ?? Date.now;
    this.pollIntervalMs=options.pollIntervalMs ?? 5000;
    this.attemptTimeoutMs=options.attemptTimeoutMs ?? 120000;
    db.exec(`
      CREATE TABLE IF NOT EXISTS opik_auto_preference(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL CHECK(enabled IN (0,1)));
      INSERT OR IGNORE INTO opik_auto_preference VALUES(1,1);
      CREATE TABLE IF NOT EXISTS opik_auto_jobs(run TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
        destination TEXT NOT NULL,state TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL DEFAULT 0,
        owner TEXT,pid INTEGER,lease_until INTEGER,message TEXT);
      CREATE TABLE IF NOT EXISTS opik_auto_backoff(destination TEXT PRIMARY KEY,failures INTEGER NOT NULL,next_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS opik_auto_due ON opik_auto_jobs(destination,state,next_at);
      CREATE TEMP TABLE IF NOT EXISTS opik_auto_target(id INTEGER PRIMARY KEY CHECK(id=1),destination TEXT);
      CREATE TEMP TRIGGER IF NOT EXISTS opik_enroll_new_run AFTER INSERT ON main.runs
        WHEN NEW.status='queued' AND json_valid(NEW.manifest) AND json_type(NEW.manifest,'$.fixture')='false'
        BEGIN
          INSERT INTO opik_auto_jobs(run,destination,state)
            SELECT NEW.id,target.destination,'queued' FROM opik_auto_target AS target,opik_auto_preference AS pref
            WHERE pref.enabled=1 AND target.destination IS NOT NULL;
        END;
    `);
    // Connection-local target identifies the launcher; a second profile cannot retarget its runs.
    db.prepare("INSERT OR REPLACE INTO temp.opik_auto_target VALUES(1,?)").run(this.target);
  }
  private get target() {return this.publisher.config.configured ? this.publisher.config.key : null;}
  settings():AutomaticOpikSettings {
    const enabled=this.db.prepare("SELECT enabled FROM opik_auto_preference WHERE id=1").get()?.enabled===1;
    const config=this.publisher.config;
    return config.configured ? {enabled,configured:true,apiUrl:config.apiUrl,workspace:config.workspace,project:config.project} :
      {enabled,configured:false};
  }
  setEnabled(enabled:boolean):AutomaticOpikSettings {
    if(typeof enabled!=="boolean")throw Error("Choose whether to publish new runs automatically.");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("UPDATE opik_auto_preference SET enabled=? WHERE id=1").run(Number(enabled));
      if(!enabled)this.db.exec(`UPDATE opik_auto_jobs SET state='paused',next_at=0,owner=NULL,pid=NULL,lease_until=NULL,message=NULL
        WHERE state IN ('queued','retrying','syncing')`);
      this.db.exec("COMMIT");
    } catch(e) {this.db.exec("ROLLBACK");throw e;}
    if(!enabled)this.current?.controller.abort();
    return this.settings();
  }
  status(runId:string):AutomaticOpikStatus {
    const row=this.db.prepare(`SELECT j.state,j.attempts,j.next_at,j.message,j.destination,b.next_at AS destination_next
      FROM opik_auto_jobs j LEFT JOIN opik_auto_backoff b ON b.destination=j.destination WHERE j.run=?`).get(runId);
    if(!row)return {state:"not-enrolled",attempts:0,nextAttemptAt:null,message:messages["not-enrolled"]};
    let state=persistedState(row.state);
    if(row.destination!==this.target && (state==="queued" || state==="retrying" || state==="syncing"))state="destination-changed";
    const cooldown=Number(row.destination_next ?? 0);
    if((state==="queued" || state==="retrying") && cooldown>this.now())return {state,attempts:Number(row.attempts),
      nextAttemptAt:new Date(Math.max(cooldown,Number(row.next_at))).toISOString(),
      message:typeof row.message==="string" ? row.message : "Automatic delivery is waiting before checking the Opik destination again."};
    const message=state!=="destination-changed" && typeof row.message==="string" ? row.message : messages[state];
    return {state,attempts:Number(row.attempts),nextAttemptAt:state==="retrying" ? new Date(Number(row.next_at)).toISOString() : null,message};
  }
  start():void {
    if(this.started)return;
    this.started=true;
    if(this.target)this.recover();
    const tick=()=>{void this.wake().catch(()=>{/* Leave the durable attempt for the next poll or startup. */});};
    if(this.pollIntervalMs>0)this.interval=setInterval(tick,this.pollIntervalMs).unref();
    tick();
  }
  async stop():Promise<void> {
    this.started=false;
    clearInterval(this.interval);
    this.current?.controller.abort();
    await this.pending;
  }
  async wake():Promise<void> {
    if(!this.started || !this.target)return;
    // A second process sharing the workspace can opt out while this one awaits an HTTP reply.
    if(this.current && !this.owns(this.current.run))this.current.controller.abort();
    if(!this.pending)this.pending=this.drain().finally(()=>{this.pending=undefined;});
    return this.pending;
  }
  private recover() {
    const rows=this.db.prepare("SELECT run,owner,pid,lease_until FROM opik_auto_jobs WHERE destination=? AND state='syncing'").all(this.target);
    for(const row of rows){
      let abandoned=Number(row.lease_until)<=this.now();
      if(!abandoned && typeof row.pid==="number" && row.pid>0) {
        try {process.kill(row.pid,0);} catch(e) {abandoned=isRecord(e) && e.code==="ESRCH";}
      }
      if(abandoned)this.db.prepare(`UPDATE opik_auto_jobs SET state='queued',owner=NULL,pid=NULL,lease_until=NULL,next_at=0,message=NULL
        WHERE run=? AND owner IS ? AND state='syncing' AND lease_until IS ?`).run(row.run,row.owner,row.lease_until);
    }
  }
  private owns(run:string):boolean {
    return !!this.db.prepare("SELECT 1 FROM opik_auto_jobs WHERE run=? AND destination=? AND state='syncing' AND owner=?").get(run,this.target,this.owner);
  }
  private async drain() {
    // Bound each sweep so a large backlog yields to the desktop between batches.
    for(let count=0;count<8 && this.started;count++){
      const now=this.now();
      const row=this.db.prepare(`UPDATE opik_auto_jobs SET state='syncing',attempts=attempts+1,owner=?,pid=?,lease_until=?,message=NULL
        WHERE run=(SELECT j.run FROM opik_auto_jobs j JOIN runs r ON r.id=j.run
          WHERE j.destination=? AND (SELECT enabled FROM opik_auto_preference WHERE id=1)=1
          AND NOT EXISTS(SELECT 1 FROM opik_auto_backoff b WHERE b.destination=j.destination AND b.next_at>?)
          AND NOT EXISTS(SELECT 1 FROM opik_auto_jobs active WHERE active.destination=j.destination AND active.state='syncing' AND active.lease_until>?)
          AND r.status IN ('completed','interrupted','failed','canceled')
          AND ((j.state IN ('queued','retrying') AND j.next_at<=?) OR (j.state='syncing' AND j.lease_until<=?))
          ORDER BY j.next_at,r.created,j.run LIMIT 1)
        RETURNING run,attempts`).get(this.owner,process.pid,now+this.attemptTimeoutMs+35000,this.target,now,now,now,now);
      if(!row || typeof row.run!=="string")return;
      const run=row.run,attempts=Number(row.attempts);
      if(!this.db.prepare("SELECT 1 FROM results WHERE run=? LIMIT 1").get(run)){
        this.finish(run,"action-required",0,"No candidate case was recorded before this run ended.");
        continue;
      }
      const controller=new AbortController();
      this.current={run,controller};
      const deadline=AbortSignal.timeout(this.attemptTimeoutMs);
      const signal=AbortSignal.any([controller.signal,deadline]);
      const control:SyncControl={signal,check:()=>{
        if(!this.owns(run))throw new OpikSyncFailure("The automatic delivery was stopped.","run");
      }};
      try {
        await this.publisher.sync(run,control);
        this.finish(run,"synced",0,null,"available");
      } catch(e) {
        if(controller.signal.aborted){this.finish(run,"queued",0,null);return;}
        const failure=e instanceof OpikSyncFailure ? e : undefined;
        const retry=deadline.aborted || failure?.retryable===true;
        const delay=retryDelay(attempts);
        this.finish(run,retry ? "retrying" : "action-required",retry ? this.now()+delay : 0,
          deadline.aborted ? "The delivery request timed out. DASH will resume the saved checkpoints." :
          failure?.message ?? "DASH could not read or publish this saved evaluation. Inspect its Opik sync details.",
          failure?.retryScope==="destination" ? "unavailable" : undefined);
      } finally {this.current=undefined;}
    }
  }
  private finish(run:string,state:AutomaticOpikState,next:number,message:string|null,availability?:"available"|"unavailable") {
    // Publish the destination cooldown before releasing the job lease to another process.
    transaction(this.db,()=>{
      const updated=this.db.prepare(`UPDATE opik_auto_jobs SET state=?,next_at=?,message=?,owner=NULL,pid=NULL,lease_until=NULL
        WHERE run=? AND owner=? AND state='syncing'`).run(state,next,message,run,this.owner);
      if(!updated.changes || !availability)return;
      if(availability==="available"){
        this.db.prepare("DELETE FROM opik_auto_backoff WHERE destination=?").run(this.target);
        return;
      }
      const prior=this.db.prepare("SELECT failures FROM opik_auto_backoff WHERE destination=?").get(this.target);
      const failures=Number(prior?.failures ?? 0)+1;
      this.db.prepare(`INSERT INTO opik_auto_backoff VALUES(?,?,?) ON CONFLICT(destination)
        DO UPDATE SET failures=excluded.failures,next_at=excluded.next_at`).run(this.target,failures,this.now()+retryDelay(failures));
    });
  }
}
