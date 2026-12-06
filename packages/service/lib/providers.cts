import {lmStudioReasoning} from "./lmstudio-reasoning.cjs";
import {supportedSampling,type CandidateSampling} from "./candidate-sampling.cjs";
import {loadSdkModel,type LoadedHandle} from "./lmstudio-load.cjs";
import { checkInputBudget, invokeBudgeted, invokeJudge, invokePlanner } from "./token-budget.cjs";
import { readProviderJson, parseProviderObject, providerChunks } from "./provider-response.cjs";
import {submissionLimit,httpGuidance, reportsTemplateFailure, templateAdvice, visualIdentityChanged, visualIdentityMissing} from "./provider-errors.cjs";
import {publicFrameLabel} from "./visual-cases.cjs";
import {d1ChatLoadIssue} from "./automotive-visual-contract.cjs";
import {discoverD1Panel,invokeD1Panel} from "./d1-panel-provider.cjs";
import {alpamayoChatIssue} from "./alpamayo-contract.cjs";
import {discoverAlpamayo,invokeAlpamayo} from "./alpamayo-provider.cjs";
import {VISUAL_FRAME_LIMIT,type VisualWireFrame} from "./visual-evidence.cjs";
import { visualCandidateIssue, ProviderFailure, ProviderPreflightError, ProviderRejectedError, isRecord, finite, runtimeSecondsToMs, errorText, isPositiveInteger, cachedInputTokenCount, reportedTokenCount, supportsScenarioCache, type StartEvidence, type LocalProvider, type LocalCandidate, type RuntimeInstance,
  type RuntimeInventory, type ModelLoadReceipt, type ModelCandidate, type InvokeOptions, type ChatTurn, type InferenceResult, type InferenceTelemetry } from "./runtime-types.cjs";
export { checkInputBudget };
export async function probeChatJudge(judge:LocalCandidate,signal:AbortSignal):Promise<void> {
  const receipt=await checkInputBudget({candidate:judge,measureContext:true,signal,
    messages:[{role:"user",content:"Check the scoring rubric."}],disableThinking:judge.reasoningOff});
  if(!receipt?.contextTokens)throw new ProviderPreflightError("The runtime did not report its active judge context.");
}

const localProviders = ["ollama", "lmstudio"] as const;
const servers: Record<LocalProvider,string> = {
  ollama: "http://127.0.0.1:11434", lmstudio: "http://127.0.0.1:1234",
};
const titles = { ollama: "Ollama", lmstudio: "LM Studio" };
import {agentProviderAdapters as registry,agentRuntimeOperations} from "./agent-provider-registry.cjs";
export const {agentProviderAdapters,invokeAgent,checkAgent}=agentRuntimeOperations(registry);
export const settings = { temperature: 0, maxTokens: 2048 };

function entries(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || !value.every(isRecord)) throw Error("Provider returned an invalid model or response list.");
  return value;
}
const string = (value: unknown): string | null => typeof value === "string" ? value : null;
const tokens = (value: unknown): number | null => isPositiveInteger(value) ? value : null;
function modelId(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 300) throw Error("Invalid model ID");
  return value;
}
function httpFailure(response:Response,message:string,submitted:boolean):Error {
  const status=response.status;
  if(submitted && status===429)return submissionLimit(response,"model_submission",message);
  // A timeout or server error does not confirm that generation was rejected.
  return [400,401,403,404,405,413,415,422,429].includes(status) ? new ProviderRejectedError(message) : new ProviderFailure(message);
}
async function hasTemplateError(response: Response): Promise<boolean> {
  try {
    const data = await readProviderJson(response, 16384);
    const msg = (isRecord(data.error) ? data.error.message : undefined) ?? data.message ?? data.error;
    return reportsTemplateFailure(msg);
  } catch { return false; }
}
async function request(provider: LocalProvider, route: string, options: RequestInit = {}, strictSchema=false): Promise<Response> {
  let response:Response;
  try {
    response=await fetch(servers[provider] + route, { ...options, redirect:"error" });
  } catch (error) {
    options.signal?.throwIfAborted();
    if (isRecord(error) && isRecord(error.cause) && error.cause.code==="ECONNREFUSED")
      throw new ProviderPreflightError(titles[provider]+" refused the local connection. Start the local server and refresh Local runtimes.");
    throw new ProviderFailure(titles[provider]+" connection failed. Check Local runtimes and the server activity.");
  }
  if (!response.ok) {
    let advice=httpGuidance(response.status);
    if (options.method==="POST" && [400,422].includes(response.status) && route.includes("chat")) {
      if (await hasTemplateError(response)) advice=templateAdvice;
      else if (strictSchema) advice="Check that the selected model accepts JSON Schema, or approve a plain-text revision.";
    } else await response.body?.cancel().catch(()=>{});
    throw httpFailure(response,titles[provider]+" "+route+" returned HTTP "+response.status+". "+advice,options.method==="POST");
  }
  return response;
}

