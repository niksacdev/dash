import {AsyncLocalStorage} from "node:async_hooks";
import {isIP} from "node:net";
import type {CaseQueueObservation,ExportStatus,MonitorEvent,MonitorOperation,MonitorOutcome,MonitorRow,MonitorSnapshot} from "./application-monitor-types.cjs";
export type {MonitorOperation,MonitorOutcome,MonitorRow,MonitorSnapshot} from "./application-monitor-types.cjs";

export const monitorOperations = [
  "workspace.open","catalog.refresh","prompt.prepare","run.admit","run.execute","model.infer",
  "agent.infer","grader.evaluate","case.checkpoint","opik.sync","expert.review",
] as const satisfies readonly MonitorOperation[];

type Span = import("effect", {with:{"resolution-mode":"import"}}).Tracer.Span;
export interface MonitorSink {
  readonly available:boolean;
  readonly starting?:boolean;
  readonly dropped:number;
  write(event:MonitorEvent):boolean;
  close():Promise<void>;
}
type Classify<T> = (value:T)=>MonitorOutcome;
interface Call {
  sequence:number;
  parent:number|null;
  started:number;
  row:MonitorRow;
  open:boolean;
  span?:Span;
}

function collector(value:string):string|undefined {
  try {
    const url=new URL(value);
    const host=url.hostname;
    const loopback=host==="localhost" || host==="[::1]" || (isIP(host)===4 && host.startsWith("127."));
    if(url.username || url.password || url.search || url.hash || (url.protocol!=="https:" && !(loopback && url.protocol==="http:")))return;
    return url.href;
  } catch {return;}
}

async function exportService(endpoint:string,status:(healthy:boolean)=>void,drop:(count:number)=>void) {
  const [{ConfigProvider,Effect,Exit,Layer,Logger,ManagedRuntime,Metric},{FetchHttpClient},{Otlp}]=await Promise.all([
    import("effect"),import("effect/http"),import("effect/observability"),
  ]);
  // Only this runtime can observe our metric registry and the explicit, empty OTEL configuration.
  const registry:import("effect", {with:{"resolution-mode":"import"}}).Metric.MetricRegistry=new Map();
  const send:typeof fetch=async(input,init)=>{
    try {
      const deadline=AbortSignal.timeout(1500);
      const signal=init?.signal ? AbortSignal.any([deadline,init.signal]) : deadline;
      const response=await fetch(input,{...init,signal,redirect:"error",credentials:"omit"});
      status(response.ok);
      return response;
    } catch(error) {status(false);throw error;}
  };
  const dependencies=Layer.mergeAll(
    ConfigProvider.layer(ConfigProvider.fromUnknown({})),
    Layer.succeed(Metric.MetricRegistry,registry),
    Layer.succeed(FetchHttpClient.Fetch,send),
    Logger.layer([]), // The exporter's own transport errors may contain a URL or an Error cause.
    FetchHttpClient.layer,
  );
  const layer=Otlp.layerJson({
    baseUrl:endpoint,resource:{serviceName:"dash-desktop"},loggerMergeWithExisting:false,
    maxQueueSize:256,maxBatchSize:32,concurrency:1,onDrop:drop,shutdownTimeout:"750 millis",
  }).pipe(Layer.provide(dependencies));
  const runtime=ManagedRuntime.make(layer);
  try {await runtime.context();} catch(error) {await runtime.dispose();throw error;}
  const failedExit=Exit.fail("DASH operation failed"); // A constant error gives OTLP an ERROR status without provider content or paths.
  const count=Metric.counter("dash.operation.count");
  const duration=Metric.histogram("dash.operation.duration_ms",{boundaries:[1,5,10,50,100,500,1000,5000,30000,120000]});
  // Seal each span at the actual call duration. Emit the payload outside the operation's stack.
  const pending:Array<()=>void>=[];
  let scheduled:NodeJS.Immediate|undefined;
  function drain(limit:number) {
    for(const emit of pending.splice(0,limit)){
      try {emit();} catch {drop(1);}
    }
  }
  function schedule() {
    if(scheduled || !pending.length)return;
    scheduled=setImmediate(()=>{
      scheduled=undefined;
      drain(32);
      schedule();
    });
    scheduled.unref();
  }
  return {
    begin:(op:MonitorOperation,parent?:Span)=>runtime.runSync(Effect.makeSpan(op,{parent})),
    finish(span:Span,op:MonitorOperation,outcome:MonitorOutcome,ms:number) {
      if(pending.length>=256){drop(1);return;}
      pending.push(()=>{
        const attributes={"dash.operation":op,"dash.outcome":outcome};
        runtime.runSync(Effect.gen(function*(){
          yield* Metric.update(Metric.withAttributes(count,attributes),1);
          yield* Metric.update(Metric.withAttributes(duration,attributes),ms);
          yield* Effect.logInfo("DASH operation finished").pipe(Effect.annotateLogs(attributes));
        }).pipe(Effect.withParentSpan(span),Effect.provideService(Metric.MetricRegistry,registry)));
        span.attribute("dash.outcome",outcome);
        span.end(span.status.startTime+BigInt(Math.round(ms*1e6)),outcome==="failed" ? failedExit : Exit.void);
      });
      schedule();
    },
    async stop() {
      if(scheduled)clearImmediate(scheduled);
      drain(pending.length);
      await runtime.dispose();
    },
  };
}

