import {z} from "zod";
import type {Bench} from "./bench.cjs";
import {candidateScope} from "./candidate-scope.cjs";
import {samplingSchema} from "./candidate-sampling.cjs";
import {visualCaseLinks} from "./visual-cases.cjs";
import {caseAnswerKeySchema,taskIntroductionSchema} from "./grader-types.cjs";
import {judgeReadinessReasons,type JudgeWarning} from "./judge-readiness.cjs";
import {measureGraderRequest} from "./measure-graders.cjs";
import type {StartRun} from "./run-types.cjs";
import {weightsSchema} from "./scorecard.cjs";

const idSchema=z.string().min(1).max(200);
const modelId=z.string().min(1).max(400);
const tokenCap=z.number().int().min(1).max(1_000_000).nullish();
const startRequest=z.object({
  candidateScope:candidateScope.optional(),
  visualEvidence:visualCaseLinks.optional(),
  sampling:samplingSchema.optional(),
  mode:z.enum(["quick","dataset"]), candidateIds:z.array(modelId).min(1).max(2),
  datasetId:idSchema.nullish(),caseId:idSchema.optional(),parentId:idSchema.optional(),
  lineageParentId:z.uuid().optional(),launchRequestId:z.uuid().optional(),workbenchDraftId:z.uuid().optional(),
  repeatOf:z.uuid().optional(),repeatRequestId:z.uuid().optional(),
  approvedPromptId:idSchema.nullish(),caseJudgeId:modelId.optional(),graderIds:z.array(idSchema).max(8).optional(),
  allowHostedDecision:z.boolean().optional(),animation:z.boolean().optional(),inputCap:tokenCap,outputCap:tokenCap,
  datasetScorer:z.enum(["scenario","selected-graders","exact-reference"]).nullish(),
  inspectionOnly:z.literal(true).optional(),
  expectedAnswer:z.string().trim().min(1).max(12000).optional(),
  caseAnswerKey:caseAnswerKeySchema.optional(),
  scorecard:weightsSchema.optional(),measureGraders:measureGraderRequest.optional(),
  outcomeRubric:z.object({type:z.enum(["opik","judge"]).optional(),judgeId:modelId,taskIntroduction:taskIntroductionSchema.optional(),
    criteria:z.string().min(1).max(6000).optional(),threshold:z.number().positive().max(1).optional()}).nullish(),
}).refine(request=>!!request.repeatOf===!!request.repeatRequestId,{path:["repeatRequestId"],message:"Repeat needs its saved run and a request ID."});

const guidance:Record<string,string>={
  mode:"Open Quick compare, Dataset run or Agent EvalBench to select a run type.",
  candidateScope:"Reopen the evaluation setup to choose the intended model or agent workflow.",
  candidateIds:"Choose a supported model or agent lineup from the current roster.",
  datasetId:"Select the dataset snapshot again.",
  approvedPromptId:"Choose an approved prompt version.",
  repeatRequestId:"Reopen the original Quick compare and choose Run again to restore the repeat request.",
  graderIds:"Choose up to eight saved grader versions.",
  caseAnswerKey:"Supply the private case facts for the selected graders. Each section accepts 1 to 12,000 characters.",
  expectedAnswer:"Enter the expected answer or verified facts in 1 to 12,000 characters.",
  measureGraders:"Review each measure, its selected grader and pass threshold.",
  inputCap:"Use a positive whole number for the input token limit.",
  outputCap:"Use a positive whole number for the output token limit.",
};

/** Serializable request suitable for a typed client. Values from every channel are validated at admission. */
export type EvaluationLaunchRequest=z.input<typeof startRequest>;

interface LaunchReview {
  /** The desktop closes pending prompt guidance after a valid setup enters review. */
  onValidated?:()=>void;
  decideJudgeReadiness?:(warnings:JudgeWarning[])=>Promise<boolean>;
}

function requireReadyJudges(warnings:JudgeWarning[]):Promise<boolean> {
  const affected=warnings.map(warning=>warning.model+" · "+warning.graders.join(", ")+". "+judgeReadinessReasons[warning.issue]);
  return Promise.reject(Error("No evaluation started. "+affected.join(" ")));
}

/** Returns the saved run ID after admission. Bench owns execution, evidence, and operation telemetry. */
export async function launchEvaluation(bench:Bench,raw:unknown,review:LaunchReview={}):Promise<string> {
  const parsed=startRequest.safeParse(raw);
  if(!parsed.success){
    const field=parsed.error.issues[0]?.path[0];
    const next=typeof field==="string" ? guidance[field] : undefined;
    throw Error("Invalid run configuration. "+(next ?? "Review the run setup and its selected versions."));
  }
  const request:StartRun={...parsed.data,datasetId:parsed.data.datasetId ?? undefined};
  if(request.parentId)bench.detail(request.parentId);
  review.onValidated?.();
  return bench.startReviewed(request,review.decideJudgeReadiness ?? requireReadyJudges);
}
