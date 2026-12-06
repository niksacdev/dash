import type {CandidateUsage} from "../contracts/index.cjs";
import {lmStudioReasoning} from "./lmstudio-reasoning.cjs";
import {lmClient} from "./lmstudio-client.cjs";
import { createHash } from "node:crypto";
import type { LLM, LLMNamespace, LLMRespondOpts } from "@lmstudio/sdk";
import {reportsTemplateFailure, templateAdvice} from "./provider-errors.cjs";
import { ConfirmedInputMismatch, ProviderFailure, ProviderPreflightError, isRecord, runtimeSecondsToMs, cachedInputTokenCount, reportedTokenCount, type Candidate, type ChatTurn, type InferenceResult, type InvokeOptions,
  type OutputSchema, type TokenCheck, type TokenReceipt } from "./runtime-types.cjs";

type ModelHandle = Pick<LLM, "identifier" | "applyPromptTemplate" | "countTokens" | "getContextLength" | "respond">;
const loadedModels = async (): Promise<ModelHandle[]> => (await lmClient()).llm.listLoaded();

interface CheckedInput { model: ModelHandle; fingerprint: string; disableThinking: boolean }
type CallOptions = Pick<InvokeOptions, "structured" | "onText" | "signal" | "onPlanningProgress" | "onCandidateUsage" | "onProviderReasoning" | "sampling"> & { maxTokens: number };
interface PredictionOptions {
  onProviderReasoning?:InvokeOptions["onProviderReasoning"];
  sampling?: InvokeOptions["sampling"];
  limit: AbortSignal; maxTokens: number; structured?: OutputSchema | null; onText?: (text: string) => void;
  templateCheckMs?: number; disableThinking?: boolean; expectedTokens?: number; progress?: () => void; onPlanningProgress?: InvokeOptions["onPlanningProgress"]; onCandidateUsage?: InvokeOptions["onCandidateUsage"];
}
class InputCapError extends ProviderPreflightError {
  constructor(message: string, readonly inputTokens: number, readonly contextTokens?: number) { super(message); }
}
// In SDK 2.1.0 applyPromptTemplate() has no prediction-options argument.
// Its formatter reads the instance's config stack. Scope a copy to this one
// receipt using the SDK's own config converter. Keep the shared handle and
// the LM Studio session's model defaults untouched. Fail closed on SDK drift.
function withoutThinking(model: ModelHandle): ModelHandle {
  const internal: unknown = model;
  if (!isRecord(internal) || !isRecord(internal.internalKVConfigStack) || !Array.isArray(internal.internalKVConfigStack.layers) ||
      typeof internal.predictionConfigInputToKVConfig !== "function")
    throw Error("This LM Studio SDK cannot verify the thinking-disabled prompt template. Update DASH or increase the output cap.");
  const config: unknown = internal.predictionConfigInputToKVConfig({ enableThinking: false });
  if (!isRecord(config)) throw Error("The LM Studio SDK returned an invalid prediction configuration.");
  const stack = { layers: [...internal.internalKVConfigStack.layers, { layerName: "apiOverride", config }] };
  return new Proxy(model, {
    get(target, key, receiver) { return key === "internalKVConfigStack" ? stack : Reflect.get(target, key, receiver); },
  });
}

function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// The SDK's template and tokenizer RPCs do not accept a cancellation signal.
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function checkPreparationSignal(signal:AbortSignal):void {
  if (!signal.aborted) return;
  throw new ProviderPreflightError(signal.reason instanceof Error && signal.reason.name==="TimeoutError"
    ? "LM Studio preparation timed out before prediction. Check the local runtime and retry."
    : "Preparation canceled before candidate inference was sent.");
}

// Intercept SDK failures where their operation and dispatch state are known.
async function sdkCall<T>(call:()=>Promise<T>, signal:AbortSignal, hint:string, dispatched=false):Promise<T> {
  checkPreparationSignal(signal);
  try { return await untilAborted(call(),signal); }
  catch(error) {
    if (!dispatched) checkPreparationSignal(signal);
    signal.throwIfAborted();
    const message=reportsTemplateFailure(error) ? hint+" "+templateAdvice : hint;
    throw dispatched ? new ProviderFailure(message) : new ProviderPreflightError(message);
  }
}