function rejected(error:unknown,signal?:AbortSignal):MonitorOutcome {
  try {
    if(signal?.aborted || (error instanceof Error && error.name==="AbortError"))return "canceled";
  } catch { /* A provider may throw an arbitrary object, even one with throwing getters. */ }
  return "failed";
}

function resolved<T>(value:T,classify?:Classify<T>):MonitorOutcome {
  if(classify){
    try {
      const result=classify(value);
      if(result==="failed" || result==="canceled")return result;
    } catch { /* A diagnostic classifier cannot change the application result. */ }
  }
  return "success";
}

export class ApplicationMonitor {
  private readonly since=new Date().toISOString();
  private readonly rows=new Map<MonitorOperation,MonitorRow>(monitorOperations.map(operation=>[
    operation,{operation,active:0,completed:0,failed:0,canceled:0,totalMs:0,maxMs:0,lastMs:null},
  ]));
  private readonly recent:MonitorEvent[]=[];
  private readonly caseQueue=new Map<number,CaseQueueObservation>();

  recordCaseQueueWait(limit:number,waitMs:number):void {
    if(!Number.isInteger(limit) || limit<1 || limit>4 || !Number.isSafeInteger(waitMs) || waitMs<0)return;
    const row=this.caseQueue.get(limit) ?? {limit,samples:0,totalWaitMs:0,maxWaitMs:0};
    row.samples++;
    row.totalWaitMs+=waitMs;
    row.maxWaitMs=Math.max(row.maxWaitMs,waitMs);
    this.caseQueue.set(limit,row);
  }
  private readonly context=new AsyncLocalStorage<Call>();
  private sequence=0;
  private dropped=0;
  private exportStatus:ExportStatus="local";
  private service?:Awaited<ReturnType<typeof exportService>>;
  private sink?:MonitorSink;
  private sinkFailed=false;
  private rejectedWrites=0;
  private starting?:Promise<void>;
  private stopping?:Promise<void>;

  start(options?:{endpoint?:string;sink?:MonitorSink}):Promise<void> {
    if(this.stopping)return this.stopping;
    this.sink??=options?.sink;
    if(this.starting)return this.starting;
    const raw=options?.endpoint ?? process.env.DASH_OTLP_ENDPOINT;
    if(!raw)return Promise.resolve();
    const endpoint=collector(raw);
    if(!endpoint){this.exportStatus="invalid";return Promise.resolve();}
    this.exportStatus="starting";
    this.starting=exportService(endpoint,healthy=>{
      if(!this.stopping)this.exportStatus=healthy?"enabled":"unavailable";
    },count=>{this.dropped+=count;}).then(service=>{
      this.service=service;
      if(this.exportStatus==="starting")this.exportStatus="enabled";
    }).catch(()=>{if(!this.stopping)this.exportStatus="unavailable";});
    return this.starting;
  }

