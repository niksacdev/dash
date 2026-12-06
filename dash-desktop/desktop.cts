import {gdpvalBootstrapDirectory,loadGdpvalTask,gdpvalRevision,gdpvalSourceUrl,gdpvalRowUrl,gdpvalTaskPins} from "./lib/gdpval-source.cjs";
import {gdpvalKnowledgePins} from "./lib/gdpval-knowledge-catalog.cjs";
import {gdpvalCatalog,previewGdpvalTask,loadGdpvalExample,useGdpvalVariations} from "./lib/gdpval-example.cjs";
import {ExpertRetests} from "./lib/expert-retests.cjs";
import {connectLocalPiSample} from "./lib/local-agent-sample.cjs";
import {candidateScope} from "./lib/candidate-scope.cjs";
import {launchEvaluation} from "./lib/evaluation-launch.cjs";
import {judgeReadinessReasons} from "./lib/judge-readiness.cjs";
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, session, shell } from "electron";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import * as os from "node:os";
import { z } from "zod";
import {previewStructuredMessages} from "./lib/quick-structure.cjs";
import {calibrationTarget} from "./lib/grader-types.cjs";
import {weightsSchema} from "./lib/scorecard.cjs";
import {operatorRunDetail} from "./lib/export-diagnostics.cjs";
import { desktopFailure } from "./lib/desktop-errors.cjs";
import {alpamayoFrameIssue} from "./lib/alpamayo-contract.cjs";
import {loadAutomotiveExample} from "./lib/automotive-example.cjs";
import type {VisualDescriptor} from "./lib/visual-evidence.cjs";
import type {JudgeComparison} from "./lib/judge-independence.cjs";
import {appMonitor} from "./lib/application-monitor.cjs";
import {startOperationsLog} from "./lib/operations-log.cjs";
import { WorkbenchDrafts } from "./lib/workbench-drafts.cjs";
import { Bench } from "./lib/bench.cjs";
import { scenarioCacheSupport } from "./lib/runtime-types.cjs";
import { PromptGuide } from "./lib/prompt-guide.cjs";
import { startPostRunServices } from "./lib/post-run.cjs";
import { OpikExperiments } from "./lib/opik-experiments.cjs";
import { confirmGraderPlan, designGraderPlan } from "./lib/grader-designer.cjs";
import { graderEvidence } from "./lib/evaluation-cases.cjs";
import { diagnostics } from "./lib/diagnostics.cjs";
import { performance } from "./lib/performance.cjs";
import { createDeviceSampler } from "./lib/device-stats.cjs";
import { readPower } from "./lib/power.cjs";
import { isRecord, type DatasetCase } from "./lib/run-types.cjs";
import { quickGradingReference, graderRequiredEvidence, requireAssessmentEvidence, type GraderEvidence } from "./lib/grader-types.cjs";

const page = path.join(__dirname, "ui", "index.html");
const pageUrl = pathToFileURL(page).href;
let win:BrowserWindow|null = null;
let cancelPlanning:(()=>void)|undefined;
type Command = Exclude<keyof DashBridge,"onPlanningStage">;
type Reply<K extends Command> = Awaited<ReturnType<DashBridge[K]>>;

