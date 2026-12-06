"use strict";

type KeyTarget="quick"|"sample"|"review";
const keySource={quick:'id="qc-inspection-key"',sample:'name="reference"',review:'name="reviewReference"'};
function keyRecord(raw:string):Record<string,unknown>{
  try{const v:unknown=JSON.parse(raw);if(isRecord(v))return v;}catch{/* Free text and empty keys have no named fields. */}
  return {};
}
const advancedKeyHint="Edit this record under Advanced to preserve its original values.";
function guidedKeyAvailable(raw:string):boolean{
  if(!raw.trim())return true;
  const compact=raw.replace(/"(?:\\.|[^"\\])*"|\s+/g,token=>token.startsWith('"')?token:"");
  return JSON.stringify(keyRecord(raw))===compact;
}
function keyAt(record:unknown,path:string):unknown{
  for(const key of path.split(".")){
    if(!isRecord(record) || !Object.hasOwn(record,key))return undefined;
    record=record[key];
  }
  return record;
}
function keySelect(label:string,part:string,pairs:readonly (readonly [string,string])[],value:string){
  return formField(label,'<select data-key-part="'+part+'">'+pairs.map(([v,title])=>opt(v,title,value)).join("")+'</select>');
}
function guidedKey(target:KeyTarget,graders:UiGrader[],raw:string,required:boolean){
  if(graders.some(automotivePanelRule))return inventoryEditor(target,raw,required);
  const saved=keyRecord(raw),field=graders.map(referenceFieldFor).find((k):k is string=>!!k);
  const range=graders.some(g=>g.ruleKey==="inspection-active-range");
  const decision=graders.some(g=>g.ruleKey==="inspection-sample-decision");
  const attributes=keySource[target],id=target==="quick"?"qc-inspection-key":"case-key-"+target;
  const needs=required?' required':'';
  if(!field && !range && !decision)return '<label class="field"><span>What should a correct answer say for this case?</span><textarea '+attributes+needs+' rows="3" maxlength="12000" placeholder="Enter the answer or verified facts in your own words.">'+esc(raw)+'</textarea></label>';
  let body="";
  if(field){
    const value=keyAt(saved,field),kind=value===null?"null":Array.isArray(value) || isRecord(value)?"json":typeof value==="boolean"?"boolean":typeof value==="number"?"number":"text";
    body=keySelect("Type of expected value","kind",[["text","Text"],["number","Number"],["boolean","True or false"],["null","Explicitly empty"],["json","List or object"]],kind)+
      formField("Expected value for "+field,'<input data-key-part="value" maxlength="10000" value="'+esc(value===undefined || value===null?"":typeof value==="object"?JSON.stringify(value):String(value))+'">');
  }else{
    if(range){
      body=[["active","Active drawing revision"],["lower_mm","Lower limit (mm)"],["upper_mm","Upper limit (mm)"],["measured_mm","Measured value (mm)"]].map(([part,label])=>
        formField(label,'<input data-key-part="'+part+'" maxlength="24" '+(part==="active"?'':'inputmode="decimal" ')+'value="'+esc(saved[part] ?? "")+'">')).join("");
      if(decision)body+=keySelect("Drawing rule","rule",[["","Choose the verified rule"],["inclusive_limits","Both limits are inclusive"]],typeof saved.rule==="string"?saved.rule:"");
    }else{
      body=keySelect("Approved disposition","disposition",[["","Choose the verified disposition"],["accept","Accept"],["review","Hold for review"]],String(saved.disposition ?? saved.routing ?? ""));
    }
    if(decision){
      body+=formField("Sample ID (optional)",'<input data-key-part="sample" maxlength="64" value="'+esc(saved.sample ?? "")+'">')+keySelect("Required follow-up","required_action",[["","No signed recheck specified"],["signed_recheck","Signed recheck by Quality"]],String(saved.required_action ?? ""))+
        keySelect("Recheck completion","recheck_complete",[["","Unspecified"],["false","No completed recheck"],["true","Completed recheck"]],String(saved.recheck_complete ?? ""));
    }
  }
  const manualOnly=!guidedKeyAvailable(raw);
  return '<div data-case-key="'+target+'" data-reference-field="'+esc(field ?? "")+'"><fieldset class="cols case-key-fields"'+(manualOnly?' disabled':'')+'>'+body+'</fieldset><small data-key-help aria-live="polite">'+(manualOnly?advancedKeyHint:'')+'</small>'+
    '<details><summary>Advanced · edit the source record</summary><label for="'+id+'">Case reference record</label><textarea '+attributes+(target!=="quick"?' id="'+id+'"':' aria-label="Case reference record"')+' data-key-source rows="3" maxlength="12000">'+esc(raw)+'</textarea></details></div>';
}
// Keep the last complete source while the operator is entering an incomplete number or field.
const priorKeySources=new WeakMap<HTMLElement,{raw:string;edited:Set<string>}>();
function buildCaseKey(root:HTMLElement,base:Record<string,unknown>,edited:Set<string>){
  const fields=new Map(Array.from(root.querySelectorAll<HTMLInputElement|HTMLSelectElement>("[data-key-part]"),e=>[e.dataset.keyPart ?? "",e.dataset.keyPart==="value"?e.value:e.value.trim()]));
  const path=root.dataset.referenceField;
  if(path){
    const kind=fields.get("kind"),raw=fields.get("value") ?? "";
    let value:unknown=raw;
    if(kind==="null")value=null;
    else if(!raw)return {text:"",issue:"Enter the expected value for "+path+"."};
    else if(kind==="number"){
      if(!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw) || !Number.isFinite(Number(raw)) || (Number.isInteger(Number(raw)) && !Number.isSafeInteger(Number(raw))))return {text:"",issue:"Enter a valid number, or choose Text to preserve an identifier."};
      value=Number(raw);
    }else if(kind==="boolean"){
      if(!/^(true|false)$/i.test(raw))return {text:"",issue:"Enter true or false."};
      value=raw.toLowerCase()==="true";
    }else if(kind==="json"){
      try{value=JSON.parse(raw);}catch{return {text:"",issue:"Enter a valid list or object."};}
      if(!isRecord(value) && !Array.isArray(value))return {text:"",issue:"Enter a list or object, or change the value type."};
    }
    const parents:{source:Record<string,unknown>;key:string}[]=[];
    let node:unknown=base;
    for(const key of path.split(".")){
      if(node!==undefined && !isRecord(node))return {text:"",issue:"The existing source uses a different structure. Edit the source record to change this field."};
      const source:Record<string,unknown>=isRecord(node)?node:{};parents.push({source,key});
      node=Object.hasOwn(source,key)?source[key]:undefined;
    }
    for(const {source,key} of parents.reverse())value={...source,[key]:value};
    return {text:JSON.stringify(value),issue:""};
  }
  const data:Record<string,unknown>={...base};
  for(const key of edited){
    const value=fields.get(key);
    if(value===undefined)continue;
    if(value==="")delete data[key];else data[key]=key==="recheck_complete"?value==="true":value;
    if(key==="disposition" && Object.hasOwn(base,"routing"))data.routing=data.disposition;
  }
  if(fields.has("lower_mm")){
    if(!/^[A-Za-z0-9_-]{1,24}$/.test(fields.get("active") ?? ""))return {text:"",issue:"Enter the active drawing revision."};
    for(const k of ["lower_mm","upper_mm","measured_mm"])if(!/^-?\d{1,12}(?:\.\d{1,9})?$/.test(fields.get(k) ?? ""))return {text:"",issue:"Enter the lower limit, upper limit and measurement in millimetres."};
    const scaled=(part:string)=>{const v=fields.get(part) ?? "";const [a,b=""]=v.replace(/^-/,"").split(".");return BigInt(a+b.padEnd(9,"0"))*(v.startsWith("-")?-1n:1n);};
    if(scaled("lower_mm")>scaled("upper_mm"))return {text:"",issue:"The lower limit must be at or below the upper limit."};
    if(fields.has("rule") && !data.rule)return {text:"",issue:"Confirm the limits are inclusive using the source drawing."};
  }else if(!data.disposition && !data.routing)return {text:"",issue:"Choose the approved disposition for this case."};
  return {text:JSON.stringify(data),issue:""};
}
function handleCaseKey(event:Event){
  const el=event.target;
  if(!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement))return;
  const root=el.closest<HTMLElement>("[data-case-key]");
  if(!root)return;
  if(el.hasAttribute("data-key-source") && event.type==="change"){
    priorKeySources.set(root,{raw:el.value,edited:new Set()});
    const parsed=keyRecord(el.value),path=root.dataset.referenceField;
    const manualOnly=!guidedKeyAvailable(el.value);
    requireElement(".case-key-fields",HTMLFieldSetElement,root).disabled=manualOnly;
    const hint=root.querySelector("[data-key-help]");
    if(hint)hint.textContent=manualOnly?advancedKeyHint:"";
    for(const control of root.querySelectorAll<HTMLInputElement|HTMLSelectElement>("[data-key-part]")){
      const part=control.dataset.keyPart ?? "",value=path?keyAt(parsed,path):part==="disposition"?parsed.disposition ?? parsed.routing:parsed[part];
      if(part==="kind")control.value=value===null?"null":typeof value==="boolean"?"boolean":typeof value==="number"?"number":value && typeof value==="object"?"json":"text";
      else control.value=value==null?"":typeof value==="object"?JSON.stringify(value):String(value);
    }
    return;
  }
  if(!el.hasAttribute("data-key-part"))return;
  const source=requireElement("[data-key-source]",HTMLTextAreaElement,root),help=root.querySelector("[data-key-help]");
  const previous=priorKeySources.get(root) ?? {raw:source.value,edited:new Set<string>()};
  const base=keyRecord(previous.raw);
  // Editing raw JSON remains available for records containing duplicate keys or numbers JS cannot round-trip.
  if(!guidedKeyAvailable(previous.raw))return;
  previous.edited.add(el.dataset.keyPart ?? "");priorKeySources.set(root,previous);
  const built=buildCaseKey(root,base,previous.edited);
  source.value=built.text;
  if(help)help.textContent=built.issue;
  source.dispatchEvent(new Event("input",{bubbles:true}));
}
document.addEventListener("input",handleCaseKey);
document.addEventListener("change",handleCaseKey);