function isRemoteModel(row:Record<string,unknown>,id:string):boolean {
  return !!(row.remote_host || row.remote_model || /(?:^|[:/-])cloud(?:$|[:/])/i.test(id));
}
interface NativeModel {
  key: string; publisher?:string; type: string | null; remote:boolean; quantization: string | null; parameterSize: string | null;
  maxContextTokens: number | null; maxOutputTokens: number | null; vision?:boolean; reasoningOff: boolean; instances: RuntimeInstance[];
}
function nativeModel(raw: Record<string,unknown>): NativeModel {
  const key = modelId(raw.key), type = string(raw.type);
  const quantization = isRecord(raw.quantization) ? string(raw.quantization.name) : null;
  const vision=isRecord(raw.capabilities)?raw.capabilities.vision:undefined;
  const reasoning = isRecord(raw.capabilities) ? raw.capabilities.reasoning : null;
  const modes = isRecord(reasoning) ? reasoning.allowed_options : null;
  const instances=entries(raw.loaded_instances);
  const remote=isRemoteModel(raw,key) || instances.some(i=>isRemoteModel(i,modelId(i.id)));
  const publisher=string(raw.publisher);
  return { key, type, remote, quantization,...(typeof vision==="boolean" && {vision}),...(publisher && /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(publisher) && {publisher}), parameterSize:string(raw.params_string), maxContextTokens:tokens(raw.max_context_length),
    maxOutputTokens:tokens(raw.max_output_tokens), reasoningOff:Array.isArray(modes) && modes.includes("off"),
    instances:instances.map(i=>{
      const config=isRecord(i.config)?i.config:{};
      return {model:key,type,id:modelId(i.id),quantization,context:tokens(config.context_length),
        ...(type==="llm" && isPositiveInteger(config.parallel) && {parallelCapacity:config.parallel})};
    }),
  };
}
async function nativeInventory(signal = AbortSignal.timeout(3000)):Promise<NativeModel[]> {
  const response=await request("lmstudio","/api/v1/models",{signal});
  const rows=entries((await readProviderJson(response,4_000_000,signal)).models);
  return rows.map(nativeModel);
}