  stop():Promise<void> {
    if(this.stopping)return this.stopping;
    this.exportStatus="stopped";
    const closeExport=Promise.resolve(this.starting).then(async()=>{
      const service=this.service;
      this.service=undefined;
      await service?.stop();
    }).catch(()=>{});
    const closed=Promise.allSettled([closeExport,Promise.resolve().then(()=>this.sink?.close())]);
    this.stopping=new Promise<void>(resolve=>{
      const timer=setTimeout(resolve,1500);
      timer.unref();
      void closed.then(()=>{clearTimeout(timer);resolve();});
    });
    return this.stopping;
  }

  snapshot():MonitorSnapshot {
    let localPersistence:MonitorSnapshot["localPersistence"]="disabled";
    if(this.sink){
      if(this.sinkFailed)localPersistence="unavailable";
      else if(this.sink.starting)localPersistence="starting";
      else localPersistence=this.sink.available ? "active" : "unavailable";
    }
    return {since:this.since,...(this.caseQueue.size && {caseQueue:[...this.caseQueue.values()].map(row=>({...row}))}),exportStatus:this.exportStatus,dropped:this.dropped,localPersistence,
      localDropped:(this.sink?.dropped ?? 0)+this.rejectedWrites,
      rows:[...this.rows.values()].map(row=>({...row})),recent:this.recent.map(event=>({...event})).reverse()};
  }

  private begin(operation:MonitorOperation):Call|undefined {
    const row=this.rows.get(operation);
    if(!row)return; // Only the fixed public vocabulary may reach an exporter.
    const parent=this.context.getStore();
    const call:Call={sequence:++this.sequence,parent:parent?.open ? parent.sequence : null,
      row,started:0,open:true};
    row.active++;
    if(this.service && !this.stopping){
      try {call.span=this.service.begin(operation,parent?.open ? parent.span : undefined);} catch {this.dropped++;}
    }
    call.started=performance.now();
    return call;
  }

  private finish(call:Call,durationMs:number,outcome:MonitorOutcome) {
    const row=call.row;
    call.open=false;
    row.active--;
    row[outcome==="success"?"completed":outcome]++;
    row.lastMs=durationMs;
    row.totalMs+=durationMs;
    row.maxMs=Math.max(row.maxMs,durationMs);
    if(this.recent.length===64)this.recent.shift();
    const event:MonitorEvent={sequence:call.sequence,parent:call.parent,operation:row.operation,outcome,durationMs};
    if(call.span){event.spanId=call.span.spanId;event.traceId=call.span.traceId;}
    this.recent.push(event);
    if(this.sink && !this.stopping){
      try {this.sink.write({...event});this.sinkFailed=false;}
      catch {this.sinkFailed=true;this.rejectedWrites++;}
    }
    if(call.span && this.service && !this.stopping){
      try {this.service.finish(call.span,row.operation,outcome,durationMs);} catch {this.dropped++;}
    }
  }

  sync<T>(operation:MonitorOperation,fn:()=>T,classify?:Classify<T>,signal?:AbortSignal):T {
    const call=this.begin(operation);
    if(!call)return fn();
    try {
      const value=this.context.run(call,fn);
      this.finish(call,performance.now()-call.started,resolved(value,classify));
      return value;
    } catch(error) {
      this.finish(call,performance.now()-call.started,rejected(error,signal));
      throw error;
    }
  }

  async async<T>(operation:MonitorOperation,fn:()=>Promise<T>,classify?:Classify<T>,signal?:AbortSignal):Promise<T> {
    const call=this.begin(operation);
    if(!call)return fn();
    try {
      const value=await this.context.run(call,fn);
      this.finish(call,performance.now()-call.started,resolved(value,classify));
      return value;
    } catch(error) {
      this.finish(call,performance.now()-call.started,rejected(error,signal));
      throw error;
    }
  }
}

export const appMonitor=new ApplicationMonitor();
