import {stageDatasetStream,type StagedDataset} from "./paged-datasets.cjs";
import {checkUserDatasetCase} from "./dataset-input.cjs";
import type {UiPlanningEvent, UiVisualEvidence} from "../contracts/index.cjs";
import {gdpvalBootstrapDirectory,loadGdpvalTask,gdpvalRevision,gdpvalSourceUrl,gdpvalRowUrl,gdpvalTaskPins} from "./gdpval-source.cjs";
import {gdpvalKnowledgePins} from "./gdpval-knowledge-catalog.cjs";
import {gdpvalCatalog,previewGdpvalTask,loadGdpvalExample,useGdpvalVariations} from "./gdpval-example.cjs";
import {ExpertRetests} from "./expert-retests.cjs";
import {connectLocalPiSample} from "./local-agent-sample.cjs";
import {candidateScope} from "./candidate-scope.cjs";
import {launchEvaluation} from "./evaluation-launch.cjs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import * as os from "node:os";
import { z } from "zod";
import {previewStructuredMessages} from "./quick-structure.cjs";
import {calibrationTarget} from "./grader-types.cjs";
import {weightsSchema} from "./scorecard.cjs";
import {readRunWindow,readRunWindowCase,windowRequest} from "./run-window.cjs";
import {operatorRunDetail} from "./export-diagnostics.cjs";
import { desktopFailure } from "./desktop-errors.cjs";
import {alpamayoFrameIssue} from "./alpamayo-contract.cjs";
import {loadAutomotiveExample} from "./automotive-example.cjs";
import type {VisualDescriptor} from "./visual-evidence.cjs";
import type {JudgeComparison} from "./judge-independence.cjs";
import {caseConcurrencySettings,setCaseConcurrency} from "./case-concurrency.cjs";
import {appMonitor} from "./application-monitor.cjs";
import { WorkbenchDrafts } from "./workbench-drafts.cjs";
import type { Bench } from "./bench.cjs";
import { scenarioCacheSupport } from "./runtime-types.cjs";
import { PromptGuide } from "./prompt-guide.cjs";
import { startPostRunServices } from "./post-run.cjs";
import { OpikExperiments } from "./opik-experiments.cjs";
import { confirmGraderPlan, designGraderPlan } from "./grader-designer.cjs";
import { graderEvidence } from "./evaluation-cases.cjs";
import { diagnostics } from "./diagnostics.cjs";
import { performance } from "./performance.cjs";
import { createDeviceSampler } from "./device-stats.cjs";
import { readPower } from "./power.cjs";
import { isRecord, type DatasetCase } from "./run-types.cjs";
import { quickGradingReference, graderRequiredEvidence, requireAssessmentEvidence, type GraderEvidence } from "./grader-types.cjs";
import {isWorkspaceOperation,minimumArguments,type WorkspaceHost,type WorkspaceOptions,type WorkspaceService,type WorkspaceOperation,type WorkspaceReply} from "./workspace-contract.cjs";

type Handlers = {[K in WorkspaceOperation]:(...args:unknown[])=>WorkspaceReply<K>|Promise<WorkspaceReply<K>>};

function capability<K extends keyof WorkspaceHost>(host:WorkspaceHost,key:K,description:string):NonNullable<WorkspaceHost[K]> {
  const port=host[key];
  if(!port)throw Error("This workspace host cannot "+description+". Open this action in DASH or supply the corresponding host capability.");
  return port;
}

const idSchema=z.string().min(1).max(200);
const modelId=z.string().min(1).max(400);
const caseAssessment=z.strictObject({allowHostedDecision:z.boolean().optional(),grader:idSchema,run:idSchema,index:z.number().int().nonnegative()});
const sampleAssessment=z.strictObject({calibrationTarget,allowHostedDecision:z.boolean().optional(),grader:idSchema,evidence:z.object({
  output:z.string().min(1).max(100000),input:z.unknown().optional(),reference:z.unknown().optional(),trajectory:z.array(z.unknown()).optional(),
  rubric:z.string().optional(),sme_rationale:z.string().optional()
})});
function identifier(raw:unknown):string {
  const value=idSchema.safeParse(raw);
  if (!value.success) throw Error("Invalid identifier.");
  return value.data;
}

