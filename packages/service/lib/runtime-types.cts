import type {CandidateUsage, UiStartEvidence} from "../contracts/index.cjs";
import {agentDigest,matchesSavedAgentVersion,savedAgentFlow,type AgentFlow} from "./agent-versions.cjs";
import {z} from "zod";
import {hasPrivateAgentChannel,publicAgentMetadata} from "./agent-public-text.cjs";
import {agentProvider,agentProviderNames,isAgentProvider,type AgentProvider,type AgentProviderRegistry,type AgentDeploymentLimits} from "./agent-providers.cjs";
import {d1Panel,type PanelDecisionReceipt} from "./automotive-visual-contract.cjs";
import {alpamayoFrameIssue,alpamayoVqa} from "./alpamayo-contract.cjs";
import type {VisualFrameDescriptor,VisualWireFrame} from "./visual-evidence.cjs";
import {samplingKeys, type CandidateSampling, type SamplingKey} from "./candidate-sampling.cjs";

/** Carries only an operator-facing diagnostic constructed by DASH. */
export class ProviderFailure extends Error {}
/** No prediction was submitted. An explicitly configured alternative may be used. */
export class ProviderPreflightError extends ProviderFailure {}
/** An explicit provider rejection with a known outcome. Other dispatch errors may follow an accepted request. */
export const rateLimitSchema=z.strictObject({
  operation:z.enum(["model_submission","agent_submission","agent_status_read"]),status:z.literal(429),
  count:z.int().positive(),readRetries:z.int().nonnegative(),retryAfterMs:z.int().nonnegative().optional(),
}).refine(r=>r.operation==="agent_status_read" ? r.readRetries<=r.count : r.count===1 && r.readRetries===0);
export type RateLimitEvidence=z.infer<typeof rateLimitSchema>;
export class ProviderRejectedError extends ProviderFailure {
  constructor(message:string,readonly rateLimit?:RateLimitEvidence){super(message);}
}
/** An admitted agent run is still owned by its gateway when reading its status fails. */
export class AgentStatusReadFailure extends ProviderFailure {
  constructor(readonly status:number,readonly retryAfterMs?:number) {
    super("DASH could not read the accepted agent run (HTTP "+status+"). "+
      (status===401 || status===403 ? "Check the profile credentials and access to the recorded run ID." :
        "Inspect the recorded run ID in the gateway before starting another attempt."));
  }
}
/** Safe to surface even when the final host output itself must be withheld. */
export class AgentWithheldAnswer extends ProviderFailure {}
export class AgentPrivateChannelExposure extends AgentWithheldAnswer {
  constructor(){super("The Pi response contained private reasoning markers. DASH withheld the answer. Check the owner’s output projection before running again.");}
}
export class AgentCredentialExposure extends AgentWithheldAnswer {
  constructor(provider:AgentProvider="hermes"){super("The agent response contained the profile credential. DASH withheld that answer from grading and history. Rotate the credential in "+agentProviderNames[provider]+" and use a long, unique bearer key.");}
}

export function agentAnswerExposure(provider:AgentProvider,answer:string,key?:string):AgentWithheldAnswer|undefined {
  if(key && answer.includes(key))return new AgentCredentialExposure(provider);
  if(provider==="pi" && hasPrivateAgentChannel(answer))return new AgentPrivateChannelExposure();
  return undefined;
}
export type LocalProvider = "lmstudio" | "ollama";
export type EndpointSection = "Frontier Labs" | "Fine-tuned" | "Hosted";
export interface ChatTurn { role: "system" | "user" | "assistant"; content: string }
export type OutputSchema = Record<string, unknown>;

