import {z} from "zod";
import {visualDescriptorSchema, type VisualDescriptor, type VisualEvidenceStore} from "./visual-evidence.cjs";

export function publicFrameLabel(frame:{timestampMs?:number;camera?:string},index:number):string {
  return [`Frame ${index+1}`,frame.timestampMs===undefined?null:`${frame.timestampMs} ms`,frame.camera].filter(Boolean).join(" · ");
}

const caseId=z.string().regex(/^[a-zA-Z0-9_.-]{1,100}$/);
const link=z.strictObject({caseId,evidenceId:z.string().regex(/^[a-f0-9]{64}$/)});
const uniqueCases=(rows:readonly {caseId:string}[])=>new Set(rows.map(row=>row.caseId)).size===rows.length;
export const visualCaseLinks=z.array(link).max(200).refine(uniqueCases,"Choose one visual attachment per case.");
export type VisualCaseLink=z.infer<typeof link>;
export type PinnedVisualCase={caseId:string}&VisualDescriptor;

// Split the case association from the immutable descriptor before validating either boundary.
const pinned=z.object({caseId}).passthrough().transform(({caseId,...descriptor})=>({caseId,...visualDescriptorSchema.parse(descriptor)}));
export const pinnedVisualCases=z.array(pinned).min(1).max(200).refine(uniqueCases);

export function pinVisualCases(store:VisualEvidenceStore,links:readonly VisualCaseLink[],caseIds:readonly string[]):PinnedVisualCase[] {
  const pending=new Map(links.map(row=>[row.caseId,row.evidenceId]));
  const result:PinnedVisualCase[]=[];
  for (const id of caseIds) {
    const evidenceId=pending.get(id);
    if(evidenceId===undefined)continue;
    result.push({caseId:id,...store.describe(evidenceId)});
    pending.delete(id);
  }
  if(pending.size)throw Error("A visual attachment belongs to a different case. Select a case in this run and attach the evidence again.");
  return result;
}
