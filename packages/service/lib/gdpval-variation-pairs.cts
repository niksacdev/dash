import {z} from "zod";

export const variationKinds=["ambiguity","noise","false-premise","anchoring"] as const;
export type VariationKind=typeof variationKinds[number];

export const selectedVariationKinds=z.array(z.enum(variationKinds)).min(1).max(variationKinds.length)
  .refine(kinds=>new Set(kinds).size===kinds.length,"Choose each condition once.")
  .transform(kinds=>variationKinds.filter(kind=>kinds.includes(kind)));

const pair=z.strictObject({
  taskId:z.uuid(),title:z.string().min(1).max(500),occupation:z.string().min(1).max(200),condition:z.enum(variationKinds),conditions:selectedVariationKinds.optional(),
  variationId:z.uuid(),sourceDatasetId:z.string().regex(/^reference-[a-f0-9]{64}$/),sourceRevision:z.string().regex(/^[a-f0-9]{40}$/),
  controlCaseId:z.string(),variationCaseId:z.string(),
}).refine(p=>!p.conditions || (p.conditions.length>1 && p.conditions[0]===p.condition)).refine(p=>p.controlCaseId===p.taskId+"/control" && p.variationCaseId===p.taskId+"/variant");
export const pinnedVariationPairs=z.array(pair).min(1).max(8).refine(pairs=>
  new Set(pairs.map(p=>p.taskId)).size===pairs.length && new Set(pairs.map(p=>p.variationId)).size===pairs.length);
export type GdpvalVariationPair=z.infer<typeof pair>;