interface CandidateIdentity {
  samplingControls?:SamplingKey[];
  id: string;
  model: string;
  revision?: string | null;
  loaded?: boolean | null;
  contextTokens?: number | null;
  maxContextTokens?: number | null;
  maxOutputTokens?: number | null;
  parameterSize?: string | null;
  quantization?: string | null;
  reasoningOff?: boolean;
  nativeChat?: boolean;
}
export interface LocalCandidate extends CandidateIdentity {
  /** Maximum simultaneous predictions reported for this loaded instance. */
  parallelCapacity?:number;
  /** Explicit native image-input capability. Older or compatible-only catalogs may omit it. */
  vision?:boolean;
  nativeKey?:string;
  ollamaFamily?:string;
  loadIssue?:string;
  nativePublisher?:string;
  provider: LocalProvider|"alpamayo"|"d1-omni";
  kind: "model";
}
export interface CompatibleCandidate extends CandidateIdentity {
  provider: "compatible";
  kind: "model";
  section: EndpointSection;
  endpoint: string;
  keyRequired: boolean;
  cacheScenarioInstructions?: boolean;
  needsKey?: boolean;
}
/** The deployment owns its model, tools, memory and prompt. */
export interface AgentCandidate extends CandidateIdentity {
  kind:"agent";
  provider:AgentProvider;
  endpoint:string;
  keyRequired:boolean;
  needsKey?:boolean;
  toolEvents:boolean;
  flow?:AgentFlow;
}
const agentIdentifier=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const hostModel=z.string().min(1).max(240).refine(publicAgentMetadata);
const signedRevision=z.string().regex(/^[A-Z]$/);
const packetId=z.string().regex(/^RC-\d{1,6}$/);
export const packetToolRequest=z.strictObject({packet_id:packetId});
const checklistRecord=z.strictObject({cell:z.string().regex(/^\d{1,3}$/),document:z.literal("commissioning checklist"),
  inventoryComplete:z.boolean(),inventory:z.array(z.strictObject({revision:signedRevision,signed:z.boolean()})).max(8)});
export const packetToolEvidence=z.discriminatedUnion("status",[
  z.strictObject({kind:z.literal("commissioning-packet"),status:z.literal("not_found")}),
  z.strictObject({kind:z.literal("commissioning-packet"),status:z.literal("found"),packetId,
    requiredSignedRevision:signedRevision,signedRevisions:z.array(signedRevision).max(8),record:checklistRecord.optional()})
    .refine(v=>!v.record || JSON.stringify(v.record.inventory.filter(row=>row.signed).map(row=>row.revision))===JSON.stringify(v.signedRevisions)),
]);
export function commissioningSectionKind(tool: string) {
  if(tool==="lookup_checklist_index")return "checklist-index";
  if(tool==="lookup_signed_inventory")return "signed-inventory";
  return undefined;
}
export const commissioningSectionSchema=z.union([
  z.strictObject({kind:z.enum(["checklist-index","signed-inventory"]),status:z.literal("not_found")}),
  z.strictObject({kind:z.literal("checklist-index"),status:z.literal("found"),packetId,requiredSignedRevision:signedRevision}),
  z.strictObject({kind:z.literal("signed-inventory"),status:z.literal("found"),packetId,signedRevisions:z.array(signedRevision).max(8)}),
]);
export type CommissioningSection=z.infer<typeof commissioningSectionSchema>;
const publicToolIdentifier=agentIdentifier.refine(publicAgentMetadata);
export const offeredToolsSchema=z.array(publicToolIdentifier).max(32).refine(tools=>new Set(tools).size===tools.length);
const invoiceSample=z.enum(["AP-1001","AP-1002","AP-1003"]);
const specialistTurn=z.int().min(1).max(64);
const childCalls=z.array(publicToolIdentifier).max(8).refine(ids=>new Set(ids).size===ids.length);
const specialistStep=z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("input"),invoiceId:invoiceSample}),
  z.strictObject({kind:z.literal("model"),turn:specialistTurn,stopReason:z.enum(["stop","length","toolUse","error","aborted"]).optional(),
    requestedCallIds:childCalls.optional(),receivedCallIds:childCalls.optional()}),
  z.strictObject({kind:z.literal("lookup"),turn:specialistTurn,callId:publicToolIdentifier,invoiceId:invoiceSample.optional(),
    status:z.enum(["started","paid","open","missing","failed"])}),
]);
export const specialistHandoffSchema=z.strictObject({schema:z.literal(1),actor:z.literal("ledger-specialist"),
  childId:z.uuid(),invoiceId:invoiceSample,status:z.enum(["completed","failed","cancelled"]),
  steps:z.array(specialistStep).max(32),failureReason:z.literal("invalid_reply").optional(),reply:z.enum(["prior_payment","no_prior_payment","no_record"]).optional(),
}).refine(v=>(v.status==="completed")===(v.reply!==undefined) && (!v.failureReason || v.status==="failed"),"Only a completed specialist exchange carries a reply.");
export type SpecialistHandoff=z.infer<typeof specialistHandoffSchema>;
const modelToolCall=z.strictObject({tool:publicToolIdentifier,callId:publicToolIdentifier});
function uniqueCalls(rows:readonly {callId:string}[]){return new Set(rows.map(row=>row.callId)).size===rows.length;}
export const requestedToolsSchema=z.array(modelToolCall).max(8).refine(uniqueCalls);
export const receivedToolResultsSchema=z.array(modelToolCall.extend({error:z.boolean()})).max(8).refine(uniqueCalls);
export const agentEvidenceEnvelope=z.strictObject({schema:z.literal(1),digest:agentDigest,runId:agentIdentifier,sessionId:agentIdentifier,
  actions:z.array(z.strictObject({callId:agentIdentifier,tool:z.literal("lookup_packet"),evidence:packetToolEvidence})).max(32)});
