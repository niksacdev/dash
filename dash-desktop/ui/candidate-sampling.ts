"use strict";

const samplingFields = [
  {key:"temperature",label:"Temperature",hint:"0–1. Higher values increase variation.",placeholder:"0"},
  {key:"topP",label:"Top-p",hint:"Probability mass to sample, above 0 and up to 1.",placeholder:"Runtime default"},
  {key:"topK",label:"Top-k",hint:"Maximum number of candidate tokens, at least 1.",placeholder:"Runtime default"},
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
function candidateSamplingIssue(mode:UiMode):string {
  const form=workflows[mode].sampling;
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
  const form=workflows[mode].sampling;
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
  const form=workflows[mode].sampling || {},chosen=selectedModels(mode).length;
  const fields=samplingFields.map(({key,label,hint,placeholder})=>{
    const supported=samplingAvailable(mode,key),value=form[key] ?? "";
    const help=supported ? hint : chosen ? "Unavailable for this lineup." : "Select models to check support.";
    return '<label class="field"><span>'+label+'</span><input type="text" inputmode="'+(key==="topK"?"numeric":"decimal")+
      '" maxlength="32" autocomplete="off" data-sampling="'+key+'" value="'+esc(value)+'" placeholder="'+esc(placeholder)+'" '+
      (!supported&&!value.trim()?"disabled":"")+' aria-describedby="sampling-help-'+key+'"><small id="sampling-help-'+key+'">'+esc(help)+'</small></label>';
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