function localLoadKey(value:string):boolean {
  return !!value && value.length<=300 && value===value.trim() && !/[\u0000-\u001f\u007f\\]/u.test(value) &&
    !value.startsWith("/") && !value.includes("://") && !value.split("/").some(part=>!part || part==="." || part==="..");
}
function nativeSelection(catalog:NativeModel[],key:string):NativeModel {
  const issue=d1ChatLoadIssue(key);
  if(issue)throw new ProviderPreflightError(issue);
  const matches=catalog.filter(m=>m.key===key);
  if (matches.length!==1 || matches[0].remote || matches[0].type!=="llm" || !localLoadKey(key))
    throw Error("Choose a downloaded chat model from the current LM Studio inventory.");
  return matches[0];
}
async function loadVerified(key:string):Promise<ModelLoadReceipt> {
  let catalog:NativeModel[];
  try { catalog=await nativeInventory(); }
  catch (error) {
    if (error instanceof ProviderFailure) throw error;
    throw Error("DASH could not verify the native LM Studio inventory. Check the local server on port 1234 or load the model in LM Studio, then refresh Local runtimes.");
  }
  const current=nativeSelection(catalog,key);
  if (current.instances.length) return {status:"already-loaded",instanceId:current.instances[0].id};
  if(catalog.some(m=>m.instances.some(i=>i.id===key)))
    throw Error("Another LM Studio model is using this instance name. Choose a different model or rename that instance in LM Studio, then refresh Local runtimes.");
  let acknowledged:LoadedHandle|undefined;
  try {
    acknowledged=await loadSdkModel(key);
  } catch {
    // The SDK may lose the acknowledgement after loading. Only inventory reads follow.
  }
  try {
    const refreshed=nativeSelection(await nativeInventory(),key);
    const instance=acknowledged ? refreshed.instances.find(i=>acknowledged.modelKey===key && i.id===acknowledged.identifier) : refreshed.instances[0];
    if (instance) return {status:"loaded",instanceId:instance.id};
  } catch { /* The request may have succeeded while the server became unreachable. */ }
  return {status:"unconfirmed"};
}
let loading:{key:string;task:Promise<ModelLoadReceipt>}|null=null;
export function loadLocalModel(key:string):Promise<ModelLoadReceipt> {
  if (!localLoadKey(key)) return Promise.reject(Error("Invalid local model key."));
  if (loading) {
    if (loading.key===key) return loading.task;
    return Promise.reject(Error("Wait for the current LM Studio load to finish."));
  }
  const task=loadVerified(key).finally(()=>{loading=null;});
  loading={key,task};
  return task;
}

async function inventory(provider: LocalProvider): Promise<RuntimeInventory> {
  const ollama = provider === "ollama";
  const status = { provider, title:titles[provider], address:servers[provider] };
  try {
    let nativeModels: NativeModel[] | null = null;
    if (!ollama) {
      try { nativeModels=await nativeInventory(); }
      catch { /* Older LM Studio servers can still expose the compatible inventory. */ }
    }
    let available:Record<string,unknown>[];
    try {
      const response=await request(provider,ollama?"/api/tags":"/v1/models",{signal:AbortSignal.timeout(2500)});
      const data=await readProviderJson(response,4_000_000);
      available=entries(ollama?data.models:data.data);
    } catch(error) {
      if (!nativeModels) throw error;
      available=[];
    }
    if (nativeModels) {
      const identifiers=new Set(available.map(item=>item.id));
      for (const m of nativeModels.filter(m=>m.type==="llm" && !m.remote)) {
        if (!identifiers.has(m.key) && !m.instances.some(i=>identifiers.has(i.id))) available.push({id:m.key});
      }
    }
    let running: Map<string, number | null> | null = null;
    if (ollama && available.length) {
      try {
        const active=await request(provider,"/api/ps",{signal:AbortSignal.timeout(2000)});
        running=new Map(entries((await readProviderJson(active,4_000_000)).models).map(m=>[modelId(m.name || m.model),tokens(m.context_length)]));
      } catch { /* Older Ollama runtimes may lack active inventory. */ }
    }
    const models:LocalCandidate[]=[];
    for (const m of available) {
      const name=string(ollama ? m.name : m.id);
      if (isRemoteModel(m,name ?? "")) continue;
      const id=modelId(name);
      const matches=nativeModels?.filter(row=>row.key===id || row.instances.some(i=>i.id===id));
      if (matches?.some(row=>row.remote || (row.type!==null && row.type!=="llm"))) continue;
      const meta=matches?.length===1?matches[0]:undefined;
      const instance=meta?.instances.find(i=>i.id===id) ?? meta?.instances[0];
      const model=instance?.id ?? id;
      if (models.some(c=>c.model===model)) continue;
      const details=isRecord(m.details)?m.details:{};
      const loadIssue=!ollama ? d1ChatLoadIssue(meta?.key ?? id) : undefined;
      models.push({
        ...(loadIssue && {loadIssue}),
        id:provider+"/"+id, kind:"model", provider, model,samplingControls:supportedSampling({provider}), revision:string(m.digest),
        ...(meta?.type==="llm" && localLoadKey(meta.key) && {nativeKey:meta.key,...(meta.publisher && {nativePublisher:meta.publisher})}),
        ...(ollama && typeof details.family==="string" && details.family.trim() && {ollamaFamily:details.family.trim().toLowerCase().slice(0,80)}),
        parameterSize:meta?.parameterSize ?? string(details.parameter_size),
        quantization:string(details.quantization_level) ?? meta?.quantization ?? null,
        loaded:ollama ? running?.has(model) ?? null : meta ? meta.instances.length > 0 : null,
        ...(instance?.parallelCapacity && {parallelCapacity:instance.parallelCapacity}),
        contextTokens:(ollama ? running?.get(model) : instance?.context) ?? null,
        maxOutputTokens:meta?.maxOutputTokens ?? tokens(m.max_output_tokens), maxContextTokens:meta?.maxContextTokens ?? null,
        ...(meta?.type==="llm" && meta.vision!==undefined && {vision:meta.vision}),
        nativeChat:!!meta, reasoningOff:meta?.reasoningOff===true,
      });
      if (models.length===200) break;
    }
    return {...status,checkedAt:new Date().toISOString(),online:true,models,instances:nativeModels?.filter(m=>!m.remote).flatMap(m=>m.instances) ?? null};
  } catch(error) {
    return {...status,checkedAt:new Date().toISOString(),online:false,models:[],instances:null,error:errorText(error)};
  }
}
export async function discover(): Promise<RuntimeInventory[]> {
  const [local,scene,d1]=await Promise.all([Promise.all(localProviders.map(inventory)),discoverAlpamayo(AbortSignal.timeout(800)),discoverD1Panel(AbortSignal.timeout(800))]);
  return [...local,...(scene?[scene]:[]),...(d1?[d1]:[])];
}
function httpSampling(sampling?:CandidateSampling) {
  return {temperature:sampling?.temperature ?? settings.temperature,
    ...(sampling?.topP!==undefined && {top_p:sampling.topP}),...(sampling?.topK!==undefined && {top_k:sampling.topK})};
}

