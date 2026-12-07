import {z} from "zod";
import {domains} from "../agents/definitions.cjs";
import type {BootstrapDataKey} from "./bootstrap-contract.cjs";

// Pure contracts shared by publication and the read-only runtime projections.
const label=z.string().min(1).max(250);
const passage=z.string().min(1).max(12000);
const id=z.string().regex(/^[a-z][a-z0-9-]{0,99}$/);
const decimal=z.string().regex(/^-?\d{1,12}(?:\.\d{1,9})?$/);
const sha256=z.string().regex(/^[a-f0-9]{64}$/);
const unique=<T,>(items:readonly T[])=>new Set(items).size===items.length;

const inspectionRecord=z.strictObject({
  lot:label,sample:label,active:label,previous:label,lower_mm:decimal,upper_mm:decimal,measured_mm:decimal,
  rule:z.literal("inclusive_limits"),required_action:z.literal("signed_recheck"),recheck_complete:z.literal(false)
});
const check=z.strictObject({
  metric:label,criterion:passage,checkpoints:z.array(passage).min(1).optional(),binary:z.literal(true).optional()
});
const starter=z.strictObject({
  id,revision:z.literal(1),packId:id,domain:z.enum(domains),title:label,task:passage.optional(),
  instruction:passage,evidence:z.array(passage).min(1),handoffInstructionV1:passage.optional(),previousObjectives:z.array(passage),
  simulationSubject:label,simulationIntent:label,simulationChecks:z.array(check).min(1)
});
export const starterCatalogSchema=z.strictObject({
  kind:z.literal("synthetic"),publisher:z.literal("DASH"),inspectionRecordV1:inspectionRecord,starters:z.array(starter).min(1)
}).refine(source=>unique(source.starters.map(s=>s.id)) && source.starters.some(s=>s.id==="manufacturing" && s.handoffInstructionV1),
  "Duplicate starter identity or missing historical inspection handoff.").transform((source,ctx)=>{
  // Resolve the public Quick narratives through the identical path at build time and on runtime readback.
  const fields=new Map(Object.entries(source.inspectionRecordV1));
  const starters=source.starters.map((definition,index)=>{
    if(definition.id!=="manufacturing")return definition;
    const resolveText=(text:string,field:string)=>text.replace(/\{([a-z_]+)\}/g,(token:string,key:string)=>{
      const value=fields.get(key);
      if(typeof value==="string")return value;
      ctx.addIssue({code:"custom",path:["starters",index,field],message:"Unknown or non-text inspection record field: "+key});
      return token;
    });
    return {...definition,instruction:resolveText(definition.instruction,"instruction"),
      evidence:definition.evidence.map(text=>resolveText(text,"evidence")),
      handoffInstructionV1:definition.handoffInstructionV1 && resolveText(definition.handoffInstructionV1,"handoffInstructionV1"),
      previousObjectives:definition.previousObjectives.map(text=>resolveText(text,"previousObjectives"))};
  });
  return {...source,starters};
});
export type StarterDefinition=z.infer<typeof starter>;

const collectionId=z.enum(["manufacturing","automotive","financial-services"]);
export type GdpvalCollectionId=z.infer<typeof collectionId>;
const published={
  kind:z.literal("published"),dataset:z.literal("openai/gdpval"),revision:z.string().regex(/^[0-9a-f]{40}$/)
};
const taskPin=z.strictObject({
  taskId:z.uuid(),collectionId,title:label,sector:label,occupation:label,rowIndex:z.number().int().nonnegative(),sha256,
  writtenQuestion:z.strictObject({title:label,prompt:z.string().min(20).max(2400),rubricItemIds:z.array(z.uuid()).min(2).max(6)}).optional(),
  originalRubricCount:z.number().int().min(1).max(300),rubricItemIds:z.array(z.uuid()).min(1).max(6)
}).refine(pin=>pin.rubricItemIds.length<=pin.originalRubricCount && unique(pin.rubricItemIds) &&
  (!pin.writtenQuestion || (unique(pin.writtenQuestion.rubricItemIds) && pin.writtenQuestion.rubricItemIds.every(id=>pin.rubricItemIds.includes(id)))));
