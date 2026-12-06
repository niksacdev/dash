import {appMonitor} from "./application-monitor.cjs";
import {feedbackNameDigest,readPublishedCase,type PublishedCase} from "./opik-review-read.cjs";
import {savedSampling} from "./candidate-sampling.cjs";
import {AsyncLocalStorage} from "node:async_hooks";
import {posix,win32} from "node:path";
import {publicProviderError} from "./export-diagnostics.cjs";
import {createHash,randomUUID} from "node:crypto";
import {Opik,generateId,logger,z} from "opik";
import {localOpikEnvironment} from "./local-opik-config.cjs";
import {catalogRules} from "./grader-catalog.cjs";
import {getOpikTemplate} from "./opik-library.cjs";
import type {GraderSpec} from "./grader-types.cjs";
import {calculateScorecard} from "./scorecard.cjs";
import {analyzeOutputs,type RunReport} from "./run-report.cjs";
import {caseMessages} from "./evaluation-cases.cjs";
import {prepareInput} from "./guardrail.cjs";
import {resolveDatasetFamily} from "./opik-dataset-family.cjs";
import {caseData,nativeVersion,visualReceipt} from "./opik-dataset-versions.cjs";
import type {RunManifest,CaseRow} from "./run-types.cjs";
import {cachedInputTokenCount,finite,isRecord,modelPredictionTtft} from "./runtime-types.cjs";
import {datasetVersion,promptLink,syncReceipt,statusCode,OpikSyncFailure,type SyncControl,type SyncOptions,type SyncStore,type SyncReceipt,type Checkpoint,
  type SavedRun,type PublishState,type OpikConfiguration,type Destination,type NativeOpik,type NativeScore,type NativeTrace,type NativeSpan,type NativeItem} from "./opik-types.cjs";
export type {PublishState,SyncReceipt} from "./opik-types.cjs";