async function nativeDataset(candidate: ModelCandidate, messages: ChatTurn[], signal: AbortSignal, maxTokens: number, sampling?:CandidateSampling, onReasoning?:InvokeOptions["onProviderReasoning"]): Promise<InferenceResult> {
  if (messages.length !== 2 || messages[0].role !== "system" || messages[1].role !== "user") throw new ProviderPreflightError("LM Studio native chat requires a system turn followed by a user turn.");
  const start = performance.now();
  const options = {
    model: candidate.model,
    ...(candidate.reasoningOff ? { reasoning:"off" } : {}),
    store: false,
    stream: false,
    ...httpSampling(sampling),
    max_output_tokens: maxTokens,
    system_prompt: messages[0].content,
    input: messages[1].content,
  };
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(180000)]);
  const response = await request("lmstudio", "/api/v1/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
    signal: deadline,
  });
  const payload = await readProviderJson(response, 4_000_000,deadline);
  const items=entries(payload.output);
  const output = items.map(item => item.type === "message" ? string(item.content) ?? "" : "").join("");
  const singlePrediction=payload.model_instance_id===candidate.model && !items.some(item=>item.type==="tool_call" || item.type==="invalid_tool_call");
  if(onReasoning && singlePrediction){
    const reasoning=lmStudioReasoning(onReasoning);
    for(const item of items)if(item.type==="reasoning")reasoning?.append(item.content,true);
    reasoning?.publish();
  }
  const stats = isRecord(payload.stats) ? payload.stats : {};
  const loadSeconds = finite(stats.model_load_time_seconds);
  return {
    output,
    reportedFinishReason: string(stats.stop_reason) ?? null,
    finishReason:
      (finite(stats.total_output_tokens) ?? -1) >= maxTokens
        ? "length"
        : null,
    telemetry: {
      latency_ms: Math.round(performance.now() - start),
      first_token_ms: null,
      ...(singlePrediction && {provider_ttft_scope:"single-prediction" as const}),
      provider_first_token_ms:singlePrediction?runtimeSecondsToMs(stats.time_to_first_token_seconds):null,
      input_tokens: reportedTokenCount(stats.input_tokens),
      output_tokens: finite(stats.total_output_tokens),
      reasoning_tokens: finite(stats.reasoning_output_tokens),
      tokens_per_second: finite(stats.tokens_per_second),
      load_ms:
        loadSeconds === null
          ? null
          : loadSeconds * 1000,
      model_instance_id:
        typeof payload.model_instance_id === "string"
          ? payload.model_instance_id
          : null,
    },
  };
}
async function residencyAtDispatch(candidate:LocalCandidate, signal:AbortSignal):Promise<StartEvidence|undefined> {
  if (candidate.provider === "lmstudio") {
    const rows = (await nativeInventory(signal)).filter(row =>
      row.key === candidate.model || row.instances.some(instance => instance.id === candidate.model));
    if (rows.length !== 1 || rows[0].remote || rows[0].type !== "llm") return;
    if (candidate.nativeKey && rows[0].key !== candidate.nativeKey) return;
    return rows[0].instances.length ? "inventory-loaded" : "inventory-unloaded";
  }
  const response = await request("ollama", "/api/ps", {signal});
  const rows = entries((await readProviderJson(response, 4_000_000, signal)).models);
  const names = rows.map(row => modelId(row.name ?? row.model));
  return names.includes(candidate.model) ? "inventory-loaded" : "inventory-unloaded";
}

