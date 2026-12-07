import {randomUUID} from "node:crypto";
import {chmodSync,closeSync,constants,lstatSync,openSync} from "node:fs";
import {isAbsolute,join} from "node:path";
import {isMainThread,parentPort,Worker,workerData,type MessagePort} from "node:worker_threads";
import {z} from "zod";
import {ensureOwnedDirectory} from "./owned-directory.cjs";
import {monitorOperations} from "./application-monitor.cjs";

const activeName="operations.log";
const archiveName="operations.old.log";
const maxPending=256;
const maxBytes=1024*1024;
const source=z.object({
  operation:z.enum(monitorOperations),outcome:z.enum(["success","failed","canceled"]),
  durationMs:z.number().nonnegative(),sequence:z.int().positive(),parent:z.int().positive().nullable(),
  traceId:z.unknown().optional(),spanId:z.unknown().optional(),
});

export interface OperationsLog {
  readonly available:boolean;
  readonly starting:boolean;
  /** Resolves after the worker verifies and opens the journal. */
  readonly ready:Promise<boolean>;
  readonly dropped:number;
  write(event:unknown):boolean;
  close():Promise<void>;
}

const unsafe=()=>Error("Unavailable log folder");

function checkFiles(directory:string):void {
  const owner=process.getuid?.();
  for(const name of [activeName,archiveName]){
    const path=join(directory,name);
    const file=lstatSync(path,{throwIfNoEntry:false});
    if(!file)continue;
    if(!file.isFile() || file.nlink!==1 || (owner!==undefined && file.uid!==owner))throw Error("Unavailable log file");
    if(process.platform!=="win32" && (file.mode&0o077)!==0)chmodSync(path,0o600);
  }
}

// The transport is synchronous inside a dedicated worker. Its built-in size check,
// rename and append finish in sequence; the Electron main thread never waits for disk.
function serve(requestedDirectory:string,port:MessagePort):void {
  const {directory}=ensureOwnedDirectory(requestedDirectory,unsafe);
  checkFiles(directory);
  const flags=constants.O_CREAT|constants.O_APPEND|constants.O_WRONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0);
  closeSync(openSync(join(directory,activeName),flags,0o600));
  const logger:typeof import("electron-log/node")=require("electron-log/node");
  const file=logger.transports.file;
  if(logger.transports.ipc)logger.transports.ipc.level=false;
  logger.transports.remote.level=false;
  logger.transports.console.level=false;
  let failed=false;
  // electron-log also uses this callback internally for filesystem errors.
  logger.transports.console.writeFn=()=>{failed=true;};
  file.resolvePathFn=()=>join(directory,activeName);
  file.maxSize=maxBytes;
  file.format="{text}";
  file.writeOptions={flag:"a",mode:0o600,encoding:"utf8"};
  file.sync=true;
  port.postMessage("ready");
  port.on("message",(line:unknown)=>{
    if(line===null){port.close();return;}
    if(failed)return;
    try {
      ensureOwnedDirectory(directory,unsafe,false);
      checkFiles(directory);
      if(typeof line!=="string" || line.length>512)throw Error("Invalid operation record");
      logger.info(line);
      if(failed)throw Error("Unavailable log transport");
      port.postMessage("written");
    } catch {
      failed=true;
      port.postMessage("failed");
      port.close();
    }
  });
}

if(!isMainThread && workerData?.type==="dash-operations-log" && typeof workerData.directory==="string" && parentPort){
  try {serve(workerData.directory,parentPort);}
  catch {parentPort.postMessage("failed");parentPort.close();}
}

export function startOperationsLog(directory:string):OperationsLog {
  const session=randomUUID();
  let pending=0,dropped=0,closing=false;
  let drainDeadline:NodeJS.Timeout|undefined;
  let status:"starting"|"ready"|"unavailable"="starting";
  let worker:Worker|undefined;
  let initialized=(_success:boolean)=>{};
  const ready=new Promise<boolean>(resolve=>{initialized=resolve;});
  let finished=()=>{};
  const closed=new Promise<void>(resolve=>{finished=resolve;});
  function unavailable(){
    status="unavailable";
    initialized(false);
    dropped+=pending;
    pending=0;
  }
  try {
    if(!isAbsolute(directory))throw Error("Absolute log folder required");
    worker=new Worker(__filename,{workerData:{type:"dash-operations-log",directory}});
    worker.on("message",message=>{
      if(message==="ready" && status==="starting"){
        status="ready";
        drainDeadline?.refresh();
        initialized(true);
        if(!closing)worker?.unref();
      }
      if(message==="written" && pending>0){
        pending--;
        drainDeadline?.refresh();
      }
      if(message==="failed")unavailable();
    });
    worker.once("error",unavailable);
    worker.once("exit",()=>{unavailable();finished();});
    worker.unref();
  } catch {unavailable();finished();}

  return {
    get available(){return status==="ready" && !closing;},
    get starting(){return status==="starting" && !closing;},
    get ready(){
      // An explicit readiness wait also works in a short-lived Node host.
      if(status==="starting")worker?.ref();
      return ready;
    },
    get dropped(){return dropped;},
    write(event){
      if(!worker || status==="unavailable" || closing || pending>=maxPending){dropped++;return false;}
      try {
        const parsed=source.safeParse(event);
        if(!parsed.success){dropped++;return false;}
        const {operation,outcome,durationMs,sequence,parent,traceId,spanId}=parsed.data;
        const hasIds=typeof traceId==="string" && traceId.length===32 && /^[0-9a-f]{32}$/.test(traceId) && !/^0+$/.test(traceId)
          && typeof spanId==="string" && spanId.length===16 && /^[0-9a-f]{16}$/.test(spanId) && !/^0+$/.test(spanId);
        const line=JSON.stringify({timestamp:new Date().toISOString(),session,sequence,parent,operation,outcome,durationMs,
          ...(hasIds && {traceId,spanId})});
        worker.postMessage(line);
        pending++;
        return true;
      } catch {dropped++;return false;}
    },
    close(){
      if(!closing && worker){
        closing=true;
        const active=worker;
        active.ref();
        try {active.postMessage(null);} catch {unavailable();}
        // Allow an active drain to finish. A stalled worker still has a bounded shutdown.
        drainDeadline=setTimeout(()=>{
          unavailable();
          void active.terminate().catch(()=>{});
          // terminate() refs the thread; a stalled filesystem must not hold the host open.
          active.unref();
          finished();
        },1500);
        void closed.then(()=>clearTimeout(drainDeadline));
      }
      return closed;
    },
  };
}