function bind<K extends Command>(name:K, handler:(...args:unknown[])=>Reply<K>|Promise<Reply<K>>, minimumArgs=handler.length):void {
  ipcMain.handle("dash:"+name,async (event,...args:unknown[])=>{
    const frame=event.senderFrame;
    if (!win || win.isDestroyed() || !frame || event.sender!==win.webContents ||
        frame!==win.webContents.mainFrame || frame.url.split("#")[0]!==pageUrl) throw Error("Invalid sender.");
    if (args.length<minimumArgs || args.length>handler.length) throw Error("Invalid arguments for "+name+".");
    try { return await handler(...args); }
    catch (error) { throw Error(desktopFailure(name,error)); }
  });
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
function owner():BrowserWindow {
  if (!win || win.isDestroyed()) throw Error("The DASH window was closed.");
  return win;
}

let monitoringStarted=false;
let monitoringDirectory:string|undefined;
let stopWorkspace:(()=>Promise<unknown>)|undefined;

function startDesktopMonitoring():void {
  if(monitoringStarted)return;
  monitoringStarted=true;
  try {monitoringDirectory=path.join(app.getPath("userData"),"logs");}
  catch { /* The sink reports an unavailable local log when the OS cannot supply a directory. */ }
  void appMonitor.start({sink:startOperationsLog(monitoringDirectory ?? "")});
  let draining=false,drained=false;
  app.on("before-quit",event=>{
    if(drained)return;
    event.preventDefault();
    if(draining)return;
    draining=true;
    const finish=()=>{
      if(drained)return;
      drained=true;
      clearTimeout(deadline);
      app.quit();
    };
    const deadline=setTimeout(finish,5000);
    // Finish the runner's durable writes first. Monitoring shares the existing quit deadline.
    const drain=async()=>{
      try {await stopWorkspace?.();}
      finally {await appMonitor.stop();}
    };
    void drain().then(finish,finish);
  });
}

function initialize(prepared?:Bench):void {
  if (cancelPlanning) return;
  const bench = prepared ?? new Bench(path.join(app.getPath("userData"), "dash.sqlite"));
  // Open the journal only after the workspace and its bootstrap catalog are usable.
  startDesktopMonitoring();
  // Give an admitted host run time to receive its stop request and save its receipt.
  const opik = new OpikExperiments(bench);
  const postRun=startPostRunServices(bench,opik);
  stopWorkspace=()=>Promise.allSettled([bench.beginShutdown(),postRun.stop()]);
  const historyRestore=new AbortController();
  app.once("will-quit",()=>historyRestore.abort());
  void bench.series.lineages.restore(historyRestore.signal).catch(()=>console.error("Historical run versions will resume on the next workspace launch."));
  const guide = new PromptGuide(bench.adapters);
  let pendingImport:{token:string;name:string;pack:string;rows:DatasetCase[]}|null=null;
  cancelPlanning=()=>{guide.cancel();bench.workflow.cancel();pendingImport=null;};
  session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));

  bind("list",()=>({...bench.list(),automaticOpik:postRun.automatic.settings()}));
  bind("applicationMonitoring",()=>{
    try {return appMonitor.snapshot();}
    catch {throw Error("The application monitoring summary is unavailable.");}
  });
  bind("openMonitoringFolder",async()=>{
    if(!monitoringDirectory)throw Error("The operations log folder is unavailable.");
    try {
      if((await fs.lstat(monitoringDirectory)).isDirectory() && !await shell.openPath(monitoringDirectory))return;
    } catch { /* The OS may include the private folder path in its error. */ }
    throw Error("The operations log folder could not be opened. Check that your profile is available and try again.");
  });
  bind("refresh",()=>appMonitor.async("catalog.refresh",()=>bench.refresh()));
  bind("loadLocalModel",raw=>bench.loadLocalModel(z.string().min(1).max(300).parse(raw)));
  const visualReview=(value:VisualDescriptor):UiVisualEvidence=>({...value,alpamayoFrameIssue:alpamayoFrameIssue(value.frames)});
  const normalizeVisual=(bytes:Buffer,width:number,height:number)=>{
    const image=nativeImage.createFromBuffer(bytes);
    const size=image.getSize();
    if(image.isEmpty() || size.width!==width || size.height!==height)throw Error("The visual frame could not be decoded.");
    return image.toJPEG(90);
  };
  const gdpvalCache=path.join(app.getPath("userData"),"gdpval-source");
  const readGdpval:typeof loadGdpvalTask=(id,directory,options)=>loadGdpvalTask(id,directory,{...options,bootstrapDirectory:gdpvalBootstrapDirectory});
  bind("occupationalProfileHistory",id=>bench.workflow.occupationalProfiles.history(id));
  bind("saveOccupationalProfile",request=>bench.saveOccupationalProfile(request));
  bind("expertKnowledge",domain=>bench.workflow.knowledge.list(domain));
  bind("extractExpertKnowledge",request=>bench.extractExpertKnowledge(request,gdpvalCache,readGdpval));
  bind("reviewExpertKnowledge",request=>bench.reviewExpertKnowledge(request));
  bind("gdpvalCatalog",()=>gdpvalCatalog());
  bind("previewGdpvalTask",request=>previewGdpvalTask(bench,request,gdpvalCache,readGdpval));
  bind("prepareGdpvalVariation",request=>bench.prepareGdpvalVariation(request,gdpvalCache,readGdpval));
  bind("useGdpvalVariations",request=>useGdpvalVariations(bench,request));
  bind("loadGdpvalExample",request=>loadGdpvalExample(bench,request,gdpvalCache,readGdpval,true));
  bind("automotiveExample",(mode,noise)=>loadAutomotiveExample(bench,z.enum(["quick","dataset"]).parse(mode),z.boolean().optional().parse(noise) ?? false,normalizeVisual),1);
  bind("saveVisualEvidence",async raw=>visualReview(await bench.visualEvidence.save(raw,normalizeVisual)));
  bind("readVisualEvidence",id=>visualReview(bench.visualEvidence.describe(id)));
  bind("readVisualFrame",(id,index)=>bench.visualEvidence.readFrame(id,index));
  bind("reviseVisualEvidence",(id,frames)=>visualReview(bench.visualEvidence.revise(id,frames)));
  bind("dataset",raw=>bench.dataset(identifier(raw)));
  bind("detail",raw=>operatorRunDetail(bench.detail(identifier(raw))));
  bind("listPlatformTraces",()=>bench.platformTraces.list());
  bind("getPlatformTrace",request=>bench.platformTraces.detail(identifier(request)));
  bind("readPlatformReasoning",(request,step)=>bench.platformTraces.readReasoning(identifier(request),z.uuid().parse(step)));
  bind("readPlatformExchange",(request,step)=>bench.platformTraces.readExchange(identifier(request),z.uuid().parse(step)));
  bind("readProviderReasoning",(run,trace,turn)=>{
    const runId=identifier(run),traceId=identifier(trace),index=z.number().int().min(1).max(1024).parse(turn);
    try{return bench.providerReasoning.read(runId,traceId,index);}
    catch{throw Error("DASH could not read this saved reasoning passage. Retry the local read.");}
  });
  const cursorNumber=z.number().int().nonnegative().safe();
  const laneCursors=z.array(z.strictObject({candidateId:modelId,caseId:idSchema,offset:cursorNumber,usageRevision:cursorNumber})).max(2);
  bind("runLaneProgress",(id,revision,cursors)=>bench.runLaneProgress(identifier(id),cursorNumber.parse(revision),laneCursors.parse(cursors)));
  bind("runProgress",(id,revision,offset,usageRevision)=>bench.runProgress(identifier(id),cursorNumber.parse(revision),cursorNumber.parse(offset),cursorNumber.optional().parse(usageRevision)),3);
  bind("guidePrompt",value=>bench.active || bench.modelLoading ? {status:"busy"} : bench.withRuntimeUse(()=>guide.suggest(value)));
  bind("cancelGuide",()=>guide.cancel());
  const onStage=(stage:UiPlanningEvent)=>win?.webContents.send("dash:planningStage",stage);
  bind("generatePrompt",value=>appMonitor.async("prompt.prepare",async()=>{
    guide.cancel();
    return isRecord(value) && value.workflowVersion!==undefined ? bench.generateQuickPrompt(value,onStage) : bench.designPrompt(value,onStage,"generate");
  }));
  bind("generateSuccessCriteria",value=>{guide.cancel();return bench.generateSuccessCriteria(value,onStage);});
  bind("generateSimulation",value=>{guide.cancel();return bench.generateSimulation(value,onStage);});
  bind("simulateDraft",value=>{guide.cancel();return bench.optimizeDraft(value,onStage,true);});
  bind("optimizeDraft",value=>{guide.cancel();return bench.optimizeDraft(value,onStage);});
  bind("designPrompt",value=>appMonitor.async("prompt.prepare",()=>{
    guide.cancel();
    return bench.designPrompt(value,onStage,"draft");
  }));
  bind("suggestMetrics",value=>{guide.cancel();return bench.designPrompt(value,onStage,"suggest");});
  bind("previewStructuredPrompt",value=>previewStructuredMessages(value));
  const drafts=new WorkbenchDrafts(bench.db,bench.workflow);
  try {bench.visualEvidence.pruneUnusedOnStartup();}
  catch {console.warn("Unused visual attachments could not be reclaimed during this startup.");}
  const retests=new ExpertRetests(bench);
  bind("expertRetest",request=>retests.open(request));
  bind("expertLog",filter=>bench.expertLog.list(filter,id=>bench.detail(id)));
  bind("expertReceipt",request=>bench.expertReceipt(request));
  bind("saveExpertFeedback",request=>bench.saveExpertFeedback(request));
  bind("reviewExpertObservation",request=>bench.expertLog.decide(request));
  bind("copyExpertObservations",filter=>{
    const text=bench.expertLog.approvedText(filter);
    if(!text)throw Error("There are no approved observations in this selection.");
    clipboard.writeText(text);
  });
  bind("listWorkbenchDrafts",()=>drafts.list());
  bind("openWorkbenchDraft",key=>drafts.open(key));
  bind("saveWorkbenchDraft",value=>drafts.save(value));
  bind("approvePrompt",value=>bench.workflow.approve(value));
  bind("cancelDesign",value=>bench.workflow.cancel(z.string().min(1).max(64).optional().parse(value)),0);
  bind("saveDomainRole",value=>bench.workflow.saveRole(value));
  bind("savePlannerFallback",value=>bench.plannerSettings.save(value));
  bind("connectLocalPiSample",()=>connectLocalPiSample(bench.agentEndpoints));
  bind("connectAgent", value=>bench.agentEndpoints.connect(value));
  bind("refreshAgentVersions", value=>bench.agentEndpoints.refresh(value));
  bind("saveEndpoint",value=>bench.endpoints.save(value));
  bind("openGdpvalSource",async (revision,row)=>{
    if(revision!==gdpvalRevision)throw Error("Choose a supported published GDPval revision.");
    if(row!==undefined && (typeof row!=="number" || !Number.isSafeInteger(row) || !(gdpvalKnowledgePins.some(pin=>pin.row===row) || gdpvalTaskPins.some(pin=>pin.rowIndex===row))))
      throw Error("Choose a verified row in the published GDPval catalogue.");
    try {await shell.openExternal(row===undefined ? gdpvalSourceUrl : gdpvalRowUrl(row));}
    catch {throw Error("DASH could not open the published GDPval source. Check your default browser.");}
  });
  bind("openRepository",async()=>{
    try { await shell.openExternal("https://github.com/niksacdev/dash"); }
    catch { throw Error("DASH could not open GitHub in your default browser. Visit https://github.com/niksacdev/dash."); }
  });
  bind("openGettingStartedGuide",async()=>{
    try { await shell.openExternal("https://niksacdev.github.io/dash/first-run.html"); }
    catch { throw Error("DASH could not open the guide in your default browser. Visit https://niksacdev.github.io/dash/first-run.html."); }
  });
  bind("openCacheGuide",async()=>{
    try { await shell.openExternal(scenarioCacheSupport.guideUrl); }
    catch { throw Error("DASH could not open the OpenRouter caching guide. Check your default browser."); }
  });
  bind("designGraders",value=>designGraderPlan(bench,value,onStage));
  bind("confirmGraders",value=>confirmGraderPlan(bench,value));
  bind("listDecisionModels", (raw, protocol) => bench.graders.discoverDecisionModels(
    z.string().min(1).max(240).parse(raw),
    z.enum(["systemone","mlx-vlm"]).optional().parse(protocol)),1);
  bind("saveGrader",value=>bench.graders.save(value,bench.servers.filter(s=>s.online).flatMap(s=>s.models)));
  bind("graderDatasetIds", id=>bench.graderDatasetIds(identifier(id)));
  bind("datasetGraderOptions", (id,prompt)=>bench.datasetGraderOptions(identifier(id),prompt===undefined ? undefined : identifier(prompt)));
  bind("graderRuns", id=>bench.graderRuns(identifier(id)));
  bind("setGeneralGraderDefault",(id,enabled)=>bench.setGeneralGraderDefault(identifier(id),z.boolean().parse(enabled)));
  bind("draftCaseAnswer",(id,requestId)=>bench.draftCaseAnswer(identifier(id),z.uuid().parse(requestId)));
  bind("quickGraderOptions",(value,scope)=>bench.quickGraderOptions(identifier(value),candidateScope.optional().parse(scope)));
  bind("quickRepeatReadiness",id=>bench.quickRepeatReadiness(identifier(id)));
  bind("previewQuickBudget",(value,candidates)=>bench.previewQuickBudget(identifier(value),z.array(modelId).max(2).parse(candidates)));
  bind("graderSamples",()=>bench.graders.recent());
  bind("reweightScorecard",raw=>{
    const {run,weights}=z.strictObject({run:idSchema,weights:weightsSchema}).parse(raw);
    bench.reports.reweight(bench.detail(run),weights);
  });
  bind("reviewSavedCase",value=>bench.reviewSavedCase(value));
  bind("assess",async value=>{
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
      const row=manifest.datasetId ? bench.dataset(manifest.datasetId).rows.find(x=>x.case_id===result.caseId) : undefined;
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
  });
  const host={platform:process.platform,os:os.version(),arch:os.arch(),cpu:os.cpus()[0]?.model?.trim() ?? "",memoryGiB:Math.round(os.totalmem()/2**30)};
  const sampleDevice=createDeviceSampler({userData:app.getPath("userData"),getAppMetrics:()=>app.getAppMetrics()});
  bind("power",async detailed=>{
    if (detailed!==undefined && typeof detailed!=="boolean") throw Error("Choose a valid device measurement scope.");
    return {...await (detailed ? sampleDevice() : readPower()),host};
  },0);
  bind("diagnostics",value=>diagnostics(operatorRunDetail(bench.detail(identifier(value)))));
  const series=bench.series;
  bind("runSeriesCandidates",id=>series.candidates(id));
  bind("historyMemberships",ids=>series.historyMemberships(ids));
  bind("listRunSeries",id=>series.list(id),0);
  bind("openRunSeries",(id,page)=>series.get(id,page),1);
  bind("saveRunSeries",value=>series.save(value));
  bind("performance",value=>performance(bench.db,identifier(value)));
  bind("setAutomaticOpik",enabled=>{
    const settings=postRun.automatic.setEnabled(z.boolean().parse(enabled));
    postRun.native.wake();
    return settings;
  });
  bind("analyzeSavedTrace",value=>postRun.analyze(identifier(value)));
  bind("runTraceProcessing",value=>{
    const id=identifier(value);
    let delivery=postRun.automatic.status(id);
    if(delivery.state!=="synced"){
      const published=opik.status(id);
      if(published.configured && published.state==="synced")delivery={...delivery,state:"synced",nextAttemptAt:null,message:"Opik confirmed delivery of the saved evaluation."};
    }
    return {delivery,admitted:postRun.reviewers.admitted(id),reviews:postRun.reviewers.summary(id),native:postRun.native.status(id)};
  });
  bind("opikExperimentStatus",value=>opik.status(identifier(value)));
  bind("syncOpikExperiment",value=>opik.sync(identifier(value)));
  bind("openOpikDashboard",async ()=>{
    if (!opik.config.configured || !opik.config.dashboard) throw Error("No Opik dashboard was configured.");
    try { await shell.openExternal(opik.config.dashboard); }
    catch { throw Error("DASH could not open the Opik dashboard in your browser. Check the default browser and the configured dashboard address."); }
  });
  bind("start",value=>launchEvaluation(bench,value,{
    onValidated:()=>guide.cancel(),
    decideJudgeReadiness:async warnings=>{
      const detail=warnings.map(w=>w.model+" · "+w.graders.join(", ")+"\n"+judgeReadinessReasons[w.issue]).join("\n\n");
      const choice=await dialog.showMessageBox(owner(),{type:"warning",title:"Judge readiness",message:"Some graders cannot score this evaluation.",
        detail:detail+"\n\nContinue to collect candidate responses and run the remaining checks. The affected scores will be missing.",
        buttons:["Fix setup","Continue without these scores"],defaultId:0,cancelId:0,noLink:true});
      return choice.response===1;
    },
  }));
  bind("stop",value=>bench.stop(identifier(value)));
  bind("import",async value=>{
    const pack=identifier(value);
    bench.pack(pack);
    const window=owner();
    const dialogResult=await dialog.showOpenDialog(window,{title:"Import a versioned dataset",properties:["openFile"],filters:[{name:"JSON Lines",extensions:["jsonl"]}]});
    if (dialogResult.canceled || !dialogResult.filePaths.length) return null;
    const file=dialogResult.filePaths[0], stat=await fs.lstat(file);
    if (!stat.isFile() || stat.size>2_000_000) throw Error("Choose a JSONL file under 2 MB.");
    const rows=bench.previewImport(pack,await fs.readFile(file,"utf8"));
    if (win!==window || window.isDestroyed()) return null;
    const draft={token:randomUUID(),name:path.basename(file),pack,rows};
    pendingImport=draft;
    return {token:draft.token,name:draft.name,pack,version:rows[0].dataset_version,split:rows[0].split,count:rows.length};
  });
  bind("commitImport",(token,metadata)=>{
    if (!pendingImport || token!==pendingImport.token) throw Error("Choose your dataset file again.");
    if (!metadata || typeof metadata!=="object" || Array.isArray(metadata)) throw Error("Enter dataset metadata.");
    const {pack,name,rows}=pendingImport;
    const result=bench.importRows(pack,name,rows,metadata);
    pendingImport=null;
    return result;
  });
  bind("export",async value=>{
    const key=identifier(value);
    const saved=bench.exportRun(key);
    const target=await dialog.showSaveDialog(owner(),{title:"Export this run",defaultPath:"DASH-"+key+".json",filters:[{name:"JSON",extensions:["json"]}]});
    if (target.canceled || !target.filePath) return false;
    const temp=path.join(path.dirname(target.filePath),".dash-"+randomUUID()+".tmp");
    const file=await fs.open(temp,"wx",0o600);
    try {
      try { await file.writeFile(JSON.stringify(saved,null,2)+"\n"); }
      finally { await file.close(); }
      await fs.rename(temp,target.filePath);
    } catch (error) {
      // Cleanup is best-effort. Retain the reason the requested export failed.
      await fs.rm(temp,{force:true}).catch(()=>{});
      throw error;
    }
    return true;
  });
}

export function currentWindow():BrowserWindow|null {return win;}
export function openWindow():Promise<BrowserWindow> { return openWorkspaceWindow(); }
export async function openWorkspaceWindow(prepared?:Bench):Promise<BrowserWindow> {
  if (win && !win.isDestroyed()) return win;
  return appMonitor.async("workspace.open",async()=>{
    initialize(prepared);
    const window=new BrowserWindow({
      title:"DASH",width:1310,height:910,minWidth:760,minHeight:590,backgroundColor:"#edf3f6",show:false,
      webPreferences:{preload:path.join(__dirname,"preload.cjs"),sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false},
    });
    win=window;
    window.removeMenu();
    window.webContents.setWindowOpenHandler(()=>({action:"deny"}));
    window.webContents.on("will-navigate",e=>e.preventDefault());
    window.once("ready-to-show",()=>window.show());
    window.on("closed",()=>{if (win===window) {cancelPlanning?.();win=null;}});
    await window.loadFile(page,{hash:process.argv.includes("--developer") ? "developer" : "home"});
    return window;
  });
}
