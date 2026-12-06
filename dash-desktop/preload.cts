import {contextBridge, ipcRenderer} from "electron";

type Command = keyof import("@dash/service/contracts").WorkspaceCommands;
type Reply<K extends Command> = Awaited<ReturnType<DashBridge[K]>>;

// Only explicit methods below can invoke the main process. IPC handlers enforce the same reply contract.
async function invoke<K extends Command>(command:K, ...args:Parameters<DashBridge[K]>):Promise<Reply<K>> {
  const channel="dash:"+command;
  try { return await ipcRenderer.invoke(channel,...args); }
  catch (error) {
    const prefix="Error invoking remote method '"+channel+"': ";
    const raw=error instanceof Error ? error.message : "";
    const reason=(raw.startsWith(prefix) ? raw.slice(prefix.length) : raw).replace(/^Error: /,"");
    if (reason==="No handler registered for '"+channel+"'") {
      throw Error("This action is unavailable in the running version of DASH. Save or copy your edits, quit DASH completely, then reopen it.");
    }
    throw Error(reason || "DASH could not confirm this action. Check the workspace before repeating it.");
  }
}

function isUsage(value:unknown):value is PlanningUsage {
  if (!value || typeof value !== "object") return false;
  const count = (n:unknown) => n === null || (typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
  return "inputTokens" in value && count(value.inputTokens) && "outputTokens" in value && count(value.outputTokens) &&
    (!("cachedInputTokens" in value) || (typeof value.cachedInputTokens==="number" && count(value.cachedInputTokens) &&
      typeof value.inputTokens==="number" && value.cachedInputTokens<=value.inputTokens)) &&
    "estimatedCostUsd" in value && (value.estimatedCostUsd === null || (typeof value.estimatedCostUsd === "number" &&
    Number.isFinite(value.estimatedCostUsd) && value.estimatedCostUsd >= 0));
}
function validPlanningProgress(value:unknown):boolean {
  if (!value || typeof value!=="object" || !("phase" in value)) return false;
  if (value.phase==="processing-prompt" && "percent" in value)
    return typeof value.percent==="number" && Number.isInteger(value.percent) && value.percent>=0 && value.percent<=100;
  return value.phase==="generating" && "approximateOutputTokens" in value && (value.approximateOutputTokens===null ||
    typeof value.approximateOutputTokens==="number" && Number.isSafeInteger(value.approximateOutputTokens) && value.approximateOutputTokens>=0);
}
function planningEnergy(value:unknown):UiDeviceEnergy|undefined {
  if (!value || typeof value!=="object" || !("scope" in value) || value.scope!=="Whole device" ||
      !("source" in value) || !(value.source===null || (typeof value.source==="string" && value.source.length<=240)) ||
      !("sampled_seconds" in value) || typeof value.sampled_seconds!=="number" || !Number.isFinite(value.sampled_seconds) || value.sampled_seconds<0 ||
      !("estimated_energy_j" in value) || !(value.estimated_energy_j===null || (typeof value.estimated_energy_j==="number" &&
        Number.isFinite(value.estimated_energy_j) && value.estimated_energy_j>=0 && value.sampled_seconds>0))) return undefined;
  return {scope:value.scope,source:value.source,sampled_seconds:value.sampled_seconds,estimated_energy_j:value.estimated_energy_j};
}
function isPlanningEvent(value:unknown):value is Omit<UiPlanningEvent,"energy"> & {energy?:unknown} {
  return typeof value==="object" && value!==null &&
    "mode" in value && (value.mode==="quick" || value.mode==="dataset" || value.mode==="grader") &&
    "requestId" in value && typeof value.requestId==="string" &&
    "queryId" in value && typeof value.queryId==="string" &&
    "provider" in value && ["openai","lmstudio","ollama"].some(p=>p===value.provider) &&
    Object.entries(value).every(([key,v]) => !["startedAt","elapsedMs","discoveryMs","firstTokenMs","modelTtftMs","firstVisibleOutputMs","tokensPerSecond"].includes(key) ||
      (typeof v==="number" && Number.isFinite(v) && v>=0)) &&
    (!("progress" in value) || validPlanningProgress(value.progress)) &&
    (!("usage" in value) || isUsage(value.usage)) &&
    (!("revision" in value) || value.revision === null || typeof value.revision === "string") &&
    (!("reason" in value) || typeof value.reason === "string") &&
    "stage" in value && typeof value.stage==="string" &&
    "model" in value && typeof value.model==="string" &&
    "status" in value && (value.status==="running" || value.status==="failed" || value.status==="succeeded" || value.status==="canceled") &&
    "attempt" in value && typeof value.attempt==="number" && Number.isSafeInteger(value.attempt);
}

function judgeReadinessItems(value:unknown):value is UiJudgeReadinessItem[] {
  return Array.isArray(value) && value.length>0 && value.every((item:unknown)=>!!item && typeof item==="object" &&
    "model" in item && typeof item.model==="string" && "reason" in item && typeof item.reason==="string" &&
    "graders" in item && Array.isArray(item.graders) && item.graders.every((g:unknown)=>typeof g==="string"));
}
let judgeDismissed:((choice:"fix"|"cancel")=>void)|undefined;
let judgeReviewOpen=false;
ipcRenderer.on("dash:judgeReadiness",(event,items:unknown)=>{
  const port=event.ports[0];
  if(!port)return;
  if(!judgeReadinessItems(items) || !document.body || judgeReviewOpen){port.postMessage(false);port.close();return;}
  judgeReviewOpen=true;
  const dialog=document.createElement("dialog");
  dialog.id="judge-readiness";
  dialog.setAttribute("aria-labelledby","judge-readiness-title");
  dialog.setAttribute("aria-describedby","judge-readiness-description");
  const form=document.createElement("form");
  form.method="dialog";
  // Construct a fresh prompt in the isolated world for the specific host-issued port.
  form.innerHTML='<h2 id="judge-readiness-title">Some graders cannot score this evaluation</h2>'+
    '<p id="judge-readiness-description">Fix the judge setup or continue to collect candidate responses. Continuing runs the remaining checks and leaves the affected scores missing.</p>'+
    '<ul data-judge-warnings></ul><div class="judge-readiness-actions"><button value="fix" autofocus>Fix setup</button>'+
    '<button type="button" value="continue">Continue without these scores</button><button value="cancel" class="quiet">Cancel</button></div>';
  const warnings=form.querySelector("ul")!, button=form.querySelector<HTMLButtonElement>('button[value="continue"]')!;
  for(const {model,graders,reason} of items){
    const item=document.createElement("li"),name=document.createElement("strong"),checks=document.createElement("p"),advice=document.createElement("p");
    name.textContent=model;checks.textContent=graders.join(", ");advice.textContent=reason;
    item.append(name,checks,advice);warnings.append(item);
  }
  dialog.append(form);
  const issuedDialog=dialog.cloneNode(true);
  if(!(issuedDialog instanceof HTMLDialogElement)){port.postMessage(false);port.close();judgeReviewOpen=false;return;}
  issuedDialog.open=true;
  let settled=false;
  function finish(allow:boolean,choice:"fix"|"cancel"="cancel"){
    if(settled)return;
    settled=true;
    lifetime.disconnect();
    window.removeEventListener("pagehide",cancel);
    window.removeEventListener("hashchange",cancel);
    button.removeEventListener("click",activate,true);
    dialog.removeEventListener("close",closed);
    if(dialog.open)dialog.close();
    dialog.remove();
    judgeReviewOpen=false;
    try {if(!allow)judgeDismissed?.(choice);}
    finally {port.postMessage(allow);port.close();}
  }
  function cancel(){finish(false);}
  function closed(){finish(false,dialog.returnValue==="fix"?"fix":"cancel");}
  function activate(input:MouseEvent){
    // Neither a form submission, script-generated click nor a page-written returnValue authorizes inference.
    if(!input.isTrusted || input.target!==button || input.button!==0 || !dialog.matches(":modal") ||
      !button.isConnected || button.disabled || dialog.parentElement!==document.body || dialog.firstElementChild!==form ||
      form.querySelector('button[value="continue"]')!==button || !dialog.isEqualNode(issuedDialog) ||
      !button.checkVisibility({opacityProperty:true,visibilityProperty:true}))return;
    const bounds=button.getBoundingClientRect();
    const keyboard=input.detail===0;
    if(keyboard && document.activeElement!==button)return;
    const x=keyboard?bounds.left+bounds.width/2:input.clientX,y=keyboard?bounds.top+bounds.height/2:input.clientY;
    if(document.elementFromPoint(x,y)!==button)return;
    input.preventDefault();
    finish(true);
  }
  const lifetime=new MutationObserver(()=>{if(!dialog.isConnected || dialog.parentElement!==document.body)cancel();});
  lifetime.observe(document.documentElement,{childList:true});
  lifetime.observe(document.body,{childList:true});
  button.addEventListener("click",activate,true);
  dialog.addEventListener("close",closed);
  window.addEventListener("pagehide",cancel,{once:true});
  window.addEventListener("hashchange",cancel,{once:true});
  try {document.body.append(dialog);dialog.showModal();}
  catch {cancel();}
});

const bridge:DashBridge = {
  onJudgeReadinessDismissed(callback){if(!judgeDismissed && typeof callback==="function")judgeDismissed=callback;},
  onPlanningStage(callback) {
    if (typeof callback !== "function") return;
    ipcRenderer.on("dash:planningStage",(_event, stage:unknown) => {
      if (!isPlanningEvent(stage)) return;
      const {energy,...receipt}=stage;
      const measured=planningEnergy(energy);
      callback(measured ? {...receipt,energy:measured} : receipt);
    });
  },
  list: () => invoke("list"),
  refresh: () => invoke("refresh"),
  loadLocalModel: key => invoke("loadLocalModel",key),
  openGdpvalSource:(revision,row)=>invoke("openGdpvalSource",revision,row),
  occupationalProfileHistory:id=>invoke("occupationalProfileHistory",id),
  saveOccupationalProfile:request=>invoke("saveOccupationalProfile",request),
  expertKnowledge:domain=>invoke("expertKnowledge",domain),
  extractExpertKnowledge:request=>invoke("extractExpertKnowledge",request),
  reviewExpertKnowledge:request=>invoke("reviewExpertKnowledge",request),
  gdpvalCatalog:()=>invoke("gdpvalCatalog"),
  previewGdpvalTask:request=>invoke("previewGdpvalTask",request),
  prepareGdpvalVariation:request=>invoke("prepareGdpvalVariation",request),
  useGdpvalVariations:request=>invoke("useGdpvalVariations",request),
  loadGdpvalExample:request=>invoke("loadGdpvalExample",request),
  automotiveExample:(mode,contextNoise)=>invoke("automotiveExample",mode,contextNoise),
  saveVisualEvidence: capture=>invoke("saveVisualEvidence",capture),
  readVisualEvidence: id=>invoke("readVisualEvidence",id),
  readVisualFrame: (id,index)=>invoke("readVisualFrame",id,index),
  reviseVisualEvidence: (id,frames)=>invoke("reviseVisualEvidence",id,frames),
  dataset: (id) => invoke("dataset", id),
  detail: (id) => invoke("detail", id),
  listPlatformTraces:()=>invoke("listPlatformTraces"),
  getPlatformTrace:request=>invoke("getPlatformTrace",request),
  readPlatformExchange:(request,step)=>invoke("readPlatformExchange",request,step),
  readPlatformReasoning:(request,step)=>invoke("readPlatformReasoning",request,step),
  readProviderReasoning:(run,trace,turn)=>invoke("readProviderReasoning",run,trace,turn),
  runLaneProgress:(id,revision,cursors)=>invoke("runLaneProgress",id,revision,cursors),
  runProgress: (id,revision,offset,usageRevision) => usageRevision===undefined ? invoke("runProgress",id,revision,offset) : invoke("runProgress",id,revision,offset,usageRevision),
  generatePrompt: request=>invoke("generatePrompt",request),
  generateSuccessCriteria: request=>invoke("generateSuccessCriteria",request),
  generateSimulation: request=>invoke("generateSimulation",request),
  simulateDraft: request=>invoke("simulateDraft",request),
  optimizeDraft: request=>invoke("optimizeDraft",request),
  designPrompt: (request) => invoke("designPrompt", request),
  suggestMetrics: (request) => invoke("suggestMetrics", request),
  previewStructuredPrompt: request => invoke("previewStructuredPrompt",request),
  expertReceipt:request=>invoke("expertReceipt",request),
  expertRetest:request=>invoke("expertRetest",request),
  saveExpertFeedback:request=>invoke("saveExpertFeedback",request),
  expertLog:filter=>invoke("expertLog",filter),
  reviewExpertObservation:request=>invoke("reviewExpertObservation",request),
  copyExpertObservations:filter=>invoke("copyExpertObservations",filter),
  listWorkbenchDrafts:()=>invoke("listWorkbenchDrafts"),
  saveWorkbenchDraft:request=>invoke("saveWorkbenchDraft",request),
  openWorkbenchDraft:id=>invoke("openWorkbenchDraft",id),
  approvePrompt: (request) => invoke("approvePrompt", request),
  cancelDesign: requestId => requestId===undefined ? invoke("cancelDesign") : invoke("cancelDesign",requestId),
  saveDomainRole: (request) => invoke("saveDomainRole", request),
  savePlannerFallback: (request) => invoke("savePlannerFallback", request),
  guidePrompt: (draft) => invoke("guidePrompt", draft),
  cancelGuide: () => invoke("cancelGuide"),
  power: detailed => detailed===undefined ? invoke("power") : invoke("power",detailed),
  connectLocalPiSample: () => invoke("connectLocalPiSample"),
  connectAgent: request => invoke("connectAgent", request),
  refreshAgentVersions: endpoint => invoke("refreshAgentVersions", endpoint),
  saveEndpoint: (request) => invoke("saveEndpoint", request),
  caseConcurrencySettings: () => invoke("caseConcurrencySettings"),
  setCaseConcurrency: preference => invoke("setCaseConcurrency",preference),
  applicationMonitoring: () => invoke("applicationMonitoring"),
  openMonitoringFolder: () => invoke("openMonitoringFolder"),
  openRepository: () => invoke("openRepository"),
  openGettingStartedGuide: () => invoke("openGettingStartedGuide"),
  openCacheGuide: () => invoke("openCacheGuide"),
  designGraders: (request) => invoke("designGraders", request),
  confirmGraders: (definitions) => invoke("confirmGraders", definitions),
  listDecisionModels: (baseUrl,protocol) => invoke("listDecisionModels",baseUrl,protocol),
  saveGrader: (definition) => invoke("saveGrader", definition),
  graderSamples: () => invoke("graderSamples"),
  graderDatasetIds: id => invoke("graderDatasetIds",id),
  datasetGraderOptions: (id,prompt?:string) => invoke("datasetGraderOptions",id,prompt),
  graderRuns: id => invoke("graderRuns",id),
  setGeneralGraderDefault: (id,enabled) => invoke("setGeneralGraderDefault",id,enabled),
  draftCaseAnswer: (id,requestId) => invoke("draftCaseAnswer",id,requestId),
  quickGraderOptions: (id,scope) => invoke("quickGraderOptions",id,scope),
  quickRepeatReadiness: id => invoke("quickRepeatReadiness",id),
  previewQuickBudget: (id, models) => invoke("previewQuickBudget", id, models),
  reweightScorecard: request=>invoke("reweightScorecard",request),
  reviewSavedCase: request=>invoke("reviewSavedCase",request),
  assess: (request) => invoke("assess", request),
  diagnostics: (id) => invoke("diagnostics", id),
  setAutomaticOpik:enabled=>invoke("setAutomaticOpik",enabled),
  analyzeSavedTrace:id=>invoke("analyzeSavedTrace",id),
  runTraceProcessing:id=>invoke("runTraceProcessing",id),
  opikExperimentStatus: (id) => invoke("opikExperimentStatus", id),
  syncOpikExperiment: (id) => invoke("syncOpikExperiment", id),
  openOpikDashboard: () => invoke("openOpikDashboard"),
  runSeriesCandidates:id=>invoke("runSeriesCandidates",id),
  historyMemberships:ids=>invoke("historyMemberships",ids),
  listRunSeries:id=>invoke("listRunSeries",id),
  openRunSeries:(id,page)=>invoke("openRunSeries",id,page),
  saveRunSeries:value=>invoke("saveRunSeries",value),
  performance: (id) => invoke("performance", id),
  start: (request) => invoke("start", request),
  stop: (id) => invoke("stop", id),
  import: (pack,source) => source===undefined ? invoke("import",pack) : invoke("import",pack,source),
  commitImport: (token, metadata) => invoke("commitImport", token, metadata),
  export: (id) => invoke("export", id),
};
contextBridge.exposeInMainWorld("dash", bridge);
