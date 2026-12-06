import type {UiAnswerKeyProposal, UiPlatformActor} from "../contracts/index.cjs";
import {draftCaseAnswer} from "./case-answer-drafter.cjs";
import {approvedBusiness,criteriaBasis,criteriaRequest,inheritedBusiness,retainsSource,withinPublishedBasis} from "./objective-criteria.cjs";
import {evidencedAudit,scenarioBusiness,simulationAuditSchema,scorableSuggestion,businessRows,challengeRows,combineMeasures,fallbackBusiness,reviewedPairs,simulationMeasures,validateReviewedMeasures,type SimulationMeasure,type SimulationResult} from "./simulation-measures.cjs";
import {applyPlanningAnswers,planningAnswers,SceneVariations,clarification,obviousClarification,hasDraftFocus,explicitVisualRequest,planPublicScene,sceneBelongsToCase,type Scene,type SimulationClarification} from "./simulation-scene.cjs";
import {authorCaseVariation,authorCaseVariationSet,type VariationKind,type PublicVariationTask} from "./occupational-variation.cjs";
import {writeSimulation,conflictingFacts,difficulties,exactSimulation,requireSimulationSource,simulationSource,type SimulationProposal} from "./quick-simulation.cjs";
import {asksForDecision,decisionField,proposeDecisionField,withDecisionEvidence} from "./quick-decision.cjs";
import {quickPromptRewrite,splitQuickObjective,splitReviewTask} from "./quick-prompt-rewrite.cjs";
import {quickStarterFor} from "./domain-starters.cjs";
import {alignIntervalProposal,declaredOutputKeys,declaredPlannerFields,proposedOutputSchema} from "./quick-declaration.cjs";
import {decodeQuickOutputSchema, decodeQuickTaskInput, schemaFromFields, inputsFromTask, reviewProposedFields, plannerFieldNotesSchema, plannerFieldsSchema, plannerInputsSchema, type QuickOutputSchema, type QuickTaskInput} from "./quick-structure.cjs";
import {randomUUID} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {hash} from "./packs.cjs";
import {OccupationalProfiles} from "./occupational-profiles.cjs";
import {ExpertKnowledge} from "./expert-knowledge.cjs";
import {listOccupationalExperts,selectOccupationalExpert,occupationalExpertInstructions,type OccupationalExpertRoute} from "./occupational-experts.cjs";
import {consultDomainExpert,type ExpertLookupReceipt,type ExpertSearch} from "./expert-lookup.cjs";
import {expertInstructionsFor,reviewedLessonInstructions,selectReviewedLessons,RoleStore,transaction,type DomainRole} from "./domain-profiles.cjs";
import {bundledAgents,agentPin,isRecord,isDomain,type Domain,type AgentRegistry} from "../agents/registry.cjs";
import {isExternalOutcomeMetric,externalOutcomeAudit,instructionEcho,knownScorer,proposals,pairSelection,revisedDomainSelection,metricsAuditSchema,validateMetricAudit,type MetricAudit} from "./metric-audit.cjs";
import {candidateGuidance,inspectionCheck} from "./prompt-fidelity.cjs";
import {PlanningRoute,PlanningValidationFailure,repetitive,tokens,type PlannerAdapters,type PlannerOptions,type PlannerIdentity,type PlanningAttempt} from "./planner-routing.cjs";
import {required,optional,lines,cap,decodeRequest,decodeApprovedPrompt,type ApprovedPrompt,type DesignRequest,type DesignContext,type PlanningPurpose,type PlanningDomainSource,type ScenarioContract,type PromptDraft,type MetricSuggestion} from "./outcome-contracts.cjs";
export {decodeApprovedPrompt} from "./outcome-contracts.cjs";
export type {ApprovedPrompt,PromptDraft,DesignRequest,DesignContext,PlanningPurpose,MetricSuggestion} from "./outcome-contracts.cjs";
export type {DomainRole} from "./domain-profiles.cjs";
const string = { type: "string" };
const strings = { type: "array", minItems: 1, maxItems: 3, items: { type: "string", maxLength: 180 } };
function objectSchema(properties:Record<string,unknown>) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}
const routingChecks=new Map<string,Domain>([
  ["Check financial figures, disclosures, accounting or risk","Financial Services"],
  ["Check manufacturing processes, parts, lots or quality","Manufacturing"],
  ["General or unsupported task","General"],
]);
const routeSchema=objectSchema({check:{type:"string",enum:[...routingChecks.keys()]}});
const measureSchema = objectSchema({ requirements: strings, metrics: strings });
const expertSchema = objectSchema({ title: string, metrics: strings, requirements: strings });
const implementerSchema = objectSchema({ prompt: { type: "string", maxLength: 900 }, reason:{type:"string",maxLength:180} });
export function contractHash(pack:Pick<ScenarioContract,'id'|'system'|'outputSchema'|'metrics'>) {
  return hash({ id:pack.id, system:pack.system, outputSchema:pack.outputSchema, metrics:pack.metrics });
}
function datasetContext(request:DesignRequest, context:DesignContext) {
  if (request.mode === "quick") {
    if (request.datasetId) throw Error("Use a dataset run to attach a dataset.");
    return null;
  }
  const id = required(request.datasetId, "Dataset snapshot", 256);
  const pack = context?.pack;
  if (!pack || context.datasetId !== id) throw Error("Select a current dataset snapshot before drafting.");
  return {
    datasetId:id, packId:pack.id, contractHash:contractHash(pack), title:pack.title,
    description:pack.description, scorer:pack.scorer, system:pack.system, outputSchema:pack.outputSchema, metrics:pack.metrics,
    industry:context.industry ?? null, version:context.version ?? null, split:context.split ?? null,
  };
}
function occupationDomain(occupation:string|undefined, registry:AgentRegistry):Domain|undefined {
  if(!occupation)return;
  const selected=listOccupationalExperts(registry).find(agent=>agent.occupation===occupation);
  if(!selected)throw Error("Choose an occupational expert from the current catalogue.");
  return selected.domain;
}
function titleFor(raw:unknown, objective:string) {
  if (typeof raw === "string" && raw.trim() && raw.length <= 180 && !repetitive(raw)) return raw.trim();
  const sentence = objective.replace(/\s+/g, " ").trim();
  return sentence.length <= 96 ? sentence : sentence.slice(0, 95).trimEnd() + "…";
}
function measureLines(value:unknown, label:string) {
  const entries = lines(value, label);
  for (const entry of entries) {
    const namedMetric = label === "Expert metrics" && /^(precision|recall|latency|throughput|accuracy|mae|rmse|f1)$/i.test(entry);
    if (new Set(tokens(entry)).size < 2 && !namedMetric)
      throw Error(label + " must describe a meaningful measure or success condition");
  }
  return entries;
}
// Some small planners return a useful per-case criterion but copy an unrelated aggregate.
// A pass rate for that specific criterion has a defined numerator and denominator.
const commonMeasureWords = new Set(("a an and are as at by case cases count each for from in is it of on or per rate records " +
  "responses results share supplied that the their this to with answers candidate correctly correct applicable accuracy").split(" "));
function measureTerms(text:string) {
  return new Set(tokens(text).filter(t => t.length > 2 && !commonMeasureWords.has(t)).map(t => t.replace(/s$/, "")));
}
function evaluationMeasures(result:Record<string,unknown>, objective:string, requestedMetrics:string, domain:Domain, dataset:ReturnType<typeof datasetContext>, instructions:string[]):Findings {
  const original = measureLines(result?.requirements ?? result?.criteria, "Expert criteria");
  const criteria = [], omissions = [];
  for (const criterion of original) {
    try {
      if (instructionEcho(criterion,instructions)) { omissions.push("copied planning instructions"); continue; }
      const check = candidateGuidance(criterion,{objective,dataset,expert:true});
      if (check.omitted) omissions.push(...check.reasons);
      else criteria.push(check.text);
    } catch { omissions.push("an unsupported case rule"); }
  }
  let supplementSource;
  if (!criteria.length) {
    const supplement = inspectionCheck(domain,objective,dataset);
    if (supplement) { criteria.push(supplement.criterion); supplementSource = supplement.source; }
  }
  // A meaningful criterion can still be audited when its proposed aggregate is unusable.
  const proposed = Array.isArray(result.metrics) ? result.metrics.slice(0,8).map((v:unknown)=>
    typeof v==="string" && v.trim().length<=1000 && !repetitive(v) && new Set(tokens(v)).size>=2 ? v.trim() : "") : [];
  const metrics = criteria.map((criterion, index) => {
    const metric = proposed[index];
    if (!omissions.length && metric && proposed.length === criteria.length) {
      const terms = measureTerms(metric);
      const relevant = [...measureTerms([criterion, objective, requestedMetrics].join(" "))].some(t => terms.has(t));
      const aggregate = /\b(?:rate|ratio|share of|percentage|percent|fraction|proportion|count|number of|accuracy|precision|recall|coverage|per (?!share\b)\w+|false (?:accepts|releases))\b/i.test(metric);
      if (!/^(?:pass test|requirement|criterion)\b/i.test(metric) && aggregate && relevant &&
          /correct|accura|error|miss|false|true|match|precis|recal|support|cited|complet|cover|pass|agreement|verified/i.test(metric)) return metric;
      if (requestedMetrics && requestedMetrics.includes(metric)) return metric;
    }
    return "";
  });
  return { title:titleFor(result?.title, objective), metrics, requirements:criteria, ...(omissions.length && {criteriaReview:{omitted:original.length-(supplementSource ? 0 : criteria.length),reasons:[...new Set(omissions)],supplementSource}}) };
}
interface Findings {title:string;metrics:string[];requirements:string[];criteriaReview?:{omitted:number;reasons:string[];supplementSource?:string}}
function planningActor(pin:{id:string;version:number;hash:string;occupation?:string}):UiPlatformActor {
  return {id:pin.id,version:String(pin.version),hash:pin.hash,...(pin.occupation && {occupation:pin.occupation})};
}