// Retain the validated text turns as the recorded public input. Expand the final
// turn only at the local HTTP boundary, using the stored frame order for every lane.
function withVisualFrames(messages:ChatTurn[],frames:readonly VisualWireFrame[]) {
  const last=messages.at(-1);
  if(!frames.length || frames.length>VISUAL_FRAME_LIMIT || last?.role!=="user")
    throw new ProviderPreflightError("Attach at least one image and end the case with a user question.");
  const content:({type:"text";text:string}|{type:"image_url";image_url:{url:string}})[]=[{type:"text",text:last.content}];
  frames.forEach((frame,index)=>{
    if(!frame.dataUrl.startsWith("data:image/jpeg;base64,"))
      throw new ProviderPreflightError("Reattach the evidence. The local frame has an unsupported format.");
    const label=publicFrameLabel(frame,index);
    content.push({type:"text",text:label},{type:"image_url",image_url:{url:frame.dataUrl}});
  });
  return [...messages.slice(0,-1),{role:"user",content}];
}

async function verifyResidentVision(candidate:ModelCandidate,options:InvokeOptions):Promise<number>{
  const start=performance.now();
  const signal=AbortSignal.any([options.signal,AbortSignal.timeout(3000)]);
  let rows:NativeModel[];
  try { rows=await nativeInventory(signal); }
  catch {
    options.signal.throwIfAborted();
    throw new ProviderPreflightError("DASH could not verify the loaded image model. Refresh Local runtimes and retry.");
  }
  const matches=rows.filter(row=>row.instances.some(i=>i.id===candidate.model));
  const [model]=matches;
  if(matches.length!==1 || model.type!=="llm" || model.remote || model.vision!==true ||
      (candidate.provider==="lmstudio" && candidate.nativeKey && candidate.nativeKey!==model.key))
    throw new ProviderPreflightError("The selected image model is no longer confirmed as loaded. Refresh Local runtimes and select a loaded image model.");
  return Math.round(performance.now()-start);
}

