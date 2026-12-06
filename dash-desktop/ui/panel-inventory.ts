"use strict";

interface PanelZoneEdit {zone:string;status:string;defects:string[]}
const quickPanelEdits=new WeakMap<UiQuickPlan,{raw:string;basis:string;zones:PanelZoneEdit[]}>();
function panelEditBasis(){return JSON.stringify(workflows.quick.visualEvidence?.map(ref=>[ref.caseId,ref.evidenceId]) ?? []);}
function inventoryEditor(target:KeyTarget,raw:string,required:boolean,plan?:UiQuickPlan) {
  const vocabulary=plan?.options?.panelVocabulary ?? state.panelVocabulary;
  const attrs=target==="quick"?'id="qc-expected-answer"':keySource[target];
  const output='<textarea hidden '+attrs+' data-inventory-value>'+esc(raw)+'</textarea>';
  if(!vocabulary?.zones.length || !vocabulary.defects.length)return '<section data-panel-inventory tabindex="-1"><p>Restart the updated DASH app to load the panel zones and defects.</p>'+output+'</section>';
  const prior=plan && quickPanelEdits.get(plan);
  const valid=validQuickPanelKey(raw,vocabulary),saved=keyRecord(raw);
  const findings=Array.isArray(saved.findings)?saved.findings.filter(isRecord):[];
  const obscured=Array.isArray(saved.unassessable_zones)?saved.unassessable_zones:[];
  const zones=prior?.raw===raw && prior.basis===panelEditBasis()?prior.zones:vocabulary.zones.map(zone=>{
    const defects=vocabulary.defects.filter(defect=>valid && findings.some(item=>item.zone===zone && item.defect===defect));
    return {zone,status:!valid?"":obscured.includes(zone)?"obscured":defects.length?"findings":"clean",defects};
  });
  return '<section data-panel-inventory data-inventory-target="'+target+'" data-required="'+required+'" tabindex="-1"><h4>Verified panel inventory</h4>'+
    '<p>Check the source frames. Record each zone as seen from the camera.</p>'+
    (raw && !valid?'<p class="wf-hint">The existing answer needs a verified inventory. Review each zone below.</p>':'')+
    zones.map(({zone,status,defects})=>'<fieldset data-panel-zone="'+esc(zone)+'"><legend>'+esc(zone.charAt(0).toUpperCase()+zone.slice(1))+' zone</legend>'+
      '<label>Zone assessment <select data-panel-state '+(required?'required':'')+'>'+
      opt("","Choose an assessment",status)+opt("clean","Visible, no defects",status)+opt("findings","Visible defects",status)+opt("obscured","Obscured or unassessable",status)+'</select></label>'+
      '<fieldset data-panel-defects'+(status==="findings"?'':' hidden')+'><legend>Observed defects</legend>'+vocabulary.defects.map(defect=>'<label class="choice"><input type="checkbox" data-panel-defect="'+esc(defect)+'"'+(defects.includes(defect)?' checked':'')+'> '+esc(defect.replace(/_/g," "))+'</label>').join("")+'</fieldset></fieldset>').join("")+
    '<button type="button" class="quiet" data-confirm-clean>Confirm all zones visible and defect-free</button>'+
    '<p data-inventory-status role="status">'+(valid?'Verified inventory supplied.':'Review each zone, or confirm the whole panel is defect-free.')+'</p>'+output+'</section>';
}
function updatePanelInventory(root:HTMLElement,confirmClean=false){
  const zones:PanelZoneEdit[]=[];
  for(const group of root.querySelectorAll<HTMLElement>("[data-panel-zone]")){
    const select=requireElement("[data-panel-state]",HTMLSelectElement,group);
    if(confirmClean)select.value="clean";
    const defects:string[]=[];
    for(const box of group.querySelectorAll<HTMLInputElement>("[data-panel-defect]")){
      if(select.value!=="findings")box.checked=false;
      if(box.checked && box.dataset.panelDefect)defects.push(box.dataset.panelDefect);
    }
    requireElement("[data-panel-defects]",HTMLFieldSetElement,group).hidden=select.value!=="findings";
    select.setCustomValidity(select.value==="findings" && !defects.length?"Choose at least one observed defect.":"");
    zones.push({zone:group.dataset.panelZone!,status:select.value,defects});
  }
  const started=zones.some(row=>!!row.status);
  for(const select of root.querySelectorAll<HTMLSelectElement>("[data-panel-state]"))select.required=root.dataset.required==="true" || started;
  const missing=zones.find(row=>!row.status || (row.status==="findings" && !row.defects.length));
  const source=requireElement("[data-inventory-value]",HTMLTextAreaElement,root);
  const value=missing?"":JSON.stringify({findings:zones.flatMap(row=>row.defects.map(defect=>({zone:row.zone,defect}))),
    unassessable_zones:zones.filter(row=>row.status==="obscured").map(row=>row.zone)});
  if(root.dataset.inventoryTarget==="quick"){
    const plan=quickGradePlan();
    if(plan)quickPanelEdits.set(plan,{raw:value,basis:panelEditBasis(),zones});
  }
  requireElement("[data-inventory-status]",HTMLElement,root).textContent=missing?
    (missing.status==="findings"?"Choose an observed defect for the ":"Choose an assessment for the ")+missing.zone+" zone.":"Verified inventory supplied.";
  source.value=value;source.dispatchEvent(new Event("input",{bubbles:true}));
}
document.addEventListener("change",event=>{
  const el=event.target;
  if(!(el instanceof Element) || !el.matches("[data-panel-state],[data-panel-defect]"))return;
  const root=el.closest<HTMLElement>("[data-panel-inventory]");if(root)updatePanelInventory(root);
});
document.addEventListener("click",event=>{
  const button=event.target instanceof Element && event.target.closest("button[data-confirm-clean]");
  const root=button && button.closest<HTMLElement>("[data-panel-inventory]");if(root)updatePanelInventory(root,true);
});