export type GdpvalTaskPin=Omit<z.infer<typeof taskPin>,"rubricItemIds"> & {rubricItemIds:readonly string[]};
const collection=z.strictObject({id:collectionId,title:label,industry:z.enum(["Manufacturing","Financial Services"])});
export const gdpvalLaunchSchema=z.strictObject({
  ...published,parquetSha256:sha256,collections:z.array(collection).min(1),tasks:z.array(taskPin).min(1)
}).refine(launch=>{
  const ids=new Set(launch.collections.map(c=>c.id));
  return ids.size===launch.collections.length && launch.tasks.every(task=>ids.has(task.collectionId)) &&
    unique(launch.tasks.map(task=>task.taskId)) && unique(launch.tasks.map(task=>task.rowIndex));
},"Invalid GDPval launch catalogue identities.");

const terms=z.array(label).min(1);
const knowledgePin=z.strictObject({
  row:z.number().int().nonnegative(),domain:collectionId,title:label,topic:terms,work:terms,
  id:z.uuid(),sector:label,occupation:label,start:z.number().int().nonnegative(),end:z.number().int().positive(),
  digest:sha256,objectiveDigest:sha256
}).refine(pin=>pin.end>pin.start && pin.end-pin.start<=550);
export type GdpvalKnowledgePin=Omit<z.infer<typeof knowledgePin>,"topic"|"work"> & {topic:readonly string[];work:readonly string[]};
const knowledgeSchema=z.strictObject({...published,pins:z.array(knowledgePin).min(1)}).refine(source=>
  unique(source.pins.map(pin=>pin.id)) && unique(source.pins.map(pin=>pin.row)),"Duplicate GDPval context identities.");

export function decodeGdpvalKnowledge(launch:{revision:string;tasks:readonly GdpvalTaskPin[]}, value:unknown) {
  const knowledge=knowledgeSchema.parse(value);
  const ids=new Set(launch.tasks.map(task=>task.taskId));
  const rows=new Set(launch.tasks.map(task=>task.rowIndex));
  if(knowledge.revision!==launch.revision || knowledge.pins.some(pin=>ids.has(pin.id) || rows.has(pin.row)))
    throw Error("The GDPval context must share the launch revision and exclude all evaluation tasks.");
  return knowledge;
}
export function validateGdpvalSources(launch:unknown,knowledge:unknown):void {
  decodeGdpvalKnowledge(gdpvalLaunchSchema.parse(launch),knowledge);
}

const common={key:id,version:z.number().int().positive(),name:label,category:label,criteria:passage};
const diagnosticRule=z.strictObject({...common,scope:z.literal("general"),industry:z.literal("General"),automatic:z.literal(true)});
const industryRule=z.strictObject({...common,scope:z.literal("industry"),industry:z.enum(["Manufacturing","Financial Services"])});
const scenarioRule=industryRule.extend({
  scenario:z.enum(["manufacturing","earnings"]),fields:z.array(z.string().regex(/^[a-z][a-z_]*$/)).min(1)
}).refine(rule=>unique(rule.fields) && rule.industry===(rule.scenario==="earnings"?"Financial Services":"Manufacturing"));
export type ScenarioRule=z.infer<typeof scenarioRule>;
export const graderCatalogSchema=z.strictObject({
  publisher:z.literal("DASH"),rules:z.array(z.union([diagnosticRule,industryRule,scenarioRule])).min(1)
}).refine(source=>unique(source.rules.map(rule=>rule.key+"@"+rule.version)),"Duplicate bundled grader revision.");

const schemas={
  "domain-starters":starterCatalogSchema,"gdpval-launch":gdpvalLaunchSchema,"gdpval-knowledge":knowledgeSchema,"grader-catalog":graderCatalogSchema
} satisfies Record<BootstrapDataKey,z.ZodType>;
export function validateBootstrapSeed(key:BootstrapDataKey,value:unknown):void {
  schemas[key].parse(value);
}
