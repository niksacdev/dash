import {z} from "zod";
export const knowledgeText=z.strictObject({
  principle:z.string().trim().min(1).max(800),appliesWhen:z.string().trim().min(1).max(800),evidence:z.string().trim().min(1).max(800),
});
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const adoptedKnowledge=knowledgeText.extend({id:digest,occupation:z.string().min(1).max(200)});
export type AdoptedKnowledge=z.infer<typeof adoptedKnowledge>;
export const reviewedKnowledge=knowledgeText.extend({
  id:digest,domain:z.enum(["Manufacturing","Financial Services"]),occupation:z.string().min(1).max(200),
  collectionId:z.string().min(1).max(100),datasetId:z.string().min(1).max(100),taskId:z.uuid(),revision:z.string().regex(/^[a-f0-9]{40}$/),sourceHash:digest,
  sourceUrl:z.string().url(),sourceTitle:z.string().min(1).max(240),itemIds:z.array(z.uuid()).min(1).max(6),original:knowledgeText,
  model:z.strictObject({id:z.string().min(1),model:z.string().min(1),provider:z.string().min(1),revision:z.string().nullable()}),
  extractor:z.strictObject({id:z.string().min(1),version:z.int().positive(),path:z.string().min(1),hash:digest}),
  occupationalVersion:z.int().positive().nullish(),occupationalHash:digest.nullish(),
  status:z.enum(["proposed","adopted","dismissed"]),createdAt:z.iso.datetime(),reviewedAt:z.iso.datetime().nullable(),roleVersion:z.int().positive().nullable(),
});
export type ReviewedKnowledge=z.infer<typeof reviewedKnowledge>;
export const knowledgeRequest=z.strictObject({collectionId:z.string().min(1).max(100),taskId:z.uuid(),modelId:z.string().min(1).max(400)});
const reviewFields={id:digest,expectedVersion:z.int().positive(),expectedOccupationalVersion:z.int().positive().optional()};
export const knowledgeReview=z.discriminatedUnion("decision",[
  knowledgeText.extend({...reviewFields,decision:z.literal("adopt")}),z.strictObject({...reviewFields,decision:z.literal("dismiss")}),
]);
