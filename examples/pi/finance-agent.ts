import {createHash, randomUUID} from "node:crypto";
import {obj, str} from "@earendil-works/pi-schema";
import type {AgentTool} from "@earendil-works/pi-agent-core";
import {modelConfig, ownerFile, releaseFiles, runPiRole, thinkingSetting, totalUsage,
  type PiAnswer, type PiObservation, type PiRelease, type PiUsage} from "./agent.ts";
import {finding, invoiceId, type ChildStep, type FinanceHandoff, type FinanceHandoffEvent, type InvoiceId} from "./finance-receipt.ts";
import type {RecordReasoning} from "./owner-reasoning.ts";

const financeFiles = ["finance-agent.ts", "finance-ledger.json", "payables-reviewer.md", "ledger-specialist.md"];
const invoiceSchema = obj({invoice_id: str({description: "Invoice reference printed on the case, for example AP-1001."})});
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function readLedger(body: string) {
  const data: unknown = JSON.parse(body);
  if (!object(data)) throw Error("Invalid example ledger.");
  const records = new Map<InvoiceId, "paid" | "open">();
  for (const [id, value] of Object.entries(data)) {
    if (!invoiceId(id) || !object(value) || (value.paymentState !== "paid" && value.paymentState !== "open"))
      throw Error("Invalid example ledger entry.");
    records.set(id, value.paymentState);
  }
  return records;
}

export async function financeReleases(): Promise<readonly PiRelease[]> {
  const files = [...releaseFiles.filter(name => name !== "register.json"), ...financeFiles];
  const digest = createHash("sha256").update(JSON.stringify({
    flow: "finance-payables", model: modelConfig(), thinking: thinkingSetting(),
    files: await Promise.all(files.map(async name => [name, await ownerFile(name)]))
  })).digest("hex");
  return [{label: "v1", model: "payables-review-v1", digest,
    description: "An accounts payable coordinator delegates invoice payment checks to a ledger specialist."}];
}

function readReply(body: string, id: InvoiceId) {
  let value: unknown;
  // Accept one JSON object, optionally enclosed in one Markdown JSON fence.
  // Additional prose or a second object makes the handoff ambiguous.
  const trimmed = body.trim();
  const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  try { value = JSON.parse(fence ? fence[1] : trimmed); } catch { return; }
  return object(value) && Object.keys(value).length === 2 && value.invoiceId === id && finding(value.finding) ? value.finding : undefined;
}

export async function runFinance(release: PiRelease, input: string, signal: AbortSignal,
  emit: (event: PiObservation | FinanceHandoffEvent) => void, recordReasoning?: RecordReasoning): Promise<PiAnswer> {
  signal.throwIfAborted();
  const [current] = await financeReleases();
  if (current.digest !== release.digest || current.label !== release.label || current.model !== release.model)
    throw Error("The selected accounts payable release is unavailable.");
  const model = modelConfig();
  const [prompt, instructions, rawLedger] = await Promise.all([ownerFile("payables-reviewer.md"), ownerFile("ledger-specialist.md"), ownerFile("finance-ledger.json")]);
  // The coordinator and specialist run in isolated conversation histories.
  const ledger = readLedger(rawLedger);
  let parentTurn = 0, childCount = 0, usageComplete = true;
  const childUsage: PiUsage[] = [];
  const delegate: AgentTool<typeof invoiceSchema> = {
    name: "delegate_ledger_review", label: "Ask the ledger specialist", executionMode: "sequential",
    description: "Ask the ledger specialist to verify one invoice's prior payment using the accounts payable ledger.",
    parameters: invoiceSchema,
    async execute(callId, args, toolSignal) {
      const id = args.invoice_id;
      if (!invoiceId(id)) throw Error("This owner can review AP-1001, AP-1002, or AP-1003.");
      if (++childCount > 2) throw Error("The specialist dispatch limit was reached for this case.");
      const combined = toolSignal ? AbortSignal.any([signal, toolSignal]) : signal;
      combined.throwIfAborted();
      const steps: ChildStep[] = [];
      const childId = randomUUID(), turn = parentTurn;
      let childTurn = 0;
      const lookup: AgentTool<typeof invoiceSchema> = {
        name: "lookup_invoice", label: "Read invoice ledger", executionMode: "sequential",
        description: "Read the payment state recorded in the read-only invoice ledger.",
        parameters: invoiceSchema,
        async execute(lookupCall, request, lookupSignal) {
          const ref = request.invoice_id;
          const subject = invoiceId(ref) ? {invoiceId: ref} : {};
          steps.push({kind: "lookup", turn: childTurn, callId: lookupCall, status: "started", ...subject});
          try {
            combined.throwIfAborted();
            lookupSignal?.throwIfAborted();
            if (!invoiceId(ref)) throw Error("Unknown invoice reference format for this example.");
            const status = ledger.get(ref) ?? "missing";
            steps.push({kind: "lookup", turn: childTurn, callId: lookupCall, status, invoiceId: ref});
            return {content: [{type: "text", text: JSON.stringify({invoiceId: ref, status})}], details: {}};
          } catch (error) {
            steps.push({kind: "lookup", turn: childTurn, callId: lookupCall, status: "failed", ...subject});
            throw error;
          }
        }
      };
      let invalidReply = false;
      const handoff = (status: FinanceHandoff["status"], reply?: FinanceHandoff["reply"]) => {
        emit({event: "agent.handoff", timestamp: Date.now()/1000, turn, tool: "delegate_ledger_review", tool_call_id: callId,
          handoff: {schema: 1, actor: "ledger-specialist", childId, invoiceId: id, status, steps, ...(reply && {reply}), ...(status === "failed" && invalidReply && {failureReason: "invalid_reply" as const})}});
      };
      const request = JSON.stringify({invoiceId: id});
      let child: PiAnswer | undefined;
      try {
        child = await runPiRole(model, instructions, [lookup], request, combined, event => {
          if (event.event === "model.started") childTurn = event.turn;
          if (event.event === "model.completed") {
            steps.push({kind: "model", turn: event.turn, stopReason: event.stop_reason,
              requestedCallIds: event.requested_tools?.map(tool => tool.callId),
              receivedCallIds: event.received_tool_results?.map(tool => tool.callId)});
          }
        }, undefined, wireText => {
          if (wireText === request) steps.push({kind: "input", invoiceId: id});
        });
        // Count a completed child once, even when the reply fails validation.
        if (child.usage) childUsage.push(child.usage);
        else usageComplete = false;
        combined.throwIfAborted();
        const reply = readReply(child.output, id);
        if (!reply) {
          invalidReply = true;
          throw Error("The ledger specialist did not return a usable finding.");
        }
        const text = JSON.stringify({invoiceId: id, finding: reply});
        handoff("completed", reply);
        return {content: [{type: "text", text}], details: {}};
      } catch {
        // A failed call can consume tokens without a final usage receipt.
        if (!child) usageComplete = false;
        handoff(combined.aborted ? "cancelled" : "failed");
        throw Error("The ledger specialist could not verify this request.");
      }
    },
  };
  const answer = await runPiRole(model, prompt, [delegate], input, signal, event => {
    if (event.event === "model.started") parentTurn = event.turn;
    emit(event);
  }, recordReasoning);
  return {...answer, usage: usageComplete && answer.usage ? totalUsage([answer.usage, ...childUsage]) : undefined};
}
