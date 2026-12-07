/// <reference lib="esnext.iterator" />
import type {CandidateUsage, CandidateUsageSample, UiRunProgress} from "../contracts/index.cjs";
import type {CaseExecutionPlan} from "../contracts/workbench-types.cjs";
import {analyzePagedLaunch,completeScan,completeScanCooperatively,hasRowAnswer,pagedLaunchKey,type PagedLaunchFacts,type PendingPagedLaunch} from "./paged-launch.cjs";
import {datasetDigests} from "./content-hash.cjs";
import {openPagedCases,setupPagedDatasets} from "./paged-datasets.cjs";
type PagedCases=NonNullable<ReturnType<typeof openPagedCases>>;
type RunCaseRows=CaseRow[]|PagedCases;
import {caseConcurrencySettings,maxCaseConcurrency} from "./case-concurrency.cjs";
import {appMonitor} from "./application-monitor.cjs";
import {RunAdapterTiming} from "./run-adapter-timing.cjs";
import {knowledgeRequest,type ReviewedKnowledge} from "./expert-knowledge-contract.cjs";
import {gdpvalBootstrapDirectory,gdpvalTaskPins,loadGdpvalTask} from "./gdpval-source.cjs";
import {loadGdpvalExample,prepareGdpvalVariation,verifiedVariationSet,savedGdpvalTask,gdpvalPlannerCases,setupGdpvalSources,verifyGdpvalSnapshot,quickGdpvalRow} from "./gdpval-example.cjs";
import {isGdpvalJudge,readGdpvalRubric} from "./gdpval-grading.cjs";
import {join,dirname} from "node:path";
import {searchGdpvalKnowledge} from "./gdpval-knowledge-search.cjs";
import {agentProviders} from "./agent-providers.cjs";
import {exampleBindings,setupExampleBindings,verifyExampleBindings} from "./automotive-example.cjs";
import {automotivePanelTask,panelTaskIssue,d1Panel,d1ChatLoadIssue} from "./automotive-visual-contract.cjs";
import {alpamayoChatIssue} from "./alpamayo-contract.cjs";
import {VisualEvidenceStore} from "./visual-evidence.cjs";
import {pinVisualCases,visualCaseLinks,type PinnedVisualCase} from "./visual-cases.cjs";
import {samplingSchema, savedSampling, checkSampling} from "./candidate-sampling.cjs";
import {packStarterCatalog} from "./domain-starters.cjs";
import {opikAgentTools} from "./opik-agent-tools.cjs";
import {exportDiagnostics,publicProviderError} from "./export-diagnostics.cjs";
import {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {randomUUID} from "node:crypto";
import * as os from "node:os";
import {loadPacks,parseDataset,grade,hash} from "./packs.cjs";
import {Catalog} from "./catalog.cjs";
import * as providers from "./providers.cjs";
import {OutcomeWorkflow,contractHash} from "./outcome-workflow.cjs";
import {decodeRequest,type DesignContext,type PlanningPurpose,type PromptDraft,type MetricSuggestion} from "./outcome-contracts.cjs";
import {checkStructuredOutput} from "./quick-structure.cjs";
import {hasPanelReference,isPanelGrader,panelReferenceHelp,panelZones,panelDefects} from "./automotive-panel.cjs";
import {inspectionRangeReference,hasInspectionSource,isInspectionCheck,inspectionSourceConflict,inspectionSchemaIssue,suggestedInspectionGrader,inspectionReference,inspectionRuleId,inspectionRangeId,inspectionRangeKey,inspectionRuleKey,inspectionCaseReference,hasInspectionReferenceFor,inspectionEvidenceHelp} from "./inspection-decision.cjs";
import type {ApprovedPrompt} from "./outcome-contracts.cjs";
import {starterInspectionV1} from "./domain-starters.cjs";
import {completenessChecklist,completenessPreset,isCompleteness,checklistHelp} from "./semantic-completeness.cjs";
import {referencePack,caseMessages as candidateMessages,graderEvidence,exactReference,caseJudgeSpec,gdpvalJudgeSpec} from "./evaluation-cases.cjs";
import {canChallengeVerdict,SavedScoreReviews,reviewRequest,reviewResults} from "./saved-score-review.cjs";
import {checkRunJudges,judgeSetupSignature,judgeRouteKey,judgeReadinessReasons,type CheckedJudges,type JudgeWarning} from "./judge-readiness.cjs";
import {quickVerdictIssue,scoringOptions} from "./score-readiness.cjs";
import {advanceLaunchedDraft,savedDraftLineup} from "./workbench-drafts.cjs";
import {transaction} from "./domain-profiles.cjs";
import {RunSeries} from "./run-series.cjs";
import {ExpertLog,flaggedCases,consultExpert} from "./expert-log.cjs";
import {advanceBatchSummary,batchConflictingGraders,isLargeRun,readBatchCases,setupBatchSummaries} from "./large-run-summary.cjs";
import {RunReports} from "./run-report.cjs";
import {isDefaultChatJudge,agentJudgeConflict,excludeAgentJudgeConflicts,judgeMatchesAgentRuntime,reportedAgentRuntimes,independentJudgeIssue,judgeConflictMap,judgeRegistrationIssue,type JudgeComparison} from "./judge-independence.cjs";
import {isInformationalRule} from "./grader-catalog.cjs";
import {getOpikTemplate,opikLibraryTemplates,hasEvidence} from "./opik-library.cjs";
import type {GraderSpec} from "./graders.cjs";
import {Graders,generalDefaultKey,sdkEnabled} from "./graders.cjs";
import {PlatformTraces} from "./platform-traces.cjs";
import {ProviderReasoningStore} from "./provider-reasoning.cjs";
import {agentCaseInput,executeAgentCase} from "./agent-case.cjs";
import {AgentEndpoints} from "./agent-endpoints.cjs";
import {Endpoints} from "./endpoints.cjs";
import {PlannerSettings} from "./planner-settings.cjs";
import {startPower} from "./power.cjs";
import {assessCase,confirmedInputFitsBudget,lengthFailure,reasoningPolicy,autoOutputTarget,GuardrailError,type GuardrailDecision} from "./guardrail.cjs";
import {calibrationTarget} from "./grader-types.cjs";
import {pinScorecard} from "./scorecard.cjs";
import {isAgentLaneId,candidateScope as scopeSchema,runLineup,sameLineup,scopeForKinds,type CandidateScope} from "./candidate-scope.cjs";
import {largeRunCaseThreshold} from "./run-window-limits.cjs";
import {decodeManifest,decodeResult,savedRunSummary,decodeDatasetSummary} from "./run-decode.cjs";
import {errorMessage,hasRecordedFinalAnswer,isCaseRow,isRecord,jsonText,stringValue,statusValue,structuredAnswerPolicy} from "./run-types.cjs";
import type {CaseRow,DatasetCase,DatasetSnapshot,PackBundle,ScoredPack,RunPartial,RunCandidatePartial,RunLaneCursor,RunLaneProgress,RunData,RunDetail,RunManifest,CurrentManifest,StartRun,RunResult,RunStatus,ScenarioPack} from "./run-types.cjs";
import {visualCandidateIssue,scenarioCacheSupport,cachedInputTokenCount,ConfirmedInputMismatch, ProviderFailure, ProviderPreflightError, ProviderRejectedError} from "./runtime-types.cjs";
import type {Candidate,RuntimeAdapters,RuntimeInventory,FixtureCandidate,ModelLoadReceipt} from "./runtime-types.cjs";
import {caseAnswerKeySchema,type CaseAnswerKey,decodeFieldAnswer,quickGradingReference,hasExpectedAnswerFor,graderRequiredEvidence,parseFieldRule,requireAssessmentEvidence} from "./grader-types.cjs";
import {AssessmentStorageError} from "./grading-errors.cjs";
const datasetCaseTest = z.strictObject({
  calibrationTarget,
  grader:z.string().min(1).max(200),datasetId:z.string().min(1).max(200),
  caseId:z.string().min(1).max(200),output:z.string().min(1).max(100000),
});
class RunCheckpointError extends Error {}

function mergeCandidateUsage(previous:CandidateUsageSample|undefined, observation:CandidateUsage) {
  const keys=["inputTokens","outputTokens","approximateOutputTokens","firstTokenMs"] as const;
  const sample={...previous,revision:(previous?.revision ?? 0)+1};
  let changed=false;
  for (const key of keys) {
    const value=observation[key];
    if (typeof value!=="number" || !Number.isSafeInteger(value) || value<0 || value===previous?.[key]) continue;
    sample[key]=value;
    changed=true;
  }
  if (observation.approximateOutputTokens===null && previous?.approximateOutputTokens!=null) {
    delete sample.approximateOutputTokens;
    changed=true;
  }
  const reads=observation.cachedInputTokens!==undefined
    ? cachedInputTokenCount(sample.inputTokens,observation.cachedInputTokens)
    : sample.inputTokens===previous?.inputTokens ? previous?.cachedInputTokens : null;
  if ((reads ?? null)!==(previous?.cachedInputTokens ?? null)) {
    if (reads!=null) sample.cachedInputTokens=reads;
    else delete sample.cachedInputTokens;
    changed=true;
  }
  return changed ? sample : previous;
}

function caseKey(candidateId:string,caseId:string):string {
  return JSON.stringify([candidateId,caseId]);
}

function planCases(db:DatabaseSync,candidates:readonly Candidate[],caseCount:number):CaseExecutionPlan {
  const settings=caseConcurrencySettings(db);
  // Agent inference lives at the deployment. DASH owns lightweight HTTP observations.
  const deployedAgents=settings.mode==="auto" && candidates.every(candidate=>candidate.kind==="agent");
  const workspaceLimit=deployedAgents?maxCaseConcurrency:settings.limit;
  const targets:CaseExecutionPlan["targets"]=candidates.map(candidate=>{
    const reported=candidate.kind==="model" && candidate.provider==="lmstudio" ? candidate.parallelCapacity : undefined;
    // Unknown endpoints keep one request in flight until the operator chooses a manual ceiling.
    const capacity=reported ?? (settings.mode==="manual" ? settings.limit : 1);
    const source=reported!==undefined ? "lmstudio-instance" : settings.mode==="manual" ? "manual-setting" : "automatic-fallback";
    return {candidateId:candidate.id,limit:Math.min(workspaceLimit,capacity,caseCount),capacity:{source,limit:capacity}};
  });
  return {mode:settings.mode,workspaceLimit,...(deployedAgents && {basis:"agent-requests" as const}),
    limit:Math.min(workspaceLimit,targets.reduce((total,target)=>total+target.limit,0)),targets};
}

interface Job {agentDataset:boolean;caseQueueReady?:boolean;id:string;mode:StartRun["mode"];revision:number;controller:AbortController;partial:RunPartial|null;lanes:Map<string,RunCandidatePartial>;done?:Promise<void>}
export const replayCandidate:FixtureCandidate = {
  id: "fixture/replay-v1",
  kind: "fixture",
  provider: "fixture",
  model: "Fixture replay",
  revision: "v1",
};
const now = () => new Date().toISOString();
// Digest of the original scorer source used in v2 manifests. Change this identity when scoring semantics change.
const scorerDigest = "8bfcc9968f5dfaf870ae94055d6a54da47b028bfa9cec947ce354efa8fc1197e";
const systemPrompt = (pack:ScoredPack) =>
  pack.system +
  "\nOutput schema: " +
  JSON.stringify(pack.outputSchema) +
  "\nReturn only the raw JSON object. Start with { and end with }. Omit Markdown code fences, labels, comments and surrounding prose.";

function countExpectedAnswers(rows:Iterable<CaseRow>,field?:string):number {
  let count=0;
  for(const row of rows)if(hasRowAnswer(row,field))count++;
  return count;
}
function evidenceCoverage(matches:(row:CaseRow)=>boolean) {
  return {count:0,missing:[] as string[],observe(row:CaseRow){
    if(matches(row))this.count++;
    else if(this.missing.length<3)this.missing.push(row.case_id);
  }};
}
interface AgentCaseSize {caseId:string;bytes:number}
type LaunchPreview=CurrentManifest & {agentInputs:AgentCaseSize[]};
function agentCaseSizes(manifest:CurrentManifest,rows:Iterable<CaseRow>):AgentCaseSize[]{
  if(!manifest.candidates.some(c=>c.kind==="agent"))return [];
  let largest:AgentCaseSize|undefined;
  for(const row of rows){
    const bytes=Buffer.byteLength(agentCaseInput(candidateMessages(manifest,row)));
    if(!largest || bytes>largest.bytes)largest={caseId:row.case_id,bytes};
  }
  return largest?[largest]:[];
}
// A damaged older manifest is classified by the existing history decoder.
const pagedManifestFilter="CASE WHEN json_valid(manifest) THEN json_extract(manifest,'$.mode')='dataset' AND json_array_length(manifest,'$.caseIds')>? END";

export class Bench {
  readonly db:DatabaseSync;
  readonly reports:RunReports;
  readonly visualEvidence:VisualEvidenceStore;
  readonly expertLog:ExpertLog;
  postRun?:{admit(id:string):void;wake():void};
  readonly platformTraces:PlatformTraces;
  readonly providerReasoning:ProviderReasoningStore;
  readonly series:RunSeries;
  readonly packs:PackBundle[];
  readonly graders:Graders;
  readonly endpoints:Endpoints;
  readonly agentEndpoints:AgentEndpoints;
  readonly scoreReviews:SavedScoreReviews;
  readonly catalog:Catalog;
  readonly plannerSettings:PlannerSettings;
  readonly workflow:OutcomeWorkflow;
  designing=false;
  private knowledgeExtraction:{key:string;done:Promise<ReviewedKnowledge[]>}|null=null;
  private modelLoad:{key:string;task:Promise<ModelLoadReceipt>}|null=null;
  private runtimeUsers=0;
  // SQLite can remain readable after a terminal write fails. Startup reconciles the durable row.
  private readonly unrecordedTerminals=new Set<string>();
  private latestRefresh?:Promise<RuntimeInventory[]>;
  get modelLoading():boolean {return this.modelLoad!==null;}
  servers:RuntimeInventory[]=[];
  private readonly jobs=new Map<string,Job>();
  private queueWorkspace?:import("./effect-case-queue.mjs",{with:{"resolution-mode":"import"}}).CaseQueueWorkspace;
  // The first active run remains available to legacy single-run consumers.
  get active():Job|null {return this.jobs.values().next().value ?? null;}
  activeRun(id:string):Job|undefined {return this.jobs.get(id);}
  private get agentBatchesOnly():boolean {return [...this.jobs.values()].every(job=>job.agentDataset);}
  constructor(private readonly file:string, readonly adapters:RuntimeAdapters=providers, readonly powerSampler:typeof startPower=startPower) {
    this.db = new DatabaseSync(file);
    try {
      this.db.exec(
        "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, created TEXT, status TEXT, manifest TEXT); CREATE TABLE IF NOT EXISTS results(run TEXT,candidate TEXT,case_id TEXT,record TEXT,PRIMARY KEY(run,candidate,case_id)); CREATE TABLE IF NOT EXISTS datasets(id TEXT PRIMARY KEY,pack TEXT,name TEXT,rows TEXT);",
      );
      this.db.exec(`BEGIN IMMEDIATE;
        UPDATE results SET record=json_set(record,'$.dispatchState','interrupted',
            '$.error',CASE WHEN json_type(record,'$.agent')='object' THEN 'Agent dispatch was recorded without a final answer. Check the saved host run before starting another attempt.'
            ELSE 'Dispatch was checkpointed without a final response. The final candidate response is unknown.' END)
          WHERE run IN (SELECT id FROM runs WHERE status IN ('running','queued','failed'))
            AND CASE WHEN json_valid(record) THEN json_extract(record,'$.dispatchState')='pending' END;
        UPDATE runs SET status='interrupted' WHERE status IN ('running','queued');
        COMMIT;`);
      this.db.exec("CREATE TABLE IF NOT EXISTS quick_expected_answers(run TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE, answer TEXT NOT NULL)");
      // A separate row format keeps historical free-form answers literal, even when they look like a structured key.
      this.db.exec("CREATE TABLE IF NOT EXISTS quick_case_answer_keys(run TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE, facts TEXT, inspection TEXT, CHECK(facts IS NOT NULL OR inspection IS NOT NULL))");
      this.platformTraces=new PlatformTraces(this.db);
      this.providerReasoning=new ProviderReasoningStore(this.db);
      this.visualEvidence=new VisualEvidenceStore(this.db);
      setupExampleBindings(this.db);
      setupPagedDatasets(this.db);
      setupGdpvalSources(this.db);
      this.reports = new RunReports(this.db);
      this.expertLog = new ExpertLog(this.db);
      setupBatchSummaries(this.db);
      this.expertLog.recoverBatch=id=>{
        const record=this.largeRunRecord(id);
        return record?(advanceBatchSummary(this.db,this.expertLog,record.manifest,record.status)?"done":"more"):undefined;
      };
      this.scoreReviews=new SavedScoreReviews(this.db);
      this.packs = loadPacks();
      for (const { pack, rows } of this.packs) if(pack.kind !== "reference")
        this.saveDataset(pack.id, pack.dataset, rows);
      this.packs.push({pack:referencePack, rows:[], replay:{}});
      this.graders = new Graders(this.db,this.platformTraces);
      this.db.exec("CREATE TABLE IF NOT EXISTS general_grader_defaults(metric TEXT PRIMARY KEY, grader_id TEXT NOT NULL REFERENCES graders(id))");
      this.endpoints = new Endpoints(this.db);
      this.agentEndpoints = new AgentEndpoints(this.db,adapters.agentProviderAdapters);
      this.catalog = new Catalog(this.db, this.packs);
      this.plannerSettings = new PlannerSettings(this.db,this.endpoints);
      this.workflow = new OutcomeWorkflow(this.db, adapters, {platformTraces:this.platformTraces,powerSampler:this.powerSampler,openaiFallback:()=>this.plannerSettings.fallback(),scopeReviewer:()=>this.plannerSettings.scopeReviewer()},undefined,
        file===":memory:" ? undefined : options=>searchGdpvalKnowledge(options,join(dirname(file),"gdpval-source"),{bootstrapDirectory:gdpvalBootstrapDirectory}));
      this.designing = false;
      this.servers = [];
      this.series=new RunSeries(this.db,id=>this.detail(id));
      // A receipt capture may have been interrupted after the terminal run was safely recorded.
      try {this.series.recoverRepeats(undefined,1);} catch {console.error("Some repeat-series receipts remain pending. Open Run series to retry.");}
    } catch(error) {
      this.db.close();
      throw error;
    }
  }
  saveDataset(pack:string, name:string, rows:DatasetCase[]) {
    const id = pack + "-" + hash(rows);
    this.db
      .prepare("INSERT OR IGNORE INTO datasets VALUES(?,?,?,?)")
      .run(id, pack, name, JSON.stringify(rows));
    return id;
  }
  pack(id:string) {
    const p = this.packs.find((x) => x.pack.id === id);
    if (!p) throw Error("Unknown scenario");
    return p;
  }
  previewImport(packId:string, text:string) {
    return parseDataset(text, this.pack(packId).pack);
  }
  import(packId:string, name:string, text:string, meta?:unknown) {
    return this.importRows(packId, name, this.previewImport(packId, text), meta);
  }
  importRows(packId:string, name:string, rows:DatasetCase[], meta?:unknown, registerSource?:(datasetId:string)=>void) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const id = this.saveDataset(packId, name, rows);
      this.catalog.register(id, packId, rows[0], meta ?? {
        family: name, category: "Uncategorized", source: name
      }, meta ? "import" : "legacy");
      registerSource?.(id);
      this.db.exec("COMMIT");
      return id;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  datasetPage(id:string,offset=0,limit=50) {
    if(!Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(limit) || limit<1 || limit>200)throw Error("Choose a valid case page of 1 to 200 rows.");
    const paged=openPagedCases(this.db,id);
    if(paged)return {id,pack:paged.pack,name:paged.name,metadata:paged.metadata,rows:paged.page(offset,limit),count:paged.length,offset};
    const snapshot=this.dataset(id);
    return {...snapshot,rows:snapshot.rows.slice(offset,offset+limit),count:snapshot.rows.length,offset};
  }
  datasetCase(id:string,caseId:string) {
    const paged=openPagedCases(this.db,id);
    if(paged)return paged.get(caseId) ?? null;
    const row=this.db.prepare("SELECT src.value FROM datasets d,json_each(d.rows) AS src WHERE d.id=? AND json_extract(src.value,'$.case_id')=? LIMIT 1").get(id,caseId);
    if(!row)return null;
    const item=jsonText(row.value);if(!isCaseRow(item))throw Error("Invalid saved dataset case.");
    return item;
  }
  dataset(id:string):DatasetSnapshot {
    const paged=openPagedCases(this.db,id);
    if(paged)return {id,pack:paged.pack,name:paged.name,metadata:paged.metadata,rows:Array.from(paged)};

    const d = this.db.prepare("SELECT * FROM datasets WHERE id=?").get(id);
    if (!d) throw Error("Unknown dataset snapshot");
    const rows=jsonText(d.rows), meta=this.catalog.get(id);
    if(!Array.isArray(rows)||!rows.length||!rows.every(isCaseRow)||!meta)throw Error("Invalid saved dataset snapshot.");
    return {id:stringValue(d.id),pack:stringValue(d.pack),name:stringValue(d.name),metadata:meta,rows};
  }
  designPrompt(raw:unknown,onStage?:DesignContext["onStage"],purpose?:"draft"|"generate"):Promise<PromptDraft>;
  designPrompt(raw:unknown,onStage:DesignContext["onStage"],purpose:"suggest"):Promise<MetricSuggestion>;
  designPrompt(raw:unknown,onStage:DesignContext["onStage"],purpose:PlanningPurpose):Promise<PromptDraft|MetricSuggestion>;
  async designPrompt(raw:unknown, onStage?:DesignContext["onStage"], purpose:PlanningPurpose = "draft") {
    const request=decodeRequest(raw);
    return this.withPromptPlanning(async()=>{
      let context:DesignContext = {};
      if (request?.mode === "dataset") {
        const datasetId=stringValue(request.datasetId,"dataset ID");
        const snapshot=openPagedCases(this.db,datasetId) ?? this.dataset(datasetId);
        const rows="rows" in snapshot?snapshot.rows:snapshot;
        const first=Array.isArray(rows)?rows[0]:rows.first;
        const { id, title, description, system, outputSchema, metrics, scorer } = this.pack(snapshot.pack).pack;
        const publishedTaskContext=("rows" in snapshot?gdpvalPlannerCases(this.db,snapshot):[]).map(({taskId,occupation,sector,originalRequest,scope})=>({taskId,occupation,sector,originalRequest,scope}));
        context = {
          ...(publishedTaskContext.length && {publishedTaskContext}),
          datasetId: snapshot.id, industry: snapshot.metadata.industry,
          version:first.dataset_version,split:first.split,
          pack: { id, title, description, system, outputSchema, metrics, scorer },
          coverage:{
            cases:rows.length,
            referenceCases:countExpectedAnswers(rows),
            rubricCases:Iterator.from(rows).reduce((n,row)=>n+Number(!!row.rubric?.trim()),0),
          },
        };
      }
      if (request?.sourceRunId)
        context.priorRun = this.refinementEvidence(request.sourceRunId, request.parentId);
      return this.workflow.design(request, { ...context, onStage }, purpose);
    });
  }
  generateQuickPrompt(raw:unknown,onStage?:DesignContext["onStage"]) {
    const request=decodeRequest(raw,"simulate");
    const {visualEvidenceId,...prompt}=isRecord(raw)?raw:{};
    if(visualEvidenceId!==undefined)this.visualEvidence.describe(visualEvidenceId);
    return this.withPromptPlanning(()=>this.workflow.prepareQuickPrompt(prompt,{onStage,
      ...(visualEvidenceId!==undefined && {hasVerifiedVisualEvidence:true}),
      ...(request.sourceRunId && {priorRun:this.refinementEvidence(request.sourceRunId,request.parentId)})}));
  }
  prepareGdpvalVariation(raw:unknown,cache:string,read:typeof loadGdpvalTask=loadGdpvalTask){
    return this.withPromptPlanning(()=>prepareGdpvalVariation(this,raw,cache,read,this.exitSignal.signal));
  }
  async extractExpertKnowledge(raw:unknown,cache:string,read:typeof loadGdpvalTask=loadGdpvalTask) {
    const parsed=knowledgeRequest.safeParse(raw);
    if(!parsed.success)throw Error("Choose a GDPval task and a loaded local chat model to extract guidance.");
    const {collectionId,taskId,modelId}=parsed.data;
    if(!gdpvalTaskPins.some(pin=>pin.collectionId===collectionId && pin.taskId===taskId))
      throw Error("Select a published GDPval task from this occupation.");
    if(this.exitSignal.signal.aborted)throw Error("DASH is closing. Reopen it to extract expert guidance.");
    const key=hash([collectionId,taskId,modelId]);
    if(this.knowledgeExtraction){
      if(this.knowledgeExtraction.key===key)return this.knowledgeExtraction.done;
      throw Error("Wait for the current knowledge extraction before selecting another task.");
    }
    const work=this.withPromptPlanning(async()=>{
      const inventory=await this.refresh();
      const model=inventory.filter(server=>server.online).flatMap(server=>server.models).find(candidate=>candidate.id===modelId);
      if(!model || !model.loaded || model.loadIssue || (model.provider!=="lmstudio" && model.provider!=="ollama"))
        throw Error("Select a loaded local chat model from LM Studio or Ollama.");
      this.exitSignal.signal.throwIfAborted();
      const dataset=await loadGdpvalExample(this,{mode:"dataset",collectionId,taskId},cache,read);
      const task=savedGdpvalTask(this,dataset.datasetId,taskId);
      return this.workflow.knowledge.extract(task,dataset.datasetId,model,this.adapters,AbortSignal.any([this.exitSignal.signal,AbortSignal.timeout(180000)]),this.platformTraces);
    }).finally(()=>{this.knowledgeExtraction=null;});
    this.knowledgeExtraction={key,done:work};
    return work;
  }
  saveOccupationalProfile(raw:unknown) {
    return this.workflow.occupationalProfiles.save(raw,this.servers.filter(s=>s.online).flatMap(s=>s.models));
  }
  reviewExpertKnowledge(raw:unknown) {
    return this.workflow.knowledge.review(raw,(datasetId,taskId)=>savedGdpvalTask(this,datasetId,taskId));
  }
  draftCaseAnswer(id:string,requestId:string) {
    return this.withPromptPlanning(()=>this.workflow.draftCaseAnswer(id,requestId));
  }
  generateSuccessCriteria(raw:unknown,onStage?:DesignContext["onStage"]) {
    return this.withPromptPlanning(()=>this.workflow.generateSuccessCriteria(raw,{onStage}));
  }
  generateSimulation(raw:unknown,onStage?:DesignContext["onStage"]) {
    const request=decodeRequest(raw,"simulate");
    return this.withPromptPlanning(()=>this.workflow.generateSimulation(raw,{onStage,
      ...(request.sourceRunId && {priorRun:this.refinementEvidence(request.sourceRunId,request.parentId)})}));
  }
  optimizeDraft(raw:unknown,onStage?:DesignContext["onStage"],simulate=false) {
    return this.withPromptPlanning(()=>this.workflow.optimizeDraft(raw,onStage,simulate));
  }
  private async withPromptPlanning<T>(operation:()=>Promise<T>):Promise<T> {
    if(this.modelLoading)throw Error("Wait for the LM Studio model load to finish before preparing a prompt.");
    if(this.active || this.designing)throw Error("Wait for the current run or prompt preparation to finish.");
    this.designing=true;
    try {return await operation();} finally {this.designing=false;}
  }
  refinementEvidence(id:string, approvedPromptId:string|null|undefined) {
    const saved = this.db.prepare("SELECT status,manifest FROM runs WHERE id=?").get(id);
    if (!saved || !approvedPromptId || decodeManifest(saved.manifest).approvedPromptId !== approvedPromptId)
      throw Error("Choose a saved run of the prompt revision you want to refine.");
    if (["running", "queued"].includes(statusValue(saved.status))) throw Error("Wait for this run to finish before refining it.");
    // Only aggregated observations go back into the planner. Case inputs, reference
    // answers, candidate text and judge rationales stay in the run record.
    const candidates = this.db.prepare(`SELECT candidate, COUNT(*) AS responses,
      SUM(json_extract(record,'$.error') IS NOT NULL) AS errors,
      COUNT(json_extract(record,'$.score.pass')) AS scored,
      SUM(json_extract(record,'$.score.pass')) AS passed,
      SUM(json_extract(record,'$.score.falseAccept')) AS falseAccepts,
      SUM(json_extract(record,'$.score.review')) AS sentForReview
      FROM results WHERE run=? GROUP BY candidate`).all(id);
    const graders = this.db.prepare(`SELECT candidate, json_extract(record,'$.name') AS grader,
      json_extract(record,'$.version') AS version, COUNT(json_extract(record,'$.pass')) AS scored,
      SUM(json_extract(record,'$.pass')) AS passed
      FROM assessments WHERE run=? GROUP BY candidate,json_extract(record,'$.graderId')`).all(id);
    const failure = decodeManifest(saved.manifest).guardrailFailure;
    const stopped = this.db.prepare("SELECT candidate, max(json_extract(record,'$.telemetry.output_tokens')) AS tokens FROM results WHERE run=? AND json_extract(record,'$.finishReason')='length' GROUP BY candidate").all(id);
    const constraint = failure ? {
      candidate:failure.candidateId,inputTokens:failure.inputTokens,contextTokens:failure.contextTokens,
      inputCap:failure.requestedInputCap, outputCap:failure.requestedOutputCap,
    } : null;
    return { id, status: saved.status, candidates, graders, ...(constraint && {tokenConstraint:constraint}), ...(stopped.length && {truncatedOutputs:stopped}) };
  }
  private configuredGeneralGraders():GraderSpec[] {
    return this.db.prepare("SELECT metric,grader_id FROM general_grader_defaults ORDER BY metric").all().flatMap(row => {
      const grader = this.graders.get(stringValue(row.grader_id));
      return generalDefaultKey(grader) === row.metric ? [grader] : [];
    });
  }
  setGeneralGraderDefault(id:string, enabled:boolean):void {
    const grader = this.graders.get(id);
    const key = generalDefaultKey(grader);
    if (!key) throw Error("Choose a cross-industry Opik metric or a local decision grader that can evaluate a prompt and response without a reference or agent trace.");
    if (enabled) this.db.prepare("INSERT INTO general_grader_defaults(metric,grader_id) VALUES(?,?) ON CONFLICT(metric) DO UPDATE SET grader_id=excluded.grader_id")
      .run(key,id);
    else this.db.prepare("DELETE FROM general_grader_defaults WHERE grader_id=?").run(id);
  }
  private automaticGraders(structured:boolean) {
    return [...this.graders.automatic(structured), ...this.configuredGeneralGraders()];
  }
  private sourcedInspection(approved:ApprovedPrompt|null) {
    if(approved?.mode!=="quick" || approved.domain!=="Manufacturing")return false;
    return hasInspectionSource(candidateMessages({prompt:approved.prompt,approvedPrompt:approved},{}),approved.objective,approved.simulation,approved);
  }
  private sourceGraders(approved:ApprovedPrompt){
    return [inspectionRuleId,inspectionRangeId].map(id=>this.graders.get(id)).filter(g=>!inspectionSchemaIssue(g,approved.outputSchema,starterInspectionV1));
  }
  private caseAnswerKey(runId:string):CaseAnswerKey|null {
    const entry=this.db.prepare(`SELECT facts,inspection FROM quick_case_answer_keys WHERE run=?
      UNION ALL SELECT answer,answer FROM quick_expected_answers WHERE run=?`).get(runId,runId);
    return entry ? caseAnswerKeySchema.parse({facts:entry.facts ?? undefined,inspection:entry.inspection ?? undefined}) : null;
  }
  quickExpectedAnswer(runId:string,grader?:GraderSpec):string|null {
    const key=this.caseAnswerKey(runId);
    return (isInspectionCheck(grader) ? key?.inspection : key?.facts) ?? null;
  }
  quickGraderOptions(approvedPromptId:string,scope?:CandidateScope) {
    const approved=this.workflow.get(approvedPromptId);
    const actionEvidence=(scope===undefined || scope==="agents") && this.agentEndpoints.list().some(c=>c.toolEvents && c.flow?.available!==false);
    const options=this.graders.quickOptions(approved,this.servers.filter(s=>s.online).flatMap(s=>s.models),actionEvidence);
    const automatic=this.automaticGraders(!!approved.outputSchema);
    const sourcedInspection=this.sourcedInspection(approved);
    const sources=sourcedInspection ? this.sourceGraders(approved) : [];
    const used=new Set<string>();
    const measures=options.measures.map(row=>{
      const id=suggestedInspectionGrader(row.metric,row.criterion);
      if(row.reason || !id || used.has(id) || !sources.some(g=>g.id===id))return row;
      used.add(id);
      return {...row,defaultGraderId:id};
    });
    if(!measures.length)automatic.push(...sources);
    const readiness=this.scoringOptions([...options.available,...options.catalogueOnly,...automatic]);
    for(const g of [...options.available,...options.catalogueOnly,...automatic]){
      if(approved.gdpvalSource && graderRequiredEvidence(g).includes("reference"))
        readiness.setupIssues[g.id]="The published GDPval criteria are reserved for its content judge. Choose a supplemental grader that uses the task and answer.";
      else if(options.catalogueOnly.some(other=>other.id===g.id) && isPanelGrader(g))
        readiness.setupIssues[g.id]="This grader needs a task asking for localized automotive panel findings and a verified panel inventory.";
    }
    if(!completenessChecklist({approved}))for(const g of options.available.filter(isCompleteness))readiness.setupIssues[g.id]=checklistHelp;
    for(const g of options.available.filter(isInspectionCheck)){
      const issue=inspectionSchemaIssue(g,approved.outputSchema,sourcedInspection?starterInspectionV1:null);
      if(issue)readiness.setupIssues[g.id]=issue;
    }
    const recommended=options.recommended.filter(g=>!readiness.setupIssues[g.id] && !automatic.some(check=>check.id===g.id));
    return {...options,recommended,measures,sourcedInspection,panelVocabulary:{zones:panelZones,defects:panelDefects},expectedAnswerVersion:1 as const,caseAnswerKeyVersion:1 as const,automatic,...readiness};
  }
  quickRepeatReadiness(id:string) {
    const row=this.db.prepare("SELECT manifest FROM runs WHERE id=?").get(id);
    if(!row)throw Error("The original Quick compare could not be found.");
    const source=decodeManifest(row.manifest);
    if(source.id!==id || source.mode!=="quick")throw Error("The saved run does not match this Quick comparison.");
    const {setupIssues,judgeCandidateConflicts}=this.scoringOptions(source.graders);
    return {setupIssues,judgeCandidateConflicts};
  }
  private scoringOptions(graders:GraderSpec[]) {
    const models=this.servers.filter(server=>server.online).flatMap(server=>server.models);
    return {...scoringOptions(graders,models),...judgeConflictMap(graders,models,[...models,...this.endpoints.list()])};
  }
  graderDatasetIds(graderId:string):string[] {
    const grader=this.graders.get(graderId);
    const snapshots=this.db.prepare("SELECT dataset_id, pack, json_extract(metadata,'$.industry') AS industry FROM dataset_catalog ORDER BY rowid");
    const ids:string[]=[];
    for (const row of snapshots.iterate()) {
      if (this.graders.appliesToDataset(grader,stringValue(row.industry),stringValue(row.pack))) ids.push(stringValue(row.dataset_id));
    }
    return ids;
  }
  async testGraderOnDatasetCase(raw:unknown) {
    const request=datasetCaseTest.safeParse(raw);
    if(!request.success)throw Error("Choose a saved grader, dataset and case and provide an answer of 1 to 100,000 characters.");
    const {grader:graderId,datasetId,caseId,output}=request.data;
    const grader=this.graders.get(graderId);
    if(grader.type!=="catalog" || !grader.library?.scenario)throw Error("Choose an industry catalog grader to test against a labeled case.");
    const dataset=openPagedCases(this.db,datasetId) ?? this.dataset(datasetId);
    const pack=this.pack(dataset.pack).pack;
    if(pack.kind==="reference" || !this.graders.appliesToDataset(grader,dataset.metadata.industry,pack.id))
      throw Error("This grader needs a dataset from its own industry and scenario.");
    const row="rows" in dataset?dataset.rows.find(candidate=>candidate.case_id===caseId):dataset.get(caseId);
    if(!row)throw Error("Choose a case from the selected dataset snapshot.");
    const datasetCase={datasetId,datasetName:dataset.name,datasetVersion:row.dataset_version,
      caseId,scenarioId:pack.id,scenarioVersion:pack.version,contractHash:contractHash(pack)};
    const evidence={input:row.input,reference:row.gold,output,caseContext:{pack,row}};
    requireAssessmentEvidence(grader,evidence);
    return this.graders.record(grader,evidence,{caseId,datasetCase,calibrationTarget:request.data.calibrationTarget},this.adapters,AbortSignal.timeout(190000));
  }
  datasetGraderOptions(datasetId:string,approvedPromptId?:string) {
    return completeScan(this.scanDatasetGraderOptions(datasetId,approvedPromptId));
  }
  async reviewDatasetGraderOptions(datasetId:string,approvedPromptId?:string) {
    return completeScanCooperatively(this.scanDatasetGraderOptions(datasetId,approvedPromptId),this.exitSignal.signal);
  }
  private *scanDatasetGraderOptions(datasetId:string,approvedPromptId?:string) {
    const approved=approvedPromptId ? this.workflow.get(approvedPromptId) : null;
    if(approved && (approved.mode!=="dataset" || approved.datasetId!==datasetId))throw Error("Choose an approved task for this dataset snapshot.");
    const dataset=openPagedCases(this.db,datasetId) ?? this.dataset(datasetId);
    const rows="rows" in dataset?dataset.rows:dataset;
    const pack=this.pack(dataset.pack).pack;
    const available=this.graders.list().filter(g=>this.graders.appliesToDataset(g,dataset.metadata.industry,pack.id));
    const fields=new Set(available.filter(g=>g.type==="field").map(g=>parseFieldRule(g.criteria).referenceField));
    const perField=[...fields].map(field=>[field,evidenceCoverage(row=>hasRowAnswer(row,field))] as const);
    const refs=evidenceCoverage(row=>hasRowAnswer(row)), literals=evidenceCoverage(row=>row.reference!=null);
    const guidance=evidenceCoverage(row=>hasRowAnswer(row) || !!row.rubric);
    const inspectionCoverage=(ruleKey:string)=>{
      const check={type:"catalog",ruleKey};
      return evidenceCoverage(row=>hasInspectionReferenceFor(check,inspectionCaseReference(check,row,pack)));
    };
    const inspection=inspectionCoverage(inspectionRuleKey),range=inspectionCoverage(inspectionRangeKey);
    const automatic=this.automaticGraders(pack.outputSchema !== null);
    const readiness=this.scoringOptions([...available,...automatic]);
    const panelGraders=available.filter(isPanelGrader),presets=available.filter(isCompleteness);
    const panel=evidenceCoverage(row=>hasPanelReference(row.reference ?? row.gold));
    const checks=[refs,literals,guidance,inspection,range,...perField.map(([,check])=>check)];
    if(panelGraders.length)checks.push(panel);
    let missingChecklist:string|undefined;
    for(let offset=0;offset<rows.length;){
      const page=Array.isArray(rows)?rows:rows.page(offset,100);
      if(!page.length)throw Error("The saved dataset is missing cases.");
      for(const row of page){
        for(const check of checks)check.observe(row);
        if(presets.length && !missingChecklist && !completenessChecklist({row,pack,approved}))missingChecklist=row.case_id;
      }
      offset+=page.length;
      if(!Array.isArray(rows))yield;
    }
    if(missingChecklist)for(const g of presets)readiness.setupIssues[g.id]="Case "+missingChecklist+": "+checklistHelp;
    if(panel.count<rows.length)for(const g of panelGraders)
      readiness.setupIssues[g.id]="Missing or incompatible panel inventory for "+panel.missing.join(", ")+". "+panelReferenceHelp;
    const fieldCoverage=Object.fromEntries(perField.map(([field,v])=>[field,v.count]));
    const missingEvidenceCases={reference:refs.missing,literal:literals.missing,guidance:guidance.missing,
      inspection:inspection.missing,range:range.missing,fields:Object.fromEntries(perField.map(([field,v])=>[field,v.missing]))};
    const eligible=available.filter(g=>!readiness.setupIssues[g.id] && !automatic.some(check=>check.id===g.id));
    const brief=approved?[approved.objective,...approved.metrics]:[dataset.name,dataset.metadata.family,dataset.metadata.category,...pack.metrics];
    const recommended=this.graders.recommend(eligible,dataset.metadata.industry,brief,approved?.familyId,pack.id);
    return {...readiness,recommended,missingEvidenceCases,inspectionCaseCount:inspection.count,inspectionRangeCount:range.count,expectedAnswerCount:refs.count,
      fieldCoverage,literalAnswerCount:literals.count,casesWithoutGuidance:rows.length-guidance.count,
      hasReferences:refs.count>0,automatic,available};
  }
  graderRuns(id:string) {
    this.graders.get(id);
    return this.db.prepare(`SELECT r.id, r.created, json_extract(r.manifest,'$.title') AS title FROM runs r
      WHERE json_valid(r.manifest) AND json_type(r.manifest,'$.title')='text' AND (
        EXISTS (SELECT 1 FROM json_each(r.manifest,'$.graders') g WHERE g.type='object' AND json_extract(g.value,'$.id')=?)
        OR EXISTS (SELECT 1 FROM assessments a WHERE a.run=r.id AND json_valid(a.record) AND json_extract(a.record,'$.graderId')=?))
      ORDER BY r.created DESC, r.id`).all(id,id)
      .map(row=>({id:stringValue(row.id),created:stringValue(row.created),title:stringValue(row.title)}));
  }
  async previewQuickBudget(approvedPromptId:string,candidateIds:string[]) {
    if (!Array.isArray(candidateIds) || candidateIds.length > 2 || new Set(candidateIds).size !== candidateIds.length)
      throw Error("Choose up to two distinct models.");
    const approved = this.workflow.get(approvedPromptId);
    if (approved.mode !== "quick") throw Error("Choose a Quick compare prompt.");
    const available = [...this.servers.flatMap(s=>s.models), ...this.endpoints.list(), ...this.agentEndpoints.list()];
    const signal = AbortSignal.timeout(20000);
    return this.withRuntimeUse(()=>Promise.all(candidateIds.map(async candidateId=>{
      const candidate=available.find(c=>c.id===candidateId);
      if (!candidate) return {candidateId,status:"blocked" as const,message:"This model is unavailable. Refresh the starting line."};
      if(candidate.kind==="agent")return {candidateId,status:approved.inputCap || approved.outputCap?"blocked" as const:"unverified" as const,message:"The agent host manages token limits. Remove explicit DASH token limits to evaluate this deployment."};
      try {
        const {guardrail}=await assessCase({
          candidate,mode:"quick",messages:candidateMessages({prompt:approved.prompt,approvedPrompt:approved},{}),structured:approved.outputSchema,budget:approved,
          defaultOutput:providers.settings.maxTokens,checkInputBudget:this.adapters.checkInputBudget,signal,
        });
        return {candidateId,...guardrail};
      } catch (err) {
        return {candidateId,...(err instanceof GuardrailError ? err.guardrail : {status:"unverified" as const,message:"The token preview could not finish. DASH will check again at dispatch."})};
      }
    })));
  }
  async withRuntimeUse<T>(operation:()=>Promise<T>):Promise<T> {
    if (this.modelLoading) throw Error("Wait for the LM Studio model load to finish.");
    this.runtimeUsers++;
    try {return await operation();}
    finally {this.runtimeUsers--;}
  }
  loadLocalModel(key:string):Promise<ModelLoadReceipt> {
    if (this.modelLoad) return this.modelLoad.key===key ? this.modelLoad.task :
      Promise.reject(Error("Wait for the current LM Studio load to finish."));
    if (this.active) return Promise.reject(Error("Wait for the active evaluation to finish before loading a model into memory."));
    if (this.designing || this.runtimeUsers) return Promise.reject(Error("Wait for the current planning or runtime request to finish before loading a model."));
    const load=this.adapters.loadLocalModel?.bind(this.adapters);
    if (!load) return Promise.reject(Error("Model loading is unavailable on this runtime."));
    // Claim the slot synchronously, before any adapter can dispatch a request.
    const task=Promise.resolve().then(()=>load(key)).finally(async()=>{
      try {await this.refresh();}
      catch { /* Keep the original load receipt or error. A failed refresh clears the roster. */ }
      finally {this.modelLoad=null;}
    });
    this.modelLoad={key,task};
    return task;
  }
  refresh():Promise<RuntimeInventory[]> {
    return this.refreshUsing(this.adapters);
  }
  private refreshUsing(adapters:RuntimeAdapters):Promise<RuntimeInventory[]> {
    // If inventory requests finish out of order, the older caller also receives the newer result.
    const current:Promise<RuntimeInventory[]>=Promise.resolve().then(()=>adapters.discover()).then(servers=>{
      if (this.latestRefresh && this.latestRefresh!==current) return this.latestRefresh;
      this.servers=servers.map(server=>{
        const ids=server.online ? server.models.filter(isDefaultChatJudge).map(model=>model.id) : [];
        return ids.length ? {...server,defaultChatJudgeIds:ids} : server;
      });
      return this.servers;
    },error=>{
      if (this.latestRefresh && this.latestRefresh!==current) return this.latestRefresh;
      this.servers=[];
      throw error;
    });
    this.latestRefresh=current;
    return current;
  }
  list() {
    const datasets=this.db.prepare(`SELECT d.id,d.pack,d.name,counts.case_count AS count,
      counts.without_reference AS casesWithoutReference,counts.with_rubric AS casesWithRubric,
      c.version,c.split,c.metadata,c.origin,
      EXISTS(SELECT 1 FROM gdpval_snapshots g WHERE g.dataset_id=d.id) AS publishedGdpval,
      EXISTS(SELECT 1 FROM gdpval_snapshots g WHERE g.dataset_id=d.id AND g.projection LIKE 'written-%') AS writtenGdpval,
      EXISTS(SELECT 1 FROM gdpval_variation_sets v WHERE v.dataset_id=d.id) AS derivedGdpval
      FROM datasets d JOIN dataset_catalog c ON c.dataset_id=d.id
      JOIN dataset_case_counts counts ON counts.dataset_id=d.id ORDER BY d.rowid`).all();
    // Keep the identity even when SQLite cannot extract the saved manifest.
    const runRows = this.db.prepare(`SELECT r.id,r.created,r.status,
      json_extract(s.manifest,'$.title') AS title,json_extract(s.manifest,'$.mode') AS mode,
      json_extract(s.manifest,'$.fixture') AS fixture,json_extract(s.manifest,'$.industry') AS industry,
      json_extract(s.manifest,'$.datasetId') AS datasetId,json_extract(s.manifest,'$.candidateScope') AS candidateScope,
      CASE WHEN json_extract(s.manifest,'$.mode')='dataset' AND json_array_length(s.manifest,'$.caseIds')>${largeRunCaseThreshold} THEN 1 ELSE 0 END AS caseWindow,
      COALESCE(json_extract(s.manifest,'$.candidates[0].kind'),json_extract(s.manifest,'$.candidates[0].provider')) AS firstKind,
      COALESCE(json_extract(s.manifest,'$.candidates[1].kind'),json_extract(s.manifest,'$.candidates[1].provider')) AS secondKind
      FROM runs r LEFT JOIN runs s ON s.rowid=r.rowid AND json_valid(s.manifest)
      ORDER BY r.created DESC,r.rowid DESC`).iterate();
    const lineages=this.series.lineages.all();
    const unavailableRunIds:string[]=[];
    const runs=[];
    for (const row of runRows) {
      const parsed=savedRunSummary.safeParse(row);
      if (!parsed.success) {
        if (typeof row.id==="string") unavailableRunIds.push(row.id);
        continue;
      }
      const summary=parsed.data;
      const lineage=lineages.get(summary.id);
      runs.push({...summary,...(lineage && {lineage}),status:this.visibleStatus(summary.id,summary.status)});
    }
    return {
      gdpvalSourceReviewVersion:1 as const,gdpvalConditionSetsVersion:1 as const,
      occupationalExperts:this.workflow.occupationalProfiles.list(),
      visualEvidenceVersion:1 as const,automotivePanelTask,bundledPanelEvidence:exampleBindings(this.db),
      panelVocabulary:{zones:panelZones,defects:panelDefects},
      packs: this.packs.map(({pack})=>({...pack,...packStarterCatalog(pack.id)})),
      datasets: datasets.map(decodeDatasetSummary),
      runs,unavailableRunIds,
      prompts: this.workflow.list(),
      domainRoles: this.workflow.roles(),
      plannerFallback: this.plannerSettings.status(),
      servers: this.servers,
      endpoints: this.endpoints.list(),
      agentProviders:[...agentProviders],localPiSampleConnection:true,
      agentEndpoints: this.agentEndpoints.list(),
      scenarioCacheSupport,
      graders: this.graders.list().map(grader=>({...grader,generalDefaultKey:generalDefaultKey(grader)})),
      completenessPreset,
      generalGraderDefaults:this.configuredGeneralGraders().map(g=>g.id),
      opikLibraryTemplates,
      scorecardVersion:1 as const,
      quickRepeatVersion:1 as const,
      runLineageVersion:1 as const,
      graderInstructionsVersion:1 as const,
      rubricCheckpointVersion:1 as const,
      opikReady: sdkEnabled(),
      active: this.active?.id ?? null,
      concurrentAgentDatasets:this.agentBatchesOnly,
      device: os.platform() + " / " + os.arch(),
      fixtureId: replayCandidate.id,
    };
  }
  private async checkAgentDeployments(candidates:Candidate[],signal:AbortSignal,inputs:AgentCaseSize[],probe=this.adapters.checkAgent) {
    if(!probe)return;
    const checks=await Promise.allSettled(candidates.filter(c=>c.kind==="agent").map(async agent=>{
      let limits;
      try {limits=await probe(agent,this.agentEndpoints.keys.get(agent.id),signal);}
      catch(error) {
        const reason=error instanceof ProviderFailure?publicProviderError(error.message):"Check the connection and profile key.";
        throw Error(agent.model+" could not be verified. "+reason+" No candidate requests were sent.");
      }
      if(limits){
        const oversized=inputs.find(row=>row.bytes>limits.maxInputBytes);
        if(oversized)throw Error(agent.model+" · case "+oversized.caseId+" needs "+oversized.bytes+" UTF-8 bytes. The deployment accepts up to "+limits.maxInputBytes+" bytes. Shorten that case before running. No candidate requests were sent.");
      }
    }));
    for(const result of checks)if(result.status==="rejected")throw result.reason;
  }
  private readonly exitSignal=new AbortController();
  beginShutdown():Promise<void>|undefined {
    this.exitSignal.abort();
    const pending:Promise<unknown>[]=[];
    if(this.knowledgeExtraction)pending.push(this.knowledgeExtraction.done);
    for(const job of this.jobs.values()){
      job.controller.abort();
      if(job.done)pending.push(job.done);
    }
    return pending.length?Promise.allSettled(pending).then(()=>{}):undefined;
  }
  async startReviewed(request:StartRun,decide:(issues:JudgeWarning[])=>Promise<boolean>):Promise<string> {
    return appMonitor.async("run.admit",()=>this.admitReviewed(request,decide));
  }
  private async admitReviewed(request:StartRun,decide:(issues:JudgeWarning[])=>Promise<boolean>):Promise<string> {
    if(request.approvedPromptId || request.parentId || request.repeatOf || request.lineageParentId)await this.series.lineages.restore();
    let prepared:PagedLaunchFacts|undefined;
    let preview=this.prepareLaunch(request,true);
    if(typeof preview!=="string" && "scan" in preview){
      prepared=await completeScanCooperatively(preview.scan,this.exitSignal.signal);
      preview=this.prepareLaunch(request,true,undefined,prepared);
      if(typeof preview!=="string" && "scan" in preview)throw Error("The selected setup changed during validation. Review it and start again.");
    }
    if(typeof preview==="string")return preview;
    return await this.withRuntimeUse(async()=>{
      await this.checkAgentDeployments(preview.candidates,AbortSignal.any([this.exitSignal.signal,AbortSignal.timeout(30000)]),preview.agentInputs);
      const checked=await checkRunJudges(preview.graders,this.adapters,AbortSignal.timeout(30000),preview.candidates);
      if(checked.warnings.length){
        if(!await decide(checked.warnings))throw Error("No evaluation started. Your setup is open. Load or replace the unavailable judge, refresh the models, then run again.");
        // An operator can take time to decide. Never extend consent to a newly affected route.
        const latest=await checkRunJudges(preview.graders.filter(g=>!checked.issues.has(judgeRouteKey(g) ?? "")),this.adapters,AbortSignal.timeout(30000),preview.candidates);
        if(latest.warnings.length)throw Error("Another judge became unavailable. Review the setup again. No candidate requests were sent.");
      }
      // A model can be unloaded while the operator reviews the judge warning.
      if(preview.visualEvidence?.length){
        await this.refresh();
        this.checkVisualCandidates(preview.candidates,preview.visualEvidence);
        await this.verifyVisualFrames(preview.visualEvidence,this.exitSignal.signal);
      }
      return this.prepareLaunch(request,false,checked,prepared);
    });
  }
  start(request:StartRun):string {
    return appMonitor.sync("run.admit",()=>{
      // Direct headless callers cannot yield. The desktop IPC uses startReviewed to yield between batches.
      if(request.approvedPromptId || request.parentId || request.repeatOf || request.lineageParentId)
        while(this.series.lineages.restoreBatch()){ /* Each committed batch resumes from its durable cursor. */ }
      return this.prepareLaunch(request,false);
    });
  }
  private async verifyVisualFrames(visuals:readonly PinnedVisualCase[],signal:AbortSignal){
    // Validate all bundles before either lane spends tokens, without retaining pixels.
    for(const id of new Set(visuals.map(item=>item.evidenceId))){
      signal.throwIfAborted();
      this.visualEvidence.verifyFrames(id);
      await new Promise<void>(resolve=>setImmediate(resolve));
    }
  }
  private checkVisualCandidates(candidates:readonly Candidate[],visuals:readonly PinnedVisualCase[]) {
    const live=this.servers.filter(server=>server.online).flatMap(server=>server.models);
    for(const candidate of candidates){
      const issue=visualCandidateIssue(candidate,visuals[0]?.frames);
      if(issue)throw Error(candidate.model+" · "+issue);
      const model=live.find(item=>item.id===candidate.id && item.provider===candidate.provider && item.model===candidate.model);
      if(!model || candidate.revision && model.revision!==candidate.revision)
        throw Error(candidate.model+" is unavailable or changed. Refresh the local models and select the loaded vision model again.");
      for(const visual of visuals){
        const runtimeIssue=visualCandidateIssue(model,visual.frames);
        if(runtimeIssue)throw Error(candidate.model+" · "+visual.caseId+" · "+runtimeIssue);
      }
    }
  }
  private prepareLaunch(request:StartRun,preview:true,checked?:undefined,prepared?:PagedLaunchFacts):LaunchPreview|PendingPagedLaunch|string;
  private prepareLaunch(request:StartRun,preview:false,checked?:CheckedJudges,prepared?:PagedLaunchFacts):string;
  private prepareLaunch({
    mode,
    candidateScope:requestedScope,
    datasetId,
    candidateIds,
    approvedPromptId,
    datasetScorer,
    caseJudgeId,
    inputCap,
    outputCap,
    caseId,
    parentId,
    repeatOf,
    repeatRequestId,
    launchRequestId,
    workbenchDraftId,
    lineageParentId,
    graderIds = [],
    allowHostedDecision = false,
    outcomeRubric,
    measureGraders,
    scorecard,
    inspectionOnly,
    expectedAnswer,
    caseAnswerKey,
    visualEvidence,
    sampling,
    animation = true,
  }:StartRun,preview:boolean,checked?:CheckedJudges,prepared?:PagedLaunchFacts):LaunchPreview|PendingPagedLaunch|string {
    if(this.exitSignal.signal.aborted)throw Error("DASH is closing. Reopen the app to start an evaluation.");
    if((repeatOf!==undefined || repeatRequestId!==undefined) && (!repeatOf || !z.uuid().safeParse(repeatRequestId).success))
      throw Error("A repeat request needs its saved Quick compare and a valid request ID.");
    if(repeatOf!==undefined && (!repeatOf || mode!=="quick" || parentId!==undefined || datasetId!=null || caseId!==undefined ||
      graderIds.length || [datasetScorer,caseJudgeId,inputCap,outputCap,outcomeRubric,measureGraders,scorecard,inspectionOnly,expectedAnswer,caseAnswerKey].some(v=>v!==undefined)))
      throw Error("A repeat uses the saved Quick compare prompt, evidence and scoring setup. To change them, customize the setup for a new run.");
    if(launchRequestId!==undefined && !z.uuid().safeParse(launchRequestId).success)throw Error("A launch needs a valid request ID.");
    if((repeatOf && (lineageParentId || launchRequestId && launchRequestId!==repeatRequestId)) ||
      (lineageParentId && (!z.uuid().safeParse(lineageParentId).success || parentId && parentId!==lineageParentId)))
      throw Error("This setup names conflicting source runs or launch requests. Reopen the source report.");
    if(requestedScope!==undefined && !scopeSchema.safeParse(requestedScope).success)throw Error("Choose the model or agent workflow before running.");
    const dispatchRequest=repeatRequestId ?? launchRequestId;
    const parsedSampling=samplingSchema.optional().safeParse(sampling);
    if(!parsedSampling.success)throw Error("Check candidate inference settings. Temperature must be 0–1, top-p greater than 0 and at most 1, and top-k a positive 32-bit integer.");
    const suppliedLinks=visualCaseLinks.optional().safeParse(visualEvidence);
    if(!suppliedLinks.success)throw Error("Choose one saved visual attachment for each case.");
    const links=(suppliedLinks.data ?? []).sort((a,b)=>a.caseId<b.caseId?-1:a.caseId>b.caseId?1:0);
    if((repeatOf || parentId) && visualEvidence!==undefined)
      throw Error("A repeat uses the visual evidence pinned in the source run. Start a new iteration to change it.");
    const evidenceFingerprint=links.length?[links]:[];
    const samplingFingerprint=parsedSampling.data===undefined ? [] : [parsedSampling.data];
    const fingerprint=repeatOf?hash([repeatOf,approvedPromptId,candidateIds,allowHostedDecision,animation,...samplingFingerprint]):
      hash([mode,datasetId,candidateIds,approvedPromptId,datasetScorer,caseJudgeId,inputCap,outputCap,caseId,parentId,lineageParentId,
        graderIds,allowHostedDecision,outcomeRubric,measureGraders,scorecard,inspectionOnly,expectedAnswer,caseAnswerKey,animation,...samplingFingerprint,...evidenceFingerprint]);
    if(workbenchDraftId && (!z.uuid().safeParse(workbenchDraftId).success || !dispatchRequest))throw Error("A saved draft needs its original draft and launch IDs.");
    const acceptedRequest=()=>{
      if(!dispatchRequest)return;
      // Candidate IDs already bind lane types in the historical request hash. Keep
      // acknowledged pre-upgrade retries idempotent, including after a release retires.
      const previous=this.series.previousRepeat(dispatchRequest,fingerprint);
      if(previous && requestedScope && runLineup(this.db,previous)?.candidateScope!==requestedScope)
        throw Error("This launch request belongs to a different setup. Reopen the saved run.");
      if(previous && workbenchDraftId)advanceLaunchedDraft(this.db,workbenchDraftId,dispatchRequest,previous,mode,!!repeatOf);
      return previous;
    };
    if(dispatchRequest){
      // An older build can have saved the run without advancing the named draft that requested it.
      const previous=workbenchDraftId?transaction(this.db,acceptedRequest):acceptedRequest();
      if(previous)return previous;
    }
    if (this.modelLoading) throw Error("Wait for the LM Studio model load to finish before starting a run.");
    if (this.scoreReviews.busy) throw Error("Wait for the saved-answer review to finish before starting an evaluation.");
    if (this.designing) throw Error("Wait for the prompt preparation to finish.");
    if (
      !["quick", "dataset"].includes(mode) ||
      !Array.isArray(candidateIds) ||
      candidateIds.length < 1 ||
      candidateIds.length > 2 ||
      new Set(candidateIds).size !== candidateIds.length
    )
      throw Error(mode === "quick" ? "Choose two different models for the starting line." : "Select one or two distinct candidates.");
    if (inspectionOnly!==undefined && (inspectionOnly!==true || mode!=="quick")) throw Error("Answer inspection is available only in Quick compare.");
    if(measureGraders!==undefined && (mode!=="quick" || outcomeRubric!=null))
      throw Error("Use measure mappings on an approved Quick compare prompt without a combined outcome rubric.");
    if (expectedAnswer!==undefined && (mode!=="quick" || typeof expectedAnswer!=="string" || !expectedAnswer.trim() || expectedAnswer.length>12000))
      throw Error("For Quick compare, enter an expected answer or verified facts in 1 to 12,000 characters.");
    if(caseAnswerKey!==undefined && (mode!=="quick" || expectedAnswer!==undefined))
      throw Error("Supply one case answer key for a Quick compare run.");
    const validated=caseAnswerKeySchema.optional().safeParse(caseAnswerKey);
    if(!validated.success)throw Error("Enter the verified facts for this run. Each answer key section accepts 1 to 12,000 characters.");
    const key=validated.data;
    const verifiedAnswer=expectedAnswer?.trim();
    const repeat=repeatOf ? this.detail(repeatOf) : null;
    if(repeat){
      const source=repeat.manifest;
      if(repeat.status==="queued" || repeat.status==="running" || source.mode!=="quick" || source.fixture ||
        !source.approvedPromptId || !source.approvedPrompt || source.approvedPrompt.id!==source.approvedPromptId ||
        source.prompt!==source.approvedPrompt.prompt || source.caseIds.length!==1 || source.caseIds[0]!=="prompt" || !(source.candidates.length===2 || (source.candidates.length===1 && source.candidates[0].kind==="agent")))
        throw Error("Repeat needs a finished Quick compare with its original approved prompt and recorded candidates.");
      if(approvedPromptId && approvedPromptId!==source.approvedPromptId)throw Error("A repeat uses the original approved prompt version.");
      approvedPromptId=source.approvedPromptId;
      inspectionOnly=source.inspectionOnly;
    }
    const savedKey=repeat ? this.caseAnswerKey(repeat.manifest.id) : undefined;
    let facts=savedKey?.facts ?? key?.facts ?? verifiedAnswer;
    const inspection=savedKey?.inspection ?? key?.inspection ?? verifiedAnswer;
    const all = [...this.servers.flatMap((s) => s.models), ...this.endpoints.list(), ...this.agentEndpoints.list(), replayCandidate];
    const candidates = candidateIds.map((id) => {
      const c = all.find((x) => x.id === id);
      if (!c)
        throw Error(isAgentLaneId(id) ? "This agent registration is no longer available. Choose an available deployment from Agents." : "Refresh local runtimes and select an available model.");
      return c;
    });
    const scope=scopeForKinds(candidates.map(c=>c.kind));
    const agentDataset=mode==="dataset" && scope==="agents";
    if (this.active && !(agentDataset && this.agentBatchesOnly))
      throw Error("A job is active. Stop it or wait for completion.");
    if(repeat && repeat.manifest.candidateScope!==scope)
      throw Error("An exact repeat uses the source evaluation’s candidate type. Start a new evaluation to change the workbench.");
    if(requestedScope && requestedScope!==scope)throw Error(requestedScope==="agents" ?
      "Agent EvalBench accepts deployed agents. Choose an agent or two agent versions." :
      "This lineup belongs to a different workflow. Choose models for Quick compare or open Agent EvalBench to evaluate an agent.");
    if((scope==="legacy-mixed" && (mode==="quick" || requestedScope)) || (scope==="agents" && mode==="quick" && !requestedScope)){
      const source=repeat?.manifest;
      const saved=source ? {mode:source.mode,datasetId:source.datasetId,lanes:source.candidates.map(c=>c.id),candidateScope:source.candidateScope} :
        runLineup(this.db,parentId ?? lineageParentId);
      if(!sameLineup(saved,mode,datasetId,candidateIds,scope) && !sameLineup(savedDraftLineup(this.db,workbenchDraftId),mode,datasetId,candidateIds,scope))
        throw Error("Open Agent EvalBench to evaluate agents. A mixed model and agent lineup can only repeat its saved evaluation.");
    }
    for(const c of candidates){
      if (c.kind==="agent" && c.flow && !c.flow.available)throw Error("The selected agent revision is no longer available. Refresh its versions and choose an available deployment.");
      if (c.kind==="agent" && c.needsKey) throw Error("Reconnect "+c.model+" with its agent profile key before starting.");
      if (c.provider==="compatible" && c.needsKey) throw Error("Enter the session key for " + c.model + " before starting.");
    }
    const hasAgent=candidates.some(c=>c.kind==="agent");
    const generationLanes=candidates.filter(c=>c.kind!=="agent" && c.provider!=="d1-omni");
    const observesActions=candidates.every(c=>c.kind==="agent" && c.toolEvents);
    for(const candidate of candidates)if(candidate.provider==="lmstudio"){
      const issue=d1ChatLoadIssue(candidate.nativeKey ?? candidate.model);
      if(issue)throw Error(issue);
    }
    if(mode==="quick" && candidates.length===1 && !hasAgent)throw Error("Choose two different models for the starting line.");
    if(hasAgent && !this.adapters.invokeAgent)throw Error("The agent provider is unavailable. Reopen DASH with the updated runner.");
    const fixture = candidateIds.includes(replayCandidate.id);
    if (fixture && (mode !== "dataset" || candidates.length !== 1))
      throw Error("Fixture replay requires a separate dataset run.");
    let original:RunManifest|null = repeat?.manifest ?? null;
    if (parentId) {
      original = this.detail(parentId).manifest;
      if (mode !== "dataset" || original.mode !== mode || original.datasetId !== datasetId ||
          !caseId || !original.caseIds.includes(caseId) || original.fixture !== fixture ||
          !candidateIds.every(id => original?.candidates.some(candidate => candidate.id === id)))
        throw Error("Rerun a saved case using its original dataset and candidate.");
      if (approvedPromptId && approvedPromptId !== original.approvedPromptId)
        throw Error("A case rerun uses its original approved prompt.");
      approvedPromptId = original.approvedPromptId;
    }
    if(fixture && sampling!==undefined)throw Error("Fixture replay uses recorded answers and has no candidate inference settings.");
    if(parentId && sampling!==undefined)throw Error("A single-case rerun uses its source settings. Start the next dataset iteration to change them.");
    const inherited=original ? savedSampling(original.parameters) : {};
    const requestedSampling=parsedSampling.data ?? inherited;
    // Every existing chat adapter sends temperature zero when the operator leaves it at the DASH default.
    // Carry that historical default across a repeat without requiring a new override capability.
    const checkedSampling={...requestedSampling};
    if(parsedSampling.data===undefined && checkedSampling.temperature===0)delete checkedSampling.temperature;
    checkSampling(candidates,checkedSampling);
    if (fixture && approvedPromptId) throw Error("A recorded replay uses its original saved responses.");
    if (mode === "quick" && !approvedPromptId && !original)
      throw Error("Approve a prompt before choosing models and starting the run.");
    const approved = repeat?.manifest.approvedPrompt ?? (approvedPromptId ? this.workflow.get(approvedPromptId) : null);
    if (approved && (approved.mode !== mode || approved.datasetId !== (datasetId || null)))
      throw Error("This prompt revision belongs to a different run type or dataset snapshot.");
    const quickGdpval=quickGdpvalRow(this,approved);
    if(quickGdpval && (expectedAnswer!==undefined || caseAnswerKey!==undefined || outcomeRubric || measureGraders!==undefined))
      throw Error("This GDPval task uses its pinned published criteria. Choose the GDPval content judge or start a separate custom evaluation.");
    if(mode==="quick" && caseJudgeId && !quickGdpval)throw Error("A published case judge requires its verified GDPval task.");
    if(quickGdpval && !inspectionOnly){
      const canonical=JSON.stringify(readGdpvalRubric(quickGdpval.reference));
      if(repeat && canonical!==savedKey?.facts)throw Error("The saved GDPval rubric differs from the original Quick run.");
      facts=canonical;
    }
    const prompt = approved?.prompt;
    let rows:RunCaseRows, pack:ScenarioPack|null=null, replay:Record<string,unknown>={};
    let dataset:Omit<DatasetSnapshot,"rows">|null=null, inlineSnapshot:DatasetSnapshot|undefined;
    if (mode === "dataset") {
      const id=stringValue(datasetId,"dataset ID");
      const paged=openPagedCases(this.db,id);
      if(paged){
        dataset=paged;
        if(caseId){const row=paged.get(caseId);rows=row?[row]:[];}
        else rows=paged;
      }else{
        inlineSnapshot=this.dataset(id);
        dataset=inlineSnapshot;
        rows=caseId?inlineSnapshot.rows.filter(row=>row.case_id===caseId):inlineSnapshot.rows;
      }
      const bundle = this.pack(dataset.pack);
      pack = original?.pack ?? bundle.pack;
      if (approved && (approved.packId !== pack.id || approved.contractHash !== contractHash(pack)))
        throw Error("The scenario contract has changed. Prepare and approve a prompt for this version.");
      if (pack.kind === "reference" && approved) throw Error("This dataset supplies each case prompt directly.");
      replay = bundle.replay;
      if (fixture && datasetId !== pack.id + "-" + hash(bundle.rows))
        throw Error(
          "Fixture replay is available for the bundled dataset only.",
        );
      if (!rows.length) throw Error("Unknown case.");
    } else {
      if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 24000)
        throw Error("Enter a prompt up to 24,000 characters.");
      rows = [{ case_id: "prompt", input: { text: prompt } }];
    }
    const publishedGdpval=inlineSnapshot && verifyGdpvalSnapshot(this.db,inlineSnapshot);
    const variationPairs=inlineSnapshot && !publishedGdpval ? verifiedVariationSet(this,inlineSnapshot)?.filter(pair=>!caseId || pair.controlCaseId===caseId || pair.variationCaseId===caseId) : undefined;
    const gdpvalDataset=!!publishedGdpval || !!variationPairs;
    if(gdpvalDataset)for(const row of rows)readGdpvalRubric(row.reference);
    if((quickGdpval || gdpvalDataset) && !original && !inspectionOnly && !caseJudgeId)
      throw Error("Choose an independent local judge for the published GDPval content criteria before running.");
    if(quickGdpval && inspectionOnly && caseJudgeId)throw Error("Choose either GDPval content grading or answer inspection for this Quick run.");
    const savedVisual=original?.visualEvidence?.filter(item=>!caseId || item.caseId===caseId);
    const visualLinks=savedVisual ?? links;
    const visualCaseIds=visualLinks.length ? (Array.isArray(rows)?rows.map(row=>row.case_id):rows.ids) : undefined;
    const pinnedVisual=visualCaseIds ? pinVisualCases(this.visualEvidence,visualLinks,visualCaseIds) : [];
    if(savedVisual?.length && hash(pinnedVisual)!==hash(savedVisual))
      throw Error("The original visual evidence could not be verified. Restore it before repeating this case.");
    const d1Vision=candidates.some(candidate=>candidate.provider==="d1-omni");
    if(d1Vision && pinnedVisual.length!==rows.length)throw Error("D1 requires panel images or sampled frames for every case. Attach each case’s evidence before starting.");
    const dedicatedVision=candidates.some(candidate=>candidate.provider==="alpamayo");
    if(dedicatedVision && pinnedVisual.length!==rows.length)throw Error("Alpamayo needs camera evidence for every case. Attach the required frames to each case or choose a different model.");
    if(pinnedVisual.length)this.checkVisualCandidates(candidates,pinnedVisual);
    const pinnedGraders = original?.graders ?? this.graders.select(graderIds);
    const outputSchema=pack?.outputSchema ?? approved?.outputSchema;
    if(dedicatedVision && outputSchema)throw Error("Alpamayo scene understanding returns a text answer. Choose a prompt and dataset without a required JSON schema or use another vision model.");
    const defaults = original ? [] : this.automaticGraders(!!outputSchema);
    const sourcedInspection=this.sourcedInspection(approved);
    const measurePolicy=approved && !!(approved.metricCriteria ?? approved.metricAudit) && approved.metrics.length>0;
    if(!original && approved && sourcedInspection && !inspectionOnly && !measurePolicy){
      const pinnedFamilies=new Set(pinnedGraders.map(grader=>grader.library?.familyId));
      defaults.push(...this.sourceGraders(approved).filter(grader=>!pinnedFamilies.has(grader.library?.familyId)));
    }
    const checkTrajectoryCapability=(graders:GraderSpec[])=>{
      if(!observesActions && graders.some(g=>graderRequiredEvidence(g).includes("trajectory")))
        throw Error("This grader needs recorded agent actions. Select deployments that expose tool events in every lane, or remove the trajectory grader.");
    };
    const effectiveSystem = pack && pack.kind !== "reference" ? (approved ? approved.prompt +
      "\n\nRequired scenario instructions and output format (apply to every case):\n" : "") + systemPrompt(pack) : null;
    let pagedFacts:PagedLaunchFacts|undefined;
    if(agentDataset && pack && !Array.isArray(rows) && rows.length>largeRunCaseThreshold && !pinnedVisual.length){
      const context={rows,pack,effectiveSystem,approved,graders:[...pinnedGraders,...defaults]};
      const key=pagedLaunchKey(context);
      if(prepared){
        if(prepared.key!==key)throw Error("The dataset or selected grading setup changed during validation. Review it and start again.");
        pagedFacts=prepared;
      }else{
        const scan=analyzePagedLaunch(context,key);
        if(preview)return {scan};
        pagedFacts=completeScan(scan);
      }
    }
    const caseIds=pagedFacts?.ids ?? visualCaseIds ?? (Array.isArray(rows)?rows.map(row=>row.case_id):rows.ids);
    if (dataset) {
      const applied=[...pinnedGraders,...defaults];
      checkTrajectoryCapability(applied);
      const coverage=new Map<string|undefined,number>();
      for (const grader of applied) {
        if (!graderRequiredEvidence(grader).includes("reference")) continue;
        if(isPanelGrader(grader)){
          const missing=pagedFacts ? pagedFacts.coverage.get(grader.id)?.missing : Iterator.from(rows).find(row=>!hasPanelReference(row.reference ?? row.gold))?.case_id;
          if(missing)throw Error("Case "+missing+" needs a compatible verified panel inventory. "+panelReferenceHelp);
          continue;
        }
        if(isInspectionCheck(grader)){
          const missing=pagedFacts ? pagedFacts.coverage.get(grader.id)?.missing : Iterator.from(rows).find(row=>!hasInspectionReferenceFor(grader,inspectionCaseReference(grader,row,pack)))?.case_id;
          if(missing)throw Error("Case "+missing+" needs verified inspection evidence. "+inspectionEvidenceHelp(grader));
          continue;
        }
        const field=grader.type==="field" ? parseFieldRule(grader.criteria).referenceField : undefined;
        const labeled=pagedFacts?.coverage.get(grader.id)?.count ?? coverage.get(field) ?? countExpectedAnswers(rows,field);
        coverage.set(field,labeled);
        const requirement=field ? "an expected JSON answer containing the field "+field : "an expected answer";
        if (labeled<rows.length) throw Error(grader.name+" needs "+requirement+" for every selected case. "+
          labeled+" of "+rows.length+" have one. Import a dataset version with the missing answers, remove the grader, or disable its automatic use in Graders.");
      }

    }
    if (!original && dataset && pack) {
      const industry=dataset.metadata.industry, scenario=pack.id;
      if (pinnedGraders.some(g=>!this.graders.appliesToDataset(g,industry,scenario)))
        throw Error("A selected grader does not apply to this dataset’s industry or scenario.");
    }
    const hostedDecision = pinnedGraders.some(g => g.type === "decision" && g.decision.provider === "openrouter");
    if (hostedDecision && allowHostedDecision !== true)
      throw Error("Confirm the OpenRouter decision grader and the evidence it will receive for this run.");
    if (pack?.kind === "reference") {
      datasetScorer = original?.datasetScorer ?? datasetScorer ?? "selected-graders";
      if (!["selected-graders","exact-reference"].includes(datasetScorer)) throw Error("Choose a reference scoring method.");
      if (datasetScorer === "exact-reference" && (pagedFacts?.exactUnavailable ?? Iterator.from(rows).some(r=>r.reference==null || r.rubric)))
        throw Error("Exact matching requires a reference on every case and no case rubric. Choose a rubric judge instead.");
      const selected = pinnedGraders;
      if (caseJudgeId && !original) {
        if ((pagedFacts?.needsIndependentCriteria ?? Iterator.from(rows).some(row=>!hasEvidence(row.reference) && !row.rubric))) throw Error("Some cases supply only an input. Choose a saved grader with its own success criteria.");
        if (datasetScorer !== "selected-graders") throw Error("Choose reference and rubric scoring to use a case judge.");
        const judge=this.servers.flatMap(s=>s.models).find(m=>m.id===caseJudgeId);
        selected.push(gdpvalDataset ? gdpvalJudgeSpec(judge) : caseJudgeSpec(judge));
      }
      const needsIndependentCriteria = (pagedFacts?.needsIndependentCriteria ?? Iterator.from(rows).some(row=>!hasEvidence(row.reference) && !row.rubric));
      const eligibleBusinessGrader = [...selected,...defaults].some(g=>{
        if (g.type==="catalog" && isInformationalRule(g.ruleKey)) return false;
        if (!needsIndependentCriteria) return true;
        if (g.type==="field") return true; // Each row's required field was checked above, including literal null.
        if (g.type==="trajectory") return observesActions;
        if (g.type==="decision") return !g.requiredEvidence?.length;
        return g.type!=="opik-metric" || !getOpikTemplate(g.metricKey).requiresReference;
      });
      if (!original && datasetScorer === "selected-graders" && !eligibleBusinessGrader)
        throw Error("Choose a grader that can evaluate the saved case responses with the available evidence.");
      if ((pagedFacts?.hasRubric ?? Iterator.from(rows).some(r=>r.rubric)) && !selected.some(g=>g.type==="judge" ||
        (g.type==="opik" && (original || (g.evidenceView ?? "case")==="case")) ||
        (g.type==="decision" && (g.decisionView ?? "case")==="case")))
        throw Error("Choose a local LLM or Opik judge, or a decision grader, to evaluate the case-level rubrics.");
    } else datasetScorer = pack ? "scenario" : null;
    const caps = original?.tokenBudget ?? (approved || {inputCap,outputCap});
    for (const cap of [caps.inputCap, caps.outputCap]) {
      if (cap != null && (!Number.isSafeInteger(cap) || cap < 1 || cap > 1000000)) throw Error("Token limits must be whole numbers from 1 to 1,000,000.");
    }
    // Quick pins the approved budget; direct launch requests and repeats must honor the native operation as well.
    if(d1Vision && [inputCap,outputCap,caps.inputCap,caps.outputCap].some(cap=>cap!=null))throw Error(d1Panel.tokenCapIssue);
    if(pinnedVisual.length && caps.inputCap!=null)throw Error("A strict input token limit cannot be verified for images or sampled video. Remove the input cap before starting. You can keep an output cap.");
    if(hasAgent && (caps.inputCap!=null || caps.outputCap!=null))throw Error("The agent host controls its token limits. Remove explicit DASH token limits before running this evaluation.");
    if(dedicatedVision || d1Vision){
      for(const row of rows){
        const turns=candidateMessages({pack,prompt,effectiveSystem,approvedPrompt:approved},row);
        const issue=(d1Vision && panelTaskIssue(turns,outputSchema)) || (dedicatedVision && alpamayoChatIssue(turns));
        if(issue)throw Error(row.case_id+" · "+issue);
      }
    }
    const first=Array.isArray(rows)?rows[0]:rows.first;
    const withVisual=(data:unknown)=>pinnedVisual.length?[data,pinnedVisual]:data;
    const {promptHash,caseSetHash}=pack?(pagedFacts?.digests ?? datasetDigests(rows,effectiveSystem,row=>candidateMessages({pack,effectiveSystem},row),pinnedVisual))
      :{promptHash:hash(withVisual(approved?.outputSchema?[candidateMessages({prompt,approvedPrompt:approved},{}),approved.outputSchema]:prompt)),
        caseSetHash:hash(withVisual(rows))};
    const id = randomUUID();
    const caseExecution=mode==="dataset" ? planCases(this.db,candidates,rows.length) : undefined;
    const concurrent=(caseExecution?.limit ?? candidates.length)>1;
    const manifest:CurrentManifest = {
      format: 2,
      candidateScope:scope,
      executionMode:concurrent ? (caseExecution?.targets.some(target=>target.limit>1) ? "parallel-cases" : "parallel-lanes") : "single-lane",
      ...(caseExecution && {caseExecution}),
      ...(inspectionOnly && {inspectionOnly}),
      id,
      created: now(),
      mode,
      fixture,
      graders: pinnedGraders,
      ...(original?.taskAnswerDecisionGraderIds && {taskAnswerDecisionGraderIds:original.taskAnswerDecisionGraderIds}),
      title: pack?.kind==="reference" ? dataset?.metadata.family ?? pack.title : pack?.title || approved?.title || "Quick compare",
      approvedPromptId: approved?.id ?? null,
      approvedPrompt: approved,
      objective: approved?.objective ?? pack?.description ?? null,
      effectiveSystem,
      datasetScorer,
      promptSource: fixture ? "recorded" : approved ? "approved-variant" : "dataset",
      tokenBudget: { inputCap: caps.inputCap ?? null, outputCap: caps.outputCap ?? null },
      pack,
      datasetId: dataset?.id ?? null,
      industry: dataset?.metadata?.industry ?? approved?.domain ?? null,
      datasetMetadata: dataset?.metadata ?? null,
      datasetVersion: first.dataset_version ?? null,
      split: first.split ?? null,
      caseIds,
      ...(variationPairs?.length && {gdpvalVariationPairs:variationPairs}),
      candidates,
      policyHash: original ? original.policyHash : pack ? hash([pack, scorerDigest, datasetScorer, pinnedGraders.map(g=>g.id)]) : null,
      ...(pinnedVisual.length && {visualEvidence:pinnedVisual}),
      promptHash,
      caseSetHash,
      prompt: mode === "quick" ? prompt ?? null : null,
      invocations: candidates.map((c) => ({
        candidateId: c.id,
        adapter:
          c.provider==="d1-omni" ? d1Panel.operation+" · MLX-VLM native decisions" :
          c.provider==="alpamayo" ? "Alpamayo local scene understanding" :
          pinnedVisual.length===rows.length ? "LM Studio visual chat completions" :
          pinnedVisual.length ? "LM Studio text and visual inference by case" :
          c.provider === "lmstudio" && c.loaded && this.adapters.checkInputBudget
            ? "LM Studio SDK · verified model template"
            : c.provider === "lmstudio" && mode === "dataset" && c.nativeChat
            ? "LM Studio native chat"
            : c.provider === "lmstudio"
              ? "LM Studio chat completions"
              : c.provider,
        template: c.provider==="d1-omni" ? "Native decision questions" : c.kind==="agent" ? "Agent host configuration" : fixture ? null : "Runtime model chat template",
        reasoning: c.provider==="d1-omni" ? "Native visual decisions" : pinnedVisual.length ? "See each case guardrail" : c.kind==="agent" ? "Agent host configuration" : reasoningPolicy(c, {
          mode, outputCap: caps.outputCap, structured: outputSchema, verifiedAdapter: !!this.adapters.checkInputBudget,
        }),
      })),
      outputPolicy: fixture || !generationLanes.length ? null : {...(d1Vision && {candidateIds:generationLanes.map(c=>c.id)}),mode:caps.outputCap == null ? "automatic" : "explicit", automaticTarget:autoOutputTarget, providerFallback:providers.settings.maxTokens},
      parameters: fixture || !generationLanes.length ? {} : { ...providers.settings, ...requestedSampling, maxTokens: caps.outputCap ?? original?.parameters?.maxTokens ?? providers.settings.maxTokens },
      device: {
        platform: os.platform(),
        arch: os.arch(),
        release: os.release(),
      },
      animation: !!animation,
      ...(hostedDecision && {hostedDecisionApproved: true}),
      replayHash: fixture ? hash(replay) : null,
      parentId: repeatOf || parentId || null,
    };
    let needsReview=false;
    const insertRun = () => {
      if (!original) {
        const selected = new Set(manifest.graders.map(g=>g.id));
        const addedDefaults = defaults.filter(g=>!selected.has(g.id));
        manifest.graders = [...manifest.graders, ...addedDefaults];
        const taskAnswerIds = addedDefaults.filter(g=>g.type==="decision").map(g=>g.id);
        if (taskAnswerIds.length) manifest.taskAnswerDecisionGraderIds = taskAnswerIds;
        // Structural diagnostics are pinned and exported, but do not change the business scoring policy.
        if (pack && defaults.some(g=>g.type==="opik-metric" || g.type==="decision")) {
          const quality = manifest.graders.filter(g=>!g.library?.automatic);
          const policy = [pack, scorerDigest, datasetScorer, quality.map(g=>g.id)];
          manifest.policyHash = hash(taskAnswerIds.length ? [...policy,{taskAnswerDecisionGraderIds:taskAnswerIds}] : policy);
        }
      }
      const bundledSubject=approved?.bundledPanel===true ? approved.id :
        dataset && (pagedFacts?.bundled ?? Iterator.from(rows).some(row=>isRecord(row.source_locator) && row.source_locator.kind==="bundled-panel-v1")) ? dataset.id : null;
      if(bundledSubject && manifest.graders.some(isPanelGrader))
        verifyExampleBindings(this.db,bundledSubject,manifest.caseIds,pinnedVisual);
      if(mode==="quick")checkTrajectoryCapability(manifest.graders);
      if(manifest.graders.some(isCompleteness))manifest.deliverableChecklistHashes=pagedFacts?.checklistHashes ?? Object.fromEntries(Iterator.from(rows).map(row=>{
        const checklist=completenessChecklist(pack ? {row,pack,approved} : {approved});
        if(!checklist)throw Error("Case "+row.case_id+": "+checklistHelp);
        return [row.case_id,hash(checklist)];
      }));
      if(repeat && (manifest.promptHash!==repeat.manifest.promptHash || manifest.caseSetHash!==repeat.manifest.caseSetHash ||
        hash(manifest.deliverableChecklistHashes ?? {})!==hash(repeat.manifest.deliverableChecklistHashes ?? {})))
        throw Error("The recorded task or grader checklist cannot be reproduced by this version. Customize the setup to start a new comparison.");
      const conflict=independentJudgeIssue(manifest.graders,this.servers.flatMap(s=>s.models),manifest.candidates);
      if(conflict)throw Error(conflict);
      const readiness=scoringOptions(manifest.graders,this.servers.filter(s=>s.online).flatMap(s=>s.models));
      const unavailable=Object.values(readiness.setupIssues)[0];
      if (unavailable) throw Error(unavailable);
      if (mode==="quick" && !inspectionOnly && approved) {
        const combined=!!outcomeRubric || !!repeat && manifest.graders.some(g=>g.origin?.promptId===approved.id && !g.origin.measure);
        const issue=quickVerdictIssue(approved,manifest.graders,manifest.measureGraders,combined);
        if (issue) throw Error(issue);
      }
      if(original && scorecard)throw Error("A case rerun uses its original scorecard.");
      if(original?.scorecard)manifest.scorecard=original.scorecard;
      else if(scorecard){
        manifest.scorecard=pinScorecard(scorecard,manifest);
        manifest.policyHash=hash([manifest.policyHash,manifest.scorecard.id]);
      }
      // Preserve stored marks while separating new structured grading from historical last-key-wins results.
      if (original?.structuredAnswerPolicy || manifest.graders.some(g=>g.type==="field") ||
          (datasetScorer==="exact-reference" && (pagedFacts?.structured ?? Iterator.from(rows).some(row=>typeof row.reference!=="string")))) {
        manifest.structuredAnswerPolicy=structuredAnswerPolicy;
        if (!original?.structuredAnswerPolicy) manifest.policyHash=hash([manifest.policyHash,structuredAnswerPolicy]);
      }
      needsReview=preview && (pinnedVisual.length>0 || hasAgent || manifest.graders.some(g=>g.judge || g.type==="decision"));
      if(needsReview)return;
      if(checked){
        if(checked.signature!==judgeSetupSignature(manifest.graders))throw Error("The selected judges changed during the readiness check. Review setup and try again.");
        const skipped=manifest.graders.flatMap(g=>{
          const issue=checked.issues.get(judgeRouteKey(g) ?? "");
          return issue ? [{graderId:g.id,issue}] : [];
        });
        if(skipped.length)manifest.skippedJudges=skipped;
      }
      this.db.prepare("INSERT INTO runs VALUES(?,?,?,?)").run(id, manifest.created, "queued", JSON.stringify(manifest));
      if(!manifest.fixture)this.postRun?.admit(id);
      const lineage=this.series.lineages.register(manifest,repeatOf || parentId || lineageParentId,dispatchRequest,fingerprint);
      manifest.parentId=lineage.parentRunId;
      if(workbenchDraftId && dispatchRequest)advanceLaunchedDraft(this.db,workbenchDraftId,dispatchRequest,id,mode,!!repeat);
      // Retain the legacy Quick repeat field for existing desktop readers and saved-run exports.
      if(repeat)manifest.repeatSeriesId=lineage.seriesId;
      this.db.prepare("UPDATE runs SET manifest=? WHERE id=?").run(JSON.stringify(manifest),id);
    };
    if (mode === "quick") {
      if(!approved)throw Error("Choose an approved Quick compare prompt.");
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const models=this.servers.flatMap(s=>s.models);
        if(dispatchRequest){
          const previous=acceptedRequest();
          if(previous){this.db.exec("COMMIT");return previous;}
        }
        if(repeat){
          manifest.measureGraders=repeat.manifest.measureGraders;
        } else if(measureGraders===undefined)manifest.graders=this.graders.resolveQuick(approved,manifest.graders,outcomeRubric,models,observesActions);
        else {
          const resolved=this.graders.resolveMeasureGraders(approved,manifest.graders,measureGraders,models,observesActions);
          manifest.graders=resolved.graders;
          manifest.measureGraders=resolved.mappings;
          if(manifest.graders.some(g=>g.type==="decision" && g.decision.provider==="openrouter")){
            if(allowHostedDecision!==true)throw Error("Confirm the OpenRouter decision grader and the evidence it will receive for this run.");
            manifest.hostedDecisionApproved=true;
          }
        }
        if(quickGdpval && caseJudgeId && !original){
          const judge=gdpvalJudgeSpec(models.find(model=>model.id===caseJudgeId));
          manifest.graders.push(judge);
          manifest.measureGraders=approved.metricCriteria?.map(({metric,criterion})=>({metric,criterion,graderId:judge.id,graderVersion:judge.version,reason:null}));
        }
        const checks=[...manifest.graders,...defaults];
        const inspectionChecks=checks.filter(isInspectionCheck);
        for(const g of inspectionChecks){
          if(sourcedInspection && inspectionSourceConflict(inspection))throw Error("The supplied inspection reference disagrees with the approved inspection source. Review the task or its expected answer before GO.");
          const issue=inspectionSchemaIssue(g,approved.outputSchema,sourcedInspection?starterInspectionV1:inspection);
          if(issue)throw Error(issue);
          if(!sourcedInspection && !hasInspectionReferenceFor(g,inspection))throw Error(inspectionEvidenceHelp(g));
        }
        const needsInspection=inspectionChecks.length>0 && !sourcedInspection;
        const references=checks.filter(g=>!isInspectionCheck(g) && graderRequiredEvidence(g).includes("reference"));
        if(quickGdpval && references.some(g=>!isGdpvalJudge(g)))
          throw Error("The private GDPval criteria belong to its content judge. Choose a supplemental check that uses the task and answer.");
        if(references.some(isPanelGrader) && !hasPanelReference(facts))throw Error(panelReferenceHelp);
        if(references.some(g=>!hasExpectedAnswerFor(g,quickGradingReference(g,facts ?? null))))
          throw Error("Add an expected answer or verified facts for the selected grader before GO, or choose a check that uses the task and model answer alone.");
        if(key?.inspection && !needsInspection)throw Error("The selected graders already have inspection facts or do not use them. Remove the inspection section before GO.");
        if((key?.facts || (verifiedAnswer && !needsInspection)) && !references.length)
          throw Error("The selected graders do not use an expected answer in the verified facts section. Refresh the grading setup before GO.");
        insertRun();
        if(needsReview){this.db.exec("ROLLBACK");return {...manifest,agentInputs:pagedFacts?.agentInputs ?? agentCaseSizes(manifest,rows)};}
        if(repeat && manifest.repeatSeriesId){
          // Preserve the historical key format because series receipts fingerprint its exact representation.
          this.db.prepare("INSERT INTO quick_expected_answers SELECT ?,answer FROM quick_expected_answers WHERE run=?").run(id,repeat.manifest.id);
          this.db.prepare("INSERT INTO quick_case_answer_keys SELECT ?,facts,inspection FROM quick_case_answer_keys WHERE run=?").run(id,repeat.manifest.id);
        }
        if(quickGdpval && !inspectionOnly && !repeat && facts)this.db.prepare("INSERT INTO quick_case_answer_keys(run,facts) VALUES(?,?)").run(id,facts);
        if(key)this.db.prepare("INSERT INTO quick_case_answer_keys(run,facts,inspection) VALUES(?,?,?)").run(id,key.facts ?? null,key.inspection ?? null);
        if (verifiedAnswer) this.db.prepare("INSERT INTO quick_expected_answers(run,answer) VALUES(?,?)").run(id,verifiedAnswer);
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    } else {
      this.db.exec("BEGIN IMMEDIATE");
      try{
        if(dispatchRequest){
          const previous=acceptedRequest();
          if(previous){this.db.exec("COMMIT");return previous;}
        }
        insertRun();
        if(needsReview){this.db.exec("ROLLBACK");return {...manifest,agentInputs:pagedFacts?.agentInputs ?? agentCaseSizes(manifest,rows)};}
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    const job:Job = { id, mode, agentDataset, revision:0, controller: new AbortController(), partial: null,lanes:new Map() };
    this.jobs.set(id,job);
    job.done = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => this.execute(job, manifest, rows, replay,!!checked,pagedFacts?.agentInputs))
      .catch(() => {
        // Even the terminal database update can fail. Startup reconciles any still-open record.
        console.error("DASH could not persist the final state or report for run " + id + ".");
      })
      .finally(() => { this.jobs.delete(id); this.postRun?.wake(); });
    return id;
  }
  async execute(job:Job, m:CurrentManifest, rows:RunCaseRows, replay:Record<string,unknown>,judgesChecked=false,agentInputs?:AgentCaseSize[]):Promise<void> {
    await appMonitor.async("run.execute",()=>this.executeRun(job,m,rows,replay,judgesChecked,agentInputs),
      status=>status==="completed"?"success":status==="canceled"?"canceled":"failed");
  }
  private async executeRun(job:Job, m:CurrentManifest, rows:RunCaseRows, replay:Record<string,unknown>,judgesChecked:boolean,agentInputs?:AgentCaseSize[]) {
    const comparison:JudgeComparison={candidates:m.candidates,inventory:this.servers.flatMap(s=>s.models)};
    const fatal=new AbortController();
    const signal=AbortSignal.any([job.controller.signal,fatal.signal]);
    let expertFlags:ReturnType<typeof flaggedCases>|undefined;
    const fail=(error:unknown)=>{if(!fatal.signal.aborted)fatal.abort(error);};
    const overlapping=m.executionMode==="parallel-lanes" || m.executionMode==="parallel-cases";
    let nextResultIndex=0;
    const status = (value:RunStatus) => {
      try {
        if(value==="running")this.db.prepare("UPDATE runs SET status=? WHERE id=?").run(value,m.id);
        else this.db.prepare("UPDATE runs SET status=?,manifest=? WHERE id=?").run(value,JSON.stringify(m),m.id);
      }
      catch (cause) {throw new RunCheckpointError("DASH could not save the run status. Check available storage and workspace access.",{cause});}
    };
    const external=new RunAdapterTiming();
    const readiness=external.adapters(this.adapters,"readiness");
    const candidates=external.adapters(this.adapters,"candidate");
    const judges=external.adapters(this.adapters,"judge");
    const timing:NonNullable<RunManifest["harnessTiming"]>={};
    m.harnessTiming=timing;
    let preflightStart:number|undefined;
    let errors = 0;
    try {
      const writeResult=this.db.prepare(`INSERT INTO results VALUES(?,?,?,?)
        ON CONFLICT(run,candidate,case_id) DO UPDATE SET record=excluded.record`);
      const writeGradingTiming=this.db.prepare("UPDATE results SET record=json_set(record,'$.dashEvaluation',json(?)) WHERE run=? AND candidate=? AND case_id=?");
      const addGradingTime=(result:RunResult,started:number,judge:boolean)=>{
        const elapsed=performance.now()-started;
        const timing=result.dashEvaluation ??= {};
        timing.gradingMs=(timing.gradingMs ?? 0)+elapsed;
        if(judge)timing.judgeGradingMs=(timing.judgeGradingMs ?? 0)+elapsed;
      };
      const saveResult=(result:RunResult)=>{
        try {
          // Case links use numeric indices. An earlier pending dispatch must not displace a visible result.
          if(overlapping && result.dispatchState!=="pending")result.finalizedIndex ??= nextResultIndex++;
          appMonitor.sync("case.checkpoint",()=>{
            const started=performance.now();
            writeResult.run(m.id,result.candidateId,result.caseId,JSON.stringify(result));
            // Only a later natural snapshot can include this completed write's measured duration.
            const timing=result.dashEvaluation ??= {};
            timing.checkpointMs=(timing.checkpointMs ?? 0)+(performance.now()-started);
            timing.checkpointWrites=(timing.checkpointWrites ?? 0)+1;
          });
          if (result.dispatchState!=="pending") job.revision++;
        } catch (cause) {
          const error=new RunCheckpointError("Could not persist a case checkpoint. The job stopped.",{cause});fail(error);throw error;
        }
      };
      status("running");
      job.revision++;
      preflightStart=performance.now();
      // Complete all lane/case checks before generating the first candidate response.
      type TimedDecision = GuardrailDecision & { checkMs:number };
      const decisions = new Map<string,Map<string,TimedDecision>>();
      const visuals=new Map(m.visualEvidence?.map(item=>[item.caseId,item.evidenceId]));
      if(m.visualEvidence?.length && !judgesChecked){
        await this.refreshUsing(readiness);
        this.checkVisualCandidates(m.candidates,m.visualEvidence);
        await this.verifyVisualFrames(m.visualEvidence,signal);
      }
      if(!judgesChecked){
        await this.checkAgentDeployments(m.candidates,signal,agentInputs ?? agentCaseSizes(m,rows),readiness.checkAgent);
        const checks=await external.directCallsDuring("readiness",()=>checkRunJudges(m.graders,readiness,signal,m.candidates));
        const issue=checks.warnings[0];
        if(issue)throw Error(issue.graders.join(", ")+" · "+(issue.issue==="native"?"Could not verify the local decision model. ":"")+judgeReadinessReasons[issue.issue]+" No candidate requests were sent.");
      }
      const skippedGraders=new Set(m.skippedJudges?.map(g=>g.graderId));
      if (!m.fixture) {
        for (const candidate of m.candidates) {
          if(candidate.kind==="agent")continue;
          const cases = new Map<string,TimedDecision>();
          decisions.set(candidate.id, cases);
          for (const row of rows) {
            signal.throwIfAborted();
            try {
              const checkStarted = performance.now();
              const decision = await assessCase({
                candidate, messages: candidateMessages(m, row), serializedCaseInput: !!m.pack && m.pack.kind !== "reference" && !row.prompt && !row.messages,
                mode: m.mode, structured: m.pack?.outputSchema ?? m.approvedPrompt?.outputSchema, budget: m.tokenBudget,
                defaultOutput: m.parameters.maxTokens ?? providers.settings.maxTokens,
                visualInput:visuals.has(row.case_id),checkInputBudget:readiness.checkInputBudget,signal,
              });
              cases.set(row.case_id, {...decision, checkMs:Math.round(performance.now()-checkStarted)});
            } catch (error) {
              if (error instanceof GuardrailError)
                m.guardrailFailure = { ...error.guardrail, candidateId: candidate.id, caseId: row.case_id };
              throw Error(candidate.model + " · " + row.case_id + " — " + errorMessage(error));
            }
          }
        }
      }
      timing.preflightMs=Math.round(performance.now()-preflightStart);
      preflightStart=undefined;
      const hasAgent=m.candidates.some(candidate=>candidate.kind==="agent");
      const usesJudge=(grader:GraderSpec)=>!!grader.judge || grader.type==="decision";
      const needsRuntimeIdentity=(grader:GraderSpec)=>hasAgent && usesJudge(grader);
      const gradeCase=async(scorer:GraderSpec,rec:RunResult,row:CaseRow)=>{
        if(skippedGraders.has(scorer.id))return;
        job.lanes.set(caseKey(rec.candidateId,row.case_id),{candidateId:rec.candidateId,caseId:row.case_id,text:"",startedAt:rec.trace.started,
          grading:{name:scorer.name,version:scorer.version,startedAt:now()}});
        job.revision++;
        const started=performance.now();
        try{
          const evidence=graderEvidence(m,row,rec,scorer.type==="catalog",scorer.id);
          if(m.mode==="quick" && graderRequiredEvidence(scorer).includes("reference"))
            evidence.reference=quickGradingReference(scorer,this.quickExpectedAnswer(m.id,scorer));
          await external.directCallsDuring("judge",()=>this.graders.record(scorer,evidence,{run:m.id,candidate:rec.candidateId,caseId:row.case_id},
            judges,signal,m.hostedDecisionApproved===true,comparison));
        } finally {
          // Includes evidence preparation, the grader path (possibly a model call), and assessment persistence.
          addGradingTime(rec,started,usesJudge(scorer));
          // Selected and deferred grades run after the answer checkpoint. Update only their measured evidence.
          try {writeGradingTiming.run(JSON.stringify(rec.dashEvaluation),m.id,rec.candidateId,rec.caseId);}
          catch { /* Optional timing cannot replace an answer or mask an assessment failure. */ }
        }
        job.revision++;
      };
      const runCase=async(c:Candidate,row:CaseRow,waitMs?:number)=>{
        if (signal.aborted) return;
        const trace:RunResult["trace"] = {
          id: randomUUID(),
          runId: m.id,
          candidateId: c.id,
          caseId: row.case_id,
          started: now(),
          steps: [],
        };
        const rec:RunResult = {
          ...(waitMs!==undefined && {dashQueue:{waitMs}}),
          candidateId: c.id,
          caseId: row.case_id,
          trace,
          output: null,
          score: null,
          error: null,
          telemetry: null,
        };
        const decision=decisions.get(c.id)?.get(row.case_id);
        const checkedInputTokens=decision?.receipt?.tokens;
        const lane:RunCandidatePartial={candidateId:c.id,caseId:row.case_id,startedAt:trace.started,text:"",...(checkedInputTokens!=null && {checkedInputTokens})};
        job.lanes.set(caseKey(c.id,row.case_id),lane);
        let observedOutput = false;
        if (!m.fixture) job.revision++;
        const key=c.kind==="agent"?this.agentEndpoints.keys.get(c.id):this.endpoints.keys.get(c.id);
        const captureReasoning=(turn:number,text:string,truncated=false)=>{
          if((key && text.includes(key)) || signal.aborted)return;
          try{this.providerReasoning.save(trace,turn,text,truncated);}
          catch{/* Storage is optional after the inference has been dispatched. */}
        };
        const candidateStep={at:now(),action:m.fixture ? "Read recorded fixture response" : "Invoke "+c.provider};
        trace.steps.push(candidateStep);
        try {
          if (m.fixture) {
            rec.output = JSON.stringify(replay[row.case_id]);
            observedOutput = typeof rec.output === "string";
          }
          else if(c.kind==="agent") {
            await executeAgentCase(c,candidateMessages(m,row),rec,candidates.invokeAgent,
              key,signal,()=>{
                saveResult(rec);
                if(rec.agent) {
                  const last=rec.agent.actions.at(-1);
                  lane.agentProgress={...lane.agentProgress,status:rec.agent.status,remoteRunId:rec.agent.remoteRunId,lastTool:last?.tool,lastPhase:last?.phase,
                    ...(rec.agent.remoteRunId && {checkpointAt:now()}),...(rec.agent.rateLimit && {rateLimit:rec.agent.rateLimit})};
                  job.revision++;
                }
              },c.provider==="pi"?captureReasoning:undefined,event=>{
                const progress=lane.agentProgress;
                if(!progress?.remoteRunId)return;
                if("contact" in event)progress.contact={...progress.contact,...event.contact};
                else progress.work=event.work;
              });
            observedOutput=rec.output!=null;
            if(rec.error)throw Error(rec.error);
            if(rec.output && m.approvedPrompt?.outputSchema) {
              rec.structuredOutputCheck=checkStructuredOutput(rec.output,m.approvedPrompt.outputSchema);
              trace.steps.push({at:now(),action:rec.structuredOutputCheck.valid ? "Approved JSON contract passed" : "Approved JSON contract failed"});
            }
          }
          else {
            if(!decision || c.provider==="fixture")throw Error("Missing dispatch plan");
            const { receipt: inputBudget, guardrail, preparedMessages } = decision;
            const messages = preparedMessages ?? candidateMessages(m, row);
            rec.guardrail = guardrail;
            trace.steps.unshift({ at: trace.started, action: "Check model capacity", guardrail });
            if (inputBudget) rec.inputBudget = { cap: m.tokenBudget.inputCap, tokens: inputBudget.tokens, source: inputBudget.source };
            const powerUnavailable=()=>trace.steps.push({ at:now(),action:"Device power measurement unavailable" });
            let finishPower:Awaited<ReturnType<typeof startPower>>|undefined;
            if(!overlapping) {
              try {finishPower=await this.powerSampler();} catch {powerUnavailable();}
            }
            let observing=true;
            let lastCheckpoint=-Infinity;
            // The native SDK catches exceptions from fragment handlers. A request-local
            // signal retains the first storage error even when the adapter later resolves.
            const checkpointAbort = new AbortController();
            try {
              signal.throwIfAborted();
              const evidenceId=visuals.get(row.case_id);
              const visualFrames=evidenceId ? this.visualEvidence.readFrames(evidenceId) : undefined;
              rec.dispatchedMessages = messages;
              rec.dispatchState = "pending";
              saveResult(rec);
              const response = await appMonitor.async("model.infer",()=>candidates.invoke(c, messages, {
                observeStart: true,
                ...(visualFrames && {visualFrames}),
                ...(c.provider!=="alpamayo" && c.provider!=="d1-omni" && {sampling:savedSampling(m.parameters)}),
                signal: AbortSignal.any([signal, checkpointAbort.signal]),
                apiKey: key,
                ...(c.provider==="lmstudio" && {onProviderReasoning:(turn:number,text:string,truncated?:boolean)=>{
                  if(observing && turn===1)captureReasoning(turn,text,truncated);
                }}),
                ...(m.pack && m.pack.kind !== "reference" && m.effectiveSystem && {sharedScenarioSystem:m.effectiveSystem}),
                ...(guardrail.outputReserve!==null && {maxTokens:guardrail.outputReserve}),
                inputBudget,
                structured: m.pack?.outputSchema ?? m.approvedPrompt?.outputSchema,
                ...(m.approvedPrompt?.outputSchema && {strictSchema:true}),
                onCandidateUsage: observed => {
                  if (!observing || signal.aborted) return;
                  lane.usage=mergeCandidateUsage(lane.usage,observed);
                },
                onText: text => {
                  if (!observing || signal.aborted) return;
                  if (job.mode==="quick") lane.text=text;
                  rec.output=text;
                  // Store the first visible response and at most one update per second.
                  const elapsed=performance.now();
                  if (elapsed-lastCheckpoint>=1000) {
                    try {
                      saveResult(rec);
                      lastCheckpoint=elapsed;
                    } catch (error) {
                      observing=false;
                      checkpointAbort.abort(error);
                    }
                  }
                },
              }).catch((error:unknown) => {
                if (!(error instanceof ConfirmedInputMismatch)) throw error;
                const confirmed=error.response;
                if (inputBudget && c.provider==="lmstudio" && confirmedInputFitsBudget(guardrail,confirmed))
                  return {...confirmed,telemetry:{...confirmed.telemetry,input_count_difference_within_budget:true as const}};
                rec.error=error.message;
                return confirmed;
              }),result=>rec.error || !result.output.trim()?"failed":"success",job.controller.signal);
              checkpointAbort.signal.throwIfAborted();
              observing=false;
              trace.finished=now();
              delete rec.dispatchState;
              rec.output=response.output;
              if(response.panelDecision)rec.panelDecision=response.panelDecision;
              observedOutput=true;
              rec.finishReason=response.finishReason ?? null;
              rec.reportedFinishReason=response.reportedFinishReason === undefined ? rec.finishReason : response.reportedFinishReason;
              rec.telemetry=response.telemetry && {...response.telemetry, guardrail_ms:decision.checkMs};
              if(overlapping && rec.telemetry)delete rec.telemetry.device_power;
              if (m.tokenBudget.inputCap != null && (response.telemetry?.input_tokens ?? 0) > m.tokenBudget.inputCap)
                rec.error??="The runtime reported input usage above the approved cap.";
              else if (guardrail.outputReserve!==null && (response.telemetry?.output_tokens ?? 0) > guardrail.outputReserve)
                rec.error??=`The runtime reported ${response.telemetry.output_tokens} output tokens above its ${guardrail.outputReserve}-token allocation.`;
              else if (guardrail.outputReserve!==null && rec.finishReason === "length") rec.error??=lengthFailure(guardrail, rec.telemetry);
              else if (!rec.output.trim()) rec.error??="Provider completed without visible response content.";
              if (!rec.error && m.approvedPrompt?.outputSchema) {
                rec.structuredOutputCheck=checkStructuredOutput(rec.output,m.approvedPrompt.outputSchema);
                trace.steps.push({at:now(),action:rec.structuredOutputCheck.valid ? "Approved JSON contract passed" : "Approved JSON contract failed"});
              }
              // A confirmed answer belongs on disk before any sensor read, grader, or report.
              saveResult(rec);
              if (rec.error) throw Error(rec.error);
            } catch (error) {
              observing=false;
              checkpointAbort.signal.throwIfAborted();
              if (error instanceof RunCheckpointError) throw error;
              if(error instanceof ProviderRejectedError && error.rateLimit)rec.rateLimit=error.rateLimit;
              if (rec.dispatchState === "pending") {
                if ((error instanceof ProviderRejectedError || error instanceof ProviderPreflightError) && rec.output == null) {
                  trace.finished=now();
                  delete rec.dispatchState;
                  if (error instanceof ProviderPreflightError) {
                    candidateStep.action="Prepare candidate request";
                    delete rec.dispatchedMessages;
                    trace.steps.push({at:now(),action:"The runtime check ended before candidate inference was sent"});
                  }
                  rec.error=error.message;
                } else {
                  rec.dispatchState=job.controller.signal.aborted ? "canceled" : "interrupted";
                  rec.error=job.controller.signal.aborted ? "Observation canceled after dispatch. The final candidate response is unknown." :
                    "Observation interrupted after dispatch. The final candidate response is unknown.";
                  trace.steps.push({at:now(),action:"DASH stopped observing this request"});
                  if (!signal.aborted && error instanceof ProviderFailure)
                    trace.steps.push({at:now(),action:publicProviderError(error.message)});
                }
                saveResult(rec);
              }
              throw error;
            } finally {
              if (finishPower) {
                try { rec.telemetry={...rec.telemetry,device_power:await finishPower()}; }
                catch { powerUnavailable(); }
              }
            }
          }
          if (!signal.aborted && rec.output!==null && m.pack && m.datasetScorer !== "selected-graders") {
            const started=performance.now();
            try {
              const output=rec.output, pack=m.pack;
              if (m.datasetScorer === "exact-reference") rec.score = await appMonitor.async("grader.evaluate",()=>exactReference(row,output));
              else if(pack.kind !== "reference") rec.score = appMonitor.sync("grader.evaluate",()=>grade(pack,row,output));
              trace.steps.push({at:now(),action:"Grade with " + m.pack.scorer});
            } catch {
              rec.gradingError="The pinned dataset scorer could not evaluate this case. Check the reference and scorer revision.";
              trace.steps.push({at:now(),action:rec.gradingError});
            } finally {
              if(m.datasetScorer==="exact-reference" || m.pack.kind!=="reference")addGradingTime(rec,started,false);
            }
          }
        } catch (e) {
          if (e instanceof RunCheckpointError) throw e;
          if (signal.aborted && !rec.dispatchedMessages && !trace.finished) return;
          errors++;
          rec.error ??= errorMessage(e);
        }
        if (!rec.dispatchState) trace.finished ??= now();
        saveResult(rec);
        if (!signal.aborted && (observedOutput || rec.agent?.remoteRunId)) {
          for (const scorer of m.graders || []) {
            if (signal.aborted) break;
            const actionOnly=scorer.type==="trajectory" && !!rec.agent?.remoteRunId;
            if (needsRuntimeIdentity(scorer) || (!actionOnly && (!observedOutput || (rec.error && !scorer.library?.automatic)))) continue;
            await gradeCase(scorer,rec,row);
          }
        }
      };
      const observeCase=async(candidate:Candidate,row:CaseRow,waitMs?:number)=>{
        try {await runCase(candidate,row,waitMs);}
        catch(error){fail(error);}
        finally {job.lanes.delete(caseKey(candidate.id,row.case_id));job.revision++;}
      };
      let finishShared:Awaited<ReturnType<typeof startPower>>|undefined;
      if(overlapping && !m.candidates.some(c=>c.kind==="agent") && !signal.aborted) {
        try {finishShared=await this.powerSampler(undefined,1000,"aggregate");} catch { /* No host observation available. */ }
      }
      try {
        if(m.caseExecution){
          const {runCaseQueue,CaseQueueWorkspace}=await import("./effect-case-queue.mjs");
          const workspace=this.queueWorkspace ??= new CaseQueueWorkspace();
          const candidates=new Map(m.candidates.map(candidate=>[candidate.id,candidate]));
          const cases=Array.isArray(rows)?new Map(rows.map(row=>[row.case_id,row])):rows;
          const alreadyRecorded=this.db.prepare("SELECT 1 FROM results WHERE run=? AND candidate=? AND case_id=?");
          const queueFailure=()=>fail(new RunCheckpointError("DASH could not schedule the remaining cases. Check the workspace storage and reopen the saved results."));
          try {
            await runCaseQueue({databaseFile:this.file,runId:m.id,caseIds:m.caseIds,targets:m.caseExecution.targets,
              workspace,workspaceLimit:m.caseExecution.workspaceLimit,
              limit:m.caseExecution.limit,signal,onReady:()=>{job.caseQueueReady=true;job.revision++;}},async(candidateId,caseId,waitMs)=>{
              const candidate=candidates.get(candidateId),row=cases.get(caseId);
              if(!candidate || !row)throw Error("Queued case does not match the approved evaluation.");
              // A durable checkpoint proves an attempt already entered the runner.
              // Redelivery must never submit its candidate or append its grader receipts a second time.
              if(alreadyRecorded.get(m.id,candidateId,caseId))return;
              appMonitor.recordCaseQueueWait(m.caseExecution!.limit,waitMs);
              await observeCase(candidate,row,waitMs);
            },queueFailure);
          } catch {
            if(!signal.aborted)queueFailure();
            signal.throwIfAborted();
          } finally {job.caseQueueReady=false;job.revision++;}
        } else {
          await Promise.allSettled(m.candidates.map(async candidate=>{
            for(const row of rows){
              if(signal.aborted)break;
              await observeCase(candidate,row);
            }
          }));
        }
        fatal.signal.throwIfAborted();
      } finally {
        if(finishShared) {
          try {
            const p=await finishShared();
            m.sharedDevicePower={scope:p.scope,source:p.source,samples:p.sampleCount ?? p.samples.length,average_w:p.average_w,peak_w:p.peak_w,
              sampled_seconds:p.sampled_seconds,estimated_energy_j:p.estimated_energy_j};
          } catch { /* Missing sensor data cannot invalidate saved candidate answers. */ }

        }
      }
      // A slower deployment may report the judge as its backing model after the
      // other lane answered. Gather all confirmed identities before any judge call.
      const deferred=m.graders.filter(needsRuntimeIdentity);
      if(deferred.length && !signal.aborted){
        const observations=this.db.prepare(`WITH cases AS (SELECT record FROM results WHERE run=?)
          SELECT json_extract(record,'$.agent.runtime.provider') AS provider,json_extract(record,'$.agent.runtime.model') AS model
          FROM cases WHERE json_type(record,'$.agent.runtime')='object'
          UNION SELECT json_extract(turn.value,'$.runtime.provider'),json_extract(turn.value,'$.runtime.model')
          FROM cases,json_each(record,'$.agent.turns') AS turn WHERE json_type(turn.value,'$.runtime')='object'`).all(m.id);
        comparison.agentRuntimes=observations.flatMap(({provider,model})=>typeof provider==="string" && typeof model==="string"?[{provider,model}]:[]);
        const read=this.db.prepare("SELECT record FROM results WHERE run=? AND candidate=? AND case_id=?");
        const gradingLease=m.caseExecution && this.queueWorkspace?.open(this.file,m.caseExecution.workspaceLimit,m.id);
        try{
          for(const c of m.candidates){
            try{
              for(const row of rows){
                if(signal.aborted)break;
                job.lanes.clear();
                const saved=read.get(m.id,c.id,row.case_id);if(!saved)continue;
                const result=decodeResult(saved.record,m.candidates);
                if(result.output===null || result.dispatchState)continue;
                for(const grader of deferred){
                  if(signal.aborted)break;
                  if(!result.error || grader.library?.automatic){
                    const grade=()=>gradeCase(grader,result,row);
                    if(gradingLease)await gradingLease.withSlot(grade,signal);
                    else await grade();
                  }
                }
              }
            }finally{job.lanes.clear();job.revision++;}
          }
        }finally{await gradingLease?.release();}
      }
      if (!isLargeRun(m) && !m.fixture && !errors && !signal.aborted && typeof this.adapters.reportStage === "function") {
        const started=performance.now();
        try {
          const completed:RunData = { ...this.detail(m.id), status: "completed" };
          await this.reports.finalize(completed, external.adapters(this.adapters,"report"), signal, stage => {
            job.partial = { stage, text: "" };
            job.revision++;
          });
        } finally { timing.reportMs=Math.round(performance.now()-started); }
      }
      if(!isLargeRun(m) && !signal.aborted && !m.fixture && this.adapters.expertLogStage){
        const started=performance.now();
        try{
          expertFlags=flaggedCases({...this.detail(m.id),status:errors?"failed":"completed"});
          if(expertFlags.length){
            job.partial={stage:"Domain expert reviewing below-threshold scores",text:""};job.revision++;
            await consultExpert(expertFlags,this.workflow.roles(),this.servers,external.adapters(this.adapters,"expertReview"),signal);
          }
        }catch{ /* The original results remain authoritative. Unavailable advice uses the local scoring rule. */ }
        finally { timing.expertReviewMs=Math.round(performance.now()-started); }
      }
      Object.assign(timing,external.finish());
      status(signal.aborted ? "canceled" : errors ? "failed" : "completed");
    } catch (e) {
      Object.assign(timing,external.finish());
      if(preflightStart!==undefined)timing.preflightMs=Math.round(performance.now()-preflightStart);
      try {
        if (job.controller.signal.aborted && !fatal.signal.aborted && !(e instanceof RunCheckpointError) && !(e instanceof AssessmentStorageError)) status("canceled");
        else {
          m.error = errorMessage(e);
          this.db.prepare("UPDATE runs SET status='failed', manifest=? WHERE id=?").run(JSON.stringify(m), m.id);
        }
      } catch {
        this.unrecordedTerminals.add(m.id);
        throw new RunCheckpointError("DASH could not persist the terminal run status.");
      }
    }
    // Save the terminal report even if the user never opens the run. If this cache write fails,
    // the original case evidence and terminal status are durable and detail() can rebuild it.
    if(isLargeRun(m)){
      const terminal=statusValue(this.db.prepare("SELECT status FROM runs WHERE id=?").get(m.id)?.status);
      try{
        while(!this.exitSignal.signal.aborted && !advanceBatchSummary(this.db,this.expertLog,m,terminal)){
          await new Promise<void>(resolve=>setImmediate(resolve));
        }
      }catch{console.error("Batch summary indexing is pending. Open Expert Log to resume from the saved case page.");}
      return terminal;
    }
    const terminal=this.detail(m.id);
    try{this.expertLog.capture(m.id,expertFlags ?? flaggedCases(terminal));}
    catch{console.error("Expert Log indexing is pending. Open Expert Log to recover saved scores.");}
    try {this.series.completeRepeat(m.id);}
    catch {console.error("DASH saved the run; its version score receipts are pending.");}
    return terminal.status;
  }
  private legacyPartial(job:Job):RunPartial|null {
    if(job.partial)return job.partial;
    const lane=job.lanes.values().next().value;
    if(!lane)return null;
    const {startedAt,grading,...visible}=lane;
    return {...visible,...(grading && {grading:{name:grading.name,version:grading.version}})};
  }
  runLaneProgress(id:string,revision:number,cursors:RunLaneCursor[]):RunLaneProgress {
    const job=this.activeRun(id);
    if(!job || revision!==job.revision || cursors.length!==job.lanes.size)return {kind:"refresh"};
    const updates:Extract<RunLaneProgress,{kind:"lanes"}>["updates"]=[];
    const seen=new Set<string>();
    for(const cursor of cursors) {
      const key=caseKey(cursor.candidateId,cursor.caseId);
      const lane=job.lanes.get(key);
      if(!lane || seen.has(key) || cursor.offset>lane.text.length)return {kind:"refresh"};
      seen.add(key);
      const usage=lane.usage && lane.usage.revision!==cursor.usageRevision ? lane.usage : undefined;
      const text=job.mode==="quick" ? lane.text.slice(cursor.offset) : "";
      const contact=lane.grading ? undefined : lane.agentProgress?.contact;
      if(text || usage || contact)updates.push({...(contact && {contact}),candidateId:lane.candidateId,caseId:lane.caseId,...(text && {text}),...(usage && {usage})});
    }
    return {kind:"lanes",updates};
  }
  runProgress(id:string, revision:number, offset:number, usageRevision?:number):UiRunProgress {
    const job=this.activeRun(id);
    if (!job || job.revision!==revision) return {kind:"refresh"};
    const part=this.legacyPartial(job);
    if (!part || !("candidateId" in part)) return {kind:"unchanged"};
    const usage=usageRevision!==undefined && part.usage && part.usage.revision!==usageRevision ? {usage:part.usage} : {};
    if (job.mode==="quick") {
      if (offset>part.text.length) return {kind:"refresh"};
      if (offset<part.text.length) return {kind:"append",candidateId:part.candidateId,text:part.text.slice(offset),...usage};
    }
    return {kind:"unchanged",...usage};
  }
  stop(id:string) {
    const job=this.activeRun(id);
    if (!job) throw Error("This run is no longer active.");
    job.controller.abort();
  }
  visibleStatus(id:string,saved:RunStatus):RunStatus {
    return (saved==="queued" || saved==="running") && this.unrecordedTerminals.has(id) ? "interrupted" : saved;
  }
  requireIndependentJudge(grader:GraderSpec,candidates:readonly Candidate[],results:readonly RunResult[]=[]):JudgeComparison {
    const agentRuntimes=reportedAgentRuntimes(results);
    if(agentRuntimes.some(runtime=>judgeMatchesAgentRuntime(grader,runtime)))throw Error(agentJudgeConflict);
    const inventory=this.servers.filter(s=>s.online).flatMap(s=>s.models);
    const issue=judgeRegistrationIssue(grader,inventory) ?? independentJudgeIssue([grader],inventory,candidates);
    if(issue)throw Error(issue);
    return {inventory,candidates,agentRuntimes};
  }
  usesRunWindow(id:string):boolean {
    return !!this.db.prepare(`SELECT 1 FROM runs WHERE id=? AND ${pagedManifestFilter}`).get(id,largeRunCaseThreshold);
  }
  private largeRunRecord(id:string){
    const row=this.db.prepare(`SELECT manifest,status FROM runs WHERE id=? AND ${pagedManifestFilter}`).get(id,largeRunCaseThreshold);
    if(!row)return;
    const manifest=decodeManifest(row.manifest);
    if(manifest.id!==id)throw Error("The saved run identity does not match its manifest.");
    return {manifest,status:statusValue(row.status)};
  }
  async finishBatchSummary(id:string){
    const record=this.largeRunRecord(id);
    if(!record || record.status==="queued" || record.status==="running")return;
    // Older derived rollups can lack the counters needed to verify a CI gate. Replay their saved receipts.
    this.db.prepare(`DELETE FROM batch_evaluation_rollups WHERE run=? AND NOT EXISTS(
      SELECT 1 FROM batch_ci_coverage c WHERE c.run=batch_evaluation_rollups.run AND c.cursor=batch_evaluation_rollups.cursor
      AND (c.cursor<batch_evaluation_rollups.case_count OR c.coverage IS NOT NULL))`).run(id);
    this.exitSignal.signal.throwIfAborted();
    while(!advanceBatchSummary(this.db,this.expertLog,record.manifest,record.status)){
      await new Promise<void>(resolve=>setImmediate(resolve));
      this.exitSignal.signal.throwIfAborted();
    }
  }
  private expertRun(id:string,trace:string):RunData {
    const record=this.largeRunRecord(id);
    if(!record)return this.detail(id);
    const hits=this.db.prepare("SELECT case_id FROM results WHERE run=? AND CASE WHEN json_valid(record) THEN json_extract(record,'$.trace.id') END=? LIMIT 2").all(id,trace);
    const caseId=hits[0]?.case_id;
    if(hits.length!==1 || typeof caseId!=="string" || !record.manifest.caseIds.includes(caseId))throw Error("The selected receipt does not match a unique recorded case trace.");
    return readBatchCases(this.db,record.manifest,record.status,[caseId],batchConflictingGraders(this.db,record.manifest));
  }
  private expertCase(run:RunData,caseId:string,graderId:string):CaseRow|undefined {
    const m=run.manifest;
    if(m.datasetId)return this.datasetCase(m.datasetId,caseId) ?? undefined;
    const grader=m.graders.find(value=>value.id===graderId);
    const answer=this.quickExpectedAnswer(m.id,grader);
    return {case_id:caseId,...(answer!==null && {reference:grader?quickGradingReference(grader,answer):answer})};
  }
  expertReceipt(request:unknown) {
    return this.expertLog.receipt(request,(id,trace)=>this.expertRun(id,trace),(run,id,grader)=>this.expertCase(run,id,grader));
  }
  saveExpertFeedback(request:unknown) {
    return this.expertLog.saveFeedback(request,(id,trace)=>this.expertRun(id,trace),(run,id,grader)=>this.expertCase(run,id,grader));
  }
  async reviewSavedCase(raw:unknown) {
    const request=reviewRequest.parse(raw);
    if(this.active)throw Error("Wait for the active evaluation to finish before reviewing saved answers.");
    const run=this.detail(request.run);
    if(!run.manifest.caseIds.includes(request.caseId))throw Error("Choose a case from this run.");
    const original=run.manifest.graders.find(g=>g.id===request.grader);
    if(request.gdpvalJudgeId && (!original || !isGdpvalJudge(original) || request.expectedAnswer || request.allowHostedDecision))
      throw Error("Choose the published GDPval grader from this run and its saved criteria for a local judge review.");
    if(request.gdpvalJudgeId && run.results.some(result=>result.caseId===request.caseId &&
      run.manifest.candidates.some(candidate=>candidate.id===result.candidateId && candidate.kind==="agent") && !reportedAgentRuntimes([result]).length))
      throw Error("The agent did not report its serving model. DASH cannot verify an independent judge for this case.");
    if(!request.gdpvalJudgeId && original && run.report && canChallengeVerdict(run.report,run))
      throw Error("Choose a different grader version for this challenge. The original grades are already recorded.");
    const models=this.servers.filter(s=>s.online).flatMap(s=>s.models);
    const grader=request.gdpvalJudgeId ? gdpvalJudgeSpec(models.find(model=>model.id===request.gdpvalJudgeId)) : original ?? this.graders.get(request.grader);
    const comparison=this.requireIndependentJudge(grader,run.manifest.candidates,run.results);
    const problem=scoringOptions([grader],models).setupIssues[grader.id];
    if(problem)throw Error(problem);
    const row=run.manifest.datasetId ? this.datasetCase(run.manifest.datasetId,request.caseId) ?? undefined : {case_id:request.caseId};
    if(!row)throw Error("This case is missing from its saved dataset snapshot.");
    return this.withRuntimeUse(()=>this.scoreReviews.assess(request,run,grader,row,this.quickExpectedAnswer(request.run,grader),this.graders,this.adapters,comparison,this.exitSignal.signal));
  }
  detail(id:string):RunDetail {
    if(this.usesRunWindow(id))throw Error("Open the batch report in Run history. Use runWindow for the summary and runWindowCase for an individual trace.");
    const run = this.db
      .prepare("SELECT status,manifest FROM runs WHERE id=?")
      .get(id);
    if (!run) throw Error("Run not found");
    const savedStatus=statusValue(run.status);
    const status=this.visibleStatus(id,savedStatus);
    const manifest=decodeManifest(run.manifest);
    if(manifest.id!==id)throw Error("The saved manifest does not match the requested run ID. Check the workspace database before using this run.");
    if (status!==savedStatus) manifest.error="DASH stopped the job but could not save its final status. Check storage and workspace access. The last saved case records are available.";
    const terminal=status!=="queued" && status!=="running";
    const job=this.activeRun(id);
    const detail:RunData = {
      status,
      manifest,
      results: this.db
        .prepare("SELECT record FROM results WHERE run=? AND (? OR json_extract(record,'$.dispatchState') IS NOT 'pending') ORDER BY rowid")
        .all(id,Number(terminal))
        .map(r=>{
          const result=decodeResult(r.record,manifest.candidates);
          // A failed final SQLite update can leave only the pre-dispatch checkpoint readable.
          if (result.dispatchState==="pending") {
            result.dispatchState="interrupted";
            result.error=result.agent ? "Agent dispatch was recorded without a final answer. Check the saved host run before starting another attempt." :
              "Dispatch was checkpointed without a final response. The final candidate response is unknown.";
          }
          return result;
        }),
      assessments: this.graders.recorded(id),
      partial: job ? this.legacyPartial(job) : null,
    };
    if(manifest.executionMode==="parallel-lanes" || manifest.executionMode==="parallel-cases")
      detail.results.sort((a,b)=>(a.finalizedIndex ?? Number.MAX_SAFE_INTEGER)-(b.finalizedIndex ?? Number.MAX_SAFE_INTEGER));
    const runtimes=reportedAgentRuntimes(detail.results);
    const reviewGraders=terminal ? [...this.graders.list(),...manifest.graders] : manifest.graders;
    detail.assessments=excludeAgentJudgeConflicts(detail.assessments,reviewGraders,runtimes);
    const report=this.reports.get(detail);
    const savedReviews=report && (report.verdict==="incomplete" || report.verdict==="ungraded" || canChallengeVerdict(report,detail)) ? this.scoreReviews.list(id) : [];
    const key=manifest.mode==="quick" ? this.caseAnswerKey(id) : null;
    const quickFields=terminal && manifest.mode==="quick" ? {
      quickFieldGraderIds:this.graders.fieldGradersFor(decodeFieldAnswer(key?.facts ?? null)),
      hasInspectionReference:!!inspectionReference(key?.inspection),
      hasInspectionRangeReference:!!inspectionRangeReference(key?.inspection),
      hasSourcedInspectionDecision:manifest.industry==="Manufacturing" && detail.results.length>0 &&
        detail.results.every(r=>hasInspectionSource(r.dispatchedMessages,manifest.approvedPrompt?.objective,manifest.approvedPrompt?.simulation,manifest.approvedPrompt)),
    } : {};
    for(const item of savedReviews){
      if(!runtimes.length)break;
      item.grades=excludeAgentJudgeConflicts(item.grades,item.gdpvalReview?[item.gdpvalReview.grader]:reviewGraders,runtimes);
      if(item.grades.some(g=>g.judgeConflict)){
        item.finding={status:"inconclusive"};item.comparisonIssue=agentJudgeConflict;
      }
    }
    const conflictingReviewGraderIds=terminal && report && reviewGraders.length ? [...new Set([
      ...Object.keys(judgeConflictMap(reviewGraders,this.servers.flatMap(s=>s.models),manifest.candidates).judgeCandidateConflicts),
      ...reviewGraders.filter(g=>runtimes.some(runtime=>judgeMatchesAgentRuntime(g,runtime))).map(g=>g.id),
    ])] : undefined;
    const reviewModels=this.servers.filter(server=>server.online).flatMap(server=>server.models);
    const gdpvalReviewJudges=terminal && report && manifest.graders.some(isGdpvalJudge) ? reviewModels.flatMap(model=>{
      if(model.provider!=="lmstudio" && model.provider!=="ollama")return [];
      const pin=gdpvalJudgeSpec(model);
      if(runtimes.some(runtime=>judgeMatchesAgentRuntime(pin,runtime)) || independentJudgeIssue([pin],reviewModels,manifest.candidates) ||
        judgeRegistrationIssue(pin,reviewModels) || scoringOptions([pin],reviewModels).setupIssues[pin.id])return [];
      return [{id:model.id,model:model.model}];
    }):undefined;
    const lineage=this.series.lineages.forRun(id);
    const repeatSeriesId=manifest.mode==="quick"?lineage?.seriesId:undefined;
    const feedback=terminal && manifest.candidates.some(c=>c.kind==="agent") ? this.expertLog.feedbackTargets(id) : [];
    return {...detail,...(gdpvalReviewJudges && {gdpvalReviewJudges}),...(job && manifest.caseExecution && {caseQueueReady:job.caseQueueReady===true}),receivedAnswerCount:detail.results.filter(hasRecordedFinalAnswer).length,...(feedback.length && {smeFeedbackTargets:feedback}),...(lineage && {lineage}),...(repeatSeriesId && {repeatSeriesId}),...(terminal && this.reports.reviews(id)),...(conflictingReviewGraderIds && {conflictingReviewGraderIds}),liveLaneProgressVersion:1,candidatePartials:job?[...job.lanes.values()]:[],...quickFields,...reviewResults(detail,report,savedReviews),...(manifest.mode==="quick" && {hasQuickExpectedAnswer:!!key?.facts,hasPrivateQuickEvidence:!!key}),liveUsageVersion:1,liveRevision:job?.revision ?? null,report};
  }
  exportRun(id:string) {return this.exportSnapshot(this.detail(id));}
  opikPublicationIssue(id:string):string|undefined {
    // Native version edits and the checked export currently require a complete in-memory snapshot.
    // Count bytes in SQLite before decoding any material. A single selected case still publishes its full source dataset.
    const row=this.db.prepare(`SELECT json_array_length(r.manifest,'$.caseIds') AS assigned, d.id AS dataset,
        c.case_count AS sourceCases, octet_length(d.rows) AS sourceBytes, octet_length(r.manifest) AS manifestBytes
      FROM runs r LEFT JOIN datasets d ON d.id=json_extract(r.manifest,'$.datasetId')
      LEFT JOIN dataset_case_counts c ON c.dataset_id=d.id WHERE r.id=?`).get(id);
    if(!row)return;
    const count=Math.max(Number(row.assigned ?? 0),Number(row.sourceCases ?? 0));
    if(count>largeRunCaseThreshold)return "This evaluation stays local. Its full Opik publication covers "+count.toLocaleString("en-US")+
      " cases. This publisher supports snapshots of up to "+largeRunCaseThreshold+" cases. To publish a new evaluation, use a smaller dataset snapshot.";
    const total=this.db.prepare(`SELECT
      COALESCE((SELECT SUM(octet_length(body)) FROM paged_dataset_cases WHERE dataset_id=?),0) +
      COALESCE((SELECT SUM(octet_length(record)) FROM results WHERE run=?),0) +
      COALESCE((SELECT SUM(octet_length(record)) FROM assessments WHERE run=?),0) AS bytes`).get(row.dataset,id,id);
    if(Number(row.sourceBytes)+Number(row.manifestBytes)+Number(total?.bytes)>32*1024*1024)
      return "This evaluation stays local. Its source and saved records exceed the publisher’s 32 MiB input budget. To publish a new evaluation, use a smaller dataset snapshot.";
    return undefined;
  }
  opikRun(id:string,destination:string) {
    const detail=this.detail(id),snapshot=this.exportSnapshot(detail);
    // Both arrays follow the original case order; no second read of mutable run state is required.
    return {...snapshot,results:snapshot.results.map((result,index)=>result.agent ?
      {...result,opikAgentTools:opikAgentTools(detail.results[index],destination)} : result)};
  }
  private exportSnapshot(detail:RunDetail) {
    const {status}=detail;
    const {results,report,manifest,assessments}=exportDiagnostics(detail);
    const ids=new Set(manifest.caseIds);
    const paged=manifest.datasetId?openPagedCases(this.db,manifest.datasetId):undefined;
    return {
      format: "dash-run/1",
      ...(detail.lineage && {lineage:detail.lineage}),
      report,
      assessments,
      status,
      manifest,
      results,
      cases:paged?manifest.caseIds.flatMap(id=>{const row=paged.get(id);return row?[row]:[];}):
        manifest.datasetId?this.dataset(manifest.datasetId).rows.filter(row=>ids.has(row.case_id)):[],
    };
  }
}
