import {z} from "zod";
import {duplicateKey} from "./run-types.cjs";

export const panelZones=["left","right"] as const;
export const panelDefects=["contour_deformation","scratch","paint_run"] as const;
export const panelRuleKeys=["automotive-panel-match","automotive-defect-recall","automotive-supported-calls","automotive-zone-assessment"] as const;
type PanelRuleKey=typeof panelRuleKeys[number];
export const panelRuleIds=panelRuleKeys.map(key=>"dash/"+key+"/v1");
const finding=z.strictObject({zone:z.enum(panelZones),defect:z.enum(panelDefects)});
const inventory=z.strictObject({findings:z.array(finding).max(48),unassessable_zones:z.array(z.enum(panelZones)).max(8)});
export type PanelInventory=z.infer<typeof inventory>;
const pair=(f:PanelInventory["findings"][number])=>f.zone+" "+f.defect;
export const panelReferenceHelp='Supply the verified panel inventory as JSON with findings and unassessable_zones arrays. Each finding needs an image-relative zone (left or right) and defect (contour_deformation, scratch or paint_run). For a fully visible clean panel, use {"findings":[],"unassessable_zones":[]}.';
export function isPanelKey(key:string|undefined):key is PanelRuleKey {
  return panelRuleKeys.some(k=>k===key);
}
export const isPanelGrader=(g:{type:string;ruleKey?:string}|undefined)=>g?.type==="catalog" && isPanelKey(g.ruleKey);

const invalidInventory="Use both inventory arrays and the specified defect and zone labels.";
function decode(raw:unknown):{value:PanelInventory}|{issue:string} {
  if(typeof raw==="string"){
    if(raw.length>100000)return {issue:"The inventory exceeds the 100,000-character limit."};
    try {
      const parsed:unknown=JSON.parse(raw);
      if(duplicateKey(raw)!==null)return {issue:"The inventory repeats a JSON object field."};
      raw=parsed;
    }catch{return {issue:"The inventory is not one JSON object."};}
  }
  const parsed=inventory.safeParse(raw);
  if(!parsed.success)return {issue:invalidInventory};
  return {value:parsed.data};
}
function verifiedInventory(raw:unknown):{value:PanelInventory}|{issue:string} {
  const parsed=decode(raw);
  if("issue" in parsed)return parsed;
  const {findings,unassessable_zones}=parsed.value;
  if(findings.some(f=>unassessable_zones.includes(f.zone)))
    return {issue:"The reference reports a defect in a zone also marked unassessable."};
  if(new Set(findings.map(pair)).size!==findings.length || new Set(unassessable_zones).size!==unassessable_zones.length)
    return {issue:"The reference repeats a finding or unassessable zone."};
  return parsed;
}
export function hasPanelReference(raw:unknown):boolean {
  return "value" in verifiedInventory(raw);
}
export function scorePanelInventory(key:PanelRuleKey,output:string,reference:unknown):{value:number|null;reason:string} {
  const decoded=verifiedInventory(reference);
  if("issue" in decoded)return {value:null,reason:"The verified panel inventory is unavailable or invalid. "+decoded.issue+" "+panelReferenceHelp};
  const expected=decoded.value,labels=new Set(expected.findings.map(pair)),hidden=new Set(expected.unassessable_zones);
  if(!output.trim())return {value:null,reason:"No candidate answer was recorded."};
  const parsed=decode(output);
  if("issue" in parsed)return {value:0,reason:"Invalid candidate panel inventory. "+parsed.issue};
  const actual=parsed.value,calls=actual.findings.map(pair);
  const conflicting=new Set(actual.findings.filter(f=>actual.unassessable_zones.includes(f.zone)).map(f=>f.zone));
  const eligible=new Set(actual.findings.filter(f=>!conflicting.has(f.zone)).map(pair));
  const matched=[...labels].filter(label=>eligible.has(label)),missed=[...labels].filter(label=>!eligible.has(label));
  const unsupported=calls.filter((label,index)=>!eligible.has(label) || !labels.has(label) || calls.indexOf(label)!==index);
  const incorrectZones=panelZones.filter(zone=>{
    const count=actual.unassessable_zones.filter(z=>z===zone).length;
    return conflicting.has(zone) || count!==(hidden.has(zone)?1:0);
  });
  const contradiction=conflicting.size?" Defects reported in zones also marked unassessable: "+[...conflicting].join(", ")+".":"";
  const summary="Matched: "+(matched.join(", ") || "none")+". Missed: "+(missed.join(", ") || "none")+
    ". Unsupported or repeated: "+(unsupported.join(", ") || "none")+".";
  const visibility="Verified unassessable zones: "+([...hidden].join(", ") || "none")+". Reported unassessable zones: "+
    (actual.unassessable_zones.join(", ") || "none")+". Incorrect zone assessments: "+(incorrectZones.join(", ") || "none")+".";
  switch(key){
    case "automotive-panel-match":return {value:Number(!missed.length && !unsupported.length && !incorrectZones.length),reason:summary+" "+visibility+contradiction};
    case "automotive-defect-recall":return {value:labels.size ? matched.length/labels.size : Number(!calls.length),
      reason:(labels.size ? matched.length+" of "+labels.size+" verified defect-location pairs found. " : "No verified defects; coverage is full only for an empty finding list. ")+summary+contradiction};
    case "automotive-supported-calls":return {value:calls.length ? matched.length/calls.length : 1,
      reason:(calls.length ? matched.length+" of "+calls.length+" reported defect calls supported. " : "No defect calls to count as false alarms. ")+summary+contradiction};
    case "automotive-zone-assessment":return {value:(panelZones.length-incorrectZones.length)/panelZones.length,reason:visibility+contradiction};
  }
}