export async function invoke(candidate:ModelCandidate, messages:ChatTurn[], options:InvokeOptions):Promise<InferenceResult> {
  if(candidate.provider==="lmstudio"){
    const issue=d1ChatLoadIssue(candidate.nativeKey ?? candidate.model);
    if(issue)throw new ProviderPreflightError(issue);
  }
  if(options.visualFrames!==undefined){
    const issue=visualCandidateIssue(candidate,options.visualFrames);
    if(issue)throw new ProviderPreflightError(issue);
    if(options.inputBudget || options.judging || options.planning)
      throw new ProviderPreflightError("Use visual evidence for candidate inference with the runtime input budget.");
    if(candidate.provider==="d1-omni")return invokeD1Panel(messages,options);
    if(candidate.provider==="alpamayo"){
      const turnIssue=alpamayoChatIssue(messages);
      if(turnIssue)throw new ProviderPreflightError(turnIssue);
      return invokeAlpamayo(withVisualFrames(messages,options.visualFrames),options);
    }
    const lookup=await verifyResidentVision(candidate,options);
    const result=await invokeRequest(candidate,messages,options);
    result.telemetry.residency_check_ms=lookup;
    result.telemetry.start_evidence="inventory-loaded";
    return result;
  }
  if(candidate.provider==="d1-omni")throw new ProviderPreflightError("Attach panel evidence for the native D1 decision operation.");
  if(candidate.provider==="alpamayo")throw new ProviderPreflightError("Attach visual evidence for Alpamayo scene Q&A.");
  if (!options.observeStart || candidate.provider === "compatible" || options.inputBudget || options.planning || options.judging)
    return invokeRequest(candidate, messages, options);
  const started = performance.now();
  const deadline = AbortSignal.any([options.signal, AbortSignal.timeout(500)]);
  let evidence:StartEvidence|undefined;
  try { evidence = await residencyAtDispatch(candidate, deadline); }
  catch { /* Older or busy runtimes can still accept the prediction. */ }
  if (options.signal.aborted) throw new ProviderPreflightError("Prediction canceled before dispatch during the runtime check.");
  const lookup = Math.round(performance.now() - started);
  const result = await invokeRequest(candidate, messages, options);
  result.telemetry.residency_check_ms = lookup;
  // LM Studio's native chat receipt reports model_load_time_seconds for a load during this request.
  if (candidate.provider === "lmstudio" && typeof result.telemetry.load_ms === "number" &&
      Number.isFinite(result.telemetry.load_ms) && result.telemetry.load_ms >= 0) evidence = "runtime-load";
  if (evidence) result.telemetry.start_evidence = evidence;
  return result;
}

