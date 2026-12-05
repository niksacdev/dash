import {z} from "zod";
import {panelDefects,panelZones,type PanelInventory} from "./automotive-panel.cjs";
import type {ChatTurn} from "./runtime-types.cjs";

export const d1Panel={
  origin:"http://127.0.0.1:52994",id:"d1-omni/liquid-d1-omni-2b-fp16",model:"Liquid D1 Omni 2B FP16",
  tokenCapIssue:"D1 Omni returns a fixed packet of visual decisions. Remove explicit token limits or select a generative model.",
  budgetDescription:"D1 Omni returns eight native visual decisions. This operation uses no generation budget or sampling controls.",
  checkpoint:"LiquidAI/d1-Omni-2B-MLX-fp16",operation:"DASH automotive panel inspection v1",
} as const;

// LM Studio lists these decision weights as a vision-capable chat model even on
// runtimes that cannot load its native decision head. Keep the on-disk entry visible.
export function d1ChatLoadIssue(id:string):string|undefined {
  const key=id.toLowerCase().split("/").at(-1) ?? "";
  return /^d1-omni-2b-mlx(?:-fp16)?$/.test(key)
    ? "Use the local D1 Omni visual decision service for this checkpoint. Start it on port 52994 and refresh Local runtimes."
    : undefined;
}

const definitions={
  contour_deformation:"a localized dent, bulge or crease that distorts the panel's surface contour",
  scratch:"a narrow linear abrasion in the surface coating",
  paint_run:"a visible downward drip or sag in the paint coating",
} satisfies Record<typeof panelDefects[number],string>;
const questions=panelZones.flatMap(zone=>[
  ...panelDefects.map(defect=>({key:zone+"_"+defect,zone,defect,
    instructions:"Is "+definitions[defect]+" visible in the "+zone+" half of the panel?"})),
  {key:zone+"_unassessable",zone,defect:null,instructions:"Is the "+zone+" half too obscured across all supplied views to assess its surface?"},
]);

/** These same questions and conventions are visible to both candidates. */
export const automotivePanelTask=[
  d1Panel.operation,
  "Inspect the pictured panel. Divide each view at its vertical midpoint into left and right from the viewer’s perspective. For a hinge or component crossing the midpoint, assign a defect to the half containing its center.",
  "Use only visible surface evidence. Expected contours, seams, reflections and panel edges alone do not establish a defect. For ordered views of one part, combine visible evidence across frames. Mark a zone unassessable when no supplied view shows enough of that half. Omit findings in an unassessable zone.",
  ...questions.map(q=>q.key+" — "+q.instructions),
  'Return one JSON object with both arrays. In "findings", give one {"zone":"left" or "right","defect":"contour_deformation", "scratch" or "paint_run"} for each observed pair. In "unassessable_zones", list the names of unassessable zones. Use [] for an empty array. Omit commentary.',
].join("\n");
export function withAutomotivePanelTask(publicPrompt:string):string {
  return publicPrompt.includes(automotivePanelTask)?publicPrompt:[publicPrompt.trim(),automotivePanelTask].filter(Boolean).join("\n\n");
}
export function panelTaskIssue(turns:readonly ChatTurn[],structured:unknown):string|null {
  if(structured)return "D1 uses the automotive inventory specified in the public task. Use its plain-text prompt with no additional response schema.";
  if(turns.length<1 || turns.length>2 || turns.at(-1)?.role!=="user" || (turns.length===2 && turns[0].role!=="system"))
    return "D1 panel inspection requires one public task with optional system instructions.";
  if(!turns.some(turn=>turn.content.includes(automotivePanelTask)))
    return "Include the complete automotive panel inspection task in the public case before selecting D1.";
  return null;
}
const probability=z.number().finite().min(0).max(1);
const answer=z.object({type:z.literal("bool"),value:z.boolean(),probability,error:z.null().optional(),refusal:z.union([z.literal(false),z.null(),z.literal("")]).optional()})
  .refine(item=>item.value===(item.probability>=.5));
export const panelDecisionReceipt=z.strictObject({operation:z.literal(d1Panel.operation),checkpoint:z.literal(d1Panel.checkpoint),
  decisions:z.array(z.strictObject({key:z.string(),instructions:z.string(),value:z.boolean(),probability})).length(questions.length)})
  .refine(r=>r.decisions.every((d,i)=>d.key===questions[i].key && d.instructions===questions[i].instructions && d.value===(d.probability>=.5)));
export type PanelDecisionReceipt=z.infer<typeof panelDecisionReceipt>;
export function nativePanelQuestions() {return Object.fromEntries(questions.map(q=>[q.key,{type:"noul",instructions:q.instructions}]));}
export function decodePanelAnswers(raw:unknown):{receipt:PanelDecisionReceipt;output:PanelInventory}|null {
  const parsed=z.record(z.string(),answer).safeParse(raw);
  if(!parsed.success || Object.keys(parsed.data).length!==questions.length || !questions.every(q=>Object.hasOwn(parsed.data,q.key)))return null;
  const output:PanelInventory={findings:[],unassessable_zones:[]};
  const decisions=questions.map(({key,zone,defect,instructions})=>{
    const {value,probability}=parsed.data[key];
    if(value){
      if(defect===null)output.unassessable_zones.push(zone);
      else output.findings.push({zone,defect});
    }
    return {key,instructions,value,probability};
  });
  return {receipt:{operation:d1Panel.operation,checkpoint:d1Panel.checkpoint,decisions},output};
}
