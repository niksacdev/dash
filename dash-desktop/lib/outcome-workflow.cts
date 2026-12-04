import {composeSimulation,difficulties,exactSimulation,requireSimulationSource,simulationFormat,simulationSource,type SimulationProposal} from "./quick-simulation.cjs";
import {asksForDecision,decisionField,proposeDecisionField,withDecisionEvidence} from "./quick-decision.cjs";
import {quickPromptRewrite,splitQuickObjective,splitReviewTask} from "./quick-prompt-rewrite.cjs";
import {quickStarterFor} from "./domain-starters.cjs";
import {alignIntervalProposal,declaredOutputKeys,declaredPlannerFields,proposedOutputSchema} from "./quick-declaration.cjs";
import {decodeQuickOutputSchema, decodeQuickTaskInput, inputsFromTask, reviewProposedFields, plannerFieldNotesSchema, plannerFieldsSchema, plannerInputsSchema, type QuickOutputSchema, type QuickTaskInput} from "./quick-structure.cjs";
import {randomUUID} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {hash} from "./packs.cjs";
import {RoleStore,transaction,type DomainRole} from "./domain-profiles.cjs";
import {bundledAgents,agentPin,isRecord,isDomain,type Domain,type AgentRegistry} from "../agents/registry.cjs";
import {isExternalOutcomeMetric,externalOutcomeAudit,instructionEcho,knownScorer,proposals,pairSelection,revisedDomainSelection,metricsAuditSchema,validateMetricAudit,type MetricAudit} from "./metric-audit.cjs";
import {candidateGuidance,inspectionCheck} from "./prompt-fidelity.cjs";
import {PlanningRoute,repetitive,tokens,type PlannerAdapters,type PlannerOptions,type PlannerIdentity,type PlanningAttempt} from "./planner-routing.cjs";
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
interface CachedSuggestion {scope:string;domain:Domain;domainSource:PlanningDomainSource;expert:DomainRole;designer:PlannerIdentity;findings:Findings;metricAudit:MetricAudit[];auditDesigner:PlannerIdentity;planningAttempts:PlanningAttempt[]}
function decodeSaved(spec:unknown):ApprovedPrompt {
  if (typeof spec!=="string") throw Error("Invalid saved prompt.");
  return decodeApprovedPrompt(JSON.parse(spec));
}
export class OutcomeWorkflow {
  private readonly drafts = new Map<string,PromptDraft>();
  private readonly suggestions = new Map<string,CachedSuggestion>();
  private readonly controllers = new Set<AbortController>();
  private readonly roleStore:RoleStore;
  constructor(private readonly db:DatabaseSync,private readonly adapters:PlannerAdapters,private readonly planning:PlannerOptions={},
              private readonly registry:AgentRegistry=bundledAgents) {
    this.roleStore=new RoleStore(db,registry);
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
    const {id:unusedId,familyId:unusedFamily,version:unusedVersion,...core}=decodeApprovedPrompt({...value,id,familyId:id,version:1});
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
  cancel() {
    for (const controller of this.controllers) controller.abort();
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
    const pinned = isDomain(dataset?.industry) ? dataset.industry : null;
    if (pinned && manual && manual !== pinned) throw Error("Use the domain assigned to this dataset snapshot.");
    const starter=request.mode==="quick" ? quickStarterFor(objective) : undefined;
    const parent = request.parentId ? this.get(request.parentId) : null;
    if (parent && (parent.mode !== request.mode || parent.datasetId !== (dataset?.datasetId ?? null)))
      throw Error("Revise this prompt with its original run type and dataset snapshot.");
    const structuredOutput = request.structuredOutput ?? !!parent?.outputSchema;
    const scope = hash([request.mode, objective, requestedMetrics, manual, starter?.packId, dataset?.datasetId, dataset?.industry, dataset?.contractHash, dataset?.scorer, context.coverage, parent?.id, context.priorRun?.id]);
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
    const measureContext=metricSource.evidence ? {availableRecords:recordNames(metricSource.evidence)} : {};
    // Snapshot each role before starting asynchronous inference. An admin edit takes effect on the next draft.
    const configs = this.roles();
    const controller = new AbortController();
    this.controllers.add(controller);
    try {
      const requestId = request.requestId || randomUUID();
      const route = await PlanningRoute.start(this.adapters, this.planning, controller.signal,
        event => context.onStage?.({ mode:request.mode, ...event }), requestId);
      const ask = route.ask.bind(route);
      const promptAsset=(id:string)=>this.registry.get(id);

      let domain:Domain|null=prior?.domain || pinned || (isDomain(manual)?manual:null) || starter?.domain || null;
      const domainSource:PlanningDomainSource = prior?.domainSource || (pinned ? "dataset" : manual ? "user" : starter ? "starter" : "inferred");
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
      const findings:Findings = prior?.findings ?? (generate ? {title:titleFor(null,objective.split("\n")[0]),metrics:[],requirements:[]} : await ask(domain + " expert", grounding(expert) +
        "\n" + promptAsset("workflow-expert").instructions +
        (purpose === "suggest" ? "\nReturn only the metrics and requirements arrays." : "\nGive the brief a short title."),
        { ...brief, objective:metricSource.brief, ...measureContext, assignment:promptAsset("workflow-expert-assignment").instructions.replace("{{objective}}",()=>metricSource.brief) },
        purpose === "suggest" ? measureSchema : expertSchema, 550, result => evaluationMeasures(result, objective, requestedMetrics, domain, dataset, [expert.instructions,promptAsset("workflow-expert").instructions,promptAsset("workflow-expert-assignment").instructions]), undefined, {advisoryMetrics:true}));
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
          ...(metricSource.evidence && {assignment:"Name the output fields for a future grader. The candidate has not been run. Each listed case document will be available at grading time. Design the answer-to-source comparison without solving the case."}),
          scenario:dataset ? {title:dataset.title,scorer:dataset.scorer,metrics:dataset.metrics,coverage:context.coverage}:null,
          preserveSelectedWording:!!choices,
        },metricsAuditSchema,1100,result=>validateMetricAudit(result,metricSource.brief,context.pack,context.coverage,requestedMetrics,
          [expert.instructions,promptAsset("workflow-expert").instructions,promptAsset("workflow-expert-assignment").instructions,auditor.instructions],edited));
      const auditDesigner=generate ? (keptAudit.length ? prior?.auditDesigner : null) : sameSelection && prior ? prior.auditDesigner : explicitlyEmpty ? null : route.designer;
      if (!auditDesigner && !explicitlyEmpty && !generate) throw Error("Missing metric auditor identity.");
      const accepted=metricAudit.filter(row=>row.status!=="external");
      const scoring=generate ? chosen.filter(item=>!keptAudit.some(row=>row.metric===item.metric && row.status==="external")) : accepted;
      const metrics=scoring.map(row=>row.metric), requirements=scoring.map(row=>row.criterion).filter(Boolean);
      if (purpose === "suggest") {
        if (!auditDesigner || !expertDesigner) throw Error("Missing planning identity for the metric suggestion.");
        const id = randomUUID();
        this.suggestions.set(id, { scope, domain, domainSource, expert, designer:expertDesigner, findings, metricAudit, auditDesigner, planningAttempts:route.attempts });
        if (this.suggestions.size > 64) this.suggestions.delete(this.suggestions.keys().next().value ?? '');
        return structuredClone({ id, domain, domainSource, expertVersion:expert.version, model:expertDesigner.model, designer:expertDesigner, planningAttempts:route.attempts,
          metrics, criteria:requirements, metricAudit, ...(context.coverage && {auditCoverage:{...context.coverage}}), auditDesigner, auditAgent:agentPin(auditor), criteriaReview:findings.criteriaReview });
      }
      // Audit targets can be numbers, dates, category names or arbitrary expected text.
      // Build the candidate-writing brief from a public allowlist, never by filtering targets.
      const priorEvidence:unknown=brief.priorRun;
      const declaredKeys=structuredOutput ? declaredOutputKeys(objective) : null;
      const quick=request.mode==="quick";
      const author=promptAsset(quick ? "quick-prompt-optimizer" : "workflow-implementer");
      const assignment=promptAsset(quick ? "quick-prompt-assignment" : "workflow-implementer-assignment");
      const authorSources=[implementer.instructions,author.instructions,assignment.instructions];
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
      const guidance = await ask(domain + " implementer", (quick ? implementer.instructions : grounding(implementer)) +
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
        });
      // One focused rewrite is sufficient. A second rejected proposal stays editable as the original.
      const revision=quick && source.evidence && !guidance.text
        ? promptAsset("quick-prompt-revision") : null;
      const revisionAssignment=revision ? promptAsset("quick-prompt-revision-assignment") : null;
      const authored=revision && revisionAssignment ? await ask(domain+" prompt revision",
        [implementer.origin==="local" ? implementer.instructions : "",revision.instructions].filter(Boolean).join("\n"),
        {domain,objective:source.brief,availableRecords:implementerTask.availableRecords,
          assignment:revisionAssignment.instructions,requestedOutputKeys:guidance.outputSchema?.required ?? declaredKeys ?? undefined},
        implementerSchema,550,result=>quickPromptRewrite(objective,required(result.prompt,"Revised prompt",1500),
          [...authorSources,revision.instructions,revisionAssignment.instructions],domain,result.reason,("obsoleteFields" in guidance ? guidance.obsoleteFields : undefined))) : guidance;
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
        ...(outputSchema && {outputSchema,schemaReview,input:{task:prompt,inputs:boundInputs}}),
        ...(generate && {metricCriteria:scoring.filter(row=>row.criterion).map(({metric,criterion})=>({metric,criterion}))}),
        metricAudit,...(context.coverage && {auditCoverage:{...context.coverage}}),...(auditDesigner && {auditAgent:agentPin(auditor),auditDesigner}),promptRationale:{original:objective,addition:quick ? "" : guidance.text,reason:authored.reason,...(quick && {kind:authored.text ? "rewritten" as const : "retained" as const})},
        domain, domainSource, title:findings.title, requirements,
        prompt, criteriaReview:findings.criteriaReview ?? null, guidanceReview:{omitted:authored.omitted,reasons:authored.reasons,...(authored.supplementSource && {supplementSource:authored.supplementSource})}, parentId:parent?.id ?? null,
        datasetId:dataset?.datasetId ?? null, packId:dataset?.packId ?? null, contractHash:dataset?.contractHash ?? null, dataset,
        sourceRunId:context.priorRun?.id ?? null, priorRun:brief.priorRun ?? null,
        suggestions:prior ? { domain, expertVersion:expert.version, designer:prior.designer, metrics:findings.metrics, criteria:findings.requirements } : null,
        agents:[...(generate && !prior ? [] : [expert]),implementer].map(({domain,role,version,hash,sources,origin,bundle}) => ({domain,role,version,hash,sources,origin,bundle})),
        workflowAgents:[...(domainSource==="inferred"?["workflow-router"]:[]),...(generate && !prior ? [] : ["workflow-expert","workflow-expert-assignment"]),...(auditDesigner?["workflow-metric-auditor"]:[]),author.id,assignment.id,...(revision && revisionAssignment?[revision.id,revisionAssignment.id]:[]),...(structuredOutput?["workflow-structured-output"]:[])].map(id=>agentPin(promptAsset(id))),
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
  async optimizeDraft(raw:unknown,onStage?:DesignContext["onStage"],simulate=false):Promise<{draft:PromptDraft|null;reason:string}> {
    if(!isRecord(raw))throw Error("Choose a generated Quick compare prompt to optimize.");
    const previous=this.preparedForSave(required(raw.draftId,"Draft ID",128));
    if(previous.mode!=="quick")throw Error("Optimize prompt is available in Quick compare.");
    const reviewed=required(raw.prompt,"Current candidate prompt");
    const selected=simulate ? difficulties.parse(raw.difficulties) : null;
    const task=selected && previous.simulation && exactSimulation(previous.simulation,reviewed) ? previous.simulation.baseline : reviewed;
    const requestId=optional(raw.requestId,"Planning request ID",64) || randomUUID();
    if(!previous.outputSchema && (raw.input!==undefined || raw.outputSchema!==undefined))
      throw Error("A plain-text prompt cannot acquire a JSON contract during optimization.");
    const schema=previous.outputSchema ? decodeQuickOutputSchema(raw.outputSchema) : undefined;
    const input=schema ? decodeQuickTaskInput(raw.input,reviewed) : undefined;
    const simulation=selected ? simulationSource(task,previous.objective,!!schema) : null;
    const facts=simulation && selected ? requireSimulationSource(simulation.source,selected) : [];
    const {brief,tail}=splitReviewTask(task);
    // An operator can add a binding or constraint to the instruction before the labelled record.
    // Keep that edited instruction verbatim alongside any previously preserved context.
    const instructionEdited=brief!==splitReviewTask(previous.prompt).brief;
    const preserved=instructionEdited || task===previous.objective
      ? "Operator brief:\n"+[brief,tail.replace(/^Operator brief:\n/,"")].filter(Boolean).join("\n\n") : tail;
    const controller=new AbortController();
    this.controllers.add(controller);
    try {
      const editor=this.registry.get(selected ? "quick-real-world-simulator" : "quick-draft-editor");
      const implementer=selected ? this.roles().find(role=>role.domain===previous.domain && role.role==="implementer") : undefined;
      if(selected && !implementer)throw Error("The domain implementer for this simulation is unavailable.");
      const route=await PlanningRoute.start(this.adapters,this.planning,controller.signal,
        event=>onStage?.({mode:"quick",...event}),requestId);
      const proposal:SimulationProposal=selected && simulation && implementer ? await route.ask(previous.domain+" real-world simulation",
        [implementer.origin==="local" ? implementer.instructions : implementer.instructions.split("\n\nSimulate Real World\n").at(-1),editor.instructions].join("\n\n"),
        {domain:previous.domain,businessTask:simulation.brief,publicRecord:simulation.source,difficulties:selected,
          ...(facts.length && {conflictingFacts:facts}),assignment:"As the requester, type a fresh, short question in your own words. Do not repeat the supplied business task."},simulationFormat(selected,facts,previous.domain),450,
        result=>composeSimulation(result,simulation.brief,simulation.source,selected,[editor.instructions,implementer.instructions],previous.domain,facts)) :
        await route.ask("Optimize reviewed prompt",editor.instructions,
        {domain:previous.domain,currentInstruction:brief,requiredResponseFields:schema?.required,
          assignment:"Revise the wording of the requested deliverable within the approved response fields. For a decision, ask for the recommendation and its basis. For extraction, ask for the requested facts."},
        implementerSchema,650,result=>quickPromptRewrite(brief,required(result.prompt,"Proposed instruction",1500),
          [editor.instructions],previous.domain,result.reason,[],preserved));
      if(!proposal.text)return {draft:null,reason:proposal.reason};
      if (schema && asksForDecision(proposal.text) && !decisionField(schema) && !previous.schemaReview?.declaredKeys)
        return {draft:null,reason:"The proposed wording asks for a decision. Add a required text field named decision to the response schema, or keep the current draft."};
      if(proposal.text.length>24000 || Object.values(input?.inputs ?? {}).some(value=>!proposal.text.includes(value)))
        return {draft:null,reason:"The revision would change a bound source value or exceed the prompt length limit. Your current draft is still available."};
      const {simulation:priorSimulation,...base}=previous;
      const draft:PromptDraft={...base,draftId:randomUUID(),prompt:proposal.text,
        ...(selected && implementer && proposal.questionSource && {simulation:{questionSource:proposal.questionSource,backgroundSource:proposal.backgroundSource,difficulties:selected,baseline:task,proposalHash:hash(proposal.text),
          ...(proposal.belief && {belief:proposal.belief}),...(proposal.counterevidence && {counterevidence:proposal.counterevidence}),
          implementer:{domain:implementer.domain,version:implementer.version,hash:implementer.hash,origin:implementer.origin,bundleVersion:implementer.bundle?.version}}}),
        ...(schema && input && {outputSchema:schema,input:{...input,task:proposal.text},
          ...(previous.schemaReview && {schemaReview:{...previous.schemaReview,taskEdited:true}})}),
        promptRationale:{kind:"rewritten",original:previous.objective,addition:"",reason:proposal.reason},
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
  approve(input:unknown):ApprovedPrompt {
    if (!isRecord(input)) throw Error('Invalid prompt approval.');
    const {draftId,prompt,metrics}=input;
    const draftKey = required(draftId, "Draft ID", 128);
    const approvedText = required(prompt, "Approved prompt");
    const approvedMetrics = metrics == null ? null : lines(metrics, "Approved metrics", 2000, 0);
    const approvedSchema=(proposed:QuickOutputSchema|undefined)=>{
      if (input.outputSchema === undefined) return proposed;
      if (!proposed) throw Error("Prepare a structured Quick compare draft before editing its output schema.");
      return decodeQuickOutputSchema(input.outputSchema);
    };
    const approvedInput=(proposed:QuickTaskInput|undefined)=>{
      if (!proposed && input.input===undefined) return undefined;
      if (!proposed) throw Error("Prepare a structured Quick compare draft before editing its JSON input.");
      return decodeQuickTaskInput(input.input===undefined ? {task:approvedText,inputs:proposed.inputs} : input.input,approvedText);
    };
    const approved = transaction(this.db, () => {
      const previous = this.db.prepare("SELECT spec,approval_hash FROM outcome_prompts WHERE draft=?").get(draftKey);
      if (previous) {
        const entry = decodeSaved(previous.spec);
        if (previous.approval_hash !== hash({ prompt:approvedText, metrics:approvedMetrics ?? entry.metrics, outputSchema:approvedSchema(entry.outputSchema), input:approvedInput(entry.input) }))
          throw Error("This draft was already approved with different edits. Create a revision to save your changes.");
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
      const finalMetrics=approvedMetrics ?? draft.metrics;
      const outputSchema=approvedSchema(draft.outputSchema);
      const taskInput=approvedInput(draft.input);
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
      const {simulation,metricAudit,promptRationale,...record}=draft;
      const sameMetrics=JSON.stringify(finalMetrics)===JSON.stringify(draft.metrics);
      // Edited metrics may be reordered, renamed, or newly authored. Only carry a
      // prior criterion when the operator kept its exact reviewed metric.
      const reviewedCriteria=new Map((draft.metricCriteria ?? metricAudit?.filter(row=>row.status!=="external") ?? []).map(row=>[row.metric,row.criterion]));
      const finalRequirements=sameMetrics ? draft.requirements : finalMetrics.flatMap(metric=>{
        const criterion=reviewedCriteria.get(metric);
        return criterion ? [criterion] : [];
      });
      const unchanged=approvedText===draft.prompt;
      const addition=approvedText.startsWith(draft.objective+"\n\n") ? approvedText.slice(draft.objective.length+2) : "";
      const finalRationale=unchanged ? promptRationale : promptRationale?.kind ? {kind:"edited" as const,original:draft.objective,addition:"",reason:"The operator edited the candidate prompt before approving this version."} : addition ? {original:draft.objective,addition,reason:"The operator edited the added instructions before approval."} : undefined;
      const entry = {
        ...record,...(schemaReview && {schemaReview:{...schemaReview,taskEdited:schemaReview.taskEdited || !unchanged}}),...(outputSchema && {outputSchema,input:taskInput}),...(finalRationale && {promptRationale:finalRationale}),
        ...(simulation && unchanged && {simulation}),...(metricAudit && unchanged && sameMetrics && {metricAudit}), id, familyId:parent?.familyId ?? id, version:parent ? parent.version + 1 : 1,
        prompt:approvedText, metrics:finalMetrics, requirements:finalRequirements,
        metricCriteria:finalMetrics.flatMap(metric=>{
          const criterion=reviewedCriteria.get(metric);
          return criterion ? [{metric,criterion}] : [];
        }),
        approvedAt:new Date().toISOString(),
      };
      this.db.prepare("INSERT INTO outcome_prompts VALUES(?,?,?,?,?,?)")
        .run(id, entry.familyId, entry.version, draftKey, hash({ prompt:entry.prompt, metrics:entry.metrics, outputSchema:entry.outputSchema, input:entry.input }), JSON.stringify(entry));
      return entry;
    });
    this.drafts.delete(draftKey);
    return approved;
  }
}

