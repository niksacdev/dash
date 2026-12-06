import {alpamayoVqa} from "./alpamayo-contract.cjs";
import {submissionLimit} from "./provider-errors.cjs";
import {readProviderJson} from "./provider-response.cjs";
import {isRecord,ProviderPreflightError,ProviderFailure,ProviderRejectedError,reportedTokenCount,
  type LocalCandidate,type RuntimeInventory,type InferenceResult,type InvokeOptions} from "./runtime-types.cjs";

export async function discoverAlpamayo(signal:AbortSignal):Promise<RuntimeInventory|null>{
  try{
    const response=await fetch(alpamayoVqa.origin+"/v1/models",{redirect:"error",credentials:"omit",cache:"no-store",signal});
    if(!response.ok){await response.body?.cancel();return null;}
    const data=await readProviderJson(response,8192,signal);
    if(data.object!=="list" || !Array.isArray(data.data) || data.data.length!==1)return null;
    const model:unknown=data.data[0];
    if(!isRecord(model) || model.id!==alpamayoVqa.model || model.object!=="model" || model.owned_by!=="local-mlx-vqa")return null;
    const proof=model.dash_visual;
    if(!isRecord(proof) || proof.protocol!==1 || proof.operation!=="scene-vqa" || proof.ready!==true ||
        proof.checkpoint!==alpamayoVqa.checkpoint || proof.runtime!==alpamayoVqa.runtime ||
        !Array.isArray(proof.inputs) || !proof.inputs.includes("image") || !proof.inputs.includes("six-camera-four-frame"))return null;
    const candidate:LocalCandidate={id:"alpamayo/"+alpamayoVqa.model,provider:"alpamayo",kind:"model",
      model:alpamayoVqa.model,revision:alpamayoVqa.checkpoint,vision:true,loaded:true,
      maxOutputTokens:alpamayoVqa.maxOutputTokens,samplingControls:[]};
    return {provider:"alpamayo",title:"Alpamayo scene Q&A",online:true,checkedAt:new Date().toISOString(),
      address:alpamayoVqa.origin,instances:null,models:[candidate]};
  }catch{return null;}
}

export async function invokeAlpamayo(messages:unknown[],options:InvokeOptions):Promise<InferenceResult>{
  const maxTokens=options.maxTokens??alpamayoVqa.maxOutputTokens;
  if(!Number.isSafeInteger(maxTokens) || maxTokens<1 || maxTokens>alpamayoVqa.maxOutputTokens)
    throw new ProviderPreflightError("Alpamayo scene Q&A supports an output cap from 1 to 512 tokens.");
  if(options.structured || Object.values(options.sampling??{}).some(value=>value!==undefined))
    throw new ProviderPreflightError("Choose plain text and runtime sampling defaults for Alpamayo scene Q&A.");
  const start=performance.now();
  const verified=await discoverAlpamayo(AbortSignal.any([options.signal,AbortSignal.timeout(2000)]));
  options.signal.throwIfAborted();
  if(!verified)throw new ProviderPreflightError("The verified local Alpamayo scene Q&A bridge is unavailable. Start the bridge and refresh Local runtimes.");
  const ready=performance.now();
  const signal=AbortSignal.any([options.signal,AbortSignal.timeout(180000)]);
  let response:Response;
  try{
    response=await fetch(alpamayoVqa.origin+"/v1/chat/completions",{method:"POST",redirect:"error",credentials:"omit",signal,
      headers:{"Content-Type":"application/json"},body:JSON.stringify({model:alpamayoVqa.model,messages,stream:false,max_tokens:maxTokens})});
  }catch{
    signal.throwIfAborted();
    throw new ProviderFailure("The local Alpamayo connection ended. Check bridge activity before starting another run.");
  }
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    if(response.status===429)throw submissionLimit(response,"model_submission","The local model endpoint rate limited this request (HTTP 429). Check its available capacity.");
    if([400,404,413,415,422].includes(response.status))
      throw new ProviderRejectedError("Alpamayo rejected the scene request (HTTP "+response.status+"). Check the camera frames and bridge availability.");
    throw new ProviderFailure("The Alpamayo bridge returned HTTP "+response.status+". Inspect its activity before another run.");
  }
  const result=await readProviderJson(response,64*1024,signal);
  const choice=Array.isArray(result.choices)&&result.choices.length===1?result.choices[0]:null;
  if(result.object!=="chat.completion" || result.model!==alpamayoVqa.model || !isRecord(choice) ||
      !isRecord(choice.message) || choice.message.role!=="assistant" || typeof choice.message.content!=="string" || !choice.message.content.trim())
    throw new ProviderFailure("Alpamayo did not return a valid scene answer and model identity. Inspect the bridge before another run.");
  const usage=isRecord(result.usage)?result.usage:{};
  const input=reportedTokenCount(usage.prompt_tokens),output=reportedTokenCount(usage.completion_tokens);
  const finish=typeof choice.finish_reason==="string"?choice.finish_reason:null;
  options.onText?.(choice.message.content);
  if(input!==null || output!==null)
    options.onCandidateUsage?.({...(input!==null && {inputTokens:input}),...(output!==null && {outputTokens:output})});
  return {output:choice.message.content,finishReason:finish,reportedFinishReason:finish,
    telemetry:{latency_ms:Math.round(performance.now()-ready),first_token_ms:null,
      input_tokens:input,output_tokens:output,model_instance_id:alpamayoVqa.model,
      residency_check_ms:Math.round(ready-start),start_evidence:"inventory-loaded"}};
}
