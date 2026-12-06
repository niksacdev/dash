import {homedir} from "node:os";
import {join} from "node:path";
import {z} from "zod";
import {d1Panel,nativePanelQuestions,decodePanelAnswers,panelTaskIssue} from "./automotive-visual-contract.cjs";
import {submissionLimit} from "./provider-errors.cjs";
import {readProviderJson} from "./provider-response.cjs";
import {isRecord,ProviderFailure,ProviderPreflightError,ProviderRejectedError,reportedTokenCount,type ChatTurn,type InvokeOptions,type InferenceResult,type RuntimeInventory} from "./runtime-types.cjs";
import {publicFrameLabel} from "./visual-cases.cjs";

const checkpointPath=()=>join(homedir(),".lmstudio","models",d1Panel.checkpoint);
const health=z.object({status:z.literal("healthy"),preload_in_progress:z.literal(false),loaded_models:z.object({
  decision:z.object({model:z.string(),model_kind:z.literal("decision"),adapter:z.null()}),
})});
const serviceFetch={redirect:"error",credentials:"omit",cache:"no-store"} as const;
export async function discoverD1Panel(signal:AbortSignal):Promise<RuntimeInventory|null>{
  try {
    const response=await fetch(d1Panel.origin+"/health",{...serviceFetch,signal});
    if(!response.ok){await response.body?.cancel();return null;}
    const status=health.safeParse(await readProviderJson(response,64*1024,signal));
    if(!status.success || status.data.loaded_models.decision.model!==checkpointPath())return null;
    return {provider:"d1-omni",title:"D1 Omni visual decisions",address:d1Panel.origin,online:true,checkedAt:new Date().toISOString(),instances:null,
      models:[{id:d1Panel.id,kind:"model",provider:"d1-omni",model:d1Panel.model,revision:null,quantization:"FP16",vision:true,loaded:true,samplingControls:[]}]};
  } catch {return null;}
}
const returned=z.object({model:z.string(),answers:z.unknown(),usage:z.unknown().optional(),
  error:z.null().optional(),refusal:z.union([z.literal(false),z.null(),z.literal("")]).optional()});
export async function invokeD1Panel(turns:ChatTurn[],options:InvokeOptions):Promise<InferenceResult>{
  if(options.maxTokens!==undefined || options.inputBudget)throw new ProviderPreflightError(d1Panel.tokenCapIssue);
  const issue=panelTaskIssue(turns,options.structured);
  if(issue)throw new ProviderPreflightError(issue);
  const frames=options.visualFrames;
  if(!frames?.length || frames.some(f=>!f.dataUrl.startsWith("data:image/jpeg;base64,")))throw new ProviderPreflightError("D1 panel inspection needs the saved normalized images for this case.");
  if(Object.values(options.sampling ?? {}).some(v=>v!==undefined))throw new ProviderPreflightError("Reset sampling overrides for native D1 decisions.");
  const started=performance.now();
  const ready=await discoverD1Panel(AbortSignal.any([options.signal,AbortSignal.timeout(2500)]));
  options.signal.throwIfAborted();
  if(!ready)throw new ProviderPreflightError("The selected D1 Omni checkpoint is unavailable. Start its local MLX decision service and refresh Local runtimes.");
  const dispatch=performance.now();
  const signal=AbortSignal.any([options.signal,AbortSignal.timeout(180000)]);
  const request={model:checkpointPath(),state:{turns,frames:frames.map(publicFrameLabel)},questions:nativePanelQuestions(),images:frames.map(f=>f.dataUrl)};
  let response:Response;
  try{response=await fetch(d1Panel.origin+"/v1/decisions",{...serviceFetch,method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(request),signal});}
  catch{signal.throwIfAborted();throw new ProviderFailure("The D1 connection ended after dispatch. Inspect local service activity before retrying.");}
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    if(response.status===429)throw submissionLimit(response,"model_submission","The local model endpoint rate limited this request (HTTP 429). Check its available capacity.");
    if([400,404,413,415,422].includes(response.status))throw new ProviderRejectedError("D1 rejected the panel request (HTTP "+response.status+"). Inspect the saved task and frames.");
    throw new ProviderFailure("The D1 service returned HTTP "+response.status+". Inspect local service activity before retrying.");
  }
  const result=returned.safeParse(await readProviderJson(response,64*1024,signal));
  if(!result.success || result.data.model!==checkpointPath())throw new ProviderFailure("The native service did not return the selected D1 checkpoint identity.");
  const decoded=decodePanelAnswers(result.data.answers);
  if(!decoded)throw new ProviderFailure("D1 returned an incomplete or inconsistent set of native panel decisions. No inventory could be confirmed.");
  const output=JSON.stringify(decoded.output);
  const usage=isRecord(result.data.usage)?result.data.usage:{};
  const input=reportedTokenCount(usage.input_tokens),generated=reportedTokenCount(usage.output_tokens);
  return {output,panelDecision:decoded.receipt,finishReason:"completed",reportedFinishReason:null,
    telemetry:{latency_ms:Math.round(performance.now()-dispatch),first_token_ms:null,input_tokens:input,output_tokens:generated,
      model_instance_id:d1Panel.checkpoint,start_evidence:"inventory-loaded",residency_check_ms:Math.round(dispatch-started)}};
}