export function createTokenBudget(listLoaded: () => Promise<ModelHandle[]>) {
  // Only the count and its provenance belong in run history. Keep the actual
  // instance and rendered-text fingerprint private to the main process.
  const receipts = new WeakMap<TokenReceipt, CheckedInput>();

  async function checkInputBudget({ candidate, messages, cap, signal, measureContext = false, disableThinking = false }: TokenCheck): Promise<TokenReceipt | null> {
    if (cap == null && !measureContext) return null;
    if (cap != null && (!Number.isSafeInteger(cap) || cap < 1)) throw Error("Input budget must be a positive whole number of tokens.");
    if (candidate.provider !== "lmstudio")
      throw Error(`DASH cannot verify an input cap for ${candidate.model || candidate.id} on this connection. Choose a loaded LM Studio model or remove the input cap.`);
    const timeout = AbortSignal.timeout(15000);
    const limit = signal ? AbortSignal.any([signal, timeout]) : timeout;
    limit.throwIfAborted();

    let model: ModelHandle | undefined, formatted: string | undefined, tokens: number | undefined, contextTokens: number | undefined;
    try {
      const models = await untilAborted(listLoaded(), limit);
      model = models.find(item => item.identifier === candidate.model);
      if (model) {
        if (disableThinking) model = withoutThinking(model);
        formatted = await untilAborted(model.applyPromptTemplate(messages), limit);
        tokens = await untilAborted(model.countTokens(formatted), limit);
        if (measureContext) {
          contextTokens = await untilAborted(model.getContextLength(), limit);
          if (!Number.isSafeInteger(contextTokens) || contextTokens < 1)
            throw Error("LM Studio did not report a valid active context length.");
        }
      }
    } catch (error) {
      signal?.throwIfAborted();
      if(timeout.aborted) throw new ProviderPreflightError("LM Studio input measurement timed out. Check the local runtime and retry.");
      throw new ProviderPreflightError(`LM Studio could not count the complete input for ${candidate.model}. Check its connection and chat template, or remove the input cap.${reportsTemplateFailure(error) ? " "+templateAdvice : ""}`);
    }
    if (!model)
      throw new ProviderPreflightError(`Load ${candidate.model} in LM Studio before using an input cap, or remove the cap.`);
    if (typeof formatted !== "string" || typeof tokens !== "number" || !Number.isSafeInteger(tokens) || tokens < 0)
      throw new ProviderPreflightError(`LM Studio returned an invalid input count for ${candidate.model}.`);
    if (cap != null && tokens > cap) {
      throw new InputCapError(`${candidate.model} needs ${tokens} input tokens after applying its chat template. The cap is ${cap}. Shorten the input or raise the cap.`, tokens, contextTokens);
    }

    const receipt = Object.freeze({ tokens, ...(measureContext ? { contextTokens } : {}), source: "LM Studio model tokenizer and chat template" });
    receipts.set(receipt, { model, fingerprint: digest(formatted), disableThinking });
    return receipt;
  }

  async function invokeBudgeted(candidate: Candidate, messages: ChatTurn[], { inputBudget, maxTokens, signal, structured, onText, onCandidateUsage, onProviderReasoning, sampling }: CallOptions & { inputBudget: TokenReceipt }): Promise<InferenceResult> {
    const checked = receipts.get(inputBudget);
    if (!checked || candidate.provider !== "lmstudio" || checked.model.identifier !== candidate.model)
      throw new ProviderPreflightError("The token check does not match this model. Run the input check again.");

    const idle = new AbortController();
    const limit = signal ? AbortSignal.any([signal, idle.signal]) : idle.signal;
    checkPreparationSignal(limit);
    const { model } = checked;
    const templateLimit = AbortSignal.any([limit, AbortSignal.timeout(15000)]);
    const checkStarted = performance.now();
    const rendered = await sdkCall(()=>model.applyPromptTemplate(messages), templateLimit, "LM Studio could not recheck the model template before inference.");
    if (digest(rendered) !== checked.fingerprint)
      throw new ProviderPreflightError("The case input or model template changed after the token check. Run the input check again.");
    checkPreparationSignal(limit);

    // A long response that is still emitting tokens must survive the old
    // three-minute request timeout. A silent/stalled runtime remains bounded.
    const stall = setTimeout(() => idle.abort(Error("LM Studio stopped reporting prediction progress for three minutes.")), 180000);
    try {
      return await predict(model, candidate, messages, {
        limit, maxTokens, structured, onText, onCandidateUsage, onProviderReasoning, sampling, templateCheckMs: Math.round(performance.now()-checkStarted), disableThinking: checked.disableThinking, expectedTokens: inputBudget.tokens, progress: () => stall.refresh(),
      });
    } finally {
      clearTimeout(stall);
    }
  }

  async function invokePlanner(candidate: Candidate, messages: ChatTurn[], { maxTokens, signal, structured, onPlanningProgress, onProviderReasoning }: CallOptions): Promise<InferenceResult> {
    signal.throwIfAborted();
    if (!structured) throw Error("The planning stage requires a response schema.");
    const models = await sdkCall(listLoaded, signal, "DASH could not read the loaded LM Studio models. Check the local server and refresh Local runtimes.");
    const model = models.find(item => item.identifier === candidate.model);
    if (!model) throw new ProviderPreflightError(`Load ${candidate.model} in LM Studio before preparing a prompt.`);
    return predict(model, candidate, messages, { limit: signal, maxTokens, structured, disableThinking:candidate.reasoningOff === true, onPlanningProgress, onProviderReasoning });
  }

  async function predict(model: ModelHandle, candidate: Candidate, messages: ChatTurn[], { limit, maxTokens, structured, onText, disableThinking = false, expectedTokens, templateCheckMs, progress, onPlanningProgress, onCandidateUsage, onProviderReasoning, sampling }: PredictionOptions): Promise<InferenceResult> {
    checkPreparationSignal(limit);
    const start = performance.now();
    let output = "", firstTokenMs: number | null = null;
    let approximateOutputTokens:number|null = null;
    let fragmentTokens = 0, completeFragmentCounts = true;
    let cacheInputTotal: number | null = null, cacheReads: number | null = null;
    const options: LLMRespondOpts = {
      signal: limit, temperature: sampling?.temperature ?? 0,
      ...(sampling?.topP!==undefined && {topPSampling:sampling.topP}),
      ...(sampling?.topK!==undefined && {topKSampling:sampling.topK}), maxTokens, contextOverflowPolicy: "stopAtLimit",
      onPromptProcessingProgress(value, details) {
        progress?.();
        // An older server supplies only a percentage; SDK 2.1 then synthesizes all-zero details.
        const total = reportedTokenCount(details?.totalPromptTokenCount);
        const sample: Pick<CandidateUsage, "inputTokens" | "cachedInputTokens"> = {};
        if (total !== null && total > 0) {
          const previous = cacheReads;
          cacheInputTotal = total;
          cacheReads = cachedInputTokenCount(total, details.cachedTokenCount);
          sample.inputTokens = total;
          if (cacheReads !== null || previous !== null) sample.cachedInputTokens = cacheReads;
          onCandidateUsage?.(sample);
        }
        if (onPlanningProgress && Number.isFinite(value) && value >= 0 && value <= 1) {
          onPlanningProgress({phase:"processing-prompt", percent:Math.round(value*100), ...sample});
        }
      },
      onPredictionFragment(fragment) {
        progress?.();
        // Count SDK token metadata for the candidate, including reasoning fragments.
        // Only visible content passes through onText below.
        if (onCandidateUsage && completeFragmentCounts) {
          if (Number.isSafeInteger(fragment.tokensCount) && fragment.tokensCount>=0 && fragment.tokensCount<=Number.MAX_SAFE_INTEGER-fragmentTokens) {
            fragmentTokens+=fragment.tokensCount;
            if (fragmentTokens>0) onCandidateUsage({approximateOutputTokens:fragmentTokens});
          } else {
            completeFragmentCounts=false;
            if (fragmentTokens>0) onCandidateUsage({approximateOutputTokens:null});
          }
        }
        if (fragment.reasoningType && fragment.reasoningType !== "none") return;
        if (!fragment.content) return;
        if (firstTokenMs===null) {
          firstTokenMs=Math.round(performance.now()-start);
          onCandidateUsage?.({firstTokenMs});
        }
        if (onPlanningProgress) {
          if (Number.isSafeInteger(fragment.tokensCount) && fragment.tokensCount >= 0) approximateOutputTokens = (approximateOutputTokens ?? 0) + fragment.tokensCount;
          onPlanningProgress({phase:"generating",approximateOutputTokens});
        }
        if (onText) {
          output += fragment.content;
          onText(output);
        }
      },
    };
    if (disableThinking) options.enableThinking = false;
    if (structured) {
      options.structured = { type: "json", jsonSchema: structured };
      if (candidate.reasoningOff) options.reasoningBudget = 0;
    }
    // respond takes semantic turns. Passing rendered text here would apply
    // the template twice and change both the input and its token count.
    const result = await sdkCall(()=>Promise.resolve(model.respond(messages, options)), limit, "LM Studio prediction failed. Check the model and server activity before starting another request.", true);
    limit.throwIfAborted();
    const stats = result.stats;
    if (["failed", "modelUnloaded", "userStopped"].includes(stats.stopReason))
      throw new ProviderFailure(`LM Studio stopped the prediction (${stats.stopReason}).`);
    const inputTokens = reportedTokenCount(stats.promptTokensCount);
    // Final SDK stats have no cache field. Carry the processing observation only for the same total.
    const confirmedReads = inputTokens === cacheInputTotal ? cacheReads : null;
    if (cacheReads !== null && confirmedReads === null) {
      onCandidateUsage?.({cachedInputTokens:null, ...(inputTokens !== null && {inputTokens})});
    }
    const singlePrediction=result.modelInfo?.identifier===candidate.model && result.roundIndex===0;
    const response: InferenceResult = {
      output: result.nonReasoningContent,
      reportedFinishReason: stats.stopReason,
      finishReason: ["maxPredictedTokensReached", "contextLengthReached"].includes(stats.stopReason) ? "length" : "stop",
      telemetry: {
        latency_ms: Math.round(performance.now() - start),
        ...(templateCheckMs !== undefined && {start_evidence:"loaded-instance" as const, template_check_ms:templateCheckMs}),
        first_token_ms: firstTokenMs,
        ...(singlePrediction && {provider_ttft_scope:"single-prediction" as const}),
        provider_first_token_ms: singlePrediction ? runtimeSecondsToMs(stats.timeToFirstTokenSec) : null,
        input_tokens: inputTokens,
        cached_input_tokens: confirmedReads,
        output_tokens: stats.predictedTokensCount ?? null,
        tokens_per_second: stats.tokensPerSecond ?? null,
        runtime_stop_reason: stats.stopReason,
        reasoning_control: disableThinking ? "enableThinking=false" : options.reasoningBudget === 0 ? "reasoningBudget=0" : "runtime default",
        reasoning_content_present: !!result.reasoningContent,
        model_instance_id: model.identifier,
      },
    };
    if(onProviderReasoning && singlePrediction){
      const reasoning=lmStudioReasoning(onProviderReasoning);
      reasoning?.append(result.reasoningContent);
      reasoning?.publish();
    }
    if (expectedTokens != null && response.telemetry.input_tokens !== expectedTokens)
      throw new ConfirmedInputMismatch(response, expectedTokens);
    return response;
  }

  return { checkInputBudget, invokeBudgeted, invokePlanner };
}

