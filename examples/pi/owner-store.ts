import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Projection } from "./owner-projection.ts";

import {boundedReasoning,maxReasoningTurns,type OwnerReasoning} from "./owner-reasoning.ts";

const reasoningTtlMs=24*60*60*1000;
export type Status="running"|"completed"|"failed"|"cancelled"|"interrupted";
type Wire=Record<string,unknown>;
export class RequestFailure extends Error {
  readonly status:number;
  constructor(status:number,message:string){super(message);this.status=status;}
}

export class RunStore {
  private readonly lock:DatabaseSync;
  private readonly db:DatabaseSync;
  private cleanup?:NodeJS.Timeout;
  private readonly now:()=>number;
  constructor(file:string,now=Date.now){
    this.now=now;
    this.lock=new DatabaseSync(file===":memory:"?file:file+".lock");
    try{
      // A second owner must not mark the first owner's in-flight cases interrupted.
      this.lock.exec("BEGIN EXCLUSIVE");
      this.db=new DatabaseSync(file);
    }catch(error){this.lock.close();throw error;}
    try{
      this.db.exec(`PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, digest TEXT NOT NULL, session TEXT UNIQUE NOT NULL,
          request_key TEXT UNIQUE NOT NULL, input_hash TEXT NOT NULL, status TEXT NOT NULL, answer TEXT,
          next_seq INTEGER NOT NULL DEFAULT 0, truncated INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS events(run TEXT,seq INTEGER,body TEXT NOT NULL,evidence TEXT,PRIMARY KEY(run,seq));`);
      for(const row of this.db.prepare("SELECT id FROM runs WHERE status='running'").all()){
        if(typeof row.id==="string")this.finish(row.id,"interrupted");
      }
    }catch(error){this.close();throw error;}
    try{
      this.db.exec(`CREATE TABLE IF NOT EXISTS reasonings(run TEXT NOT NULL,turn INTEGER NOT NULL,body TEXT NOT NULL,truncated INTEGER NOT NULL,
        expires INTEGER NOT NULL,PRIMARY KEY(run,turn));
        CREATE INDEX IF NOT EXISTS reasonings_expiry ON reasonings(expires);`);
      const prune=this.db.prepare("DELETE FROM reasonings WHERE expires<=?");
      prune.run(this.now());
      this.cleanup=setInterval(()=>{try{prune.run(this.now());}catch{/* Expired rows are also excluded at read time. */}},60*60*1000).unref();
    }catch{/* The optional cache must never block admission, recovery or public results. */}
  }
  close(){clearInterval(this.cleanup);try{this.db.close();}finally{this.lock.close();}}
  private transaction<T>(action:()=>T):T{
    this.db.exec("BEGIN IMMEDIATE");
    try{const result=action();this.db.exec("COMMIT");return result;}
    catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  admit(digest:string,session:string,key:string,input:string,canStart:boolean){
    const inputHash=createHash("sha256").update(input).digest("hex");
    return this.transaction(()=>{
      const old=this.db.prepare("SELECT id,digest,session,input_hash FROM runs WHERE request_key=?").get(key);
      if(old){
        if(old.digest!==digest || old.session!==session || old.input_hash!==inputHash || typeof old.id!=="string")
          throw new RequestFailure(409,"The admission key belongs to a different case.");
        return {id:old.id,fresh:false};
      }
      if(this.db.prepare("SELECT 1 FROM runs WHERE session=?").get(session))
        throw new RequestFailure(409,"Use a new session for each case.");
      if(!canStart)throw new RequestFailure(429,"All four Pi evaluation lanes are occupied. Wait for a run to finish. If an interrupted request still holds a lane, restart this owner.");
      // Do not evict admission keys and then accidentally re-run an old inference.
      if(Number(this.db.prepare("SELECT count(*) AS n FROM runs").get()?.n)>=2048)
        throw new RequestFailure(507,"The sample owner is full. Archive its run database before starting a new workspace.");
      const id=randomUUID();
      this.db.prepare("INSERT INTO runs(id,digest,session,request_key,input_hash,status) VALUES(?,?,?,?,?,'running')").run(id,digest,session,key,inputHash);
      this.append(id,0,{event:"run.started",timestamp:Date.now()/1000});
      return {id,fresh:true};
    });
  }
  private append(id:string,seq:number,event:Wire,evidence?:Wire){
    this.db.prepare("INSERT INTO events(run,seq,body,evidence) VALUES(?,?,?,?)").run(id,seq,JSON.stringify(event),evidence?JSON.stringify(evidence):null);
    this.db.prepare("UPDATE runs SET next_seq=? WHERE id=?").run(seq+1,id);
  }
  observe(id:string,projection:Projection|undefined){
    this.transaction(()=>{
      const row=this.db.prepare("SELECT next_seq,truncated FROM runs WHERE id=? AND status='running'").get(id);
      if(!row || row.truncated)return;
      const seq=Number(row.next_seq);
      if(seq>256 || !projection){
        this.db.prepare("UPDATE runs SET truncated=1 WHERE id=?").run(id);
        this.append(id,seq,{event:"replay.truncated"});
      }else this.append(id,seq,projection.event,projection.evidence);
    });
  }
  finish(id:string,status:Exclude<Status,"running">,answer?:Wire){
    this.transaction(()=>{
      const row=this.db.prepare("SELECT next_seq FROM runs WHERE id=? AND status='running'").get(id);
      if(!row)return;
      this.db.prepare("UPDATE runs SET status=?,answer=? WHERE id=?").run(status,answer?JSON.stringify(answer):null,id);
      this.append(id,Number(row.next_seq),{event:"run."+status,timestamp:Date.now()/1000});
    });
  }
  snapshot(digest:string,id:string):Wire & {run_id:string;session_id:string;status:string} {
    const row=this.db.prepare("SELECT id,session,status,answer FROM runs WHERE id=? AND digest=?").get(id,digest);
    if(!row || typeof row.session!=="string" || typeof row.status!=="string")throw new RequestFailure(404,"No such run for this release.");
    const answer:Wire=typeof row.answer==="string"?JSON.parse(row.answer):{};
    return {...answer,provider:"pi",run_id:id,session_id:row.session,status:row.status};
  }
  recordReasoning(id:string,turn:number,parts:readonly string[],ownerKey:string){
    const row=boundedReasoning(turn,parts,ownerKey);
    if(!row)return;
    // Each saved observation requires the public SDK end event for the same still-active run.
    this.db.prepare(`INSERT OR IGNORE INTO reasonings(run,turn,body,truncated,expires)
      SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM runs WHERE id=? AND status='running') AND
      EXISTS(SELECT 1 FROM events WHERE run=? AND json_extract(body,'$.event')='model.completed' AND json_extract(body,'$.turn')=?) AND
      (SELECT count(*) FROM reasonings WHERE run=?)<?`).run(id,turn,row.text,Number(row.truncated),this.now()+reasoningTtlMs,id,id,turn,id,maxReasoningTurns);
  }
  reasoning(digest:string,id:string,ownerKey:string){
    // Use the manifest identity even for a retired release. Public status never selects cache rows.
    const run=this.db.prepare("SELECT session FROM runs WHERE digest=? AND id=?").get(digest,id);
    if(typeof run?.session!=="string")throw new RequestFailure(404,"No such run for this release.");
    const turns:OwnerReasoning[]=[];
    const rows=this.db.prepare(`SELECT turn,body,truncated FROM reasonings WHERE run=? AND expires>?
      AND typeof(body)='text' AND length(CAST(body AS BLOB))<=32768 ORDER BY turn LIMIT ?`).iterate(id,this.now(),maxReasoningTurns);
    for(const row of rows){
      if(typeof row.turn!=="number" || typeof row.body!=="string" || (row.truncated!==0 && row.truncated!==1))continue;
      const checked=boundedReasoning(row.turn,[row.body],ownerKey);
      if(checked && !checked.truncated)turns.push({...checked,truncated:row.truncated===1});
    }
    return {schema:1,provider:"pi",run_id:id,session_id:run.session,revision:digest,turns};
  }
  events(id:string,cursor:number){
    return this.db.prepare("SELECT seq,body FROM events WHERE run=? AND seq>? ORDER BY seq LIMIT 32").all(id,cursor)
      .map(row=>({seq:Number(row.seq),event:JSON.parse(String(row.body)) as Wire}));
  }
  evidence(digest:string,id:string,includeRecord=false){
    const run=this.snapshot(digest,id);
    const envelope={schema:1,digest,runId:id,sessionId:run.session_id};
    if(run.status!=="completed" || this.db.prepare("SELECT truncated FROM runs WHERE id=?").get(id)?.truncated)return {...envelope,actions:[]};
    const rows=this.db.prepare("SELECT body,evidence FROM events WHERE run=? ORDER BY seq").all(id);
    const calls=new Map<string,{event:Wire;evidence?:Wire}[]>();
    for(const row of rows){
      const event:Wire=JSON.parse(String(row.body));
      if(event.tool!=="lookup_packet" || typeof event.tool_call_id!=="string")continue;
      const list=calls.get(event.tool_call_id) ?? [];
      list.push({event,...(typeof row.evidence==="string" && {evidence:JSON.parse(row.evidence) as Wire})});
      calls.set(event.tool_call_id,list);
    }
    const actions=[...calls].flatMap(([callId,list])=>{
      if(list.length!==2 || list[0].event.event!=="tool.started" || list[1].event.event!=="tool.completed" ||
         list[1].event.error!==false || !list[1].evidence)return [];
      const {record,...legacy}=list[1].evidence;
      return [{tool:"lookup_packet",callId,evidence:includeRecord && record ? {...legacy,record} : legacy}];
    }).slice(0,32);
    return {...envelope,actions};
  }
}