interface CachedSuggestion {occupationalExpert?:OccupationalExpertRoute;expertLookup?:ExpertLookupReceipt;scope:string;domain:Domain;domainSource:PlanningDomainSource;expert:DomainRole;designer:PlannerIdentity;findings:Findings;metricAudit:MetricAudit[];auditDesigner:PlannerIdentity;planningAttempts:PlanningAttempt[]}
function decodeSaved(spec:unknown):ApprovedPrompt {
  if (typeof spec!=="string") throw Error("Invalid saved prompt.");
  return decodeApprovedPrompt(JSON.parse(spec));
}
export class OutcomeWorkflow {
  private readonly sceneVariations = new SceneVariations();
  private readonly drafts = new Map<string,PromptDraft>();
  private readonly suggestions = new Map<string,CachedSuggestion>();
  private readonly controllers = new Map<AbortController,string>();
  private readonly roleStore:RoleStore;
  readonly knowledge:ExpertKnowledge;
  readonly occupationalProfiles:OccupationalProfiles;
  constructor(private readonly db:DatabaseSync,private readonly adapters:PlannerAdapters,private readonly planning:PlannerOptions={},
              private readonly registry:AgentRegistry=bundledAgents,readonly expertSearch?:ExpertSearch) {
    this.roleStore=new RoleStore(db,registry);
    this.occupationalProfiles=new OccupationalProfiles(db,registry,this.roleStore.roles());
    this.knowledge=new ExpertKnowledge(db,this.roleStore,this.occupationalProfiles);
    db.exec("CREATE TABLE IF NOT EXISTS outcome_prompts(id TEXT PRIMARY KEY, family TEXT NOT NULL, version INTEGER NOT NULL, draft TEXT UNIQUE NOT NULL, approval_hash TEXT NOT NULL, spec TEXT NOT NULL, UNIQUE(family, version))");
  }
  preparedForSave(id:string):PromptDraft {
    const draft=this.drafts.get(id);
    if(!draft)throw Error("The generated prompt is no longer available to save. Return to the objective and prepare it again.");
    return draft;
  }
  restorePrepared(value:unknown,id:string,mode:string,datasetId:string):PromptDraft {
    if(!isRecord(value) || value.draftId!==id || value.mode!==mode || (value.datasetId ?? "")!==datasetId ||
      !(value.parentId===null || typeof value.parentId==="string"))throw Error("The saved prompt and evaluation setup disagree.");
    const {id:unusedId,familyId:unusedFamily,version:unusedVersion,...core}=decodeApprovedPrompt({...value,id,familyId:id,version:1},"draft");
    const draft:PromptDraft={...core,draftId:id,parentId:value.parentId};
    this.drafts.set(id,draft);
    if(this.drafts.size>64)this.drafts.delete(this.drafts.keys().next().value ?? "");
    return draft;
  }
  roles() {return this.roleStore.roles();}
  saveRole(input:unknown) {return this.roleStore.save(input);}
  get(id:unknown):ApprovedPrompt {
    const row = typeof id === "string" && this.db.prepare("SELECT spec FROM outcome_prompts WHERE id=?").get(id);
    if (!row) throw Error("This approved prompt could not be found. Refresh the prompt catalogue.");
    return decodeSaved(row.spec);
  }
  list() {
    return this.db.prepare("SELECT spec FROM outcome_prompts ORDER BY rowid DESC").all().map(row => decodeSaved(row.spec));
  }
  history(id:unknown) {
    const { familyId } = this.get(id);
    return this.db.prepare("SELECT spec FROM outcome_prompts WHERE family=? ORDER BY version").all(familyId).map(row => decodeSaved(row.spec));
  }
  async draftCaseAnswer(id:string,requestId:string):Promise<UiAnswerKeyProposal> {
    const approved=this.get(id),controller=new AbortController();
    this.controllers.set(controller,requestId);
    try {
      return await draftCaseAnswer(approved,this.adapters,this.registry.get("case-answer-drafter"),
        AbortSignal.any([controller.signal,AbortSignal.timeout(65000)]),this.planning.platformTraces,requestId);
    } finally {this.controllers.delete(controller);}
  }
  cancel(requestId?:string) {
    for (const [controller,id] of this.controllers) if(requestId===undefined || requestId===id)controller.abort();
  }
  design(input:unknown,context?:DesignContext,purpose?:"draft"|"generate"):Promise<PromptDraft>;
  design(input:unknown,context:DesignContext,purpose:"suggest"):Promise<MetricSuggestion>;
  design(input:unknown,context:DesignContext,purpose:PlanningPurpose):Promise<PromptDraft|MetricSuggestion>;
  async design(input:unknown, context:DesignContext = {}, purpose:PlanningPurpose = "draft"):Promise<PromptDraft|MetricSuggestion> {
    const request=decodeRequest(input);
    const generate=purpose==="generate";
    if(generate && request.mode!=="quick")throw Error("Generate prompt is available in Quick compare.");
    const objective = required(request.objective, "Business outcome", 12000);
    let requestedMetrics = optional(request.metrics, "Business metrics", 2000);
    const inputCap = cap(request.inputCap, "Input budget");
    const outputCap = cap(request.outputCap, "Output budget");
    const dataset = datasetContext(request, context);
    const selectedDomain = optional(request.domain, "Planning domain", 100);
    const manual = selectedDomain && selectedDomain.toLowerCase() !== "auto" ? selectedDomain : null;
    if (manual && !isDomain(manual)) throw Error("Choose Financial Services, Manufacturing or General.");
    const requestedDomain=occupationDomain(request.expertOccupation,this.registry);
    const pinned = isDomain(dataset?.industry) ? dataset.industry : null;
    if(requestedDomain && (pinned ?? manual) && requestedDomain!==(pinned ?? manual))throw Error("Choose an occupational expert in the selected industry.");
    if (pinned && manual && manual !== pinned) throw Error("Use the domain assigned to this dataset snapshot.");
    const starter=request.mode==="quick" ? quickStarterFor(objective) : undefined;
    const parent = request.parentId ? this.get(request.parentId) : null;
    if (parent && (parent.mode !== request.mode || parent.datasetId !== (dataset?.datasetId ?? null)))
      throw Error("Revise this prompt with its original run type and dataset snapshot.");
    const structuredOutput = request.structuredOutput ?? !!parent?.outputSchema;
    const scope = hash([request.mode, objective, requestedMetrics, manual, starter?.packId, dataset?.datasetId, dataset?.industry, dataset?.contractHash, dataset?.scorer, context.coverage, parent?.id, context.priorRun?.id,request.expertOccupation,context.publishedTaskContext?.map(t=>[t.taskId,t.occupation])]);
    const prior = request.suggestionId ? this.suggestions.get(request.suggestionId) : undefined;
    if (request.suggestionId && prior?.scope !== scope)
      throw Error("The objective or scenario changed, or the suggestions expired. Choose Suggest Metrics again.");
    // Snapshot IDs, versions and splits describe the catalogue. They are never case evidence.
    const publicTask:(Pick<ScenarioContract,'title'|'description'|'system'|'outputSchema'|'metrics'> & {scoringDefinitions?:Record<string,string>})|null = dataset && {
      title:dataset.title, description:dataset.description, system:dataset.system,
      outputSchema:dataset.outputSchema, metrics:dataset.metrics,
    };
    if (publicTask?.metrics?.length === 3 && knownScorer(context.pack)) {
      const [ready, incorrect, review] = publicTask.metrics;
      publicTask.scoringDefinitions = {
        [ready]: "Count of candidate proposals to accept or auto-route that pass the scenario grader.",
        [incorrect]: "Count of candidate proposals to accept or auto-route that fail the scenario grader.",
        [review]: "Fraction of scored responses that either require review or fail the grader.",
      };
    }
    const brief:{mode:DesignRequest['mode'];objective:string;requestedMetrics:string;inputCap:number|null;outputCap:number|null;dataset:typeof publicTask;successCriteria?:string[];previousApproved?:{prompt:string;metrics:string[]};priorRun?:DesignContext['priorRun']} = { mode:request.mode, objective, requestedMetrics, inputCap, outputCap, dataset:publicTask };
    // When designing a reusable check, show which case records exist without asking the planner
    // to solve this example and convert its own conclusion into a grading target.
    const suggestingQuick=purpose==="suggest" && request.mode==="quick";
    const metricSource=suggestingQuick ? splitQuickObjective(objective) : {brief:objective,evidence:""};
    const recordNames=(evidence:string)=>evidence.split(/\n\s*\n/).flatMap(section=>{
      const label=section.match(/^([^:\n]{1,48}):/);
      return label ? [label[1]] : [];
    });
    const publicText=context.groundSimulationMetrics && suggestingQuick ? objective : "";
    const caseStandards=context.originalBusinessCriteria?scenarioBusiness(objective):[];
    const measureContext={...(context.publishedTaskContext?.length && {publishedProfessionalTasks:context.publishedTaskContext}),
      ...(context.operatorBusinessCriteria?.length && {operatorBusinessCriteria:context.operatorBusinessCriteria}),
      ...(caseStandards.length && {reviewedScenarioStandards:caseStandards.map(({metric,criterion})=>({metric,criterion}))}),
      ...(metricSource.evidence && {availableRecords:recordNames(metricSource.evidence)}),
      ...(publicText && {publicCaseRecord:metricSource.evidence || metricSource.brief,
        scoringScope:"Define observable answer-to-record checks. The supplied record bounds what can be known. Request qualification when a cause or value is absent; do not require an outside calculation, unstated domain fact, or private reference."})};
    // Snapshot each role before starting asynchronous inference. An admin edit takes effect on the next draft.
    const configs = this.roles();
    const controller = new AbortController();
    const requestId = request.requestId || randomUUID();
    this.controllers.set(controller,requestId);
    try {
      const route = context.planningRoute?.fork() ?? await PlanningRoute.start(this.adapters, this.planning, controller.signal,
        event => context.onStage?.({ mode:request.mode, ...event }), requestId);
      const ask = route.ask.bind(route);
      const promptAsset=(id:string)=>this.registry.get(id);

      let domain:Domain|null=context.resolvedDomain?.domain || prior?.domain || pinned || (isDomain(manual)?manual:null) || requestedDomain || starter?.domain || null;
      const domainSource:PlanningDomainSource = context.resolvedDomain?.source || prior?.domainSource || (pinned ? "dataset" : manual || requestedDomain ? "user" : starter ? "starter" : "inferred");
      if (!domain) {
        domain = await ask("Domain routing",
          promptAsset("workflow-router").instructions,
          {objective:metricSource.brief,...measureContext,...(dataset && {scenario:dataset.title})},routeSchema,48,result=>{
            const chosen=typeof result.check==="string" ? routingChecks.get(result.check) : undefined;
            if (!chosen) throw Error("the router returned an unknown verification task");
            return chosen;
          });
      }
      const submitted = request.measures == null ? null : {
        metrics: lines(request.measures.metrics, "Selected metrics", 2000, 0),
        criteria: lines(request.measures.criteria, "Success criteria", 2000, 0),
      };
      const sameDomainParent=parent?.domain===domain ? parent : null;
      if (parent && !sameDomainParent && requestedMetrics===parent.requestedMetrics) {
        requestedMetrics="";brief.requestedMetrics="";
      }
      const previousRows=prior?.metricAudit.filter(row=>row.status!=="external");
      const previous=previousRows ? {metrics:previousRows.map(r=>r.metric),criteria:previousRows.map(r=>r.criterion),pairs:previousRows} :
        parent ? {metrics:parent.metrics,criteria:parent.requirements,
          pairs:parent.metricCriteria ?? parent.metricAudit?.filter(r=>r.status!=="external") ??
            (parent.metrics.length===parent.requirements.length ? proposals(parent.metrics,parent.requirements) : undefined)} : null;
      const selected=!submitted ? null : parent && !sameDomainParent && !prior && previous
        ? revisedDomainSelection(submitted.metrics,submitted.criteria,previous)
        : pairSelection(submitted.metrics,submitted.criteria,previous);
      const choices=selected ? {metrics:selected.map(row=>row.metric),criteria:selected.map(row=>row.criterion)} : null;
      const explicitlyEmpty=purpose==="draft" && selected?.length===0;
      if (choices) {
        brief.requestedMetrics = choices.metrics.join("\n");
        brief.successCriteria = selected?.map(item=>item.criterion).filter(Boolean) ?? [];
      }
      if (sameDomainParent && !explicitlyEmpty) brief.previousApproved = {prompt:suggestingQuick ? splitReviewTask(sameDomainParent.prompt).brief : sameDomainParent.prompt,metrics:sameDomainParent.metrics};
      if (sameDomainParent && context.priorRun) brief.priorRun = context.priorRun;

      const agents = configs.filter(c => c.domain === domain);
      const expert = prior?.expert ?? agents.find(c => c.role === "expert");
      const implementer = agents.find(c => c.role === "implementer");
      if (!expert || !implementer) throw Error("Missing configured domain role.");
      const grounding = (role:DomainRole) => role.instructions + "\nReference material behind this profile: " + JSON.stringify(role.sources);
      const verifiedOccupations=new Set(context.publishedTaskContext?.map(task=>task.occupation));
      const verifiedOccupation=verifiedOccupations.size===1 ? [...verifiedOccupations][0] : undefined;
      const occupationalExpert=prior?.occupationalExpert ?? selectOccupationalExpert({
        domain,objective,verifiedOccupation,requestedOccupation:request.expertOccupation,role:expert},this.registry,this.occupationalProfiles);
      const actor=occupationalExpert ? planningActor(occupationalExpert)
        : {id:expert.bundle?.id ?? domain+" expert",version:String(expert.version),hash:expert.hash};
      const occupationalInstructions=occupationalExpert ? occupationalExpertInstructions(occupationalExpert,this.registry,this.occupationalProfiles) : "";
      const expertInstructions=[expertInstructionsFor(expert,occupationalExpert?.occupation,occupationalExpert?.knowledge?.appliedLessonIds),occupationalInstructions,
        promptAsset("workflow-expert").instructions].filter(Boolean).join("\n\n");
      const tool=promptAsset("expert-gdpval-search");
      const consulted=prior ? {findings:prior.findings,receipt:prior.expertLookup} : generate
        ? {findings:{title:titleFor(null,objective.split("\n")[0]),metrics:[],requirements:[]}}
        : await consultDomainExpert({route,stage:domain+" expert",domain,signal:controller.signal,activeObjective:objective,actor,modelId:occupationalExpert?.modelId,
          search:occupationalExpert?.allowGdpvalSearch===false?undefined:this.expertSearch,
          excludeTaskIds:context.publishedTaskContext?.map(task=>task.taskId) ?? [],toolInstructions:tool.instructions,
          instructions:expertInstructions+"\nReference material behind this profile: "+JSON.stringify(expert.sources)+
            (purpose==="suggest"?"\nReturn metrics and requirements.":"\nGive the brief a short title."),
          payload:{...brief,objective:metricSource.brief,...measureContext,...(occupationalExpert && {occupation:occupationalExpert.occupation}),
            assignment:promptAsset("workflow-expert-assignment").instructions.replace("{{objective}}",()=>metricSource.brief)},
          schema:purpose==="suggest"?measureSchema:expertSchema,
          validate:result=>evaluationMeasures(result,objective,requestedMetrics,domain,dataset,[expertInstructions,
            promptAsset("workflow-expert-assignment").instructions])});
      const findings:Findings=consulted.findings;
      const expertLookup=consulted.receipt;
      const {instructions:unusedInstructions,knowledge:unusedKnowledge,...expertRole}=expert;
      const expertDesigner = prior?.designer ?? route.designer;
      if (!expertDesigner && !generate) throw Error("Missing expert planning identity.");
      const auditor=promptAsset("workflow-metric-auditor");
      const priorSelected=prior?.metricAudit.filter(row=>row.status!=="external");
      const sameSelection=!!prior && (!choices || (
        JSON.stringify(choices.metrics)===JSON.stringify(priorSelected?.map(row=>row.metric)) &&
        JSON.stringify(choices.criteria)===JSON.stringify(priorSelected?.map(row=>row.criterion))));
      const edited=purpose==="suggest" && !selected?.length ? null : selected;
      const inputs=edited ?? proposals(findings.metrics,findings.requirements);
      const chosen=selected ?? previousRows ?? (generate && requestedMetrics ? lines(requestedMetrics.split(/\r?\n/).map(line=>line.trim()).filter(Boolean),"Your metrics",2000,0).map(metric=>({metric,criterion:""})) : []);
      const keptAudit=prior?.metricAudit.filter(row=>row.status==="external" || chosen.some(item=>item.metric===row.metric && item.criterion===row.criterion)) ?? [];
      if(generate)for(const {metric,criterion} of chosen) {
        if((isExternalOutcomeMetric(metric) || isExternalOutcomeMetric(criterion)) && !keptAudit.some(row=>row.metric===metric)) {
          const external=externalOutcomeAudit(metric);
          keptAudit.push(criterion ? {...external,criterion} : external);
        }
      }
      const metricAudit=generate ? keptAudit : sameSelection && prior ? prior.metricAudit : explicitlyEmpty ? [] :
        await ask("Evaluation metric audit",auditor.instructions,{
          objective:metricSource.brief,...measureContext,requestedMetrics,mode:request.mode,proposals:inputs,
          ...(context.originalBusinessCriteria && {expertSuggestions:proposals(findings.metrics,findings.requirements),
            standard:"Evaluate the business deliverable and source evidence. Check each expert proposal against the original record; retain a supported pass condition or identify an evidence gap."}),
          ...(metricSource.evidence && {assignment:"Name the output fields for a future grader. The candidate has not been run. Each listed case document will be available at grading time. Design the answer-to-source comparison without solving the case."}),
          scenario:dataset ? {title:dataset.title,scorer:dataset.scorer,metrics:dataset.metrics,coverage:context.coverage}:null,
          preserveSelectedWording:!!choices,
        },publicText?simulationAuditSchema:metricsAuditSchema,1100,result=>validateMetricAudit(publicText?evidencedAudit(result,publicText):result,publicText || metricSource.brief,context.pack,context.coverage,requestedMetrics,
          [expert.instructions,promptAsset("workflow-expert").instructions,promptAsset("workflow-expert-assignment").instructions,auditor.instructions],edited));
      const auditDesigner=generate ? (keptAudit.length ? prior?.auditDesigner : null) : sameSelection && prior ? prior.auditDesigner : explicitlyEmpty ? null : route.designer;
      if (!auditDesigner && !explicitlyEmpty && !generate) throw Error("Missing metric auditor identity.");
      const accepted=metricAudit.filter(row=>row.status!=="external");
      const scoring=generate ? chosen.filter(item=>!keptAudit.some(row=>row.metric===item.metric && row.status==="external")) : accepted;
      const metrics=scoring.map(row=>row.metric), requirements=scoring.map(row=>row.criterion).filter(Boolean);
      if (purpose === "suggest") {
        if (!auditDesigner || !expertDesigner) throw Error("Missing planning identity for the metric suggestion.");
        const id = randomUUID();
        this.suggestions.set(id, { scope, domain, domainSource, expert, occupationalExpert, expertLookup, designer:expertDesigner, findings, metricAudit, auditDesigner, planningAttempts:route.attempts });
        if (this.suggestions.size > 64) this.suggestions.delete(this.suggestions.keys().next().value ?? '');
        return structuredClone({ id, domain, domainSource,expertRole,occupationalExpert,expertLookup, expertVersion:expert.version, model:expertDesigner.model, designer:expertDesigner, planningAttempts:route.attempts,
          metrics, criteria:requirements, metricAudit, ...(context.coverage && {auditCoverage:{...context.coverage}}), auditDesigner, auditAgent:agentPin(auditor), criteriaReview:findings.criteriaReview });
      }
      // Audit targets can be numbers, dates, category names or arbitrary expected text.
      // Build the candidate-writing brief from a public allowlist, never by filtering targets.
      const priorEvidence:unknown=brief.priorRun;
      const declaredKeys=structuredOutput ? declaredOutputKeys(objective) : null;
      const quick=request.mode==="quick";
      const author=promptAsset(quick ? "quick-prompt-optimizer" : "workflow-implementer");
      const assignment=promptAsset(quick ? "quick-prompt-assignment" : "workflow-implementer-assignment");
      const authorSources=[implementer.instructions,author.instructions,assignment.instructions,...(occupationalInstructions?[occupationalInstructions]:[])];
      const source=quick ? splitQuickObjective(objective) : {brief:objective,evidence:""};
      const implementerTask={
        objective:source.brief,
        ...(structuredOutput && source.evidence && {sourceForFieldBindings:source.evidence}),
        mode:request.mode,inputCap,outputCap,
        ...(quick && {availableTools:[],availableRecords:recordNames(source.evidence)}),
        dataset:dataset ? {title:dataset.title,description:dataset.description,system:dataset.system,outputSchema:dataset.outputSchema}:null,
        ...(isRecord(priorEvidence) && {refinement:{
          inputLimitExceeded:isRecord(priorEvidence.tokenConstraint),
          outputTruncated:Array.isArray(priorEvidence.truncatedOutputs) && priorEvidence.truncatedOutputs.length>0,
        }}),
        assignment:assignment.instructions,
        ...(declaredKeys && {requestedOutputKeys:declaredKeys,fieldFormat:"Return fields as an object keyed by these exact requested names. Each value supplies type and nullable. Use source labels only in inputs."}),
        ...(structuredOutput && {formatInstructions:promptAsset("workflow-structured-output").instructions,
          ...(sameDomainParent?.outputSchema && {previousOutputSchema:sameDomainParent.outputSchema})}),
      };
      const writing={actor:occupationalExpert?actor:planningActor(author),modelId:occupationalExpert?.modelId};
      const guidance = await ask(domain + " implementer", (quick ? implementer.instructions : grounding(implementer)) + (occupationalInstructions?"\n"+occupationalInstructions:"") +
        "\n" + author.instructions,
        implementerTask,
        structuredOutput ? objectSchema({...implementerSchema.properties,fields:declaredKeys ? declaredPlannerFields(declaredKeys) :
          asksForDecision(objective) ? {...plannerFieldsSchema,maxItems:plannerFieldsSchema.maxItems-1} : plannerFieldsSchema,inputs:plannerInputsSchema,fieldNotes:plannerFieldNotesSchema}) : implementerSchema,
        structuredOutput ? 2200 : 650, result => {
          // Audit wording may contain held-out targets. Use it locally for field cardinality only.
          const proposed=structuredOutput ? proposedOutputSchema(result.fields,declaredKeys) : undefined;
          const contract=proposed ? alignIntervalProposal(proposed,!!declaredKeys,objective,[...metrics,...requirements]) : undefined;
          const outputSchema=contract?.schema;
          const schemaReview=contract ? reviewProposedFields(contract.schema,result.fieldNotes,objective,!!declaredKeys,contract.intervals) : undefined;
          const inputs = structuredOutput ? inputsFromTask(result.inputs,objective) : undefined;
          const generated=required(result?.prompt, "Implementer prompt", 1500);
          const withoutLabel=generated.replace(/^\s*(?:(?:business )?objective|business outcome)\s*:\s*/i,"");
          if (quick) {
            const obsoleteFields=proposed && contract?.intervals.size ? proposed.required.filter(name=>
              !Object.hasOwn(contract.schema.properties,name) || contract.intervals.get(name)==="text") : [];
            const rewrite=quickPromptRewrite(objective,withoutLabel,authorSources,domain,result.reason,obsoleteFields);
            return {outputSchema,inputs,schemaReview,...rewrite,obsoleteFields};
          }
          const repeatedObjective=withoutLabel.startsWith(objective) &&
            (!withoutLabel.slice(objective.length) || /[.!?]$/.test(objective) || /^[\s.:;–—-]/.test(withoutLabel.slice(objective.length)));
          const prompt=repeatedObjective ? withoutLabel.slice(objective.length).replace(/^[\s.:;–—-]+/,"").trim() : generated;
          if (repeatedObjective && !prompt) return {outputSchema,inputs,schemaReview,text:"",omitted:1,reasons:["repeated operator objective"],
            reason:"The implementer repeated the original objective. DASH kept it unchanged."};
          if (new Set(tokens(prompt)).size < 3) throw Error("the implementer returned an incomplete instruction");
          const sources=authorSources;
          const sentences=prompt.split(/(?<=[.!?])\s+|[;\r\n]+/).map(line=>line.trim()).filter(Boolean);
          const retained=sentences.filter(sentence=>!instructionEcho(sentence,sources) &&
            !/^(?:write .*sentences?\b|leave the decision to the candidate\b|(?:tell|ask) the candidate\b|the metrics belong to the evaluator\b)/i.test(sentence));
          if (!retained.length || (sentences.length!==retained.length && !retained.some(line=>
            [...measureTerms(objective)].some(word=>measureTerms(line).has(word))))) {
            return {outputSchema,inputs,schemaReview,text:"",omitted:sentences.length,reasons:["copied instructions for the implementer"],
              reason:"The implementer supplied no additional task-specific instruction. DASH kept the original objective."};
          }
          const reviewed=candidateGuidance(retained.join(" "), {objective,dataset,domain});
          if (repeatedObjective) {
            reviewed.omitted++;
            reviewed.reasons.push("repeated operator objective");
          }
          if (sentences.length!==retained.length) {
            reviewed.omitted+=sentences.length-retained.length;
            reviewed.reasons.push("copied instructions for the implementer");
          }
          const rawReason=typeof result.reason==="string" ? result.reason.trim() : "";
          const safeReason=rawReason && rawReason.length<=220 && !reviewed.omitted &&
            !/\b(?:improv\w*|guarantee\w*|boost\w*|increas\w*|reduc\w*|ensur\w*|saved|verified|proved)\b/i.test(rawReason) &&
            [...measureTerms(rawReason)].some(word=>measureTerms(reviewed.text).has(word)) && !instructionEcho(rawReason,sources);
          const reason=safeReason ? rawReason : reviewed.supplementSource ? "DASH retained the supported inspection instruction after checking the generated guidance against the task."
            : "The implementer added these case-level instructions to the operator’s objective.";
          return {outputSchema,inputs,schemaReview,...reviewed,reason};
        },undefined,writing);
      // One focused rewrite is sufficient. A second rejected proposal stays editable as the original.
      const revision=quick && source.evidence && !guidance.text
        ? promptAsset("quick-prompt-revision") : null;
      const revisionAssignment=revision ? promptAsset("quick-prompt-revision-assignment") : null;
      const authored=revision && revisionAssignment ? await ask(domain+" prompt revision",
        [implementer.origin==="local" ? implementer.instructions : "",revision.instructions].filter(Boolean).join("\n"),
        {domain,objective:source.brief,availableRecords:implementerTask.availableRecords,
          assignment:revisionAssignment.instructions,requestedOutputKeys:guidance.outputSchema?.required ?? declaredKeys ?? undefined},
        implementerSchema,550,result=>quickPromptRewrite(objective,required(result.prompt,"Revised prompt",1500),
          [...authorSources,revision.instructions,revisionAssignment.instructions],domain,result.reason,("obsoleteFields" in guidance ? guidance.obsoleteFields : undefined)),undefined,{modelId:writing.modelId,actor:planningActor(revision)}) : guidance;
      const prompt=quick ? authored.text || objective : [objective,guidance.text].filter(Boolean).join("\n\n");
      let outputSchema=guidance.outputSchema;
      let schemaReview=guidance.schemaReview;
      if (outputSchema && schemaReview && (asksForDecision(objective) || asksForDecision(prompt))) {
        outputSchema=proposeDecisionField(outputSchema,!!declaredKeys);
        if (!declaredKeys) outputSchema=withDecisionEvidence(outputSchema,[objective,prompt]);
        const originalFields=schemaReview.fields;
        const fields=Object.entries(outputSchema.properties).map(([name,property])=>{
          const existing=originalFields.find(field=>field.name===name);
          const nullable=Array.isArray(property.type);
          const type=Array.isArray(property.type) ? property.type[0] : property.type;
          if (existing && existing.type===type && existing.nullable===nullable) return existing;
          return {name,type,nullable,note:null,aligned:true};
        });
        schemaReview={...schemaReview,fields,decisionField:decisionField(outputSchema)};
      }
      const boundInputs=Object.fromEntries(Object.entries(guidance.inputs ?? {}).filter(([,value])=>prompt.includes(value)));
      const draft:PromptDraft = {
        draftId:randomUUID(), mode:request.mode, objective, requestedMetrics, metrics, inputCap, outputCap,
        ...(request.expertOccupation && {expertOccupation:request.expertOccupation}),...(occupationalExpert && {occupationalExpert}),...(expertLookup && {expertLookup}),
        ...(outputSchema && {outputSchema,schemaReview,input:{task:prompt,inputs:boundInputs}}),
        ...(generate && {metricCriteria:scoring.filter(row=>row.criterion).map(({metric,criterion})=>({metric,criterion}))}),
        metricAudit,...(context.coverage && {auditCoverage:{...context.coverage}}),...(auditDesigner && {auditAgent:agentPin(auditor),auditDesigner}),promptRationale:{original:objective,addition:quick ? "" : guidance.text,reason:authored.reason,...(quick && {kind:authored.text ? "rewritten" as const : "retained" as const})},
        domain, domainSource, title:findings.title, requirements,
        prompt, criteriaReview:findings.criteriaReview ?? null, guidanceReview:{omitted:authored.omitted,reasons:authored.reasons,...(authored.supplementSource && {supplementSource:authored.supplementSource})}, parentId:parent?.id ?? null,
        datasetId:dataset?.datasetId ?? null, packId:dataset?.packId ?? null, contractHash:dataset?.contractHash ?? null, dataset,
        sourceRunId:context.priorRun?.id ?? null, priorRun:brief.priorRun ?? null,
        suggestions:prior ? { domain, expertVersion:expert.version, designer:prior.designer, metrics:findings.metrics, criteria:findings.requirements } : null,
        agents:[...(generate && !prior ? [] : [expert]),implementer].map(({domain,role,version,hash,sources,origin,bundle}) => ({domain,role,version,hash,sources,origin,bundle})),
        workflowAgents:[...(domainSource==="inferred"?["workflow-router"]:[]),...(generate && !prior ? [] : ["workflow-expert","workflow-expert-assignment",...(this.expertSearch?["expert-gdpval-search"]:[])]),...(auditDesigner?["workflow-metric-auditor"]:[]),author.id,assignment.id,...(revision && revisionAssignment?[revision.id,revisionAssignment.id]:[]),...(structuredOutput?["workflow-structured-output"]:[])].map(id=>agentPin(promptAsset(id))),
        designer:route.designer, expertDesigner, planningAttempts:[...(prior?.planningAttempts ?? []), ...route.attempts],
        createdAt:new Date().toISOString(),
      };
      this.drafts.set(draft.draftId, draft);
      if (this.drafts.size > 64) this.drafts.delete(this.drafts.keys().next().value ?? '');
      return structuredClone(draft);
    } finally {
      this.controllers.delete(controller);
    }
  }
  async generateQuickPrompt(raw:unknown,context:DesignContext={}):Promise<PromptDraft> {
    const prepared=await this.prepareQuickPrompt(raw,context);
    if("draftId" in prepared)return prepared;
    throw Error(prepared.question);
  }
  async prepareQuickPrompt(raw:unknown,context:DesignContext={}):Promise<PromptDraft|SimulationClarification>{
    if(!isRecord(raw) || raw.workflowVersion!==2 || raw.mode!=="quick")throw Error("Choose a Quick compare business objective to generate a prompt.");
    const generated=await this.generateSimulation({...raw,difficulties:raw.difficulties ?? [],metrics:"",measures:{metrics:[],criteria:[]},suggestionId:null},context,true);
    if(generated.clarification)return generated.clarification;
    if(!generated.draft)throw Error(generated.reason || "The requested prompt could not be written. Review the task and try again.");
    return generated.draft;
  }
  async generateSuccessCriteria(raw:unknown,context:DesignContext={}):Promise<PromptDraft> {
    const request=criteriaRequest.parse(raw),draft=this.preparedForSave(request.draftId);
    if(draft.mode!=="quick" || draft.workflowVersion!==2 || draft.sourceRecord===undefined)throw Error("Generate a Quick prompt before requesting its success criteria.");
    const objective=draft.objective;
    const prior=draft.criteriaStage==="pending" && draft.parentId && request.measures===undefined?
      inheritedBusiness(this.get(draft.parentId),objective,draft.domain,draft.sourceRecord):[];
    const known=request.measures ?? [...prior,...(draft.successCriteria?.filter(row=>row.source==="operator") ?? [])];
    const scenario=scenarioBusiness(objective);
    const reviewEntireObjective=draft.criteriaStage==="pending" || !known.length;
    const standards=reviewEntireObjective?scenario.filter(row=>!known.some(op=>op.metric===row.metric)).map(row=>({metric:row.metric,criterion:""})):[];
    const targets=[...known,...standards].slice(0,8);
    const missing=targets.filter(row=>!row.criterion);
    const auditTargets=missing.length?missing:targets;
    const openReview=reviewEntireObjective && known.length>0 && !scenario.length && !missing.length;
    // Only these values from the prepared draft cross the scoring boundary. A regenerated prompt or its modifiers cannot become an expected result.
    const requestId=request.requestId || randomUUID();
    const controller=new AbortController();this.controllers.set(controller,requestId);
    const completed:PlanningAttempt[]=[];
    const onStage=(event:PlanningAttempt)=>{
      if(controller.signal.aborted)return;
      if(event.status!=="running")completed.push(event);
      context.onStage?.({mode:"quick",...event});
    };
    try{
      const domain=draft.domain,domainSource=draft.domainSource ?? "user";
      const route=await PlanningRoute.start(this.adapters,this.planning,controller.signal,onStage,requestId);
      let suggestion:MetricSuggestion|undefined;
      try{
        suggestion=await this.design({mode:"quick",objective,domain,requestId,expertOccupation:request.expertOccupation ?? draft.expertOccupation,
          ...(auditTargets.length && (openReview?{metrics:known.map(row=>row.metric).join("\n")}:{measures:{metrics:auditTargets.map(row=>row.metric),criteria:[]}}))},
          {planningRoute:route,resolvedDomain:{domain,source:domainSource},groundSimulationMetrics:true,originalBusinessCriteria:true,operatorBusinessCriteria:known.filter(row=>row.criterion).map(({metric,criterion})=>({metric,criterion}))},"suggest");
      }catch{controller.signal.throwIfAborted();}
      controller.signal.throwIfAborted();
      const audited=suggestion?.metricAudit?.filter(row=>row.status!=="external" && row.evidenceBasis==="task-answer" &&
        row.sourceQuote && objective.includes(row.sourceQuote) && scorableSuggestion(row) && withinPublishedBasis(row.criterion,objective,scenario,row.metric)) ?? [];
      const expert=businessRows(audited,"expert").map(reviewed=>
        scenario.find(published=>published.metric===reviewed.metric && published.criterion===reviewed.criterion) ?? reviewed);
      const rows:SimulationMeasure[]=targets.length?targets.map(target=>{
        const match=expert.find(row=>row.metric===target.metric);
        if(target.criterion)return draft.successCriteria?.find(row=>row.metric===target.metric && row.criterion===target.criterion) ?? {...target,kind:"business",source:"operator"};
        return match ?? scenario.find(row=>row.metric===target.metric) ?? {...target,kind:"business",source:"operator"};
      }):expert;
      const additions=openReview?expert.filter(row=>!rows.some(existing=>existing.metric===row.metric)).slice(0,8-rows.length):[];
      const success=combineMeasures([...rows,...additions],[]);
      const recovery=success.some(row=>row.source==="scenario");
      const needsInput=!success.length || success.some(row=>!row.criterion);
      const notice=[!suggestion?"The industry expert or metric auditor could not finish. Check the planning activity before retrying.":"",recovery?"Checks labeled Scenario guide use the domain pack’s reviewed pass conditions.":"",
        needsInput?"Add a measurable pass condition or retry the industry expert. The available case record did not support every requested check.":""].filter(Boolean).join(" ");
      const agents=draft.agents?.filter(row=>row.role!=="expert") ?? [];
      if(suggestion?.expertRole)agents.push(suggestion.expertRole);
      const pins=new Map((draft.workflowAgents ?? []).map(agent=>[agent.id,agent]));
      if(suggestion)for(const id of ["workflow-expert","workflow-expert-assignment","workflow-metric-auditor",...(this.expertSearch?["expert-gdpval-search"]:[])])pins.set(id,agentPin(this.registry.get(id)));
      const result:PromptDraft={...draft,draftId:randomUUID(),expertLookup:suggestion?.expertLookup,occupationalExpert:suggestion?.occupationalExpert ?? draft.occupationalExpert,criteriaStage:"review",criteriaNotice:notice,successCriteria:success,
        criteriaBasisHash:criteriaBasis(objective,domain,draft.sourceRecord),metrics:success.map(r=>r.metric),requirements:success.map(r=>r.criterion).filter(Boolean),
        metricCriteria:success.map(({metric,criterion})=>({metric,criterion})),metricAudit:success.flatMap(row=>{
          if(row.source!=="expert" && row.source!=="scenario")return [];
          const receipt=[...audited,...draft.metricAudit ?? []].find(a=>a.metric===row.metric && a.criterion===row.criterion);
          return receipt?[receipt]:[];
        }),
        auditAgent:suggestion?.auditAgent,auditDesigner:suggestion?.auditDesigner,agents,workflowAgents:[...pins.values()],
        planningAttempts:[...(draft.planningAttempts ?? []),...completed]};
      this.drafts.set(result.draftId,result);
      if(this.drafts.size>64)this.drafts.delete(this.drafts.keys().next().value ?? "");
      return structuredClone(result);
    }finally{this.controllers.delete(controller);}
  }
  async withVariationRequest<T>(requestId:string,shutdown:AbortSignal,prepare:(signal:AbortSignal)=>Promise<T>):Promise<T>{
    const controller=new AbortController();
    this.controllers.set(controller,requestId);
    try{
      const signal=AbortSignal.any([controller.signal,shutdown,AbortSignal.timeout(180000)]);
      signal.throwIfAborted();
      return await prepare(signal);
    }finally{this.controllers.delete(controller);}
  }
  private async caseVariationContext(task:PublicVariationTask,requestId:string,signal:AbortSignal){
    const role=this.roles().find(role=>role.domain===task.domain && role.role==="expert");
    const expert=selectOccupationalExpert({domain:task.domain,objective:task.request,verifiedOccupation:task.occupation,role},this.registry,this.occupationalProfiles);
    if(!expert || expert.occupation!==task.occupation)throw Error("No occupational agent is registered for "+task.occupation+". Use the original GDPval task.");
    // A reviewed practice can itself have been learned from this evaluation task's held-out criteria.
    // Use only practices with recorded adoption from a different task in the same occupation.
    if(role?.knowledge?.length && expert.knowledge){
      const eligible=new Set(this.knowledge.list(task.domain).filter(lesson=>lesson.status==="adopted" &&
        lesson.occupation===task.occupation && lesson.taskId!==task.taskId).map(lesson=>lesson.id));
      const transferRole={...role,knowledge:role.knowledge.filter(lesson=>eligible.has(lesson.id))};
      expert.knowledge.appliedLessonIds=selectReviewedLessons(transferRole,task.occupation,task.request);
    }
    signal.throwIfAborted();
    const route=await PlanningRoute.start(this.adapters,this.planning,signal,()=>{},requestId);
    const guidance=role?reviewedLessonInstructions(role,expert.occupation,expert.knowledge?.appliedLessonIds ?? []):"";
    return {expert,route,guidance};
  }
  async proposeCaseVariation(task:PublicVariationTask,kind:VariationKind,requestId:string,signal:AbortSignal){
    const {expert,route,guidance}=await this.caseVariationContext(task,requestId,signal);
    return authorCaseVariation(task,kind,expert,route,this.registry,this.occupationalProfiles,this.expertSearch,signal,guidance);
  }
  async proposeCaseVariationSet(task:PublicVariationTask,kinds:readonly VariationKind[],requestId:string,signal:AbortSignal){
    const {expert,route,guidance}=await this.caseVariationContext(task,requestId,signal);
    return authorCaseVariationSet(task,kinds,expert,route,this.registry,this.occupationalProfiles,this.expertSearch,signal,guidance);
  }
  async generateSimulation(raw:unknown,context:DesignContext={},promptOnly=false):Promise<SimulationResult> {
    if(!isRecord(raw) || raw.mode!=="quick")throw Error("Create simulated requests in Quick compare.");
    const request=decodeRequest(raw,"simulate"),requested=difficulties.parse(raw.difficulties);
    if(raw.useAvailable!==undefined && (typeof raw.useAvailable!=="boolean" || !promptOnly))throw Error("Continue from the current Quick objective.");
    if(request.datasetId)throw Error("A simulated Quick request cannot use a dataset snapshot.");
    const priorId=optional(raw.priorDraftId,"Previous Quick draft",128);
    const previous=priorId?this.preparedForSave(priorId):null;
    if(previous?.workflowVersion===2 && !promptOnly)throw Error("Use Generate prompt to revise this Quick draft.");
    const parent=request.parentId?this.get(request.parentId):null;
    if(parent && parent.mode!=="quick")throw Error("Choose an approved Quick prompt for this revision.");
    const preference=optional(raw.revisionInstruction,"Wording preference",600);
    const structured=request.structuredOutput ?? !!parent?.outputSchema;
    // Candidate budgets are pinned on the new prompt version. They don't change the source or JSON contract.
    const canReviseBudget=promptOnly && previous?.workflowVersion===2;
    if(previous && (previous.mode!=="quick" || previous.objective!==request.objective || previous.parentId!==(parent?.id ?? null) ||
      (!canReviseBudget && (previous.inputCap!==request.inputCap || previous.outputCap!==request.outputCap)) || !!previous.outputSchema!==structured))
      throw Error("The business objective, budget or output contract changed. Generate a new simulation from the business outcome.");
    const answers=planningAnswers.parse(raw.planningAnswers ?? []);
    if(answers.length && !promptOnly)throw Error("Answer a planning question in Quick compare.");
    request.objective=applyPlanningAnswers(request.objective,answers);
    const task=promptOnly?request.objective:previous?.simulation?.baseline ?? request.objective;
    let reviewedContract:{input:QuickTaskInput;outputSchema:QuickOutputSchema}|undefined;
    if(raw.reviewedContract!==undefined){
      const contract=raw.reviewedContract;
      if(!previous?.outputSchema || !isRecord(contract) || !isRecord(contract.input))
        throw Error("Open a reviewed structured simulation before regenerating its JSON contract.");
      const outputSchema=decodeQuickOutputSchema(contract.outputSchema);
      const input=decodeQuickTaskInput(contract.input,required(contract.input.task,"Reviewed JSON task",24000),previous.workflowVersion===2?[previous.objective,previous.sourceRecord ?? ""]:undefined);
      const unbound=Object.entries(input.inputs).find(([,value])=>!task.includes(value));
      if(unbound)throw Error('The named input "'+unbound[0]+'" is absent from the original business record. Keep this version or bind it to a value from the record before regenerating.');
      reviewedContract={input,outputSchema};
    }
    const edits=raw.reviewedSuccessCriteria===undefined?undefined:reviewedPairs.safeParse(raw.reviewedSuccessCriteria);
    if(edits && (!edits.success || !edits.data.length || previous?.criteriaStage!=="review" ||
        new Set(edits.data.map(row=>row.metric.trim().toLowerCase())).size!==edits.data.length))
      throw Error("Complete each reviewed measure and pass condition before generating another variation. Your current draft and edits are available in the criteria review.");
    const source=simulationSource(task,request.objective,structured);
    const publicCase={objective:source.brief,record:source.source};
    const starter=quickStarterFor(request.objective);
    // A separated ask comes from the operator. It remains the task even when the
    // case describes other people, documents and possible outcomes.
    const statedTask=promptOnly && !!publicCase.objective && !publicCase.record.includes(publicCase.objective) &&
      !obviousClarification(publicCase.objective);
    let originalOnly=promptOnly && !hasDraftFocus(publicCase,starter?.simulationSubject);
    const missingFact=requested.includes("false-premise") && !conflictingFacts(source.verifiedSource ?? source.source).length;
    const omittedDifficulties:NonNullable<PromptDraft["omittedDifficulties"]>=promptOnly?requested.flatMap(kind=>{
      if(kind==="false-premise" && missingFact)return [{kind,reason:"The public task provides no factual statement to contradict. Add a source statement to include this condition."}];
      if(originalOnly)return [{kind,reason:"The objective does not name a work item or describe a situation for this condition. Add a subject or public record to include it."}];
      return [];
    }):[];
    const selected=requested.filter(kind=>!omittedDifficulties.some(row=>row.kind===kind));
    const thin=promptOnly?undefined:obviousClarification(request.objective) ?? (missingFact?clarification("public-record"):undefined);
    const {brief}=splitQuickObjective(request.objective);
    const entered=request.metrics?.split(/\r?\n/).map(line=>line.trim()).filter(Boolean) ?? [];
    const selectedNames=request.measures?.metrics ?? lines(entered,"Your metrics",2000,0);
    const submitted=pairSelection(selectedNames,request.measures?.criteria ?? [],null);
    const existing=previous?.simulationMeasures ?? parent?.simulationMeasures ?? [];
    const inherited=previous?.metricCriteria ?? parent?.metricCriteria ?? [];
    const previousBusiness=existing.length?existing.filter(row=>row.kind==="business"):businessRows(inherited,"operator");
    const authored=scenarioBusiness(request.objective);
    const positionalConditions=!!request.measures?.criteria.length;
    const sameName=(a:string,b:string)=>a.normalize("NFKC").toLowerCase()===b.normalize("NFKC").toLowerCase();
    const manual:SimulationMeasure[]=(submitted.length || request.measures?submitted:previousBusiness).map(row=>{
      const known=[...previousBusiness,...authored].find(prior=>sameName(prior.metric,row.metric) && prior.criterion && (prior.criterion===row.criterion || (!row.criterion && !positionalConditions)));
      return known?{...known,metric:row.metric}:{...row,kind:"business",source:"operator"};
    });
    const needsDetail=(question:SimulationClarification)=>({draft:null,measures:manual,reason:question.question,
      clarification:{...question,...(answers.length && {appliedAnswers:answers.length})}});
    if(thin)return needsDetail(thin);
    if(manual.length+selected.length>8)throw Error("Keep up to eight success measures including the selected challenges.");
    const controller=new AbortController();
    const requestId=request.requestId || randomUUID();
    this.controllers.set(controller,requestId);
    const attempts=new Map<string,PlanningAttempt>();
    const observe=(event:PlanningAttempt)=>{
      if(controller.signal.aborted)return;
      if(event.status!=="running")attempts.set(event.queryId,event);
      context.onStage?.({mode:"quick",...event});
    };
    try {
      const route=originalOnly?undefined:await PlanningRoute.start(this.adapters,this.planning,controller.signal,observe,requestId);
      if(selected.includes("noise"))route?.checkScopeReviewer();
      const manualDomain=request.domain && request.domain.toLowerCase()!=="auto"?request.domain:null;
      if(manualDomain && !isDomain(manualDomain))throw Error("Choose Financial Services, Manufacturing or General.");
      if(previous && manualDomain && previous.domain!==manualDomain)throw Error("The planning domain changed. Generate a new request from the business outcome.");
      const requestedDomain=occupationDomain(request.expertOccupation,this.registry);
      if(requestedDomain && manualDomain && requestedDomain!==manualDomain)throw Error("Choose an occupational expert in the selected industry.");
      let domain=previous?.domain ?? (isDomain(manualDomain)?manualDomain:requestedDomain ?? starter?.domain) ?? (originalOnly?"General":undefined);
      const domainSource=previous?.domainSource ?? (manualDomain || requestedDomain?"user":starter?"starter":originalOnly?"default":"inferred");
      if(!domain)try{
        if(!route)throw Error("Choose a domain for this objective.");
        domain=await route.ask("Domain routing",this.registry.get("workflow-router").instructions,
        {objective:brief || source.source,...(source.source && {publicCaseRecord:source.source})},routeSchema,48,result=>{
          const selected=typeof result.check==="string"?routingChecks.get(result.check):undefined;
          if(!selected)throw Error("The router returned an unknown verification task");return selected;
        });}
      catch(error){
        controller.signal.throwIfAborted();
        return {draft:null,measures:manual.length?manual:fallbackBusiness(request.objective,brief),
          reason:error instanceof Error?error.message:"Choose a domain or reconnect the planning runtime, then generate again."};
      }
      const editor=this.registry.get("quick-real-world-simulator");
      const implementer=this.roles().find(r=>r.role==="implementer" && r.domain===domain);
      const occupationalExpert=selectOccupationalExpert({domain,objective:request.objective,requestedOccupation:request.expertOccupation,
        role:this.roles().find(r=>r.role==="expert" && r.domain===domain)},this.registry,this.occupationalProfiles);
      const prior=previous?.simulation;
      const matchedScene=prior?.scene && !(statedTask && prior.scene.inferred) && sceneBelongsToCase(prior.scene,publicCase,starter?.simulationSubject) &&
        prior.sceneBasisHash===hash([domain,publicCase,editor.hash,implementer?.hash,prior.scene])?prior.scene:undefined;
      const directVisual=promptOnly && !structured && !selected.length && !preference &&
        context.hasVerifiedVisualEvidence && explicitVisualRequest({objective:request.objective,record:""});
      let scene=matchedScene;
      let retainedReason:string|undefined;
      if(!directVisual && route && !scene && (selected.length || !starter)){
        try{
          const plan=await planPublicScene(route,domain,publicCase,this.sceneInstructions(),starter?.simulationSubject,promptOnly,statedTask);
          if(plan.kind==="ready")scene=plan.scene;
          else if(!promptOnly)return needsDetail(plan);
          else originalOnly=true;
        }catch(error){
          if(!promptOnly || previous || !(error instanceof PlanningValidationFailure))throw error;
          originalOnly=true;
          retainedReason="The planner could not verify a focus from the supplied words. Your original request is ready to edit.";
        }
      }
      const omitUnwritten=()=>{
        for(const kind of selected)if(!omittedDifficulties.some(row=>row.kind===kind))
          omittedDifficulties.push({kind,reason:"DASH could not verify a candidate question for this condition. Edit the public task or generate another variation."});
      };
      if(originalOnly)omitUnwritten();
      const preparedContext={...context,planningRoute:route,groundSimulationMetrics:true,resolvedDomain:{domain,source:domainSource}};
      const prepare=async()=>{
        let base=directVisual?null:previous;
        if(base && (base.expertOccupation!==request.expertOccupation || base.occupationalExpert?.hash!==occupationalExpert?.hash ||
            base.occupationalExpert?.knowledge?.revision!==occupationalExpert?.knowledge?.revision))base=null;
        if(base && answers.length){
          // Keep reviewed bindings and schema while preparing the new objective in its own draft.
          base={...base,draftId:randomUUID(),objective:request.objective,prompt:task,simulation:undefined};
          this.drafts.set(base.draftId,base);
        }
        if(!base && structured && !originalOnly){
          // The schema author can work from the public task while the auditor fills any pending conditions.
          const measures=request.measures?.criteria.some(criterion=>!criterion)?{metrics:selectedNames,criteria:[]}:request.measures;
          base=await this.design({...request,requestId,measures},preparedContext,"generate");
        }
        if(!base){
          base={draftId:randomUUID(),parentId:parent?.id ?? null,mode:"quick",domain,domainSource,expertOccupation:request.expertOccupation,occupationalExpert,title:titleFor(null,source.brief || source.source),
            objective:request.objective,prompt:task,metrics:[],requirements:[],requestedMetrics:request.metrics ?? "",
            agents:!directVisual && !originalOnly && implementer?[{domain,role:implementer.role,hash:implementer.hash,version:implementer.version,sources:implementer.sources,origin:implementer.origin,bundle:implementer.bundle}]:[],
            sourceRunId:context.priorRun?.id ?? null,datasetId:null,packId:null,contractHash:null,inputCap:request.inputCap ?? null,outputCap:request.outputCap ?? null,designer:null};
          this.drafts.set(base.draftId,base);
        }
        const retainOriginal=()=>{
          const stored=reviewedContract ?? (base.input && base.outputSchema?{input:base.input,outputSchema:base.outputSchema}:undefined);
          const generic=structured && !stored;
          const contract=stored ?? (generic?{input:{task,inputs:{}},outputSchema:schemaFromFields([{name:"response",type:"string",nullable:false}])}:undefined);
          const reason=originalOnly?(retainedReason ?? "Your original wording is ready to edit. Add a work item or record for a more specific request.")+
            (generic?" The editable JSON contract starts with one text field named response.":""):"Your request supplies the question. The selected candidates will receive it with the attached frames.";
          const {omittedDifficulties:_priorOmissions,...retainedBase}=base;
          const retained:PromptDraft={...retainedBase,draftId:randomUUID(),prompt:task,simulation:undefined,
            ...(contract && {input:decodeQuickTaskInput({task,inputs:contract.input.inputs},task),outputSchema:contract.outputSchema}),
            promptRationale:{kind:"retained" as const,original:task,addition:"",reason},createdAt:new Date().toISOString()};
          if(base.draftId!==previous?.draftId)this.drafts.delete(base.draftId);
          return {draft:retained,reason};
        };
        if(directVisual || originalOnly)return retainOriginal();
        controller.signal.throwIfAborted();
        try{
          return await this.optimizeDraft({draftId:base.draftId,requestId,prompt:task,difficulties:selected,revisionInstruction:preference,
            ...(base.input && {input:{task,inputs:reviewedContract?.input.inputs ?? base.input.inputs},outputSchema:reviewedContract?.outputSchema ?? base.outputSchema})},context.onStage,true,route,scene,promptOnly && !previous,statedTask && !starter);
        }catch(error){
          if(!promptOnly || previous || !(error instanceof PlanningValidationFailure))throw error;
          controller.signal.throwIfAborted();
          originalOnly=true;
          retainedReason="The generated question did not pass the grounding checks. Your original request is ready to edit.";
          omitUnwritten();
          return retainOriginal();
        }finally{if(base.draftId!==previous?.draftId)this.drafts.delete(base.draftId);}
      };
      if(promptOnly){
        const generated=await prepare();
        controller.signal.throwIfAborted();
        if(!generated.draft)return {...generated,measures:[]};
        const {successCriteria,criteriaBasisHash,criteriaNotice,simulationMeasures,metricAudit,auditAgent,auditDesigner,omittedDifficulties:unwritten,...base}=generated.draft;
        if(unwritten)omittedDifficulties.push(...unwritten);
        const sourceRecord=simulationSource(request.objective,request.objective,structured).source;
        if(!retainsSource(base.prompt,sourceRecord,request.objective))throw Error("The generated prompt did not preserve the original public record. Generate again.");
        const result:PromptDraft={...base,...(omittedDifficulties.length && {omittedDifficulties}),inputCap:request.inputCap ?? null,outputCap:request.outputCap ?? null,workflowVersion:2,criteriaStage:"pending",sourceRecord,successCriteria:[],metrics:[],requirements:[],metricCriteria:[],
          planningAttempts:[...attempts.values()],agents:(base.agents ?? []).filter(role=>role.role!=="expert"),
          workflowAgents:(base.workflowAgents ?? []).filter(pin=>!["workflow-expert","workflow-expert-assignment","workflow-metric-auditor"].includes(pin.id))};
        if(previous?.criteriaStage==="review" && previous.successCriteria?.length &&
            previous.criteriaBasisHash===criteriaBasis(request.objective,domain,sourceRecord)){
          const rows=edits?.success?edits.data.map(row=>previous.successCriteria?.find(saved=>saved.metric===row.metric && saved.criterion===row.criterion) ??
            {...row,kind:"business" as const,source:"operator" as const}):previous.successCriteria;
          if(rows.length && rows.every(row=>row.metric.trim() && row.criterion.trim())){
            result.criteriaStage="review";result.criteriaBasisHash=previous.criteriaBasisHash;
            result.successCriteria=rows;result.metrics=rows.map(row=>row.metric);result.requirements=rows.map(row=>row.criterion);
            result.metricCriteria=rows.map(({metric,criterion})=>({metric,criterion}));
            result.metricAudit=previous.metricAudit?.filter(receipt=>rows.some(row=>row.metric===receipt.metric && row.criterion===receipt.criterion));
            result.auditAgent=previous.auditAgent;result.auditDesigner=previous.auditDesigner;
            result.agents=[...(result.agents ?? []).filter(role=>role.role!=="expert"),...(previous.agents ?? []).filter(role=>role.role==="expert")];
            result.workflowAgents=[...new Map([...(previous.workflowAgents ?? []),...(result.workflowAgents ?? [])].map(pin=>[pin.id,pin])).values()];
          }
        }
        this.drafts.set(result.draftId,result);
        if(this.drafts.size>64)this.drafts.delete(this.drafts.keys().next().value ?? "");
        return {draft:structuredClone(result),reason:generated.reason,measures:[]};
      }
      const missing=manual.filter(row=>!row.criterion);
      const needSuggestions=missing.length>0 || (!manual.length && !authored.length);
      // Bind the auditor to the exact operator labels. It can propose the missing conditions only.
      const measureRequest=missing.length?{...request,measures:{metrics:missing.map(r=>r.metric),criteria:[]}}:request;
      const measureTask=needSuggestions?this.design({...measureRequest,requestId},preparedContext,"suggest"):Promise.resolve(null);
      const [proposal,suggestions]=await Promise.allSettled([prepare(),measureTask]);
      controller.signal.throwIfAborted();
      const suggestion=suggestions.status==="fulfilled"?suggestions.value:null;
      const expertRows=businessRows(suggestion?.metricAudit?.filter(row=>row.sourceQuote && row.evidenceBasis==="task-answer" && row.status!=="external" && scorableSuggestion(row)) ?? [],"expert");
      let business=manual.length?manual.map(row=>row.criterion?row:expertRows.find(expert=>expert.metric===row.metric) ?? row):
        authored.length?authored:expertRows.slice(0,8-selected.length);
      const unfinished=business.filter(row=>!row.criterion);
      if(!business.length)business=fallbackBusiness(request.objective,brief);
      if(proposal.status==="rejected" || !proposal.value.draft){
        const reason=proposal.status==="rejected"?(proposal.reason instanceof Error?proposal.reason.message:"The simulated request could not be prepared. Try again."):proposal.value.reason;
        return {draft:null,measures:business,reason};
      }
      const draft=proposal.value.draft;
      if(!draft.simulation)throw Error("The simulation is missing its challenge record. Generate it again.");
      const measures=combineMeasures(business,challengeRows(draft.simulation,draft.prompt,request.objective,brief));
      const audit=suggestion?.metricAudit?.filter(a=>business.some(m=>m.metric===a.metric && m.criterion===a.criterion));
      const pins=new Map((draft.workflowAgents ?? []).map(agent=>[agent.id,agent]));
      const supportingAssets=[...(domainSource==="inferred"?["workflow-router"]:[]),...(suggestion?["workflow-expert","workflow-expert-assignment","workflow-metric-auditor"]:[])];
      for(const id of supportingAssets)pins.set(id,agentPin(this.registry.get(id)));
      const result:PromptDraft={...draft,workflowAgents:[...pins.values()],simulationMeasures:measures,metrics:measures.map(m=>m.metric),requirements:measures.map(m=>m.criterion).filter(Boolean),
        metricCriteria:measures.map(({metric,criterion})=>({metric,criterion})),metricAudit:audit ?? [],
        planningAttempts:[...attempts.values()],...(suggestion && {occupationalExpert:suggestion.occupationalExpert,expertLookup:suggestion.expertLookup,auditDesigner:suggestion.auditDesigner,auditAgent:suggestion.auditAgent,
          agents:[...(draft.agents ?? []).filter(r=>r.role!=="expert"),...(suggestion.expertRole?[suggestion.expertRole]:[])]})};
      this.drafts.set(result.draftId,result);
      const reason=unfinished.length?"Add a pass condition for "+unfinished.map(row=>"“"+row.metric+"”").join(", ")+". The available case evidence did not establish one.":!business.length?"Add a measurable business success condition before choosing evaluators.":needSuggestions && !expertRows.length && !manual.length
        ?"The expert did not return a usable business measure. Review the suggested fallback condition.":proposal.value.reason;
      return {draft:structuredClone(result),reason,measures};
    }finally{this.controllers.delete(controller);}
  }
  private sceneInstructions(){
    const instructions=this.registry.get("quick-real-world-simulator").instructions;
    return instructions.split("## Scene planning").at(-1)?.split("## Scope review")[0] ?? instructions;
  }
  async optimizeDraft(raw:unknown,onStage?:DesignContext["onStage"],simulate=false,sharedRoute?:PlanningRoute,plannedScene?:Scene,allowPartial=false,statedTask=false):Promise<{draft:PromptDraft|null;reason:string;clarification?:SimulationClarification}> {
    if(!isRecord(raw))throw Error("Choose a generated Quick compare prompt to optimize.");
    const previous=this.preparedForSave(required(raw.draftId,"Draft ID",128));
    if(previous.mode!=="quick")throw Error("Optimize prompt is available in Quick compare.");
    if(previous.workflowVersion===2 && !sharedRoute)throw Error("Use Generate prompt to revise this Quick draft.");
    const reviewed=required(raw.prompt,"Current candidate prompt");
    const selected=simulate ? difficulties.parse(raw.difficulties) : null;
    const task=selected && previous.workflowVersion===2?previous.objective:
      selected && previous.simulation && exactSimulation(previous.simulation,reviewed)?previous.simulation.baseline:reviewed;
    const requestId=optional(raw.requestId,"Planning request ID",64) || randomUUID();
    if(!previous.outputSchema && (raw.input!==undefined || raw.outputSchema!==undefined))
      throw Error("A plain-text prompt cannot acquire a JSON contract during optimization.");
    const schema=previous.outputSchema ? decodeQuickOutputSchema(raw.outputSchema) : undefined;
    const input=schema ? decodeQuickTaskInput(raw.input,reviewed) : undefined;
    const simulation=selected ? simulationSource(task,previous.objective,!!schema) : null;
    const facts=simulation && selected ? requireSimulationSource(simulation.verifiedSource ?? simulation.source,selected) : [];
    const {brief,tail}=splitReviewTask(task);
    // An operator can add a binding or constraint to the instruction before the labelled record.
    // Keep that edited instruction verbatim alongside any previously preserved context.
    const instructionEdited=brief!==splitReviewTask(previous.prompt).brief;
    const preserved=instructionEdited || task===previous.objective
      ? "Operator brief:\n"+[brief,tail.replace(/^Operator brief:\n/,"")].filter(Boolean).join("\n\n") : tail;
    const controller=new AbortController();
    this.controllers.set(controller,requestId);
    try {
      const editor=this.registry.get(selected ? "quick-real-world-simulator" : "quick-draft-editor");
      const implementer=selected ? this.roles().find(role=>role.domain===previous.domain && role.role==="implementer") : undefined;
      if(selected && !implementer)throw Error("The domain implementer for this simulation is unavailable.");
      const route=(sharedRoute?.fork() ?? await PlanningRoute.start(this.adapters,this.planning,controller.signal,
        event=>onStage?.({mode:"quick",...event}),requestId));
      const publicCase=simulation?{objective:simulation.brief,record:simulation.source}:undefined;
      let scene=plannedScene;
      if(!sharedRoute && selected?.length && publicCase){
        const plan=await planPublicScene(route,previous.domain,publicCase,this.sceneInstructions(),quickStarterFor(previous.objective)?.simulationSubject);
        if(plan.kind==="needs-detail")return {draft:null,reason:plan.question,clarification:plan};
        scene=plan.scene;
      }
      const speciality=previous.occupationalExpert ? occupationalExpertInstructions(previous.occupationalExpert,this.registry,this.occupationalProfiles) : "";
      const writer={actor:planningActor(previous.occupationalExpert ?? editor),modelId:previous.occupationalExpert?.modelId};
      const old=previous.simulation;
      const span=old?.spans?.find(value=>value.kind==="noise");
      const priorNoise=old?.perspective && span && exactSimulation(old,previous.prompt)?{perspective:old.perspective,observed:old.observedPerspective,aside:previous.prompt.slice(span.start,span.end)}:undefined;
      const variation=publicCase && selected?.includes("noise")?this.sceneVariations.assign(publicCase,priorNoise):undefined;
      const proposal:SimulationProposal=selected && simulation && implementer ? await writeSimulation(route,previous.domain,previous.objective,
        simulation.brief,simulation.source,selected,facts,
        [[implementer.origin==="local" ? implementer.instructions : implementer.instructions.split("\n\nSimulate Real World\n").at(-1) || implementer.instructions,speciality].filter(Boolean).join("\n"),editor.instructions],
        [editor.instructions,implementer.instructions,...(speciality?[speciality]:[])],optional(raw.revisionInstruction,"Wording preference",600),scene,variation,allowPartial,statedTask,{writer,scope:planningActor(editor)},this.registry) :
        await route.ask("Optimize reviewed prompt",[editor.instructions,speciality].filter(Boolean).join("\n"),
        {domain:previous.domain,currentInstruction:brief,requiredResponseFields:schema?.required,
          assignment:"Revise the wording of the requested deliverable within the approved response fields. For a decision, ask for the recommendation and its basis. For extraction, ask for the requested facts."},
        implementerSchema,650,result=>quickPromptRewrite(brief,required(result.prompt,"Proposed instruction",1500),
          [editor.instructions,...(speciality?[speciality]:[])],previous.domain,result.reason,[],preserved),undefined,writer);
      if(!proposal.text)return {draft:null,reason:proposal.reason};
      if (schema && asksForDecision(proposal.text) && !decisionField(schema) && !previous.schemaReview?.declaredKeys)
        return {draft:null,reason:"The proposed wording asks for a decision. Add a required text field named decision to the response schema, or keep the current draft."};
      if(proposal.text.length>24000 || Object.values(input?.inputs ?? {}).some(value=>!proposal.text.includes(value)))
        return {draft:null,reason:"The revision would change a bound source value or exceed the prompt length limit. Your current draft is still available."};
      const {simulation:priorSimulation,omittedDifficulties:priorOmissions,...base}=previous;
      const applied=selected?.filter(kind=>!proposal.omittedDifficulties?.some(row=>row.kind===kind));
      const draft:PromptDraft={...base,...(proposal.omittedDifficulties && {omittedDifficulties:proposal.omittedDifficulties}),draftId:randomUUID(),prompt:proposal.text,designer:route.designer ?? previous.designer,
        ...(applied && implementer && proposal.questionSource && {simulation:{sceneBasisHash:proposal.scene && hash([previous.domain,publicCase,editor.hash,implementer.hash,proposal.scene]),scene:proposal.scene,perspective:proposal.perspective,observedPerspective:proposal.observedPerspective,scopeEvidence:proposal.scopeEvidence,scopeVerdict:proposal.scopeVerdict,spans:proposal.spans,composition:proposal.composition,questionSource:proposal.questionSource,backgroundSource:proposal.backgroundSource,beliefSource:proposal.beliefSource,difficulties:applied,baseline:task,proposalHash:hash(proposal.text),
          ...(proposal.belief && {belief:proposal.belief}),...(proposal.counterevidence && {counterevidence:proposal.counterevidence}),
          implementer:{domain:implementer.domain,version:implementer.version,hash:implementer.hash,origin:implementer.origin,bundleVersion:implementer.bundle?.version}}}),
        ...(schema && input && {outputSchema:schema,input:{...input,task:proposal.text},
          ...(previous.schemaReview && {schemaReview:{...previous.schemaReview,taskEdited:true}})}),
        promptRationale:{kind:proposal.questionSource==="baseline" && !applied?.length?"retained":"rewritten",original:previous.objective,addition:"",reason:proposal.reason},
        workflowAgents:[...(previous.workflowAgents ?? []).filter(a=>a.id!==editor.id),agentPin(editor)],
        planningAttempts:[...(previous.planningAttempts ?? []),...route.attempts],createdAt:new Date().toISOString()};
      this.drafts.set(draft.draftId,draft);
      if(this.drafts.size>64){
        const oldestOther=[...this.drafts.keys()].find(id=>id!==previous.draftId);
        if(oldestOther)this.drafts.delete(oldestOther);
      }
      return {draft:structuredClone(draft),reason:proposal.reason};
    } finally {this.controllers.delete(controller);}
  }
  approve(input:unknown,recordApproval?:()=>void):ApprovedPrompt {
    if (!isRecord(input)) throw Error('Invalid prompt approval.');
    const {draftId,prompt,metrics}=input;
    const draftKey = required(draftId, "Draft ID", 128);
    const approvedText = required(prompt, "Approved prompt");
    const approvedMetrics = metrics == null ? null : lines(metrics, "Approved metrics", 2000, 0);
    const explicitChecks=input.metricCriteria===undefined?undefined:reviewedPairs.parse(input.metricCriteria);
    const taggedChecks=input.simulationMeasures===undefined?undefined:simulationMeasures.parse(input.simulationMeasures);
    const businessChecks=input.successCriteria===undefined?undefined:approvedBusiness.parse(input.successCriteria);
    if(businessChecks && taggedChecks)throw Error("Select business criteria for this Quick prompt.");
    const identities=(rows:SimulationMeasure[])=>rows.map(({metric,criterion})=>({metric,criterion}));
    if(explicitChecks && approvedMetrics && JSON.stringify(explicitChecks.map(row=>row.metric))!==JSON.stringify(approvedMetrics))
      throw Error("Each selected measure needs a pass condition in the same order.");
    if(taggedChecks && explicitChecks && JSON.stringify(taggedChecks.map(({metric,criterion})=>({metric,criterion})))!==JSON.stringify(explicitChecks))
      throw Error("The simulation checks and edited pass conditions disagree. Review them together.");
    const approvedSchema=(proposed:QuickOutputSchema|undefined)=>{
      if (input.outputSchema === undefined) return proposed;
      if (!proposed) throw Error("Prepare a structured Quick compare draft before editing its output schema.");
      return decodeQuickOutputSchema(input.outputSchema);
    };
    const approvedInput=(record:PromptDraft|ApprovedPrompt)=>{
      const proposed=record.input;
      if (!proposed && input.input===undefined) return undefined;
      if (!proposed) throw Error("Prepare a structured Quick compare draft before editing its JSON input.");
      return decodeQuickTaskInput(input.input===undefined ? {task:approvedText,inputs:proposed.inputs} : input.input,approvedText,record.workflowVersion===2?[record.objective,record.sourceRecord ?? ""]:undefined);
    };
    const approved = transaction(this.db, () => {
      const previous = this.db.prepare("SELECT spec,approval_hash FROM outcome_prompts WHERE draft=?").get(draftKey);
      if (previous) {
        const entry = decodeSaved(previous.spec);
        if ((businessChecks && JSON.stringify(identities(businessChecks))!==JSON.stringify(entry.successCriteria && identities(entry.successCriteria))) ||
            (explicitChecks && JSON.stringify(explicitChecks)!==JSON.stringify(entry.metricCriteria)) ||
            (taggedChecks && JSON.stringify(taggedChecks.map(({metric,criterion,kind})=>[metric,criterion,kind]))!==JSON.stringify(entry.simulationMeasures?.map(({metric,criterion,kind})=>[metric,criterion,kind]))) ||
            previous.approval_hash !== hash({ prompt:approvedText, metrics:approvedMetrics ?? entry.metrics, outputSchema:approvedSchema(entry.outputSchema), input:approvedInput(entry) }))
          throw Error("This draft was already approved with different edits. Create a revision to save your changes.");
        recordApproval?.();
        return entry;
      }
      const draft = this.drafts.get(draftKey);
      if (!draft) throw Error("This draft has expired. Prepare the prompt again before approval.");
      const parent = draft.parentId ? this.get(draft.parentId) : null;
      if (parent) {
        const latest = this.db.prepare("SELECT MAX(version) AS version FROM outcome_prompts WHERE family=?").get(parent.familyId);
        if (latest?.version !== parent.version) throw Error("A newer revision was approved. Start from the latest catalogue version.");
      }
      const id = randomUUID();
      const finalMetrics=approvedMetrics ?? explicitChecks?.map(r=>r.metric) ?? businessChecks?.map(row=>row.metric) ?? draft.metrics;
      let finalBusiness:SimulationMeasure[]|undefined;
      if(draft.workflowVersion===2){
        if(draft.criteriaStage!=="review" || draft.sourceRecord===undefined || draft.criteriaBasisHash!==criteriaBasis(draft.objective,draft.domain,draft.sourceRecord))
          throw Error("Generate success criteria from the business objective before choosing evaluators.");
        if(!retainsSource(approvedText,draft.sourceRecord,draft.objective))throw Error("Keep the original public case record intact when editing the request.");
        if(taggedChecks)throw Error("Choose business success criteria for this Quick prompt.");
        const original=draft.successCriteria ?? [];
        finalBusiness=(businessChecks ?? original).map(row=>{
          const actual=original.find(item=>item.metric===row.metric && item.criterion===row.criterion);
          if(actual)return actual;
          if(row.source!=="operator")throw Error("The submitted criteria do not match this objective review. Review the checks or enter your own pass condition.");
          return row;
        });
        validateReviewedMeasures(finalBusiness,[]);
        if(JSON.stringify(finalMetrics)!==JSON.stringify(finalBusiness.map(row=>row.metric)) ||
          (explicitChecks && JSON.stringify(explicitChecks)!==JSON.stringify(identities(finalBusiness))))
          throw Error("The selected measures and pass conditions must match the reviewed business criteria.");
      }else if(businessChecks)throw Error("Generate business criteria for this Quick prompt before approval.");
      let finalSimulation:SimulationMeasure[]|undefined;
      if(draft.simulationMeasures && draft.simulation){
        const original=draft.simulationMeasures;
        finalSimulation=(taggedChecks ?? original.filter(r=>finalMetrics.includes(r.metric))).map(row=>{
          const retained=original.find(r=>r.kind===row.kind && r.metric===row.metric && r.criterion===row.criterion);
          return retained ?? {...row,source:"operator" as const};
        });
        if(JSON.stringify(finalSimulation.map(r=>r.metric))!==JSON.stringify(finalMetrics))throw Error("Review the edited metrics and their pass conditions before approving.");
        if(explicitChecks && JSON.stringify(explicitChecks)!==JSON.stringify(finalSimulation.map(({metric,criterion})=>({metric,criterion}))))
          throw Error("The approved conditions do not match the selected simulation checks.");
        validateReviewedMeasures(finalSimulation,draft.simulation.difficulties);
        if(((draft.simulation.belief && !approvedText.includes(draft.simulation.belief)) || (draft.simulation.counterevidence && !approvedText.includes(draft.simulation.counterevidence))) &&
          finalSimulation.some(r=>r.kind==="false-premise" && original.some(o=>o.kind===r.kind && o.criterion===r.criterion)))
          throw Error("The mistaken assumption changed. Update its pass condition or regenerate the simulated request before approval.");
      }else if(taggedChecks)throw Error("Generate a simulated request before attaching challenge measures.");
      const outputSchema=approvedSchema(draft.outputSchema);
      const taskInput=approvedInput(draft);
      let schemaReview=draft.schemaReview;
      if (schemaReview && outputSchema) {
        if (asksForDecision(approvedText) || (approvedText===draft.prompt && asksForDecision(draft.objective))) {
          const field=decisionField(outputSchema);
          if (!field && !schemaReview.declaredKeys && hash(outputSchema)===hash(draft.outputSchema))
            throw Error("This task asks for a decision. Add a required, non-null text field named decision to the response schema, or edit the task to ask only for the recorded facts.");
          schemaReview={...schemaReview,decisionField:field};
        } else {
          const {decisionField:_previous,...review}=schemaReview;
          schemaReview=review;
        }
      }
      const {simulation,simulationMeasures:priorProposals,metricAudit,promptRationale,...record}=draft;
      const sameMetrics=JSON.stringify(finalMetrics)===JSON.stringify(draft.metrics);
      // Edited metrics may be reordered, renamed, or newly authored. Only carry a
      // prior criterion when the operator kept its exact reviewed metric.
      const reviewedCriteria=new Map((explicitChecks ?? finalBusiness ?? finalSimulation ?? draft.metricCriteria ?? metricAudit?.filter(row=>row.status!=="external") ?? []).map(row=>[row.metric,row.criterion]));
      const finalRequirements=sameMetrics && !explicitChecks && !finalBusiness && !finalSimulation ? draft.requirements : finalMetrics.flatMap(metric=>{
        const criterion=reviewedCriteria.get(metric);
        return criterion ? [criterion] : [];
      });
      const unchanged=approvedText===draft.prompt;
      const addition=approvedText.startsWith(draft.objective+"\n\n") ? approvedText.slice(draft.objective.length+2) : "";
      const finalRationale=unchanged ? promptRationale : promptRationale?.kind ? {kind:"edited" as const,original:draft.objective,addition:"",reason:"The operator edited the candidate prompt before approving this version."} : addition ? {original:draft.objective,addition,reason:"The operator edited the added instructions before approval."} : undefined;
      const entry = {
        ...record,...(schemaReview && {schemaReview:{...schemaReview,taskEdited:schemaReview.taskEdited || !unchanged}}),...(outputSchema && {outputSchema,input:taskInput}),...(finalRationale && {promptRationale:finalRationale}),
        ...(finalBusiness && {successCriteria:finalBusiness}),...(finalSimulation && {simulationMeasures:finalSimulation}),...(simulation && unchanged && {simulation}),
        ...(simulation && !unchanged && draft.workflowVersion===2 && {authorReceipt:{prompt:draft.prompt,simulation}}),...(metricAudit && (finalBusiness || (unchanged && sameMetrics)) && {metricAudit:metricAudit.filter(row=>finalBusiness ?
          finalBusiness.some(c=>(c.source==="expert" || c.source==="scenario") && c.metric===row.metric && c.criterion===row.criterion) : !explicitChecks || explicitChecks.some(c=>c.metric===row.metric && c.criterion===row.criterion))}), id, familyId:parent?.familyId ?? id, version:parent ? parent.version + 1 : 1,
        prompt:approvedText, metrics:finalMetrics, requirements:finalRequirements,
        metricCriteria:finalMetrics.flatMap(metric=>{
          const criterion=reviewedCriteria.get(metric);
          return criterion ? [{metric,criterion}] : [];
        }),
        approvedAt:new Date().toISOString(),
      };
      this.db.prepare("INSERT INTO outcome_prompts VALUES(?,?,?,?,?,?)")
        .run(id, entry.familyId, entry.version, draftKey, hash({ prompt:entry.prompt, metrics:entry.metrics, outputSchema:entry.outputSchema, input:entry.input }), JSON.stringify(entry));
      recordApproval?.();
      return entry;
    });
    this.drafts.delete(draftKey);
    return approved;
  }
}

