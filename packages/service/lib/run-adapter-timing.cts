import {AsyncLocalStorage} from "node:async_hooks";
import type {ExternalAdapterRole, HarnessRunTiming} from "../contracts/workbench-types.cjs";
import type {RuntimeAdapters} from "./runtime-types.cjs";

class ActiveInterval {
  private count=0;
  private started=0;
  private elapsed=0;

  enter(at:number) {
    if(this.count++===0)this.started=at;
  }
  leave(at:number) {
    if(--this.count===0)this.elapsed+=at-this.started;
  }
  elapsedAt(at:number) {
    return this.elapsed+(this.count ? at-this.started : 0);
  }
}

type ExternalCall=<T>(action:()=>Promise<T>)=>Promise<T>;
const directCalls=new AsyncLocalStorage<{measure?:ExternalCall}>();

/** Decision backends and the historical Python bridge bypass RuntimeAdapters. */
export function observeDirectAdapter<T>(action:()=>Promise<T>):Promise<T> {
  const measure=directCalls.getStore()?.measure;
  return measure ? measure(action) : action();
}

export class RunAdapterTiming {
  private readonly started:number;
  private readonly active=new ActiveInterval();
  private readonly roles=new Map<ExternalAdapterRole,ActiveInterval>();
  private finished?:number;

  constructor(private readonly now:()=>number=()=>performance.now()) {
    this.started=now();
  }

  async measure<T>(role:ExternalAdapterRole,action:()=>Promise<T>):Promise<T> {
    if(this.finished!==undefined)return action();
    let interval=this.roles.get(role);
    if(!interval){interval=new ActiveInterval();this.roles.set(role,interval);}
    const at=this.now();
    this.active.enter(at);
    interval.enter(at);
    try{return await action();}
    finally{
      // A terminal snapshot clips any outstanding calls at the same execution boundary.
      const end=this.finished ?? this.now();
      interval.leave(end);
      this.active.leave(end);
    }
  }

  /** Scope direct decision/bridge calls to this readiness or grading operation only. */
  async directCallsDuring<T>(role:"readiness"|"judge",action:()=>Promise<T>):Promise<T> {
    const scope:{measure?:ExternalCall}={measure:call=>this.measure(role,call)};
    try{return await directCalls.run(scope,action);}
    finally{delete scope.measure;}
  }

  /** Capture only adapters explicitly given to this run, including controlled transports. */
  adapters(base:RuntimeAdapters,role:ExternalAdapterRole):RuntimeAdapters {
    const wrap=<Args extends unknown[],T>(fn:(...args:Args)=>Promise<T>)=>
      (...args:Args)=>this.measure(role,()=>fn.apply(base,args));
    return {...base,discover:wrap(base.discover),invoke:wrap(base.invoke),
      ...(base.invokeAgent && {invokeAgent:wrap(base.invokeAgent)}),
      ...(base.checkAgent && {checkAgent:wrap(base.checkAgent)}),
      ...(base.checkInputBudget && {checkInputBudget:wrap(base.checkInputBudget)}),
      ...(base.probeChatJudge && {probeChatJudge:wrap(base.probeChatJudge)}),
      ...(base.reportStage && {reportStage:wrap(base.reportStage)}),
      ...(base.expertLogStage && {expertLogStage:wrap(base.expertLogStage)})};
  }

  finish():Required<Pick<HarnessRunTiming,"executionMs"|"externalAdapterMs"|"outsideExternalAdapterMs"|"externalByRoleMs">> {
    const end=this.finished ??= this.now();
    const executionMs=Math.round(end-this.started);
    const externalAdapterMs=Math.min(executionMs,Math.round(this.active.elapsedAt(end)));
    const externalByRoleMs:Partial<Record<ExternalAdapterRole,number>>={};
    for(const [role,interval] of this.roles)externalByRoleMs[role]=Math.min(externalAdapterMs,Math.round(interval.elapsedAt(end)));
    return {executionMs,externalAdapterMs,outsideExternalAdapterMs:executionMs-externalAdapterMs,externalByRoleMs};
  }
}
