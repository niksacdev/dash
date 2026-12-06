import assert from "node:assert/strict";
import {appMonitor,type MonitorOperation} from "../lib/application-monitor.cjs";

export function operationCounts(operation:MonitorOperation) {
  const row=appMonitor.snapshot().rows.find(row=>row.operation===operation);
  assert.ok(row);
  return {active:row.active,completed:row.completed,failed:row.failed,canceled:row.canceled};
}
