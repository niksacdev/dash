import {z} from "zod";
import {GradingIssue} from "./grading-errors.cjs";
import type {GraderSpec} from "./grader-types.cjs";

/** Original positive-point items selected for evidence visible in the written response. */
export const gdpvalContentRubric=z.strictObject({
  kind:z.literal("gdpval-content-v1"),taskId:z.uuid(),revision:z.string().regex(/^[a-f0-9]{40}$/),
  totalItems:z.number().int().positive(),items:z.array(z.strictObject({
    id:z.uuid(),criterion:z.string().trim().min(1).max(4000),points:z.number().int().positive().max(100),
  })).min(1).max(6),
}).refine(row=>row.items.length<=row.totalItems && new Set(row.items.map(item=>item.id)).size===row.items.length);
export type GdpvalContentRubric=z.infer<typeof gdpvalContentRubric>;
export function isGdpvalJudge(g:GraderSpec):boolean {
  return g.type==="opik" && g.id.startsWith("gdpval-content-v1/");
}
export function readGdpvalRubric(reference:unknown):GdpvalContentRubric {
  let raw:unknown=reference;
  if(typeof raw==="string" && raw.length<=32000){
    try{raw=JSON.parse(raw);}catch{/* Use a single actionable error for invalid source evidence. */}
  }
  const parsed=gdpvalContentRubric.safeParse(raw);
  if(!parsed.success)throw new GradingIssue("The pinned GDPval task rubric is missing or invalid. Reload its source task before evaluating this answer.");
  return parsed.data;
}