const turnNumber=z.int().min(1).max(1024);
const tokenCount=z.int().nonnegative();
const turnThinking=z.strictObject({observed:z.literal(true).optional(),tokens:tokenCount.optional()})
  .refine(value=>value.observed===true || value.tokens!==undefined,"A reasoning measurement requires a block observation or a reported token count.");
const agentModelIdentity=z.strictObject({provider:hostModel,model:hostModel});
const turnUsage=z.strictObject({inputTokens:tokenCount.optional(),outputTokens:tokenCount.optional(),cacheReadTokens:tokenCount.optional(),cacheWriteTokens:tokenCount.optional()});
export const agentRunReceiptSchema=z.strictObject({
  provider:agentProvider,
  rateLimit:rateLimitSchema.refine(r=>r.operation==="agent_status_read").optional().catch(undefined),
  servedRevision:agentDigest.optional(),
  sessionKey:agentIdentifier,remoteRunId:agentIdentifier.optional(),
  status:z.enum(["accepted","running","completed","failed","cancelled","interrupted","unknown","waiting-for-approval","waiting-for-input"]),
  traceCoverage:z.enum(["complete","partial","unavailable"]),
  actions:z.array(z.strictObject({
    seq:z.number().int().nonnegative(),tool:agentIdentifier,turn:turnNumber.optional(),
    phase:z.enum(["started","completed","failed"]),
    at:z.iso.datetime().optional(),durationMs:z.number().nonnegative().finite().optional(),callId:agentIdentifier.optional(),
    handoff:specialistHandoffSchema.optional(),section:commissioningSectionSchema.optional(),durationSource:z.enum(["native","event-interval"]).optional(),request:packetToolRequest.optional(),evidence:packetToolEvidence.optional(),
  })).max(256),
  runtime:agentModelIdentity.optional().catch(undefined),
  turns:z.array(z.strictObject({turn:turnNumber,startedAt:z.iso.datetime().optional(),finishedAt:z.iso.datetime().optional(),
    durationMs:z.number().nonnegative().max(86400000).optional(),runtime:agentModelIdentity.optional().catch(undefined),usage:turnUsage.optional(),
    stopReason:z.enum(["stop","length","toolUse","error","aborted"]).optional(),
    thinking:turnThinking.optional(),offeredTools:offeredToolsSchema.optional(),receivedToolResults:receivedToolResultsSchema.optional(),requestedTools:requestedToolsSchema.optional(),
    publicNote:z.strictObject({source:z.literal("assistant-commentary"),text:z.string().min(1).max(600).refine(publicAgentMetadata)}).optional().catch(undefined)})).max(64).optional(),
  retries:z.array(z.strictObject({attempt:turnNumber,phase:z.enum(["started","completed"]),at:z.iso.datetime().optional(),success:z.boolean().optional()})).max(64).optional(),
  publicRationale:z.strictObject({source:z.literal("final-answer"),field:z.enum(["rationale","handoff"]),text:z.string().min(1).max(1200)}).optional(),
}).refine(receipt=>receipt.actions.every(action=>{
  if(action.handoff){
    const linked=receipt.actions.filter(row=>row.callId===action.callId);
    if(receipt.provider!=="pi" || !receipt.remoteRunId || !receipt.servedRevision || !action.callId || !action.turn ||
       action.phase!=="started" || action.tool!=="delegate_ledger_review" || linked[0]!==action || linked.length>2 ||
       linked.slice(1).some(row=>row.phase==="started" || row.tool!==action.tool || (row.turn!==undefined && row.turn!==action.turn) || row.seq<=action.seq) ||
       receipt.actions.some(row=>row!==action && row.handoff?.childId===action.handoff?.childId))return false;
  }
  if(!action.evidence && !action.request && !action.section)return true;
  const pair=receipt.actions.filter(row=>row.callId===action.callId);
  if(action.request && (receipt.provider!=="pi" || !receipt.remoteRunId || !receipt.servedRevision || !action.callId ||
     (action.tool!=="lookup_packet" && !commissioningSectionKind(action.tool)) || action.phase!=="started" || pair[0]!==action || pair.length>2 ||
     pair.some((row,i)=>row.tool!==action.tool || (i>0 && (row.phase==="started" || row.seq<=action.seq ||
       (row.turn!==undefined && action.turn!==undefined && row.turn!==action.turn))))))return false;
  if(action.section){
    if(receipt.provider!=="pi" || !receipt.remoteRunId || !receipt.servedRevision || receipt.traceCoverage!=="complete" ||
       !action.callId || !action.turn || action.phase!=="completed" || action.section.kind!==commissioningSectionKind(action.tool) ||
       pair.length!==2 || pair[0].phase!=="started" || !pair[0].request || pair[0].tool!==action.tool ||
       pair[0].turn!==action.turn || pair[0].seq>=action.seq)return false;
  }
  if(!action.evidence)return true;
  if(action.evidence.status==="found" && action.evidence.record && receipt.provider!=="pi")return false;
  return !!receipt.remoteRunId && !!receipt.servedRevision && receipt.traceCoverage==="complete" && receipt.status==="completed" &&
    !!action.callId && action.phase==="completed" && action.tool==="lookup_packet" && pair.length===2 && pair[0].phase==="started" &&
    pair[0].tool===action.tool && pair[0].seq<action.seq;
}),"Public tool data requires an attributable pinned lookup.").refine(receipt=>!receipt.turns?.some(t=>
  (t.offeredTools || t.receivedToolResults || t.requestedTools) && (receipt.provider!=="pi" || !receipt.remoteRunId || !receipt.servedRevision)),
"Model tool references require a pinned Pi turn.").refine(receipt=>!receipt.turns?.some(turn=>turn.publicNote &&
  (receipt.provider!=="pi" || !receipt.remoteRunId || !receipt.actions.some(action=>action.phase==="started" && action.callId && action.turn===turn.turn))),
"Public assistant commentary requires a matching observed tool call on the same turn.");
export type AgentRunReceipt=z.infer<typeof agentRunReceiptSchema>;
export function publicAnswerField(output:string|null,field:"rationale"|"handoff"):string|undefined {
  if(!output)return;
  try{
    const answer:unknown=JSON.parse(output);
    if(!isRecord(answer))return;
    const text=answer[field];
    if(typeof text==="string" && text.trim() && text.length<=1200 && !hasPrivateAgentChannel(text) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))return text;
  }catch{/* A plain-text answer does not expose a named field. */}
  return undefined;
}
export function bindPublicRationale(receipt:AgentRunReceipt,output:string|null):void {
  const note=receipt.publicRationale;
  if(note && (receipt.provider!=="pi" || receipt.status!=="completed" || publicAnswerField(output,note.field)!==note.text))
    delete receipt.publicRationale;
}
/** A separate local trace channel. Candidate answers and shared telemetry never carry these bytes. */
export type ProviderReasoningSink = (turn:number,text:string,truncated?:boolean)=>void;
export interface AgentInvokeOptions {
  onProviderReasoning?:ProviderReasoningSink;
  signal:AbortSignal;
  apiKey?:string;
  sessionKey:string;
  idempotencyKey:string;
  /** Store the remote admission before reading results or grading. */
  onReceipt:(receipt:AgentRunReceipt)=>void;
  /** Durably record the verified final answer before optional trace or usage reads. */
  onConfirmedAnswer?:(answer:string,receipt:AgentRunReceipt)=>void;
}
export type AgentInferenceResult=InferenceResult & {agent:AgentRunReceipt};
export interface FixtureCandidate extends CandidateIdentity {
  provider: "fixture";
  kind: "fixture";
}
export type ModelCandidate = LocalCandidate | CompatibleCandidate;
export type Candidate = ModelCandidate | AgentCandidate | FixtureCandidate;

