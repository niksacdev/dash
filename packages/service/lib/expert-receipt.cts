import type {ExpertImprovement, ExpertReceiptRef, ExpertReceiptView} from "../contracts/index.cjs";
import {hash} from "./content-hash.cjs";
import {analyzeOutputs,type RunReport} from "./run-report.cjs";
import {isInspectionDecision} from "./inspection-decision.cjs";
import {parseFieldRule,type GraderSpec} from "./grader-types.cjs";
import {jsonField,parseCandidateJson,type CaseRow,type RunData,type RunResult,type RunManifest} from "./run-types.cjs";
import type {Candidate} from "./runtime-types.cjs";

// The log shows bounded text. Media descriptors and wire buffers never participate
// in rendering. Free text can itself contain pasted attachment locations or data.
const omitted="[Link or attachment omitted]";
function excerpt(value:string,max=1200):string {
  const sample=value.slice(0,max+256);
  if (/(?:[a-z][\w+.-]*:\/\/|www\.|\bdata\s*:(?:[^,\s]*[,;]|image\/|video\/)|(?:^|[\s"'(=])[~/\\](?:[^/\s]+[/\\])|[a-z]:[\\/]|(?:^|[\s"'(=])\.{1,2}[/\\]|\.(?:jpe?g|png|heic|gif|tiff?|webp|mp4|mov)\b|(?:base64|image_url|dataUrl|sourcePath)["'\s:=]|(?:[A-Za-z0-9+/]{80})|\[(?:\s*\d{1,3}\s*,){12})/i.test(sample))return omitted;
  const plain=sample.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g," ").trim();
  return value.length>max?plain.slice(0,max)+"…":plain;
}
function referenceExcerpt(value:unknown):string {
  if(value===null)return "null";
  if(typeof value==="string")return excerpt(value);
  // A reference can contain arbitrary imported JSON. Never traverse its attachments.
  if(typeof value==="number" || typeof value==="boolean")return String(value);
  if(value && typeof value==="object" && !Array.isArray(value) && !ArrayBuffer.isView(value)){
    const facts:string[]=[];
    for (const [key,field] of Object.entries(value).slice(0,16)) {
      if (/path|bytes|frames|media|image|base64|dataurl|pixels|source_locator/i.test(key))continue;
      if(typeof field==="string" || typeof field==="number" || typeof field==="boolean")facts.push(excerpt(key,80)+" = "+excerpt(String(field),180));
    }
    if(facts.length)return excerpt(facts.join(" · "));
  }
  return "Structured reference saved in the case snapshot.";
}
function scoreFact(label:string,score:number,threshold:number,pass:boolean):string {
  return label+" scored "+score+" against a threshold of "+threshold+" ("+(pass?"passed":"below threshold")+").";
}

/** Safe for the queue. Keep all raw task, rationale, and answer excerpts in the opened receipt. */
export function expertCandidateTarget(candidate:Candidate,result:RunResult,metric:{label:string;threshold:number},
  value:{score:number;pass:boolean},grader?:GraderSpec):ExpertImprovement {
  const measure=excerpt(metric.label,180),caseId=excerpt(result.caseId,150),agent=candidate.kind==="agent";
  const identityParts=[candidate.provider,excerpt(candidate.model,200),candidate.revision?excerpt(candidate.revision,160):"revision unreported"];
  if(candidate.id!==candidate.model){
    const id=excerpt(candidate.id,240);
    identityParts.push(id===omitted?"candidate "+hash(candidate.id):id);
  }
  const identity=identityParts.join(" · ");
  const observation=scoreFact(measure,value.score,metric.threshold,value.pass);
  const retest="Run "+caseId+" with the same prompt, evidence and pinned “"+measure+"” check. Compare the new answer and score with this receipt.";
  if(agent && grader?.type==="trajectory")return {target:"agent",identity,observation,
    change:"Ask the deployment owner to compare the required tool sequence with the events the host actually reported. Adjust the workflow if an expected step is confirmed missing or out of order.",
    retest:"Repeat "+caseId+" in a fresh isolated session and compare completed tool events and trace coverage against the same “"+measure+"” rule."};
  if(isInspectionDecision(grader))return {target:agent?"agent":"model",identity,observation,
    change:"Compare the stated disposition with the active drawing limits. If the SME confirms a wrong release, require the candidate to apply both bounds before reporting its disposition.",
    retest:"Run "+caseId+" and a matched case just across one active limit. Keep the same “"+measure+"” grader and verify the expected disposition switches."};
  const change=!grader && metric.label==="Scenario check" && !value.pass && result.score?.falseAccept
    ?"Test a revision that checks the controlling record before accepting the case. The scenario scorer recorded a false acceptance."
    :grader?.type==="field"?"Check how the candidate selects and writes the field compared by “"+measure+"”. Test a revision on a second case with a different verified value."
    :value.pass?"Have an SME label this answer and a plausible wrong answer for “"+measure+"”. Change the candidate only if the labels expose an incorrect decision."
    :"Use the saved answer and rubric to identify the first requirement of “"+measure+"” that might explain the score. If the SME confirms an omission, test a revision that supplies it.";
  return {target:agent?"agent":"model",identity,observation,change:agent?"Ask the deployment owner to test this change. "+change:change,retest};
}

type ReceiptMetric=Pick<RunReport["metrics"][number],"label"|"threshold"|"version"|"method"|"judge"|"id">;
type JudgingCell={decision?:{provider:string;requestedModel:string;actualModel?:string}};
function promptTargetIdentity(m:RunManifest,result:RunResult) {
  const caseId=excerpt(result.caseId,150);
  const task=result.dispatchedMessages,visual=m.visualEvidence?.find(v=>v.caseId===result.caseId);
  const actual=task?.length ? hash(visual?[task,visual.evidenceId]:task) : null;
  const approved=m.approvedPrompt;
  const promptName=approved?excerpt(approved.title,160)+" · "+excerpt(approved.id,160)+" v"+approved.version:
    (m.datasetId?"Dataset case "+caseId:"Quick compare prompt");
  const promptIdentity=promptName+" · "+(actual?"dispatch "+actual:"recorded dispatch unavailable"+(m.promptHash?" · pinned run "+excerpt(m.promptHash,160):""));
  return {task,visual,actual,approved,promptName,promptIdentity};
}
function pinnedJudge(metric:ReceiptMetric,cell:JudgingCell,grader?:GraderSpec):string {
  const configured=grader?.judge;
  if(cell.decision)return excerpt(cell.decision.provider,80)+" · "+excerpt(cell.decision.requestedModel,160);
  if(configured)return excerpt(configured.provider,80)+" · "+excerpt(configured.model,160)+" · "+excerpt(configured.revision || "revision unreported",160);
  return excerpt(metric.judge ?? "judge unreported",160);
}
function scorerIdentity(metric:ReceiptMetric) {
  const version=metric.version===null?"revision unreported":"revision "+excerpt(String(metric.version),160);
  return excerpt(metric.label,180)+" · "+excerpt(metric.id,210)+" · "+version;
}

/** Only receipt metadata is used here. Publication of local evidence is a separate operation. */
export function expertTargets(m:RunManifest,candidate:Candidate,result:RunResult,metric:ReceiptMetric,
  cell:JudgingCell & {score:number;pass:boolean},grader?:GraderSpec):ExpertImprovement[] {
  const candidateTarget=expertCandidateTarget(candidate,result,metric,cell,grader);
  const targets=[candidateTarget],name=excerpt(metric.label,180),caseId=excerpt(result.caseId,150),scorer=scorerIdentity(metric);
  const {promptIdentity,actual}=promptTargetIdentity(m,result);
  targets.push({target:"prompt",identity:promptIdentity,
    observation:actual?"DASH recorded the public input used for this answer. The score alone does not identify a prompt fault.":"The saved case has no recorded dispatch to establish the wording the candidate saw.",
    change:"Check whether the task explicitly asks for what “"+name+"” measures. If the wording allows conflicting decisions, revise that instruction and keep the answer key private.",
    retest:"Run "+caseId+" with the original and revised instruction, keeping "+candidateTarget.identity+" and “"+name+"” fixed. Compare the decisions and scores."});
  const isJudge=metric.method!=="deterministic";
  let scoringIdentity=scorer;
  if(isJudge){
    scoringIdentity=scorer+" · "+pinnedJudge(metric,cell,grader)+(cell.decision?.actualModel?" · served "+excerpt(cell.decision.actualModel,180):"");
  }
  targets.push({target:isJudge?"judge":"grader",identity:scoringIdentity,observation:candidateTarget.observation,
    change:isJudge?"If the SME disagrees with the score, revise the rubric anchor that separates a correct “"+name+"” answer from a plausible wrong answer. Pin the revised judge or rubric.":
      "If the SME disagrees with this decision, check the verified expected value and the comparison in “"+name+"”. Correct the rule or reference in a new version.",
    retest:"Independently label the saved answer for "+caseId+" and one near miss. Grade the same answers with the original and proposed "+(isJudge?"judge":"rule")+". Compare each score and threshold verdict with the SME labels."});
  return targets;
}

function observedField(g:GraderSpec,output:string,reference:unknown):string|undefined {
  // Read the same documented field paths as the pinned comparator. A malformed
  // historical definition may still have a receipt but cannot identify a field.
  try {
    const {outputField,referenceField}=parseFieldRule(g.criteria);
    const expected=jsonField(reference,referenceField);
    if(expected===undefined)return;
    const answer=parseCandidateJson(output);
    if (!answer.ok) return answer.reason+" The rule expected “"+excerpt(referenceField,80)+"” from the verified source.";
    const actual=jsonField(answer.value,outputField);
    return "Verified "+excerpt(referenceField,80)+" = "+excerpt(referenceExcerpt(expected),200)+". Candidate "+excerpt(outputField,80)+" = "+(actual===undefined?"[missing]":excerpt(referenceExcerpt(actual),200))+".";
  } catch {return;}
}

export function expertReceiptProjection(run:RunData,ref:ExpertReceiptRef,caseRow?:CaseRow) {
  const m=run.manifest;
  const unavailable=()=>Error("This scored receipt is unavailable. Open a finished case with an original business score.");
  if(!ref.grader || [ref.grader,ref.run,ref.trace].some(id=>excerpt(id,1600)===omitted) || m.id!==ref.run || m.fixture || run.status==="queued" || run.status==="running")throw unavailable();
  const matches=run.results.filter(r=>r.trace.id===ref.trace),result=matches[0];
  if(matches.length!==1 || !ref.trace || !result.trace.finished || result.dispatchState || result.error || !result.output?.trim() ||
    result.trace.runId!==m.id || result.trace.candidateId!==result.candidateId || result.trace.caseId!==result.caseId ||
    !m.caseIds.includes(result.caseId) || run.results.filter(r=>r.caseId===result.caseId && r.candidateId===result.candidateId).length!==1)throw unavailable();
  if(caseRow && (caseRow.case_id!==result.caseId || (caseRow.dataset_version && m.datasetVersion && caseRow.dataset_version!==m.datasetVersion)))throw unavailable();
  const candidates=m.candidates.filter(c=>c.id===result.candidateId),candidate=candidates[0];
  if(candidates.length!==1 || candidate.kind==="fixture" || (result.agent && candidate.kind!=="agent"))throw unavailable();
  if(candidate.kind==="agent" && (!result.agent?.remoteRunId || result.agent.status!=="completed"))throw unavailable();
  const metrics=analyzeOutputs(run,true).metrics.filter(g=>g.id===ref.grader),metric=metrics[0];
  const cell=metric?.caseScores.find(row=>row.caseId===result.caseId)?.values.find(v=>v.candidateId===candidate.id);
  if(metrics.length!==1 || metric.informational || !cell || cell.score===null || cell.pass===null)throw unavailable();
  const grader=m.graders.find(g=>g.id===metric.id),version=metric.version===null?null:excerpt(String(metric.version),160);
  const name=excerpt(metric.label,180),caseId=excerpt(result.caseId,150),scorer=scorerIdentity(metric);
  const publicTargets=expertTargets(m,candidate,result,metric,{...cell,score:cell.score,pass:cell.pass},grader);
  const targets=publicTargets.map(t=>({...t}));
  const original=grader && run.assessments.find(a=>a.source!=="saved-output" && a.caseId===result.caseId && a.candidate===candidate.id &&
    a.graderId===metric.id && a.version===grader.version && a.engine===grader.type && a.judge===metric.judge);
  if(original?.judgeConflict)throw unavailable();
  const candidateTarget=targets[0],evidence:ExpertReceiptView["evidence"]=[];
  const add=(label:string,value:string)=>evidence.push({label,value});
  add("Original score",candidateTarget.observation);
  add(candidate.kind==="agent"?"Agent deployment":"Candidate model",candidateTarget.identity);
  if(result.telemetry?.model_instance_id)add("Reported model instance",excerpt(result.telemetry.model_instance_id,240));
  const agent=result.agent;
  if(candidate.kind==="agent"){
    add("Host-reported runtime",agent?.runtime?excerpt(agent.runtime.provider,160)+" · "+excerpt(agent.runtime.model,200):"Unreported");
    add("Agent evidence coverage",agent?"Host status "+agent.status+" · "+agent.traceCoverage+" tool trace":"Host receipt unavailable");
    if(agent?.actions.length && agent.traceCoverage!=="unavailable"){
      add("Observed tool events",agent.actions.slice(0,15).map(event=>"#"+event.seq+" "+excerpt(event.tool,120)+" · "+event.phase).join("\n")+
        (agent.actions.length>15?"\n"+(agent.actions.length-15)+" more recorded events":""));
    }
  }
  const {task,visual,actual,approved,promptName}=promptTargetIdentity(m,result);
  if(approved)add("Approved prompt",promptName+" · family "+excerpt(approved.familyId,160));
  if(m.promptHash)add("Pinned run prompt hash",excerpt(m.promptHash,160));
  if(actual)add("Dispatched case input hash",actual);
  if(visual)add("Visual evidence",visual.frames.length+" frame(s) · "+visual.evidenceId);
  const userTurn=task?.slice().reverse().find(turn=>turn.role==="user");
  add("Dispatched user request",userTurn?excerpt(userTurn.content):"Original dispatched request unavailable");
  const system=task?.find(turn=>turn.role==="system");
  if(system)add("Dispatched system instruction",excerpt(system.content));
  if(m.objective)add("Business objective",excerpt(m.objective));
  const mapping=m.measureGraders?.find(row=>row.graderId===metric.id);
  if(mapping?.criterion)add("Approved success criterion",excerpt(mapping.criterion));
  add("Recorded candidate answer",excerpt(result.output));
  add("Scoring rule",scorer);
  if(original)add("Original assessment ID",excerpt(original.id,160));
  if(grader)add("Pinned rubric",excerpt(grader.criteria));
  if(grader?.type==="catalog")add("Rule implementation",excerpt(grader.ruleKey,180)+" · v"+grader.ruleVersion);
  if(grader && "checkpoints" in grader && grader.checkpoints?.length)add("Rubric checkpoints",excerpt(grader.checkpoints.join("\n")));
  if(caseRow?.rubric)add("Case rubric",excerpt(caseRow.rubric));
  const reference=caseRow?.reference ?? caseRow?.gold;
  if(reference!=null)add("Case reference",referenceExcerpt(reference));
  if(caseRow?.sme_rationale)add("Case SME rationale",excerpt(caseRow.sme_rationale));
  if(cell.reason)add("Original grading rationale",excerpt(cell.reason));
  if(cell.completeness)add("Graded requirements",excerpt(cell.completeness.items.map(item=>item.requirement+" · "+(item.value ?? "unscored")).join("\n")));
  if(cell.opikMetric)add("Native Opik score",cell.opikMetric.nativeScore+" · "+cell.opikMetric.direction);
  if(cell.decision?.probabilityYes!=null)add("Decision evidence","Probability yes "+cell.decision.probabilityYes+" · fail at "+cell.decision.failAt+" · pass at "+cell.decision.passAt);
  if(metric.method!=="deterministic") {
    add("Pinned judge",pinnedJudge(metric,cell,grader));
    if(cell.decision?.actualModel)add("Reported serving judge",excerpt(cell.decision.actualModel,180));
  }
  const [candidateAdvice,promptAdvice,scoringAdvice]=targets;
  const answer=excerpt(result.output,240);
  const criterion=excerpt(mapping?.criterion || caseRow?.rubric || grader?.criteria || name,240);
  let originalFinding=cell.reason?"The original grader reported “"+excerpt(cell.reason,450)+"”.":"";
  if(cell.completeness){
    const missing=cell.completeness.items.filter(item=>item.pass===false).map(item=>excerpt(item.requirement,120));
    if(missing.length)originalFinding="The original coverage judge marked these requirements missing: "+missing.join(" · ")+".";
  }
  if(grader?.type==="opik" && grader.checkpoints){
    const missed=grader.checkpoints.filter(check=>cell.reason.split("\n").some(line=>line.startsWith("Missed · "+check+" — ")));
    const met=grader.checkpoints.filter(check=>cell.reason.split("\n").some(line=>line.startsWith("Met · "+check+" — ")));
    if(missed.length || met.length)originalFinding="The original judge marked "+[met.length?"met: "+met.map(s=>excerpt(s,100)).join(" · "):"",
      missed.length?"missed: "+missed.map(s=>excerpt(s,100)).join(" · "):""].filter(Boolean).join(". It marked ")+".";
  }
  if(originalFinding) {
    candidateAdvice.observation=candidateAdvice.observation+" "+originalFinding+" Answer excerpt: “"+answer+"”.";
    candidateAdvice.change="Compare the answer against “"+criterion+"”. "+(cell.pass?"If the SME disputes the pass, identify the unsupported claim before revising the candidate.":"If the SME confirms the grader’s finding, revise the response behavior for that specific requirement.");
    scoringAdvice.observation=candidateAdvice.observation;
    scoringAdvice.change="Independently label how “"+answer+"” satisfies “"+criterion+"”. If the original receipt disagrees, change the "+(scoringAdvice.target==="judge"?"rubric anchor for this requirement.":"rule or expected value that produced the mismatch.");
  }
  if(scoringAdvice.target==="judge" && reference!=null){
    const savedReference=excerpt(referenceExcerpt(reference),240);
    const comparison=" The saved case reference is “"+savedReference+"”.";
    candidateAdvice.observation+=comparison;
    scoringAdvice.observation+=comparison;
    scoringAdvice.change="Have the SME compare “"+answer+"” with the saved reference “"+savedReference+"” under “"+criterion+"”. If the assigned score misses a material difference, revise that rubric anchor and regrade the saved examples.";
  }
  if(grader?.type==="trajectory" && agent){
    const required=excerpt(grader.criteria.trim().split("\n").join(" → "),300);
    const observed=agent.traceCoverage==="unavailable"?"unavailable":agent.actions.filter(event=>event.phase==="completed").slice(0,12).map(event=>excerpt(event.tool,100)).join(" → ") || "none recorded";
    candidateAdvice.observation="Required completed actions: "+required+". Recorded completions: "+observed+". Host trace coverage: "+agent.traceCoverage+".";
    candidateAdvice.change="Check the deployment’s tool routing against “"+required+"” and inspect the recorded events for the first divergence. Verify gaps in partial coverage with the host.";
    scoringAdvice.observation=candidateAdvice.observation;
  }
  if((metric.builtIn && m.datasetScorer==="exact-reference" && reference!=null) || grader?.type==="exact"){
    const expected=excerpt(referenceExcerpt(grader?.type==="exact"?grader.criteria:reference),240);
    candidateAdvice.observation="The exact check expected “"+expected+"”. The recorded answer was “"+answer+"”. "+scoreFact(name,cell.score,metric.threshold,cell.pass);
    candidateAdvice.change=cell.pass?"Use a contrasting case with a different verified answer to check that the candidate is following the source.":
      "Trace how the candidate selected “"+answer+"” for this case. If the SME verifies “"+expected+"”, adjust the decision that chooses the answer.";
    scoringAdvice.observation=candidateAdvice.observation;
    scoringAdvice.change="Have the SME verify “"+expected+"” against the controlling source and decide whether this task requires exact wording.";
  }
  if(grader?.type==="field"){
    const pair=observedField(grader,result.output,reference);
    if(pair){
      candidateAdvice.observation=pair;
      candidateAdvice.change="Check the answer construction for this field against the verified source and retest it with a different field value.";
      scoringAdvice.observation=pair;
      scoringAdvice.change="Verify this field mapping and the source value with the SME before revising the comparison.";
    }
  }
  if(userTurn){
    const instruction=excerpt(userTurn.content,240);
    promptAdvice.observation="Dispatched request excerpt: “"+instruction+"”. The receipt measures “"+criterion+"”.";
    promptAdvice.change="Ask whether the dispatched wording and its system instructions clearly specify “"+name+"”. If two interpretations fit, revise that instruction and test both versions.";
  }
  if(result.structuredOutputCheck?.valid===false){
    promptAdvice.observation+=" The approved response contract recorded “"+excerpt(result.structuredOutputCheck.message,200)+"”.";
  }
  const view:Omit<ExpertReceiptView,"feedback">={ref:{...ref},caseId,metric:name,graderVersion:version,score:cell.score,threshold:metric.threshold,evidence,targets};
  return {view,publicTargets};
}

export function expertReceipt(run:RunData,ref:ExpertReceiptRef,caseRow?:CaseRow):Omit<ExpertReceiptView,"feedback"> {
  return expertReceiptProjection(run,ref,caseRow).view;
}
