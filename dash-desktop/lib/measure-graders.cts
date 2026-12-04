import {z} from "zod";
import type {ApprovedPrompt} from "./outcome-workflow.cjs";
import {starterMeasure} from "./domain-starters.cjs";
import {rubricCheckpoints,taskIntroductionSchema,type GraderDefinition,type GraderSpec} from "./grader-types.cjs";
import {isExternalOutcomeMetric} from "./metric-audit.cjs";

export const rubricEvidenceInstruction = "For a factual decision, establish the expected result from the supplied case facts or verified reference. Only the candidate output establishes what the candidate said or did. Award each point only for positive evidence in the candidate answer. An unrelated or contradictory action earns zero for that requirement. Do not credit a fact found only in the task, reference or rubric. In the reason, state the expected detail and quote the decisive words or value from the candidate, or name the missing detail.";

export const gevalEvidenceInstruction = "Read the JSON field named output as the candidate answer. Identify the requested decision or deliverable actually stated there before assigning credit. Apply the omission rule when it is absent. Claims in input or reference cannot stand in for the candidate’s words. "+rubricEvidenceInstruction;

// Build the reusable role from the reviewed measure. The dispatched prompt, source
// record and actual candidate answer are case evidence and enter only at scoring.
export function measureTaskIntroduction(domain:string, measure:string, focus?:string):string {
  const subject=measure.length>400 ? measure.slice(0,397)+"…" : measure;
  const target=focus && (focus.length>600 ? focus.slice(0,597)+"…" : focus);
  return "Evaluate the "+domain+" candidate response for this measure: "+subject+
    "."+(target ? " The approved scoring target is: "+target+"." : "")+" Apply the grading criteria to what the candidate actually wrote. Treat the supplied case material as evidence, and explain the decisive match, omission or contradiction.";
}

const metricText=z.string().min(1).max(2000);
export const measureGraderRequest=z.array(z.discriminatedUnion("kind",[
  z.strictObject({metric:metricText,kind:z.literal("skip")}),
  z.strictObject({metric:metricText,kind:z.literal("saved"),graderId:z.string().min(1).max(200)}),
  z.strictObject({metric:metricText,kind:z.literal("rubric"),judgeId:z.string().min(1).max(400),
    threshold:z.number().gt(0).max(1),taskIntroduction:taskIntroductionSchema.optional(),criteria:z.string().trim().min(1).max(6000).optional(),
    checkpoints:rubricCheckpoints.optional(),scoreScale:z.literal("binary").optional(),evidence:z.enum(["task-answer","reference"]).optional()}),
])).max(8);
export type MeasureGraderRequest=z.infer<typeof measureGraderRequest>;
export const pinnedMeasure=z.object({
  metric:metricText,criterion:metricText.nullable(),graderId:z.string().min(1).nullable(),
  graderVersion:z.number().int().positive().nullable(),reason:z.string().min(1).nullable(),
});
export type PinnedMeasure=z.infer<typeof pinnedMeasure>;
export interface MeasureOption {
  referenceRequired?:true;canMapRequestedItems?:boolean;metric:string;criterion:string|null;generated:GraderDefinition|null;reason:string|null;
}

type ApprovedMeasures=Pick<ApprovedPrompt,"domain"|"metrics"|"metricCriteria"|"metricAudit">;
export function measureOptions(approved:ApprovedMeasures,preferredJudge:string|null):MeasureOption[] {
  const pairs=approved.metricCriteria ?? approved.metricAudit;
  if(!pairs)return [];
  return approved.metrics.map(metric=>{
    const criterion=pairs.find(pair=>pair.metric===metric)?.criterion ?? null;
    const audit=approved.metricAudit?.find(row=>row.metric===metric);
    const external=audit?.status==="external" ||
      isExternalOutcomeMetric(metric) || (criterion!==null && isExternalOutcomeMetric(criterion));
    const reason=external ? "This business outcome needs observations outside this run." :
      !criterion ? "Approve a per-answer success criterion for this measure before mapping a grader." : null;
    if(reason || !criterion)return {metric,criterion,generated:null,reason};
    const starter=starterMeasure(approved.domain,metric,criterion);
    const generated:GraderDefinition={
      name:metric.slice(0,100),category:"Approved measure",industry:approved.domain,type:"opik",judgeId:preferredJudge,threshold:1,
      ...(starter?.checkpoints && {checkpoints:[...starter.checkpoints]}),...(starter?.binary && {scoreScale:"binary" as const}),
      taskIntroduction:measureTaskIntroduction(approved.domain,metric,audit?.candidateFieldToCheck || criterion),
      evidenceView:audit?.evidenceBasis==="task-answer" ? "task-answer" : "case",
      ...(audit?.evidenceBasis!=="task-answer" && {requiredEvidence:["reference"]}),
      criteria:["Success measure: "+metric,"Per-answer success criterion: "+criterion,
        gevalEvidenceInstruction,
        "Score this measure alone. When several independent requirements are specified, award proportional credit for the requirements demonstrated by the answer. A missing or incorrect fact loses its own credit. Identify what was correct and what was missing or wrong. For a single exact requirement or a prescribed business decision, award 10 if it is met and 0 otherwise. For qualitative judgments, award 10 for complete support, 5 for a substantively correct but incomplete answer and 0 for an absent or contradicted result."].join("\n"),
    };
    const option={metric,criterion,generated,reason:null};
    return {...option,...(audit?.evidenceBasis==="reference" && {referenceRequired:true as const}),canMapRequestedItems:matchesCompletenessMeasure(option,approved)};
  });
}

// A whole-task coverage check cannot establish the correctness of a named field or one selected deliverable.
function matchesCompletenessMeasure(row:MeasureOption,approved:ApprovedMeasures):boolean {
  const audit=approved.metricAudit?.find(entry=>entry.metric===row.metric);
  if(!row.generated || !row.criterion || audit?.evidenceBasis!=="task-answer" || row.reason)return false;
  const label=row.metric.trim().toLowerCase().replace(/[.!?]$/,"");
  const coverageLabel=/^(?:requested (?:items|deliverables) present|(?:requested |explicit )(?:item|deliverable) coverage|(?:all |requested )deliverables addressed)$/;
  const criterion=row.criterion.toLowerCase().trim().replace(/[.!?]$/,"");
  const object="(?:all|each|every) (?:the )?(?:(?:explicitly )?requested |explicit |required )?(?:deliverables?|items?|parts?)(?: (?:of|in|from) the (?:task|request|checklist))?";
  const covers=new RegExp("^(?:(?:the |a )?(?:answer|response|candidate(?: answer| response)?) (?:explicitly )?)?(?:address(?:es)?|covers?|includes?|lists?|provides?) "+object+"$");
  const covered=new RegExp("^"+object+" (?:are|is) (?:addressed|covered|included|provided)(?: in the (?:answer|response))?$");
  return coverageLabel.test(label) && (covers.test(criterion) || covered.test(criterion));
}

export function pinMeasure(option:MeasureOption,grader:GraderSpec|null):PinnedMeasure {
  return {metric:option.metric,criterion:option.criterion,graderId:grader?.id ?? null,
    graderVersion:grader?.version ?? null,reason:grader ? null : option.reason ?? "Left unscored for this run."};
}