/** A visual selection must be revalidated against live inventory at dispatch. */
export function visualCandidateIssue(candidate:Candidate,frames?:readonly VisualFrameDescriptor[]):string|null {
  if(candidate.provider==="d1-omni"){
    if(candidate.id!==d1Panel.id || candidate.model!==d1Panel.model || candidate.loaded!==true || candidate.vision!==true)
      return "Refresh the local D1 Omni visual decision service.";
    return frames?.length && frames.length<=24?null:"Attach 1–24 panel images or sampled video frames for D1.";
  }
  if(candidate.provider==="alpamayo"){
    if(candidate.model!==alpamayoVqa.model || candidate.revision!==alpamayoVqa.checkpoint || !candidate.loaded || !candidate.vision)
      return "Refresh the verified local Alpamayo scene Q&A bridge.";
    return alpamayoFrameIssue(frames);
  }
  if(candidate.provider!=="lmstudio")return "Visual evidence requires a local LM Studio image model.";
  if(candidate.vision===false)return "This model accepts text only. Choose an image-capable model.";
  if(candidate.vision!==true)return "LM Studio has not confirmed image input for this model. Refresh Local runtimes.";
  if(candidate.loaded!==true)return "Load this image model in LM Studio, then refresh Local runtimes.";
  return null;
}