async function invokeRequest(candidate: ModelCandidate, messages: ChatTurn[], { signal, visualFrames, structured, strictSchema, onText, onCandidateUsage, onProviderReasoning, onPlatformReasoning, apiKey, sharedScenarioSystem, inputBudget, planning, onPlanningProgress, judging, sampling, maxTokens = settings.maxTokens }: InvokeOptions): Promise<InferenceResult> {
  if(candidate.provider==="d1-omni")throw new ProviderPreflightError("D1 requires its native visual decision operation.");
  if(candidate.provider==="alpamayo")throw new ProviderPreflightError("Alpamayo requires the visual scene Q&A connection.");
  const capture=candidate.provider==="lmstudio" && !judging && !planning ? onPlatformReasoning??onProviderReasoning : undefined;
  const explicitCache = candidate.provider === "compatible" && candidate.cacheScenarioInstructions === true;
  if (explicitCache && !supportsScenarioCache(candidate.endpoint, candidate.model))
    throw new ProviderPreflightError("Shared-instruction caching requires a supported Anthropic Claude model on the OpenRouter API.");
  if (inputBudget != null)
    return invokeBudgeted(candidate, messages, { inputBudget, maxTokens, signal, structured, onText, onCandidateUsage, sampling, onProviderReasoning:capture });
  if (judging && candidate.provider === "lmstudio")
    return invokeJudge(candidate, messages, { maxTokens, signal, structured, onProviderReasoning:onPlatformReasoning });
  if (planning && candidate.provider === "lmstudio")
    return invokePlanner(candidate, messages, { maxTokens, signal, structured, onPlanningProgress, onProviderReasoning:onPlatformReasoning });
  if (visualFrames===undefined && structured && !strictSchema && candidate.provider === "lmstudio" && candidate.nativeChat && messages.length === 2 && messages[0].role === "system" && messages[1].role === "user")
    return nativeDataset(candidate, messages, signal, maxTokens, sampling, capture);
  const native = candidate.provider === "ollama";
  const system = messages[0];
  const markSystem = explicitCache && sharedScenarioSystem?.trim() && system?.role === "system" &&
    system.content === sharedScenarioSystem;
  const body = native
    ? {
        model: candidate.model,
        messages,
        stream: true,
        ...(structured ? {format:structured} : {}),
        options: {
          ...httpSampling(sampling),
          num_predict: maxTokens,
        },
      }
    : {
        model: candidate.model,
        messages: visualFrames!==undefined ? withVisualFrames(messages,visualFrames) : markSystem ? [
          {role:"system", content:[{type:"text", text:system.content, cache_control:{type:"ephemeral"}}]},
          ...messages.slice(1),
        ] : messages,
        stream: true,
        ...(structured ? {response_format:{type:"json_schema", json_schema:{name:"case_output", schema:structured,...(strictSchema && {strict:true})}}} : {}),
        stream_options: { include_usage: true },
        ...httpSampling(sampling),
        max_tokens: maxTokens,
      };
  const start = performance.now();
  const options = {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(candidate.provider === "compatible" && apiKey ? { Authorization: "Bearer " + apiKey } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
  };
  let r:Response;
  if(candidate.provider==="compatible") {
    try { r=await fetch(candidate.endpoint+"/chat/completions",{...options,redirect:"error"}); }
    catch {
      options.signal.throwIfAborted();
      throw new ProviderFailure("Model endpoint connection failed. Check its configuration and activity before starting another request.");
    }
  } else r=await request(candidate.provider,native?"/api/chat":"/v1/chat/completions",options,strictSchema);
  if (!r.ok) {
    await r.body?.cancel().catch(()=>{});
    const formatHint=strictSchema && [400,415,422].includes(r.status) ? ". Check that the selected model accepts JSON Schema, or approve a plain-text revision." : "";
    throw httpFailure(r,"Model endpoint returned HTTP "+r.status+formatHint,true);
  }
  let output = "",
    first: number | null = null,
    ended = false,
    inputTokens: number | null = null,
    cachedInputTokens: number | null = null,
    outputTokens: number | null = null,
    bytes = 0;
  let timing: Pick<InferenceTelemetry, "load_ns" | "prompt_ns" | "generation_ns" | "model_instance_id"> = {},
    finishReason: string | null = null, reportedFinishReason: string | null = null;
  const reasoning=lmStudioReasoning(capture);
  let matchedModel=false,ambiguousReasoning=false;
  function line(raw: string): void {
    let text = raw.trim();
    if (!text) return;
    if (!native) {
      if (!text.startsWith("data:")) return;
      text = text.slice(5).trim();
      if (text === "[DONE]") {
        ended = true;
        return;
      }
    }
    const d = parseProviderObject(text);
    if (d.error) {
      // Streaming errors may echo authorization headers, model inputs or provider internals.
      throw new ProviderFailure(reportsTemplateFailure(d.error) ? templateAdvice : "Model provider reported an error during generation. Check the server activity before starting another request.");
    }
    if(visualFrames && d.model!==undefined){
      if(d.model!==candidate.model)
        throw new ProviderFailure(visualIdentityChanged);
      timing.model_instance_id=candidate.model;
    }
    const previousCache = cachedInputTokens;
    if (native && d.done === true) {
      ended = true;
      reportedFinishReason = string(d.done_reason) ?? null;
      finishReason = reportedFinishReason ?? "stop";
      inputTokens = reportedTokenCount(d.prompt_eval_count);
      cachedInputTokens = cachedInputTokenCount(inputTokens, d.prompt_eval_cached_count);
      outputTokens = reportedTokenCount(d.eval_count);
      timing = {
        load_ns: finite(d.load_duration),
        prompt_ns: finite(d.prompt_eval_duration),
        generation_ns: finite(d.eval_duration),
      };
    }
    const choice = !native && Array.isArray(d.choices) && isRecord(d.choices[0]) ? d.choices[0] : null;
    if(reasoning){
      if(d.model!==undefined){
        if(d.model===candidate.model)matchedModel=true;
        else ambiguousReasoning=true;
      }
      if(Array.isArray(d.choices) && (d.choices.length>1 || (choice?.index!==undefined && choice.index!==0)))ambiguousReasoning=true;
      if(!ambiguousReasoning && choice && isRecord(choice.delta))reasoning.append(choice.delta.reasoning_content);
    }
    if (choice && typeof choice.finish_reason === "string") finishReason = choice.finish_reason;
    if (!native && isRecord(d.usage)) {
      const statedInput = reportedTokenCount(d.usage.prompt_tokens);
      // A stream can report input and output in separate usage frames. Invalidate a
      // prefix count if a later frame replaces its denominator or rejects its value.
      if ("prompt_tokens" in d.usage && statedInput !== inputTokens) cachedInputTokens = null;
      inputTokens = statedInput ?? inputTokens;
      const details = d.usage.prompt_tokens_details;
      if (isRecord(details) && "cached_tokens" in details) {
        const total = "prompt_tokens" in d.usage ? statedInput : inputTokens;
        cachedInputTokens = cachedInputTokenCount(total, details.cached_tokens);
      }
      outputTokens = reportedTokenCount(d.usage.completion_tokens) ?? outputTokens;
    }
    if (onCandidateUsage && ((native && d.done===true) || (!native && isRecord(d.usage))) &&
        (inputTokens!==null || outputTokens!==null))
      onCandidateUsage({...(inputTokens!==null && {inputTokens}), ...(outputTokens!==null && {outputTokens}),
        ...((previousCache!==null || cachedInputTokens!==null) && {cachedInputTokens})});
    const delta = native ? d.message : choice?.delta;
    const chunk = isRecord(delta) ? delta.content : null;
    if (typeof chunk === "string" && chunk) {
      if (first===null) {
        first=performance.now()-start;
        onCandidateUsage?.({firstTokenMs:Math.round(first)});
      }
      output += chunk;
      // Never checkpoint a fragment as this visual candidate's text before it has identified itself.
      if(!visualFrames || timing.model_instance_id===candidate.model)onText?.(output);
    }
  }
  const decoder = new TextDecoder();
  const fragments:string[] = [];
  if (!r.body) throw Error("Provider returned an empty streaming response.");
  for await (const chunk of providerChunks(r.body,options.signal)) {
    bytes += chunk.byteLength;
    if (bytes > 4_000_000) throw Error("Provider response exceeds 4 MB");
    const lines = decoder.decode(chunk, {stream:true}).split("\n");
    const tail = lines.pop() ?? "";
    for (const item of lines) {
      fragments.push(item);
      line(fragments.join(""));
      fragments.length = 0;
      if (ended) break;
    }
    // Breaking the async iterator cancels its reader, even if the server keeps the socket open.
    if (ended) break;
    if (tail) fragments.push(tail);
  }
  if (!ended) {
    fragments.push(decoder.decode());
    line(fragments.join(""));
  }
  if (!ended)
    throw Error("Provider disconnected before completing the response");
  if(visualFrames && timing.model_instance_id!==candidate.model)throw new ProviderFailure(visualIdentityMissing);
  if(matchedModel && !ambiguousReasoning)reasoning?.publish();
  return {
    output,
    finishReason,
    reportedFinishReason: native ? reportedFinishReason : finishReason,
    telemetry: {
      latency_ms: Math.round(performance.now() - start),
      first_token_ms: first === null ? null : Math.round(first),
      input_tokens: inputTokens,
      cached_input_tokens: cachedInputTokens,
      output_tokens: outputTokens,
      ...timing,
    },
  };
}
export const expertLogStage=reportStage;
export async function reportStage(candidate: ModelCandidate, messages: ChatTurn[], options: InvokeOptions): Promise<InferenceResult> {
  if (!candidate.loaded || !["lmstudio", "ollama"].includes(candidate.provider))
    throw Error("Report agents require a loaded local model.");
  return invoke(candidate, messages, { ...options, planning: true });
}

