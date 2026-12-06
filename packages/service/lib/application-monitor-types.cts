export type MonitorOperation =
  | "run.admit" | "run.execute" | "case.checkpoint" | "model.infer" | "agent.infer"
  | "grader.evaluate" | "opik.sync" | "expert.review" | "catalog.refresh" | "prompt.prepare" | "workspace.open";

export type MonitorOutcome = "success" | "failed" | "canceled";
export type ExportStatus = "local" | "starting" | "enabled" | "invalid" | "unavailable" | "stopped";

export interface MonitorRow {
  operation:MonitorOperation;
  active:number;
  completed:number;
  failed:number;
  canceled:number;
  totalMs:number;
  lastMs:number|null;
  maxMs:number;
}

export interface MonitorEvent {
  traceId?:string;
  spanId?:string;
  sequence:number;
  parent:number|null;
  operation:MonitorOperation;
  outcome:MonitorOutcome;
  durationMs:number;
}

export interface CaseQueueObservation {limit:number;samples:number;totalWaitMs:number;maxWaitMs:number}
export interface MonitorSnapshot {
  caseQueue?:CaseQueueObservation[];
  since:string;
  rows:MonitorRow[];
  localPersistence:"disabled"|"starting"|"active"|"unavailable";
  localDropped:number;
  exportStatus:ExportStatus;
  dropped:number;
  recent:MonitorEvent[];
}
