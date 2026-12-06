"use strict";

const samplingFields = [
  {key:"temperature",label:"Temperature",hint:"0 to 1. Blank uses 0.",example:"Lower temperature usually produces more consistent answers. Try 0 for an inspection handoff, then compare another run at 0.7 to see how the wording varies.",placeholder:"0"},
  {key:"topP",label:"Top-p",hint:"Above 0, up to 1. Blank uses the runtime default.",example:"At 0.9 the model chooses from the most likely next tokens whose combined probability reaches 90%. Lower values narrow the choices.",placeholder:"Runtime default"},
  {key:"topK",label:"Top-k",hint:"Whole numbers from 1 to 2,147,483,647. Blank uses the runtime default.",example:"At 5 the model chooses each next token from its five most likely options. The output token budget controls the length of the answer.",placeholder:"Runtime default"},
] as const;
function savedSamplingForm(value:unknown):UiSamplingForm|undefined {
  if(!isRecord(value))return;
  const form:UiSamplingForm={};
  for(const {key} of samplingFields) {
    const setting=value[key];
    if(setting===undefined)continue;
    if(typeof setting!=="string" || setting.length>32 || !/^[0-9.\-]*$/.test(setting))return;
    form[key]=setting;
  }
  return form;
}
function samplingFromRun(parameters:UiManifest["parameters"]):UiSamplingForm|undefined {
  if(!parameters)return;
  const form:UiSamplingForm={};
  for(const {key} of samplingFields) {
    const setting=parameters[key];
    if(setting!==undefined && (key!=="temperature" || setting!==0))form[key]=String(setting);
  }
  return form;
}
function samplingAvailable(mode:UiMode,key:UiSamplingKey) {
  const ids=selectedModels(mode),available=rosterModels();
  return ids.length>0 && ids.every(id=>available.find(model=>model.id===id)?.samplingControls?.includes(key));
}
function modelSamplingForm(mode:UiMode) {
  return activeScopes[mode]==="models" ? workflows[mode].sampling : undefined;
}
function candidateSamplingIssue(mode:UiMode):string {
  const form=modelSamplingForm(mode);
  if(!form)return "";
  for(const {key,label} of samplingFields) {
    const str=form[key]?.trim();
    if(!str)continue;
    if(!samplingAvailable(mode,key))return label+" is unavailable for the selected models. Clear the override or change the lineup.";
    const value=Number(str);
    if(!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(str) || !Number.isFinite(value) ||
      (key==="temperature" ? value>1 : key==="topP" ? value<=0 || value>1 : !Number.isSafeInteger(value) || value<1 || value>2_147_483_647))
      return key==="temperature"?"Enter a temperature from 0 to 1.":key==="topP"?"Enter a top-p above 0 and up to 1.":"Enter a whole number between 1 and 2,147,483,647 for top-k.";
  }
  return "";
}
function samplingLaunch(mode:UiMode):Pick<UiStartRun,"sampling"> {
  const form=modelSamplingForm(mode);
  if(!form)return {};
  const error=candidateSamplingIssue(mode);
  if(error)throw Error(error);
  const sampling:UiSampling={};
  for(const {key} of samplingFields) {
    const value=form[key]?.trim();
    if(value)sampling[key]=Number(value);
  }
  return {sampling};
}
function formatSampling(parameters:UiSampling) {
  return samplingFields.map(({key,label})=>label+" "+(parameters[key]??(key==="temperature"?"unrecorded":"runtime default"))).join(" · ");
}
function samplingControls(mode:UiMode) {
  if(activeScopes[mode]!=="models")return "";
  const form=workflows[mode].sampling || {},chosen=selectedModels(mode).length;
  const fields=samplingFields.map(({key,label,hint,example,placeholder})=>{
    const supported=samplingAvailable(mode,key),value=form[key] ?? "";
    const id="sampling-"+key;
    const help=supported ? hint : !chosen ? "Select models to check support." :
      value.trim() ? "This lineup does not support the override. Clear it or change models." : "An override is unavailable for this lineup.";
    return '<div class="field"><div class="setup-help-heading"><label for="'+id+'">'+label+'</label>'+
      setupHelp(mode+"-"+key,"Explain "+label,example)+'</div><input id="'+id+'" type="text" inputmode="'+(key==="topK"?"numeric":"decimal")+
      '" maxlength="32" autocomplete="off" data-sampling="'+key+'" value="'+esc(value)+'" placeholder="'+esc(placeholder)+'" '+
      (!supported&&!value.trim()?"disabled":"")+' aria-describedby="sampling-help-'+key+'"><small id="sampling-help-'+key+'">'+esc(help)+'</small></div>';
  });
  return '<fieldset class="candidate-sampling" data-sampling-panel="'+mode+'"><legend>Candidate inference settings</legend>'+
    '<p>These settings apply to every selected model. Leave fields blank for temperature 0 and the runtime’s top-p and top-k defaults.</p>'+
    '<div class="sampling-fields">'+fields.join("")+'</div><button type="button" class="quiet" data-sampling-reset>Reset to defaults</button></fieldset>';
}
function updateSamplingLaunch(mode:UiMode) {
  if(mode==="quick"){rememberQuickLineup();updateQuickGradingControls();}
  else {rememberDatasetSetup();updateDatasetGradingControls();}
}
document.addEventListener("input",event=>{
  const input=event.target;
  if(!(input instanceof HTMLInputElement))return;
  const field=samplingFields.find(field=>field.key===input.dataset.sampling);
  const mode=input.closest<HTMLElement>("[data-sampling-panel]")?.dataset.samplingPanel;
  if(!field || !isRunMode(mode))return;
  const form=workflows[mode].sampling ?? {};
  if(!/^[0-9.\-]*$/.test(input.value)) {
    input.value=form[field.key] || "";
    input.setCustomValidity("Use digits, a decimal point or a minus sign.");
    input.reportValidity();input.setCustomValidity("");
    return;
  }
  workflows[mode].sampling=form;
  if(input.value)form[field.key]=input.value;else delete form[field.key];
  updateSamplingLaunch(mode);
});
document.addEventListener("click",event=>{
  if(!(event.target instanceof Element) || !event.target.closest("[data-sampling-reset]"))return;
  const panel=event.target.closest<HTMLElement>("[data-sampling-panel]"),mode=panel?.dataset.samplingPanel;
  if(!panel || !isRunMode(mode))return;
  workflows[mode].sampling={};
  panel.outerHTML=samplingControls(mode);
  document.querySelector<HTMLButtonElement>("[data-sampling-reset]")?.focus();
  updateSamplingLaunch(mode);
});