export interface RuntimeInstance {
  parallelCapacity?:number;
  model: string;
  id: string;
  type: string | null;
  context: number | null;
  quantization: string | null;
}
interface ServerStatus {
  defaultChatJudgeIds?:string[];
  provider: LocalProvider|"alpamayo"|"d1-omni";
  title: string;
  address: string;
  checkedAt: string;
  models: LocalCandidate[];
  instances: RuntimeInstance[] | null;
}
export type RuntimeInventory = ServerStatus & ({online:true; error?:never} | {online:false; error:string});

export interface TokenReceipt {
  readonly tokens: number;
  readonly source: string;
  readonly contextTokens?: number;
}
export interface TokenCheck {
  candidate: Candidate;
  messages: ChatTurn[];
  cap?: number | null;
  signal?: AbortSignal;
  measureContext?: boolean;
  disableThinking?: boolean;
}
export type CheckInputBudget = (request: TokenCheck) => Promise<TokenReceipt | null>;
export type PlanningProgress =
  | {phase:"processing-prompt";percent:number;inputTokens?:number;cachedInputTokens?:number|null}
  | {phase:"generating";approximateOutputTokens:number|null};
export interface InvokeOptions {
  /** Dedicated local platform trace attachment, independent of candidate case reasoning. */
  onPlatformReasoning?:ProviderReasoningSink;
  onProviderReasoning?:ProviderReasoningSink;
  /** Verified, local frame bytes for the final candidate turn only. */
  visualFrames?:readonly VisualWireFrame[];
  sampling?: CandidateSampling;
  observeStart?: boolean;
  onPlanningProgress?: (progress:PlanningProgress) => void;
  onCandidateUsage?: (usage:CandidateUsage) => void;
  strictSchema?:boolean;
  /** Run-owned instructions shared across cases, excluding authored case messages. */
  sharedScenarioSystem?:string;
  signal: AbortSignal;
  structured?: OutputSchema | null;
  onText?: (text: string) => void;
  apiKey?: string;
  inputBudget?: TokenReceipt | null;
  planning?: boolean;
  judging?: boolean;
  maxTokens?: number;
}
export const startEvidenceValues = ["inventory-loaded", "inventory-unloaded", "loaded-instance", "runtime-load"] as const satisfies readonly UiStartEvidence[];
export type StartEvidence = typeof startEvidenceValues[number];
export interface InferenceTelemetry {
  start_evidence?: StartEvidence;
  residency_check_ms?: number;
  guardrail_ms?: number;
  template_check_ms?: number;
  latency_ms: number;
  /** Historical storage key for DASH elapsed time until the first visible output fragment. */
  first_token_ms: number | null;
  input_tokens: number | null;
  input_count_difference_within_budget?: true;
  cached_input_tokens?: number | null;
  output_tokens: number | null;
  /** Runtime-reported latency to the first generated token for this model prediction. */
  provider_first_token_ms?: number | null;
  /** The runtime identified the requested instance and returned a single prediction. */
  provider_ttft_scope?: "single-prediction";
  reasoning_tokens?: number | null;
  tokens_per_second?: number | null;
  load_ms?: number | null;
  model_instance_id?: string | null;
  load_ns?: number | null;
  prompt_ns?: number | null;
  generation_ns?: number | null;
  runtime_stop_reason?: string;
  reasoning_control?: string;
  reasoning_content_present?: boolean;
}
export interface InferenceResult {
  panelDecision?:PanelDecisionReceipt;
  output: string;
  finishReason: string | null;
  reportedFinishReason?: string | null;
  telemetry: InferenceTelemetry;
}
// Callers that depend on a verified budget reject this result. The case recorder
// can still retain a confirmed answer. Keep its content out of error serialization.
export class ConfirmedInputMismatch extends Error {
  readonly #response: InferenceResult;
  constructor(response: InferenceResult, expectedTokens: number) {
    super(`LM Studio reported ${response.telemetry.input_tokens ?? "unknown"} input tokens after verifying ${expectedTokens}. The run cannot be scored. Check the model's runtime and template.`);
    this.#response = response;
  }
  get response(): InferenceResult { return this.#response; }
}
export type ModelLoadReceipt = {status:"already-loaded"|"loaded";instanceId:string}|{status:"unconfirmed"};
export interface RuntimeAdapters {
  agentProviderAdapters?:AgentProviderRegistry;
  checkAgent?(candidate:AgentCandidate,apiKey:string|undefined,signal:AbortSignal):Promise<AgentDeploymentLimits|void>;
  invokeAgent?(candidate:AgentCandidate,input:string,options:AgentInvokeOptions):Promise<AgentInferenceResult>;
  probeChatJudge?(judge:LocalCandidate,signal:AbortSignal):Promise<void>;
  loadLocalModel?(nativeKey:string):Promise<ModelLoadReceipt>;
  discover(): Promise<RuntimeInventory[]>;
  invoke(candidate: ModelCandidate, messages: ChatTurn[], options: InvokeOptions): Promise<InferenceResult>;
  expertLogStage?(candidate:ModelCandidate,messages:ChatTurn[],options:InvokeOptions):Promise<InferenceResult>;
  reportStage?(candidate: ModelCandidate, messages: ChatTurn[], options: InvokeOptions): Promise<InferenceResult>;
  checkInputBudget?: CheckInputBudget;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
export function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
export function modelPredictionTtft(candidate:Candidate|undefined, telemetry:Partial<InferenceTelemetry>|null|undefined):number|null {
  if(candidate?.kind!=="model" || telemetry?.provider_ttft_scope!=="single-prediction" ||
      telemetry.model_instance_id!==candidate.model)return null;
  return finite(telemetry.provider_first_token_ms);
}
export function runtimeSecondsToMs(seconds:unknown):number|null {
  const value=finite(seconds);
  return value===null?null:finite(value*1000);
}
export function reportedTokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Cache reads are a subset of the complete input for one provider request. */
export function cachedInputTokenCount(input: unknown, cached: unknown): number | null {
  const total = reportedTokenCount(input);
  const reads = reportedTokenCount(cached);
  return total !== null && reads !== null && reads <= total ? reads : null;
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}


// OpenRouter documents these model families/versions and their minimum cacheable prefix lengths.
export const scenarioCacheSupport = {
  guideUrl: "https://openrouter.ai/docs/guides/best-practices/prompt-caching#anthropic-claude",
  baseUrl: "https://openrouter.ai/api/v1",
  models: ["claude-sonnet-4", "claude-sonnet-4.5", "claude-sonnet-4.6", "claude-sonnet-5", "claude-sonnet-5.5",
    "claude-opus-4", "claude-opus-4.1", "claude-opus-4.5", "claude-opus-4.6", "claude-opus-4.7", "claude-opus-4.8",
    "claude-opus-5", "claude-opus-5.5", "claude-haiku-4.5", "claude-haiku-5.5", "claude-fable-5", "claude-fable-5.1"]
    .map(model => "anthropic/" + model),
};

export function supportsScenarioCache(endpoint: string, model: string): boolean {
  return endpoint === scenarioCacheSupport.baseUrl && scenarioCacheSupport.models.includes(model);
}

export function isCandidate(value: unknown): value is Candidate {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.model !== "string") return false;
  if (value.parallelCapacity!==undefined && (value.provider!=="lmstudio" || !isPositiveInteger(value.parallelCapacity))) return false;
  if (value.loaded != null && typeof value.loaded !== "boolean") return false;
  if (value.loadIssue!==undefined && typeof value.loadIssue!=="string") return false;
  for (const field of ["reasoningOff", "nativeChat", "vision"]) {
    if (value[field] !== undefined && typeof value[field] !== "boolean") return false;
  }
  for (const field of ["revision", "parameterSize", "quantization"]) {
    if (value[field] != null && typeof value[field] !== "string") return false;
  }
  for (const field of ["contextTokens", "maxContextTokens", "maxOutputTokens"]) {
    if (value[field] != null && !isPositiveInteger(value[field])) return false;
  }
  if(value.samplingControls!==undefined && (!Array.isArray(value.samplingControls) || !value.samplingControls.every(k=>samplingKeys.some(key=>key===k))))return false;
  if(isAgentProvider(value.provider)){
    if(value.kind!=="agent" || typeof value.endpoint!=="string" || typeof value.keyRequired!=="boolean" ||
        typeof value.toolEvents!=="boolean" || (value.needsKey!==undefined && typeof value.needsKey!=="boolean"))return false;
    if(value.flow===undefined)return true;
    const flow=savedAgentFlow.safeParse(value.flow);
    return flow.success && matchesSavedAgentVersion(flow.data,value.endpoint,value.revision);
  }
  if (value.provider === "fixture") return value.kind === "fixture";
  if (value.kind !== "model") return false;
  if(value.provider==="d1-omni")return value.id===d1Panel.id && value.model===d1Panel.model;
  if (value.provider==="alpamayo")return value.id==="alpamayo/"+alpamayoVqa.model && value.model===alpamayoVqa.model && value.revision===alpamayoVqa.checkpoint;
  if (value.provider === "lmstudio" || value.provider === "ollama") return true;
  return value.provider === "compatible" && typeof value.endpoint === "string" && typeof value.keyRequired === "boolean" &&
    (value.cacheScenarioInstructions === undefined || typeof value.cacheScenarioInstructions === "boolean") &&
    (value.needsKey === undefined || typeof value.needsKey === "boolean") &&
    (value.section === "Frontier Labs" || value.section === "Fine-tuned" || value.section === "Hosted");
}

export function isModelCandidate(value: unknown): value is ModelCandidate {
  return isCandidate(value) && value.kind === "model";
}