// Opik supplies its own chat turns for both G-Eval stages. Measure and dispatch those exact
// turns through the chosen model's template, including a one-turn scoring request.
export async function invokeJudge(candidate: Candidate, messages: ChatTurn[], { maxTokens, signal, structured, onProviderReasoning }: CallOptions, llm?: Pick<LLMNamespace, "model">): Promise<InferenceResult> {
  const model = await sdkCall(async()=>{
    const local = llm ?? (await lmClient()).llm;
    return local.model(candidate.model,{signal});
  },signal,"LM Studio could not open the judge model. Check Local runtimes.");
  const active = { ...candidate, model:model.identifier };
  const scoped = createTokenBudget(async () => [model]);
  const checklist = !structured;
  if (checklist) {
    // The SDK's first G-Eval stage asks for a reusable evaluation checklist.
    // Bound its representation for small models, then return plain steps to Opik.
    structured = {type:"object", additionalProperties:false, required:["steps"], properties:{
      steps:{type:"array", minItems:1, maxItems:4, items:{type:"string", minLength:1, maxLength:160}},
    }};
    messages = messages.map((turn, i) => i === messages.length - 1
      ? {...turn, content:turn.content + "\nReturn a JSON object with a steps array. Write one brief, observable check per step."} : turn);
  }
  const inputBudget = await scoped.checkInputBudget({
    candidate:active, messages, measureContext:true, disableThinking:!!candidate.reasoningOff, signal,
  });
  if (!inputBudget?.contextTokens) throw new ProviderFailure("The runtime did not report its active judge context.");
  const room = inputBudget.contextTokens - inputBudget.tokens;
  if (room < 1) throw new ProviderFailure("The judge input fills the active model context. Choose a judge with a larger context.");
  const response = await scoped.invokeBudgeted(active, messages, {
    inputBudget, maxTokens:Math.min(room, maxTokens, candidate.maxOutputTokens || maxTokens), signal, structured,onProviderReasoning,
  });
  if (checklist && response.finishReason !== "length") {
    let record:unknown;
    try { record=JSON.parse(response.output); }
    catch { throw new ProviderFailure("The local Opik judge returned an invalid evaluation checklist."); }
    const steps = isRecord(record) ? record.steps : null;
    if (!Array.isArray(steps) || !steps.length || steps.some(step=>typeof step!=="string" || !step.trim()))
      throw new ProviderFailure("The local Opik judge returned an invalid evaluation checklist.");
    response.output = steps.join("\n");
  }
  return response;
}

export const { checkInputBudget, invokeBudgeted, invokePlanner } = createTokenBudget(loadedModels);