/** The owner supplies the runner and releases its database after the last handler and worker finish. */
export function createWorkspaceService(bench:Bench,options:WorkspaceOptions,release:()=>void):WorkspaceService {
  const ports=options.host ?? {};
  function onStage(event:UiPlanningEvent):void {
    try {options.onPlanningStage?.(event);}
    catch { /* A disconnected progress listener cannot invalidate an expert's reply. */ }
  }
  const guide=new PromptGuide(bench.adapters);
  const drafts=new WorkbenchDrafts(bench.db,bench.workflow);
  const retests=new ExpertRetests(bench);
  const series=bench.series;
  const opik=new OpikExperiments(bench);
  const gdpvalCache=path.join(options.profileDirectory,"gdpval-source");
  const readGdpval:typeof loadGdpvalTask=(id,directory,config)=>loadGdpvalTask(id,directory,{...config,bootstrapDirectory:gdpvalBootstrapDirectory});
  const visualReview=(value:VisualDescriptor):UiVisualEvidence=>({...value,alpamayoFrameIssue:alpamayoFrameIssue(value.frames)});
  const hardware={platform:process.platform,os:os.version(),arch:os.arch(),cpu:os.cpus()[0]?.model?.trim() ?? "",memoryGiB:Math.round(os.totalmem()/2**30)};
  const sampleDevice=ports.sampleDevice ?? createDeviceSampler({userData:options.profileDirectory,getAppMetrics:()=>[]});
  const cursorNumber=z.number().int().nonnegative().safe();
  const laneCursors=z.array(z.strictObject({candidateId:modelId,caseId:idSchema,offset:cursorNumber,usageRevision:cursorNumber})).max(4);
  let pendingImport:{token:string;name:string;pack:string;rows:DatasetCase[]}|{token:string;staged:StagedDataset}|null=null;
  let importing:AbortController|undefined;
  function clearImport(){
    importing?.abort();importing=undefined;
    if(pendingImport && "staged" in pendingImport)pendingImport.staged.discard();
    pendingImport=null;
  }
  let importGeneration=0;
  function cancelPlanning():void {
    guide.cancel();
    bench.workflow.cancel();
    importGeneration++;
    clearImport();
  }
  async function openExternal(url:string,recovery:string):Promise<void> {
    const open=capability(ports,"openExternal","open a browser");
    try {await open(url);} catch {throw Error(recovery);}
  }

  const handlers:Handlers={
    list:()=>({...bench.list(),automaticOpik:postRun.automatic.settings()}),
    caseConcurrencySettings:()=>caseConcurrencySettings(bench.db),
    setCaseConcurrency:raw=>setCaseConcurrency(bench.db,raw),
    applicationMonitoring:()=>{
      try {return appMonitor.snapshot();}
      catch {throw Error("The application monitoring summary is unavailable.");}
    },
    openMonitoringFolder:()=>capability(ports,"openMonitoringFolder","open the operations log folder")(),
    refresh:()=>appMonitor.async("catalog.refresh",()=>bench.refresh()),
    loadLocalModel:raw=>bench.loadLocalModel(z.string().min(1).max(300).parse(raw)),
    occupationalProfileHistory:id=>bench.workflow.occupationalProfiles.history(id),
    saveOccupationalProfile:request=>bench.saveOccupationalProfile(request),
    expertKnowledge:domain=>bench.workflow.knowledge.list(domain),
    extractExpertKnowledge:request=>bench.extractExpertKnowledge(request,gdpvalCache,readGdpval),
    reviewExpertKnowledge:request=>bench.reviewExpertKnowledge(request),
    gdpvalCatalog:()=>gdpvalCatalog(),
    previewGdpvalTask:request=>previewGdpvalTask(bench,request,gdpvalCache,readGdpval),
    prepareGdpvalVariation:request=>bench.prepareGdpvalVariation(request,gdpvalCache,readGdpval),
    useGdpvalVariations:request=>useGdpvalVariations(bench,request),
    loadGdpvalExample:request=>loadGdpvalExample(bench,request,gdpvalCache,readGdpval,true),
    automotiveExample:(mode,noise)=>loadAutomotiveExample(bench,z.enum(["quick","dataset"]).parse(mode),z.boolean().optional().parse(noise) ?? false,capability(ports,"normalizeVisual","decode visual evidence")),
    saveVisualEvidence:async raw=>visualReview(await bench.visualEvidence.save(raw,capability(ports,"normalizeVisual","decode visual evidence"))),
    readVisualEvidence:id=>visualReview(bench.visualEvidence.describe(id)),
    readVisualFrame:(id,index)=>bench.visualEvidence.readFrame(id,index),
    reviseVisualEvidence:(id,frames)=>visualReview(bench.visualEvidence.revise(id,frames)),
    dataset:raw=>{
      const id=identifier(raw),page=bench.datasetPage(id,0,200);
      if(page.count>page.rows.length)throw Error("Open the dataset catalogue to browse this snapshot in pages.");
      const {count:_,offset:__,...snapshot}=page;
      return snapshot;
    },
    datasetPage:(raw,offset,limit)=>bench.datasetPage(identifier(raw),z.number().int().nonnegative().safe().parse(offset),z.number().int().min(1).max(200).parse(limit)),
    datasetCase:(raw,caseId)=>bench.datasetCase(identifier(raw),identifier(caseId)),
    detail:raw=>operatorRunDetail(bench.detail(identifier(raw))),
    runWindow:raw=>{
      const request=windowRequest.parse(raw),job=bench.activeRun(request.id);
      const active=Array.from(job?.lanes.values() ?? [],({caseId,candidateId,grading,agentProgress})=>({caseId,candidateId,grading,agentProgress}));
      return readRunWindow(bench.db,request,(id,status)=>bench.visibleStatus(id,status),{active,...(job?.partial && "stage" in job.partial && {stage:job.partial.stage})});
    },
    runWindowCase:raw=>readRunWindowCase(bench.db,raw,(id,status)=>bench.visibleStatus(id,status)),
    listPlatformTraces:()=>bench.platformTraces.list(),
    getPlatformTrace:request=>bench.platformTraces.detail(identifier(request)),
    readPlatformReasoning:(request,step)=>bench.platformTraces.readReasoning(identifier(request),z.uuid().parse(step)),
    readPlatformExchange:(request,step)=>bench.platformTraces.readExchange(identifier(request),z.uuid().parse(step)),
    readProviderReasoning:(run,trace,turn)=>{
      const runId=identifier(run),traceId=identifier(trace),index=z.number().int().min(1).max(1024).parse(turn);
      try{return bench.providerReasoning.read(runId,traceId,index);}
      catch{throw Error("DASH could not read this saved reasoning passage. Retry the local read.");}
    },
    runLaneProgress:(id,revision,cursors)=>bench.runLaneProgress(identifier(id),cursorNumber.parse(revision),laneCursors.parse(cursors)),
    runProgress:(id,revision,offset,usageRevision)=>bench.runProgress(identifier(id),cursorNumber.parse(revision),cursorNumber.parse(offset),cursorNumber.optional().parse(usageRevision)),
    guidePrompt:value=>bench.active || bench.modelLoading ? {status:"busy"} : bench.withRuntimeUse(()=>guide.suggest(value)),
    cancelGuide:()=>guide.cancel(),
    generatePrompt:value=>appMonitor.async("prompt.prepare",async()=>{
      guide.cancel();
      return isRecord(value) && value.workflowVersion!==undefined ? bench.generateQuickPrompt(value,onStage) : bench.designPrompt(value,onStage,"generate");
    }),
    generateSuccessCriteria:value=>{guide.cancel();return bench.generateSuccessCriteria(value,onStage);},
    generateSimulation:value=>{guide.cancel();return bench.generateSimulation(value,onStage);},
    simulateDraft:value=>{guide.cancel();return bench.optimizeDraft(value,onStage,true);},
    optimizeDraft:value=>{guide.cancel();return bench.optimizeDraft(value,onStage);},
    designPrompt:value=>appMonitor.async("prompt.prepare",()=>{
      guide.cancel();
      return bench.designPrompt(value,onStage,"draft");
    }),
    suggestMetrics:value=>{guide.cancel();return bench.designPrompt(value,onStage,"suggest");},
    previewStructuredPrompt:value=>previewStructuredMessages(value),
    expertRetest:request=>retests.open(request),
    expertLog:filter=>bench.expertLog.list(filter,id=>bench.detail(id)),
    expertReceipt:request=>bench.expertReceipt(request),
    saveExpertFeedback:request=>bench.saveExpertFeedback(request),
    reviewExpertObservation:request=>bench.expertLog.decide(request),
    copyExpertObservations:filter=>{
      const text=bench.expertLog.approvedText(filter);
      if(!text)throw Error("There are no approved observations in this selection.");
      capability(ports,"writeClipboard","write to the clipboard")(text);
    },
    listWorkbenchDrafts:()=>drafts.list(),
    openWorkbenchDraft:key=>drafts.open(key),
    saveWorkbenchDraft:value=>drafts.save(value),
    approvePrompt:value=>bench.workflow.approve(value),
    cancelDesign:value=>bench.workflow.cancel(z.string().min(1).max(64).optional().parse(value)),
    saveDomainRole:value=>bench.workflow.saveRole(value),
    savePlannerFallback:value=>bench.plannerSettings.save(value),
    connectLocalPiSample:()=>connectLocalPiSample(bench.agentEndpoints),
    connectAgent:value=>bench.agentEndpoints.connect(value),
    refreshAgentVersions:value=>bench.agentEndpoints.refresh(value),
    saveEndpoint:value=>bench.endpoints.save(value),
    openGdpvalSource:async (revision,row)=>{
      if(revision!==gdpvalRevision)throw Error("Choose a supported published GDPval revision.");
      if(row!==undefined && (typeof row!=="number" || !Number.isSafeInteger(row) || !(gdpvalKnowledgePins.some(pin=>pin.row===row) || gdpvalTaskPins.some(pin=>pin.rowIndex===row))))
        throw Error("Choose a verified row in the published GDPval catalogue.");
      await openExternal(row===undefined ? gdpvalSourceUrl : gdpvalRowUrl(row),"DASH could not open the published GDPval source. Check your default browser.");
    },
    openRepository:async()=>{
      await openExternal("https://github.com/niksacdev/dash","DASH could not open GitHub in your default browser. Visit https://github.com/niksacdev/dash.");
    },
    openGettingStartedGuide:async()=>{
      await openExternal("https://niksacdev.github.io/dash/first-run.html","DASH could not open the guide in your default browser. Visit https://niksacdev.github.io/dash/first-run.html.");
    },
    openCacheGuide:async()=>{
      await openExternal(scenarioCacheSupport.guideUrl,"DASH could not open the OpenRouter caching guide. Check your default browser.");
    },
    designGraders:value=>designGraderPlan(bench,value,onStage),
    confirmGraders:value=>confirmGraderPlan(bench,value),
    listDecisionModels:(raw, protocol) => bench.graders.discoverDecisionModels(
      z.string().min(1).max(240).parse(raw),
      z.enum(["systemone","mlx-vlm"]).optional().parse(protocol)),
    saveGrader:value=>bench.graders.save(value,bench.servers.filter(s=>s.online).flatMap(s=>s.models)),
    graderDatasetIds:id=>bench.graderDatasetIds(identifier(id)),
    datasetGraderOptions:(id,prompt)=>bench.reviewDatasetGraderOptions(identifier(id),prompt===undefined ? undefined : identifier(prompt)),
    graderRuns:id=>bench.graderRuns(identifier(id)),
    setGeneralGraderDefault:(id,enabled)=>bench.setGeneralGraderDefault(identifier(id),z.boolean().parse(enabled)),
    draftCaseAnswer:(id,requestId)=>bench.draftCaseAnswer(identifier(id),z.uuid().parse(requestId)),
    quickGraderOptions:(value,scope)=>bench.quickGraderOptions(identifier(value),candidateScope.optional().parse(scope)),
    quickRepeatReadiness:id=>bench.quickRepeatReadiness(identifier(id)),
    previewQuickBudget:(value,candidates)=>bench.previewQuickBudget(identifier(value),z.array(modelId).max(2).parse(candidates)),
    graderSamples:()=>bench.graders.recent(),
    reweightScorecard:raw=>{
      const {run,weights}=z.strictObject({run:idSchema,weights:weightsSchema}).parse(raw);
      bench.reports.reweight(bench.detail(run),weights);
    },
    reviewSavedCase:value=>bench.reviewSavedCase(value),
    assess:async value=>{
      if(isRecord(value) && "datasetId" in value)return bench.testGraderOnDatasetCase(value);
      const saved=caseAssessment.safeParse(value);
      let evidence:GraderEvidence, graderId:string, comparison:JudgeComparison|undefined;
      let allowHostedDecision = false;
      let where:{source?:"saved-output";run?:string;candidate?:string;caseId?:string;calibrationTarget?:number|null}={};
      if (saved.success) {
        const {grader,run,index}=saved.data;
        allowHostedDecision = saved.data.allowHostedDecision === true;
        const {manifest,results}=bench.detail(run), result=results[index];
        const selected=bench.graders.get(grader);
        if (!result || (result.error && !(selected.type==="trajectory" && result.agent?.remoteRunId))) throw Error("Choose a completed response or a saved agent trace for an action check.");
        const row=manifest.datasetId ? bench.datasetCase(manifest.datasetId,result.caseId) : undefined;
        comparison=bench.requireIndependentJudge(selected,manifest.candidates,results);
        evidence=graderEvidence(manifest,row ?? {case_id:result.caseId},result,selected.type==="catalog",grader);
        if (manifest.mode==="quick" && graderRequiredEvidence(selected).includes("reference"))
          evidence.reference=quickGradingReference(selected,bench.quickExpectedAnswer(run,selected));
        graderId=grader;where={run,candidate:result.candidateId,caseId:result.caseId,source:"saved-output"};
      } else {
        const sample=sampleAssessment.safeParse(value);
        if (!sample.success) throw Error("Provide an output and an optional JSON array of agent steps.");
        allowHostedDecision = sample.data.allowHostedDecision === true;
        where.calibrationTarget=sample.data.calibrationTarget;
        const data=sample.data.evidence;
        if (JSON.stringify(data).length>240000) throw Error("Grading evidence exceeds the size limit.");
        graderId=sample.data.grader;
        evidence={...data,input:data.input??null,reference:data.reference??null};
      }
      const grader=bench.graders.get(graderId);
      if(!comparison && grader.judge)bench.requireIndependentJudge(grader,[]);
      requireAssessmentEvidence(grader,evidence);
      const record=()=>bench.graders.record(grader,evidence,where,bench.adapters,AbortSignal.timeout(190000),allowHostedDecision,comparison);
      return grader.judge || (grader.type==="decision" && grader.decision.provider==="local") ? bench.withRuntimeUse(record) : record();
    },
    power:async detailed=>{
      if (detailed!==undefined && typeof detailed!=="boolean") throw Error("Choose a valid device measurement scope.");
      return {...await (detailed ? sampleDevice() : readPower()),host:hardware};
    },
    diagnostics:value=>diagnostics(operatorRunDetail(bench.detail(identifier(value)))),
    runSeriesCandidates:id=>series.candidates(id),
    historyMemberships:ids=>series.historyMemberships(ids),
    listRunSeries:id=>series.list(id),
    openRunSeries:(id,page)=>series.get(id,page),
    saveRunSeries:value=>series.save(value),
    performance:value=>performance(bench.db,identifier(value)),
    setAutomaticOpik:enabled=>{
      const settings=postRun.automatic.setEnabled(z.boolean().parse(enabled));
      postRun.native.wake();
      return settings;
    },
    analyzeSavedTrace:value=>postRun.analyze(identifier(value)),
    runTraceProcessing:value=>{
      const id=identifier(value);
      let delivery=postRun.automatic.status(id);
      if(delivery.state!=="synced"){
        const published=opik.status(id);
        if(published.configured && published.state==="synced")delivery={...delivery,state:"synced",nextAttemptAt:null,message:"Opik confirmed delivery of the saved evaluation."};
      }
      return {delivery,admitted:postRun.reviewers.admitted(id),reviews:postRun.reviewers.summary(id),native:postRun.native.status(id)};
    },
    opikExperimentStatus:value=>opik.status(identifier(value)),
    syncOpikExperiment:value=>opik.sync(identifier(value)),
    openOpikDashboard:async ()=>{
      if (!opik.config.configured || !opik.config.dashboard) throw Error("No Opik dashboard was configured.");
      await openExternal(opik.config.dashboard,"DASH could not open the Opik dashboard in your browser. Check the default browser and the configured dashboard address.");
    },
    start:value=>launchEvaluation(bench,value,{onValidated:()=>guide.cancel(),decideJudgeReadiness:ports.decideJudgeReadiness}),
    stop:value=>bench.stop(identifier(value)),
    import:async (value,source)=>{
      const pack=identifier(value);
      bench.pack(pack);
      const generation=++importGeneration;
      clearImport();
      const file=source===undefined ? await capability(ports,"chooseDatasetFile","choose a dataset file")() :
        z.strictObject({name:z.string().min(1).max(255).regex(/^[^/\\\x00-\x1f]+$/),text:z.string().max(2_000_000)}).parse(source);
      if(!file || importGeneration!==generation)return null;
      if("stream" in file){
        const controller=new AbortController();
        importing=controller;
        let staged:StagedDataset;
        try{staged=await stageDatasetStream(bench.db,bench.pack(pack).pack,path.basename(file.name),file.stream(),controller.signal);}
        catch(error){if(controller.signal.aborted)return null;throw error;}
        finally{if(importing===controller)importing=undefined;}
        if(importGeneration!==generation){staged.discard();return null;}
        const token=randomUUID();
        pendingImport={token,staged};
        return {token,name:staged.name,pack,version:staged.first.dataset_version,split:staged.first.split,count:staged.count};
      }
      const rows=bench.previewImport(pack,file.text);
      rows.forEach(checkUserDatasetCase);
      const draft={token:randomUUID(),name:path.basename(file.name),pack,rows};
      pendingImport=draft;
      return {token:draft.token,name:draft.name,pack,version:rows[0].dataset_version,split:rows[0].split,count:rows.length};
    },
    cancelDatasetImport:raw=>{if(pendingImport?.token===identifier(raw))clearImport();},
    commitImport:(token,metadata)=>{
      if (!pendingImport || token!==pendingImport.token) throw Error("Choose your dataset file again.");
      if (!metadata || typeof metadata!=="object" || Array.isArray(metadata)) throw Error("Enter dataset metadata.");
      const result="staged" in pendingImport ? pendingImport.staged.commit(bench.catalog,metadata) :
        bench.importRows(pendingImport.pack,pendingImport.name,pendingImport.rows,metadata);
      clearImport();
      return result;
    },
    export:async value=>{
      const key=identifier(value);
      const saved=bench.exportRun(key);
      return capability(ports,"saveRunExport","choose an export destination")("DASH-"+key+".json",()=>JSON.stringify(saved,null,2)+"\n");
    },
  };

  try {bench.visualEvidence.pruneUnusedOnStartup();}
  catch {console.warn("Unused visual attachments could not be reclaimed during this startup.");}
  const postRun=startPostRunServices(bench,opik,options.backgroundProcessing ?? true);
  const historyRestore=new AbortController();
  const historyTask=bench.series.lineages.restore(historyRestore.signal).catch(()=>{
    console.error("Historical run versions will resume on the next workspace launch.");
  });

  let closing:Promise<void>|undefined;
  const pending=new Set<Promise<unknown>>();
  async function execute<K extends WorkspaceOperation>(name:K,args:unknown):Promise<WorkspaceReply<K>> {
    if(closing)throw Error("The workspace is closing. Reopen it before trying this action.");
    if(!isWorkspaceOperation(name))throw Error("Unknown workspace operation.");
    const handler=handlers[name];
    if(!Array.isArray(args) || args.length<minimumArguments[name] || args.length>handler.length)
      throw Error("Invalid arguments for "+name+".");
    const task=(async()=>handler(...args))();
    pending.add(task);
    try {return await task;}
    catch(error){throw Error(desktopFailure(name,error));}
    finally {pending.delete(task);}
  }
  function dispatch<K extends WorkspaceOperation>(name:K,args:unknown):Promise<WorkspaceReply<K>>;
  function dispatch(name:unknown,args:unknown):Promise<unknown>;
  async function dispatch(name:unknown,args:unknown):Promise<unknown> {
    if(!isWorkspaceOperation(name))throw Error("Unknown workspace operation.");
    return execute(name,args);
  }
  async function waitForRun(raw:string):Promise<void> {
    if(closing)throw Error("The workspace is closing. Reopen it before trying this action.");
    const id=identifier(raw), job=bench.activeRun(id);
    if(job){await job.done;return;}
    try {
      if(!bench.db.prepare("SELECT 1 FROM runs WHERE id=?").get(id))throw Error("Unknown run.");
      const task=bench.finishBatchSummary(id);
      pending.add(task);
      try{await task;}finally{pending.delete(task);}
    } catch(error){throw Error(desktopFailure("detail",error));}
  }
  async function drain():Promise<void> {
    cancelPlanning();
    historyRestore.abort();
    const shutdown=bench.beginShutdown();
    await Promise.allSettled([shutdown,historyTask,postRun.stop(),...pending]);
    bench.postRun=undefined;
    try {await ports.stopMonitoring?.();} finally {release();}
  }
  return {
    profileDirectory:options.profileDirectory,
    invoke:(name,...args)=>execute(name,args),
    dispatch,
    waitForRun,
    cancelPlanning,
    close:()=>closing ??= Promise.resolve().then(drain),
  };
}
