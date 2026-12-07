export const invoiceIds = ["AP-1001", "AP-1002", "AP-1003"] as const;
export type InvoiceId = typeof invoiceIds[number];
export function invoiceId(value: unknown): value is InvoiceId {
  return invoiceIds.some(id => id === value);
}
export type Finding = "prior_payment" | "no_prior_payment" | "no_record";
export function finding(value: unknown): value is Finding {
  return value === "prior_payment" || value === "no_prior_payment" || value === "no_record";
}
const stopReasons = ["stop", "length", "toolUse", "error", "aborted"] as const;
export type ChildStop = typeof stopReasons[number];
type LookupStatus = "started" | "paid" | "open" | "missing" | "failed";
export type ChildStep =
  | { kind: "input"; invoiceId: InvoiceId }
  | { kind: "model"; turn: number; stopReason?: ChildStop; requestedCallIds?: string[]; receivedCallIds?: string[] }
  | { kind: "lookup"; turn: number; callId: string; status: LookupStatus; invoiceId?: InvoiceId };
export interface FinanceHandoff {
  schema: 1;
  actor: "ledger-specialist";
  childId: string;
  invoiceId: InvoiceId;
  status: "completed" | "failed" | "cancelled";
  steps: ChildStep[];
  reply?: Finding;
  failureReason?: "invalid_reply";
}
export interface FinanceHandoffEvent {
  event: "agent.handoff";
  tool: "delegate_ledger_review";
  tool_call_id: string;
  turn: number;
  timestamp: number;
  handoff: FinanceHandoff;
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function callId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value);
}
function callIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 8 && value.every(callId) && new Set(value).size === value.length;
}
function childStep(value: unknown): ChildStep | undefined {
  if (!object(value)) return;
  if (value.kind === "input" && invoiceId(value.invoiceId)) return {kind: "input", invoiceId: value.invoiceId};
  const turn = value.turn;
  if (typeof turn !== "number" || !Number.isInteger(turn) || turn < 1 || turn > 5) return;
  if (value.kind === "model") {
    const reason = stopReasons.find(reason => reason === value.stopReason);
    if ((value.stopReason !== undefined && reason === undefined) ||
        (value.requestedCallIds !== undefined && !callIds(value.requestedCallIds)) ||
        (value.receivedCallIds !== undefined && !callIds(value.receivedCallIds))) return;
    return {kind: "model", turn, ...(reason && {stopReason: reason}),
      ...(callIds(value.requestedCallIds) && {requestedCallIds: [...value.requestedCallIds]}),
      ...(callIds(value.receivedCallIds) && {receivedCallIds: [...value.receivedCallIds]})};
  }
  const status = value.status;
  if (value.kind === "lookup" && callId(value.callId) &&
      (status === "started" || status === "paid" || status === "open" || status === "missing" || status === "failed") &&
      (value.invoiceId === undefined || invoiceId(value.invoiceId))) {
    return {kind: "lookup", turn, callId: value.callId, status, ...(invoiceId(value.invoiceId) && {invoiceId: value.invoiceId})};
  }
}
export function publicHandoff(value: unknown): FinanceHandoff | undefined {
  if (!object(value) || value.schema !== 1 || value.actor !== "ledger-specialist" ||
      typeof value.childId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.childId) ||
      !invoiceId(value.invoiceId) || !Array.isArray(value.steps) || value.steps.length > 32) return;
  const {status, reply, failureReason} = value;
  if (failureReason !== undefined && (failureReason !== "invalid_reply" || status !== "failed")) return;
  if (status !== "completed" && status !== "failed" && status !== "cancelled") return;
  if (status === "completed" ? !finding(reply) : reply !== undefined) return;
  const steps: ChildStep[] = [];
  for (const valueStep of value.steps) {
    const projected = childStep(valueStep);
    if (!projected) return;
    steps.push(projected);
  }
  return {schema: 1, actor: "ledger-specialist", childId: value.childId, invoiceId: value.invoiceId, status,
    steps, ...(finding(reply) && {reply}), ...(failureReason === "invalid_reply" && {failureReason})};
}