const terminal = new Set(["completed", "failed", "canceled", "interrupted"]);
const digest = (value:unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
// Model and agent hosts can identify deployments or weights with private filesystem paths.
function runtimePrivacy(saved:SavedRun) {
  const paths=new Set<string>();
  function remember(id:string|null|undefined) {
    if (id && (posix.isAbsolute(id) || win32.isAbsolute(id) || id.startsWith("~/") || /^file:/i.test(id))) paths.add(id);
  }
  for(const candidate of saved.manifest.candidates)if(candidate.kind==="agent"){
    remember(candidate.model);remember(candidate.revision);
  }
  for(const result of saved.results){
    remember(result.agent?.runtime?.provider);remember(result.agent?.runtime?.model);
    for (const turn of result.agent?.turns ?? []) {
      remember(turn.runtime?.provider);remember(turn.runtime?.model);
    }
  }
  for (const grader of saved.manifest.graders || []) if (grader.type==="decision" && grader.decision.provider==="local") {
    remember(grader.decision.model);remember(grader.decision.fallbackModel);
  }
  for (const a of saved.assessments) if (a.engine==="decision" && a.decisionRequest?.provider==="local"){
    remember(a.decisionRequest.requestedModel);remember(a.decisionRequest.fallbackModel);
    remember(a.decision?.actualModel);remember(a.decision?.dispatchedModel);remember(a.decisionAttempt?.dispatchedModel);
  }
  const replacements=[...paths].sort((a,b)=>b.length-a.length).map(id=>({id,label:"local-file-"+digest(id).slice(0,16)}));
  const label=(value:string)=>replacements.reduce((label,p)=>label.replaceAll(p.id,p.label),value);
  function clean(value:unknown):unknown {
    if (typeof value==="string") return label(value);
    if (Array.isArray(value)) return value.map(clean);
    if (isRecord(value)) return metadata(value);
    return value;
  }
  function metadata(value:Record<string,unknown>):Record<string,unknown> {
    return replacements.length ? Object.fromEntries(Object.entries(value).map(([key,val])=>[label(key),clean(val)])) : value;
  }
  return {label,metadata};
}
type Metric=RunReport["metrics"][number];
function opaqueId(id:string) {
  return /^(?:[0-9a-f]{64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(id) ? id : digest(id);
}
function graderPin(metric:Metric) {
  const source=metric.lineage;
  return {revision_id:opaqueId(metric.id),version:metric.version,method:metric.method,
    purpose:metric.informational ? "diagnostic" : "quality",
    ...(source && {scope:source.scope,family_id:opaqueId(source.familyId),
      ...(source.parentRevisionId && {parent_revision_id:opaqueId(source.parentRevisionId)})})};
}
function nativeScoreName(metric:Metric, grader:GraderSpec|undefined) {
  if (!metric.lineage) return metric.label+" ["+metric.id.slice(-8)+"]";
  const catalogName=grader?.type==="catalog" ? catalogRules.find(rule=>rule.key===grader.ruleKey)?.name :
    grader?.type==="opik-metric" ? getOpikTemplate(grader.metricKey).name : undefined;
  const title=grader?.type==="decision" && grader.presetId ? "Requested items present" : metric.lineage.scope==="customer" ? "Customer grader" : catalogName || (metric.lineage.scope==="industry" ? "Industry grader" : "General grader");
  return title+" ["+opaqueId(metric.id)+"]";
}
const options = { maxRetries: 0, timeoutInSeconds: 35 };
function address(raw:string) {
  const u = new URL(raw);
  const loopback=["localhost","127.0.0.1","[::1]"].includes(u.hostname);
  if ((u.protocol!=="https:" && !(loopback && u.protocol==="http:")) || u.username || u.password || u.search || u.hash)
    throw Error("Use HTTPS, or HTTP on loopback, without credentials, query or fragment.");
  return u.href.replace(/\/+$/, "");
}
export function configuration(env:NodeJS.ProcessEnv):OpikConfiguration {
  if (!env.DASH_OPIK_API_URL) return { configured: false };
  try {
    const apiUrl = address(env.DASH_OPIK_API_URL);
    const dashboard = env.DASH_OPIK_UI_URL ? address(env.DASH_OPIK_UI_URL) : null;
    const host = new URL(apiUrl).hostname;
    if ((host==="comet.com" || host.endsWith(".comet.com")) && !env.OPIK_API_KEY)
      return { configured:false, error:"Set OPIK_API_KEY for the configured Opik Cloud destination and reopen DASH." };
    const workspace = env.OPIK_WORKSPACE?.trim() || "default", project = env.OPIK_PROJECT_NAME?.trim() || "DASH";
    if (workspace.length > 150 || project.length > 150) throw Error("Opik workspace and project names must be 150 characters or fewer.");
    return { configured: true, apiUrl, dashboard, workspace, project, key: digest([apiUrl,workspace,project]), apiKey: env.OPIK_API_KEY || "" };
  } catch { return { configured: false, error: "Use HTTPS for remote Opik URLs or HTTP on loopback. Check the workspace and project names." }; }
}
// Each async chain carries its own opt-out/deadline through the shared SDK client.
const deliveryScope=new AsyncLocalStorage<SyncControl>();
function checkDelivery() {
  const control=deliveryScope.getStore();
  control?.signal.throwIfAborted();
  control?.check();
  return control;
}
function sdkApi(c:Destination):NativeOpik {
  // The wrapper in SDK 2.2.144 exposes its generated client as .api. Only the generated
  // constructor accepts the SDK's fetch option; it is not a named package export.
  const previousMask = logger.settings.maskValuesOfKeys;
  logger.settings.maskValuesOfKeys = [...previousMask, "apiKey"];
  let template:NativeOpik;
  try {
    template = new Opik({apiUrl:c.apiUrl,apiKey:c.apiKey,workspaceName:c.workspace,projectName:c.project,
      isAttachmentExtractionActive:false,holdUntilFlush:true}).api;
  } finally {
    logger.settings.maskValuesOfKeys = previousMask;
  }
  // A default fetch cannot send this scheme if a future SDK drops its custom transport.
  const internalBase = "dash-opik://destination";
  const scopedFetch:typeof fetch = async (input, init) => {
    const route = new URL(input instanceof Request ? input.url : input);
    if (route.protocol!=="dash-opik:" || route.host!=="destination" || route.username || route.password || route.hash)
      throw Error("Opik requested an unexpected destination.");
    const endpoint = c.apiUrl + route.pathname + route.search;
    let response:Response;
    try {
      const control=checkDelivery(),sdkSignal=init?.signal ?? (input instanceof Request ? input.signal : null);
      const signal=control ? (sdkSignal ? AbortSignal.any([sdkSignal,control.signal]) : control.signal) : sdkSignal;
      response=await fetch(input instanceof Request ? new Request(endpoint,input) : endpoint,{...init,signal,redirect:"manual"});
    } catch {
      // The SDK clears its request timer on a settled fetch. Status zero retains an unconfirmed
      // network outcome and releases that timer even for a canceled or unreachable destination.
      return Response.error();
    }
    if (response.status>=300 && response.status<400) {
      await response.body?.cancel().catch(()=>{});
      // The generated client treats 3xx as success and clears its deadline on a settled fetch.
      return Response.error();
    }
    return response;
  };
  function matchesSdkClient(value:unknown):value is NativeOpik {
    return value instanceof template.constructor && Object.getPrototypeOf(value)===Object.getPrototypeOf(template);
  }
  const api:unknown = Reflect.construct(template.constructor,[{environment:internalBase,baseUrl:internalBase,
    apiKey:c.apiKey,workspaceName:c.workspace,fetch:scopedFetch}]);
  if (!matchesSdkClient(api)) throw Error("The installed Opik SDK cannot bind the approved destination.");
  return api;
}
async function ensure<T>(get:()=>Promise<T>,create:()=>Promise<unknown>):Promise<T> {
  try { return await get(); } catch (e) { if (statusCode(e) !== 404) throw e; }
  try { await create(); } catch (e) { if (statusCode(e) !== 409) throw e; }
  return get();
}
function batches<T>(items:T[], limit=50):T[][] {
  const out = [];
  let size=0, current:T[]=[];
  for (const item of items) {
    const bytes = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (current.length && (current.length >= limit || size + bytes > 1800000)) {
      out.push(current); current=[]; size=0;
    }
    current.push(item); size+=bytes;
  }
  if (current.length) out.push(current);
  return out;
}
function date(value:string|undefined) {
  const d = new Date(value ?? "");
  if (!value || !Number.isFinite(d.getTime())) throw problem("A saved case lacks a valid recorded trace timestamp. Inspect the original case in DASH.");
  return d;
}
function safeFailure(e:unknown) {
  const status=statusCode(e);
  if (status) {
    const recovery:Record<number,string>={
      401:"Check the credentials for the configured destination and reopen DASH after updating them.",
      403:"Check write permission for the configured workspace and project.",
      404:"Check the configured API address and whether the saved Opik resource still exists.",
      413:"The request exceeds the destination’s size limit. Check its request limit before resuming.",
      429:"The destination applied a rate limit. Wait before resuming this sync.",
    };
    return "Opik returned HTTP "+status+". "+(recovery[status] || (status>=500 ?
      "The service may be temporarily unavailable. Check its status, then resume this sync." :
      "Check the request and destination settings before resuming this sync."));
  }
  if (e instanceof OpikSyncFailure) return e.message;
  return "Opik did not confirm this step. Check the destination and retry to resume.";
}
function problem(message:string,retryable=false) { return new OpikSyncFailure(message,retryable?"run":"none"); }
function retryScope(error:unknown):OpikSyncFailure["retryScope"] {
  if(error instanceof OpikSyncFailure)return error.retryScope;
  if(error instanceof z.ZodError)return "none";
  const code=statusCode(error);
  // The scoped fetch returns a status-zero response for an unconfirmed network outcome.
  if(code===0 || code===408 || code===429 || (code!==undefined && code>=500))return "destination";
  return code===undefined || code===409 || code===425 ? "run" : "none";
}

function activeLease(row:Record<string,unknown>|undefined):boolean {
  if(typeof row?.owner!=="string" || typeof row.expires!=="number" || row.expires<=Date.now() ||
    typeof row.pid!=="number" || !Number.isInteger(row.pid) || row.pid<=0) return false;
  try {process.kill(row.pid,0);return true;}
  catch(e) {return !isRecord(e) || e.code!=="ESRCH";}
}

export class OpikExperiments {
  readonly config:OpikConfiguration;
  private readonly db;
  private readonly makeApi:(c:Destination)=>NativeOpik;
  private api?:NativeOpik;
  private readonly pending=new Map<string,Promise<SyncReceipt>>();
  private get destination():Destination {
    if(!this.config.configured)throw Error("Set DASH_OPIK_API_URL before syncing a saved run.");
    return this.config;
  }
  constructor(private readonly bench:SyncStore, { env=localOpikEnvironment(process.env), makeApi=sdkApi }:SyncOptions = {}) {
    this.db=bench.db; this.config=configuration(env); this.makeApi=makeApi;
    this.db.exec(`CREATE TABLE IF NOT EXISTS opik_export_ids(destination TEXT,key TEXT,id TEXT NOT NULL,PRIMARY KEY(destination,key));
      CREATE TABLE IF NOT EXISTS opik_feedback_pins(destination TEXT,trace TEXT,digest TEXT,grader TEXT,PRIMARY KEY(destination,trace,digest,grader));
      CREATE TABLE IF NOT EXISTS opik_export_steps(destination TEXT,key TEXT,receipt TEXT NOT NULL,PRIMARY KEY(destination,key));
      CREATE TABLE IF NOT EXISTS opik_export_jobs(destination TEXT,run TEXT,state TEXT NOT NULL,receipt TEXT,owner TEXT,pid INTEGER,expires INTEGER,PRIMARY KEY(destination,run));`);
  }
  readReviewCase(row:PublishedCase,signal:AbortSignal) {
    const pins=new Map<string,string>();
    for(const pin of this.db.prepare(`SELECT digest,MIN(grader) AS grader FROM opik_feedback_pins
      WHERE destination=? AND trace=? GROUP BY digest HAVING COUNT(*)=1`).all(this.destination.key,row.traceId)){
      if(typeof pin.digest==="string" && typeof pin.grader==="string")pins.set(pin.digest,pin.grader);
    }
    return readPublishedCase(this.api ??= this.makeApi(this.destination),row,signal,pins);
  }
  stableId(key:string):string {
    const dest=this.destination.key;
    const hit=this.db.prepare("SELECT id FROM opik_export_ids WHERE destination=? AND key=?").get(dest,key);
    if (hit) return z.string().parse(hit.id);
    this.db.prepare("INSERT OR IGNORE INTO opik_export_ids VALUES(?,?,?)").run(dest,key,generateId());
    return z.string().parse(this.db.prepare("SELECT id FROM opik_export_ids WHERE destination=? AND key=?").get(dest,key)?.id);
  }
  status(run:string):PublishState {
    if (!this.config.configured) return {configured:false,error:this.config.error};
    const {apiUrl,workspace,project,dashboard,key}=this.config;
    const row=this.db.prepare("SELECT state,receipt,owner,pid,expires FROM opik_export_jobs WHERE destination=? AND run=?").get(key,run);
    const issue=row?.state==="synced"?undefined:this.bench.opikPublicationIssue?.(run);
    const base={configured:true as const,apiUrl,workspace,project,hasDashboard:!!dashboard,...(issue && {publicationIssue:issue}),
      active:this.pending.has(run) || (row?.state==="syncing" && activeLease(row))};
    if (!row || row.state==="syncing") return {...base,state:row?"syncing":"ready",receipt:null};
    const persisted:unknown=JSON.parse(z.string().parse(row.receipt));
    if(row.state==="synced")return {...base,state:"synced",receipt:syncReceipt.parse(persisted)};
    if(row.state==="partial")return {...base,state:"partial",receipt:z.object({error:z.string()}).parse(persisted)};
    throw Error("Unrecognized Opik sync state.");
  }
  sync(runId:string,control?:SyncControl):Promise<SyncReceipt> {
    if (!this.config.configured) throw Error(this.config.error || "Set DASH_OPIK_API_URL before syncing a saved run.");
    const pending=this.pending.get(runId);
    if (pending) {
      if(control)throw problem("A delivery is already in progress for this run.",true);
      return pending;
    }
    const work=control ? deliveryScope.run(control,()=>this.publish(runId)) : this.publish(runId);
    const task=work.finally(()=>this.pending.delete(runId));
    this.pending.set(runId,task);
    return task;
  }
  async publish(runId:string):Promise<SyncReceipt> {
    checkDelivery();
    const dest=this.destination.key, owner=randomUUID();
    const existing=this.status(runId);
    if (existing.configured && existing.state==="synced") return existing.receipt;
    if(existing.configured && existing.publicationIssue)throw problem(existing.publicationIssue);
    const saved=this.bench.opikRun(runId,dest);
    if (!terminal.has(saved.status)) throw Error("Wait for the run to finish before syncing.");
    const job=this.db.prepare("SELECT state,owner,pid,expires FROM opik_export_jobs WHERE destination=? AND run=?").get(dest,runId);
    if (activeLease(job)) throw problem("This run is already syncing in another DASH session.",true);
    const claim=this.db.prepare(`INSERT INTO opik_export_jobs VALUES(?,?,'syncing',NULL,?,?,?)
      ON CONFLICT(destination,run) DO UPDATE SET state='syncing',receipt=NULL,owner=excluded.owner,pid=excluded.pid,expires=excluded.expires
      WHERE opik_export_jobs.state!='synced' AND opik_export_jobs.owner IS ?
        AND opik_export_jobs.pid IS ? AND opik_export_jobs.expires IS ? AND opik_export_jobs.state IS ?`).run(dest,runId,owner,process.pid,Date.now()+300000,
          job?.owner ?? null,job?.pid ?? null,job?.expires ?? null,job?.state ?? null);
    if (!claim.changes) throw problem("Another session claimed this run. Refresh its sync status.",true);
    const checkpoint:Checkpoint=async (key,decode,action)=>{
      checkDelivery();
      const lease=this.db.prepare("UPDATE opik_export_jobs SET expires=? WHERE destination=? AND run=? AND owner=?").run(Date.now()+300000,dest,runId,owner);
      if (!lease.changes) throw problem("Another session resumed this export.",true);
      const hit=this.db.prepare("SELECT receipt FROM opik_export_steps WHERE destination=? AND key=?").get(dest,key);
      if (hit) return decode.parse(JSON.parse(z.string().parse(hit.receipt)));
      const value=decode.parse(await action());
      const stored=this.db.prepare(`INSERT OR IGNORE INTO opik_export_steps(destination,key,receipt)
        SELECT destination,?,? FROM opik_export_jobs WHERE destination=? AND run=? AND owner=?`)
        .run(key,JSON.stringify(value),dest,runId,owner);
      if (stored.changes) return value;
      // Another run can confirm a shared dataset step. Only the current owner can adopt it.
      const shared=this.db.prepare(`SELECT s.receipt FROM opik_export_steps s JOIN opik_export_jobs j USING(destination)
        WHERE s.destination=? AND s.key=? AND j.run=? AND j.owner=?`).get(dest,key,runId,owner);
      if (!shared) throw problem("Another session resumed this export. Refresh its sync status.",true);
      return decode.parse(JSON.parse(z.string().parse(shared.receipt)));
    };
    const finish=(state:"synced"|"partial",data:SyncReceipt|{error:string})=>this.db.prepare("UPDATE opik_export_jobs SET state=?,receipt=?,owner=NULL,pid=NULL,expires=NULL WHERE destination=? AND run=? AND owner=?")
      .run(state,JSON.stringify(data),dest,runId,owner);
    try {
      // Coalesced callers and already-synced receipts do not start another publication.
      return await appMonitor.async("opik.sync",async()=>{
        const api=this.api ??= this.makeApi(this.destination);
        const receipt=await this.send(api,saved,checkpoint);
        if (!finish("synced",receipt).changes) throw problem("Another session resumed this export. Refresh its sync status.",true);
        return receipt;
      },undefined,deliveryScope.getStore()?.signal);
    } catch (e) {
      const message=safeFailure(e);
      finish("partial",{error:message});
      throw new OpikSyncFailure(message,retryScope(e));
    }
  }
  async registerPrompt(api:NativeOpik,m:RunManifest,step:Checkpoint) {
    if(m.fixture || !m.approvedPromptId)return null;
    const approvedId=m.approvedPromptId, approved=m.approvedPrompt, family=approved?.familyId || m.approvedPromptId;
    if(approved?.id && approved.id!==m.approvedPromptId)throw problem("The saved approval and prompt IDs differ.");
    const template=m.mode==="quick" ? m.prompt : m.effectiveSystem;
    if(typeof template!=="string" || !template.trim())throw problem("The approved candidate-visible prompt is missing from this saved run.");
    const variant:"quick-user"|"dataset-system"=m.mode==="quick"?"quick-user":"dataset-system";
    const name="DASH "+(m.mode==="quick"?"Quick prompt":"Dataset prompt")+" · "+digest([family,variant]).slice(0,20);
    const key="catalog-prompt/"+digest([family,m.approvedPromptId,variant,template]);
    return step(key,promptLink,async()=>{
      const id=this.stableId(key);
      let remote;
      try { remote=await api.prompts.getPromptVersionById(id,{},options); }
      catch(e) {
        if(statusCode(e)!==404)throw e;
        try {
          remote=await api.prompts.createPromptVersion({name,projectName:this.destination.project,templateStructure:"text",version:{
            id,template,type:"mustache",metadata:{dash_approved_prompt_id:m.approvedPromptId,dash_family_id:family,
              dash_revision:approved?.version ?? null,variant},tags:["DASH"],
          }},options);
        } catch(e) {
          if(statusCode(e)!==409)throw e;
          remote=await api.prompts.getPromptVersionById(id,{},options);
        }
      }
      if(!remote?.id || !remote.promptId || remote.template!==template ||
         remote.metadata?.dash_approved_prompt_id!==m.approvedPromptId || remote.metadata?.variant!==variant)
        throw problem("Opik did not confirm the approved candidate-visible prompt version.");
      return {id:remote.id,promptId:remote.promptId,name,commit:remote.commit ?? null,
        version:remote.versionNumber ?? null,approvedId:approvedId,revision:approved?.version ?? null,variant};
    });
  }
  async send(api:NativeOpik, saved:SavedRun, step:Checkpoint):Promise<SyncReceipt> {
    const m=saved.manifest, projectName=this.destination.project;
    // A decision score must have its matching model receipt. Reconcile against saved evidence without invoking a grader.
    const storedMetrics = saved.report?.metrics || [];
    const pins=m.graders || [];
    const auditedIds=new Set(pins.filter(g=>g.library || g.type==="decision" || g.type==="opik-metric").map(g=>g.id));
    const analysis=(auditedIds.size || m.scorecard) ? analyzeOutputs(saved) : null;
    const audited=analysis?.metrics.filter(metric=>auditedIds.has(metric.id)) ?? [];
    const metrics=[...storedMetrics.filter(metric=>!auditedIds.has(metric.id) && metric.method!=="decision-model"),...audited];
    const card=m.scorecard && analysis ? calculateScorecard(m.scorecard,analysis) : null;
    const cardName=card ? "DASH scorecard "+card.policy.id : "";
    const publishedPins=metrics.map(graderPin);
    const pinnedGraders=new Map(pins.map(g=>[g.id,g]));
    const recordFeedbackPin=this.db.prepare("INSERT OR IGNORE INTO opik_feedback_pins(destination,trace,digest,grader) VALUES(?,?,?,?)");
    const privacy=runtimePrivacy(saved);
    const source=m.datasetId ? this.bench.dataset(m.datasetId) : null;
    // Validate immutable timestamps before creating any remote resources.
    const timedResults=saved.results.map(result=>{
      const unconfirmed=result.dispatchState==="canceled" || result.dispatchState==="interrupted";
      return {result,unconfirmed,startTime:date(result.trace.started),
        endTime:unconfirmed && !result.trace.finished ? undefined : date(result.trace.finished)};
    });
    const rows:CaseRow[]=source?.rows ?? [{case_id:"prompt",prompt:m.prompt ?? ""}];
    const byId=new Set(rows.map(r=>r.case_id));
    if(!rows.length || byId.size!==rows.length || m.caseIds.some(id=>!byId.has(id)))
      throw problem("The saved case snapshot is incomplete.");
    const metadata=m.datasetMetadata || source?.metadata;
    const family=source ? metadata?.family || source.id : m.approvedPrompt?.familyId || m.approvedPromptId || digest(m.prompt);
    const industry=m.industry || metadata?.industry || "Unclassified";
    const normalized=(value:string)=>value.trim().toLowerCase();
    const identity=digest([source?"dataset":"quick",normalized(industry),m.pack?.id || "",normalized(family)]);
    const visuals=new Map((m.visualEvidence ?? []).map(item=>[item.caseId,visualReceipt(item)]));
    const snapshotParts:unknown[]=[m.datasetId || m.approvedPromptId || "quick",rows];
    if(visuals.size) snapshotParts.push(rows.flatMap(row=>{
      const visual=visuals.get(row.case_id);
      return visual ? [[row.case_id,visual.evidence_id]] : [];
    }));
    const snapshot=digest(snapshotParts);
    const provisionalId=this.stableId("dataset-family/"+identity), dsKey="dataset/"+provisionalId;
    const items=rows.map(row=>({source:"sdk" as const,data:caseData(row,visuals.get(row.case_id))}));
    const byCase=new Map(rows.map(r=>[r.case_id,r]));
    const binding=await step(dsKey+"/native-family",z.object({id:z.string(),projectId:z.string()}),()=>resolveDatasetFamily(api,{
      provisionalId,identity,snapshot,title:source?family:"Quick compare",pack:m.pack?.id || "",industry,
      project:projectName,workspace:this.destination.workspace,description:industry+" · "+(m.pack?.title || "Quick comparison prompts"),
      source:source ? metadata?.source ?? "" : "DASH Quick compare",datasetId:m.datasetId,parentId:metadata?.parentId ?? null,
    },problem));
    const currentDataset=await api.datasets.getDatasetById(binding.id,{},options);
    if(currentDataset.projectId!==binding.projectId)throw problem("The native dataset moved to a different project. No cases were changed.");
    const datasetId=binding.id,datasetName=currentDataset.name;
    const version=await step(dsKey+"/snapshot/"+snapshot,datasetVersion,()=>nativeVersion(api,datasetId,items,snapshot,{
      dash_dataset_id:m.datasetId || "", dash_dataset_version:m.datasetVersion || rows[0].dataset_version || "",
      dash_prompt_id:m.approvedPromptId || "",family:source?family:"Quick compare",industry,pack:m.pack?.id || "",
      split:m.split || rows[0].split || "quick",change_note:metadata?.changeNote || "",parent_snapshot:metadata?.parentId || "",
      category:metadata?.category || "",source:metadata?.source || "",dataset_tags:JSON.stringify(metadata?.tags || []),
    },options,problem));
    const promptVersion=await this.registerPrompt(api,m,step);
    const experiments:SyncReceipt["experiments"]=[];
    for(const candidate of m.candidates){
      const eid=this.stableId("experiment/"+m.id+"/"+candidate.id), prefix="experiment/"+eid;
      const name=privacy.label("DASH · "+m.title+" · "+candidate.model).slice(0,105)+" · "+m.id.slice(0,8)+"-"+eid.slice(-5);
      const experimentScores=metrics.flatMap(metric=>{
        const v=metric.values.find(v=>v.candidateId===candidate.id);
        return typeof v?.score==="number" && Number.isFinite(v.score)?[{name:privacy.label(nativeScoreName(metric,pinnedGraders.get(metric.id))),value:v.score}]:[];
      });
      const lane=card?.lanes.find(l=>l.candidateId===candidate.id);
      if(lane?.score!=null)experimentScores.push({name:cardName,value:lane.score});
      const casePoints=new Map(lane?.cases.map(c=>[c.caseId,c.score]));
      const safety=analysis?.observedOutcomes.find(o=>o.field==="falseAccept")?.values.find(v=>v.candidateId===candidate.id);
      if(lane && lane.score!==null && (!safety || safety.total===analysis?.caseCount))experimentScores.push({name:cardName+" mandatory checks passed",value:Number(!lane.failed.length)});
      await step(prefix+"/create",z.null(),async()=>{
        const e=await ensure(()=>api.experiments.getExperimentById(eid,{},options),
          ()=>api.experiments.createExperiment({id:eid,name,projectName,datasetName,datasetVersionId:version.id,status:"running",
            ...(promptVersion && {promptVersions:[{id:promptVersion.id}]}),
            metadata:privacy.metadata({dash_run_id:m.id,...(!m.fixture && candidate.kind!=="agent" && candidate.provider!=="d1-omni" && {candidate_sampling:savedSampling(m.parameters)}),candidate_id:candidate.id,...(candidate.kind==="agent" ? {agent_profile:candidate.model,agent_provider:candidate.provider,...(candidate.flow && {agent_flow_id:candidate.flow.id})} : {model:candidate.model}),revision:candidate.revision,industry:m.industry,
              fixture:m.fixture,dataset_id:m.datasetId,dataset_version:m.datasetVersion,dataset_family:metadata?.family,pinned_dataset_metadata:metadata,case_set_hash:m.caseSetHash,approved_prompt_id:m.approvedPromptId,policy_hash:m.policyHash,
              ...(card && {dash_scorecard:{...card.policy,rows:card.policy.rows.map(r=>({...r,key:r.key==="@scenario"?r.key:opaqueId(r.key)}))}}),token_budget:m.tokenBudget,run_status:saved.status,...(m.executionMode && {dash_execution_mode:m.executionMode}),...(publishedPins.length && {dash_grader_revisions:publishedPins})}),tags:["DASH",...(m.fixture?["fixture"]:[])]},options));
        if(e.name!==name || (e.datasetId && e.datasetId!==datasetId))throw problem("An experiment ID did not match this candidate and dataset.");
        return null;
      });
      const traces:NativeTrace[]=[],spans:NativeSpan[]=[],links:NativeItem[]=[],scores:NativeScore[]=[];
      for(const {result,unconfirmed,startTime,endTime} of timedResults.filter(r=>r.result.candidateId===candidate.id)){
        const data=byCase.get(result.caseId);
        if(!data)throw problem("A saved response has no matching source case.");
        const key=prefix+"/case/"+result.caseId, traceId=this.stableId(key+"/trace");
        const tel=result.telemetry || {};
        const {first_token_ms,provider_first_token_ms:_modelTiming,provider_ttft_scope:_scope,...otherUsage}=tel;
        const modelTtft=!m.fixture && !result.agent?modelPredictionTtft(candidate,tel):null;
        const firstVisible=!m.fixture?finite(first_token_ms):null;
        const actualUsage={...otherUsage,...(modelTtft!==null && {model_ttft_ms:modelTtft}),
          ...(firstVisible!==null && {dash_first_visible_output_ms:firstVisible})};
        const timedTurns=(result.agent?.turns ?? []).flatMap(turn=>{
          if (!turn.startedAt || !turn.finishedAt) return [];
          const start=new Date(turn.startedAt),end=new Date(turn.finishedAt);
          return Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && start<=end ? [{turn,start,end}] : [];
        });
        let messages, provenance;
        if(!m.fixture && Array.isArray(result.dispatchedMessages)) {
          messages=result.dispatchedMessages;
          provenance="Recorded adapter request";
        } else {
          const legacySystem=m.effectiveSystem ?? (m.pack ? m.pack.system+"\nOutput schema: "+JSON.stringify(m.pack.outputSchema)+
            "\nReturn only the raw JSON object. Start with { and end with }. Omit Markdown code fences, labels, comments and surrounding prose." : null);
          messages=caseMessages({...m,effectiveSystem:legacySystem},data);
          if(!m.fixture && result.guardrail?.inputOptimization?.status==="compacted")
            messages=prepareInput(messages,true).messages;
          provenance=m.fixture ? "Fixture replay; reconstructed case only, no inference request" : result.error ?
            "Reconstructed legacy input; dispatch may have failed" : "Reconstructed from the saved run, case and input optimization";
        }
        const visual=visuals.get(result.caseId);
        const input=visual ? {messages,visual_evidence:visual} : {messages};
        if(visual) provenance+=". Visual evidence retained in DASH on the source device.";
        const output={response:result.output ?? null,...(unconfirmed && {partial:true}),...(result.error && {error:privacy.label(candidate.provider==="fixture" ? result.error : publicProviderError(result.error))})};
        const caseEvidence=metrics.flatMap(metric=>{
          const grade=metric.caseScores.find(row=>row.caseId===result.caseId)?.values.find(value=>value.candidateId===candidate.id);
          return grade ? [{metric,grade}] : [];
        });
        const decisionGraders=caseEvidence.flatMap(({metric,grade})=>grade.decision
          ? [{grader_id:metric.lineage?opaqueId(metric.id):metric.id,grader_version:metric.version,...grade.decision}] : []);
        const caseGrades=caseEvidence.map(({metric,grade})=>({...graderPin(metric),score:grade.score,pass:grade.pass,
          status:grade.score===null ? (grade.decision?.status==="review"?"abstained":"unscored") : grade.pass?"passed":"failed",
          ...(grade.completeness && {requested_item_coverage:{preset_id:grade.completeness.presetId,usage:grade.completeness.usage,
            items:grade.completeness.items.map((item,i)=>({item:i+1,value:item.value,pass:item.pass,
              ...(item.decision && {actual_model:item.decision.actualModel,probability_yes:item.decision.probabilityYes,
                fail_at:item.decision.failAt,pass_at:item.decision.passAt,usage:item.decision.usage})}))}}),
          ...(grade.opikMetric && {native_metric:grade.opikMetric})}));
        const trace:NativeTrace={id:traceId,projectName,name:result.caseId,startTime,endTime,input,output,source:"experiment",
          metadata:privacy.metadata({dash_trace_id:result.trace?.id,...(!m.fixture && candidate.kind!=="agent" && candidate.provider!=="d1-omni" && result.dispatchedMessages && {candidate_sampling:savedSampling(m.parameters)}),
            ...(result.agent && {agent_provider:result.agent.provider,agent_trace_coverage:result.agent.traceCoverage,agent_run_status:result.agent.status,
              ...(result.agent.servedRevision && {agent_served_revision:result.agent.servedRevision}),
              ...(result.agent.runtime && {agent_runtime_provider:result.agent.runtime.provider,agent_runtime_model:result.agent.runtime.model}),
              ...(result.agent.remoteRunId && {agent_run_fingerprint:digest([candidate.id,result.agent.remoteRunId])}),
              ...(result.agent.retries && {agent_retries:result.agent.retries.map(({attempt,phase,at,success})=>({attempt,phase,at,success}))}),
              agent_tool_events:result.agent.actions.map(({seq,tool,phase,at,durationMs})=>({seq,tool,phase,at,duration_ms:durationMs}))}),
            dash_steps:result.trace?.steps,case_id:result.caseId,candidate_id:candidate.id,
            actual_usage:actualUsage,guardrail:result.guardrail,finish_reason:result.finishReason,fixture:m.fixture,
            ...(result.structuredOutputCheck && {dash_json_contract_valid:result.structuredOutputCheck.valid}),
            input_provenance:provenance,dispatch_state:result.dispatchState,
            ...(caseGrades.length && {dash_grades:caseGrades}),...(!result.error && typeof result.score?.falseAccept==="boolean" && {dash_false_accept:result.score.falseAccept}),
            ...(decisionGraders.length && {dash_decision_graders:decisionGraders})})};
        // The installed Opik SDK accepts trace and span TTFT in milliseconds.
        if(modelTtft!==null)trace.ttft=modelTtft;
        traces.push(trace);
        if(!m.fixture && (result.agent || !result.error || Array.isArray(result.dispatchedMessages) || result.telemetry?.input_tokens!=null)){
          const usage:Record<string,number>={};
          if(typeof tel.input_tokens==="number" && Number.isFinite(tel.input_tokens))usage.prompt_tokens=tel.input_tokens;
          if(typeof tel.output_tokens==="number" && Number.isFinite(tel.output_tokens))usage.completion_tokens=tel.output_tokens;
          const reads=cachedInputTokenCount(tel.input_tokens,tel.cached_input_tokens);
          if(reads!==null)usage.cache_read_input_tokens=reads;
          if(usage.prompt_tokens!=null && usage.completion_tokens!=null)usage.total_tokens=usage.prompt_tokens+usage.completion_tokens;
          spans.push({id:this.stableId(key+"/span"),traceId,projectName,name:privacy.label(candidate.model),...(candidate.kind==="agent" ? {type:"general" as const} : {type:"llm" as const,model:privacy.label(candidate.model)}),
            provider:candidate.provider,startTime,endTime,input,output,source:"experiment",...(modelTtft!==null && {ttft:modelTtft}),...(!timedTurns.length && Object.keys(usage).length && {usage}),
            ...(!timedTurns.length && "cost_usd" in tel && typeof tel.cost_usd==="number" && Number.isFinite(tel.cost_usd) && {totalEstimatedCost:tel.cost_usd})});
        }
        if(result.agent) {
          // The same observed call can appear in a model output, a tool span and the next model input.
          // Scope its public identifier to this case so owner session handles stay local.
          const toolFacts=result.opikAgentTools;
          // The trace retains aggregate usage. Count measured turns only once in billable LLM spans.
          for (const {turn,start,end} of timedTurns) {
            const u=turn.usage,turnFacts=toolFacts?.turns.get(turn.turn);
            const usage:Record<string,number>={};
            if (u?.inputTokens!=null) usage.prompt_tokens=u.inputTokens;
            if (u?.outputTokens!=null) usage.completion_tokens=u.outputTokens;
            if (u?.cacheReadTokens!=null) usage.cache_read_input_tokens=u.cacheReadTokens;
            if (u?.cacheWriteTokens!=null) usage.cache_creation_input_tokens=u.cacheWriteTokens;
            if (u?.inputTokens!=null && u.outputTokens!=null) usage.total_tokens=u.inputTokens+u.outputTokens;
            spans.push({id:this.stableId(key+"/agent-turn/"+turn.turn),parentSpanId:this.stableId(key+"/span"),traceId,projectName,
              name:"Model turn "+turn.turn,type:"llm",startTime:start,endTime:end,source:"experiment",
              ...(turn.runtime && {model:privacy.label(turn.runtime.model),provider:privacy.label(turn.runtime.provider)}),
              ...(turnFacts?.received && {input:{received_tool_results:turnFacts.received.map(r=>({...r,tool:privacy.label(r.tool)}))}}),
              ...(turnFacts?.requested && {output:{requested_tools:turnFacts.requested.map(r=>({...r,tool:privacy.label(r.tool)})),
                ...(turn.stopReason && {stop_reason:turn.stopReason})}}),
              ...(Object.keys(usage).length && {usage}),metadata:{turn:turn.turn,
                ...(turn.stopReason && {stop_reason:turn.stopReason}),...(turn.thinking?.observed && {thinking_observed:true}),
                ...(turn.thinking?.tokens!=null && {reasoning_tokens:turn.thinking.tokens})}});
          }
          for(const event of result.agent.actions){
            // A completion timestamp plus an observed duration defines a tool span.
            // Started, truncated and untimed events remain visible on the trace.
            if(event.phase==="started" || event.durationMs==null || !event.at)continue;
            const end=new Date(event.at);
            const start=new Date(end.getTime()-event.durationMs);
            if(!Number.isFinite(end.getTime()) || !Number.isFinite(start.getTime()))continue;
            const {call_ref,...lookup}=toolFacts?.actions.get(event.seq) ?? {};
            spans.push({id:this.stableId(key+"/agent-tool/"+event.seq),parentSpanId:this.stableId(key+"/span"),traceId,projectName,
              name:privacy.label(event.tool),type:"tool",provider:result.agent.provider,startTime:start,
              endTime:end,source:"experiment",
              ...(call_ref && {input:{call_ref}}),
              output:{outcome:event.phase,...lookup},
              metadata:{event_sequence:event.seq,outcome:event.phase,...(event.turn!=null && {turn:event.turn})}});
          }
        }
        links.push({id:this.stableId(key+"/item"),experimentId:eid,datasetItemId:version.caseIds[result.caseId],traceId,projectName});
        const points=casePoints.get(result.caseId);
        if(points!=null)scores.push({id:traceId,projectName,name:cardName,value:points,source:"sdk",categoryName:"scorecard"});
        for(const {metric,grade:evidence} of caseEvidence){
          if(typeof evidence.score!=="number" || !Number.isFinite(evidence.score))continue;
          const pin=pinnedGraders.get(metric.id);
          const name=privacy.label(nativeScoreName(metric,pin));
          if(pin && !metric.informational)recordFeedbackPin.run(this.destination.key,traceId,feedbackNameDigest(name),pin.id);
          scores.push({id:traceId,projectName,name,value:evidence.score,
            source:"sdk",reason:metric.builtIn ? privacy.label(evidence.reason) : (evidence.pass?"Passed pinned threshold.":"Below pinned threshold."),
            categoryName:metric.informational ? "diagnostic" : metric.method});
        }
      }
      const write=async <T,>(kind:string,items:T[],fn:(chunk:T[])=>Promise<unknown>)=>{
        for(const [i,chunk] of batches(items).entries()) await step(prefix+"/"+kind+"/"+i,z.null(),async()=>{await fn(chunk);return null;});
      };
      await write("traces",traces,chunk=>api.traces.createTraces({traces:chunk},options));
      await write("spans",spans,chunk=>api.spans.createSpans({spans:chunk},options));
      await write("links",links,async chunk=>{
        try { await api.experiments.createExperimentItems({experimentItems:chunk},options); }
        catch(e) {
          if(statusCode(e)!==409)throw e;
          // An acknowledged duplicate is safe only when the server confirms all three linked IDs.
          const remote=new Map<string,Pick<NativeItem,"experimentId"|"datasetItemId"|"traceId">>();
          for(let page=1;page<=Math.ceil(items.length/100);page++){
            const data=await api.datasets.findDatasetItemsWithExperimentItems(datasetId,{page,size:100,
              experimentIds:JSON.stringify([eid])},options);
            for(const row of data.content || [])for(const item of row.experimentItems || [])if(item.id && item.experimentId && item.datasetItemId && item.traceId)remote.set(item.id,{experimentId:item.experimentId,datasetItemId:item.datasetItemId,traceId:item.traceId});
          }
          const unresolved=chunk.filter(item=>{
            const found=item.id?remote.get(item.id):undefined;
            return !found || found.experimentId!==eid || found.datasetItemId!==item.datasetItemId || found.traceId!==item.traceId;
          });
          if(unresolved.length)throw problem("Opik has not confirmed all matching experiment items. Retry after indexing.",true);
        }
      });
      await write("scores",scores,chunk=>api.traces.scoreBatchOfTraces({scores:chunk},options));
      const status=saved.status==="completed"?"completed":saved.status==="failed"?"failed":"cancelled";
      await step(prefix+"/finish",z.null(),async()=>{await api.experiments.updateExperiment(eid,{body:{status,experimentScores}},options);return null;});
      experiments.push({id:eid,name,candidate:candidate.model,traces:traces.length,scores:scores.length});
    }
    return {runId:m.id,projectId:binding.projectId,datasetId,datasetName,versionId:version.id,version:version.name,caseCount:rows.length,experiments,promptVersion,syncedAt:new Date().toISOString()};
  }
}

