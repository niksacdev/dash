"use strict";

const syncingOpik = new Set<string>();
const opikWarnings = new Map<string,string>();
async function opikExperimentPanel(saved: UiRunDetail) {
  const id=saved.manifest.id, read=api.opikExperimentStatus;
  let state:UiOpikStatus;
  try {
    if(typeof read!=="function")throw Error("Reopen DASH to reconnect the Opik experiment service.");
    state=await read(id);
  } catch(error) {
    return readFailure("Opik sync status unavailable. This run is saved in DASH.",error,"Check sync status");
  }
  if (!state.configured) return '<section class="panel"><h3>Opik experiments</h3><p>'+esc(state.error || "Configure local Opik with npm run setup:local, then reopen DASH. Saved traces remain available here for review.")+'</p></section>';
  const running=syncingOpik.has(id) || state.active;
  const finished=["completed","failed","canceled","interrupted"].includes(saved.status);
  const receipt = state.state === "synced" ? state.receipt : null;
  if(receipt)opikWarnings.delete(id);
  const warning = (state.state === "partial" && state.receipt?.error) || opikWarnings.get(id);
  return '<section class="panel" aria-label="Opik experiments"><h3>Opik experiments</h3><p>'+esc(state.workspace)+' / '+esc(state.project)+' · '+esc(state.apiUrl)+'</p>'+
    (saved.manifest.visualEvidence?.length?'<p>Visual evidence stays on this device. Opik receives the case attachment ID, kind and frame count. Open this run in DASH to inspect its pixels.</p>':'')+
    (state.state==="synced" && receipt ? '<p>Synced '+esc(receipt.caseCount)+' dataset cases · dataset '+esc(receipt.datasetName)+' · '+esc(receipt.version || receipt.versionId)+'</p>'+
      (receipt.promptVersion?'<p>Approved prompt · '+esc(receipt.promptVersion.name)+' · '+esc(receipt.promptVersion.version || receipt.promptVersion.commit || receipt.promptVersion.id)+'</p>':saved.manifest.approvedPromptId?'<p>This earlier sync did not link a native prompt version.</p>':'')+
      receipt.experiments.map(e=>'<div class="listrow"><div><strong>'+esc(e.candidate)+'</strong><small>'+esc(e.id)+'</small></div><span>'+esc(e.traces)+' traces · '+esc(e.scores)+' scores</span></div>').join("") :
    state.publicationIssue?'<p role="status">'+esc(state.publicationIssue)+'</p>':
    '<p>Sync sends the complete saved dataset snapshot, including case references and SME guidance. It sends candidate text, outputs, timing, token usage and scores for this run’s evaluated cases.'+(saved.manifest.candidates.some(isAgentLane)?' For agents this also includes the profile, deployment revision, reported serving identity, run status, trace coverage and observed tool names, outcomes and timings. Timed model turns include the reported model, token counts, stop reason and available thinking measurements. Pi spans can link a model’s tool request to execution and a later model input through case-specific call references. Commissioning lookups include whether a record was found and whether its required revision was listed as signed. Tool spans omit the request’s packet ID and inventory rows. The dataset, prompts, answers and references can still contain those details. Reported retries are included.':'')+(saved.manifest.approvedPromptId?' The approved candidate-visible prompt is saved in the Opik prompt registry and linked to the experiments.':'')+'</p><button type="button" data-opik-sync="'+esc(id)+'" '+(!finished||running?'disabled':'')+'>'+
    (running?'Syncing…':state.state==="partial"||state.state==="syncing"?'Resume saved run sync':'Sync saved run to Opik')+'</button>')+
    (state.active && !syncingOpik.has(id)?' <button type="button" data-act="retry-read">Check sync status</button>':'')+
    (state.hasDashboard?' <button type="button" data-opik-dashboard>Open Opik dashboard ↗</button>':'')+
    (warning?'<p role="alert">'+esc(warning)+'</p>':'')+'</section>';
}
document.addEventListener("click",async event=>{
  if (!(event.target instanceof Element)) return;
  const button=event.target.closest<HTMLButtonElement>("[data-opik-sync],[data-opik-dashboard]");
  if(!button)return;
  const id=button.dataset.opikSync;
  if(!id){
    const parent=button.closest("section");
    button.disabled=true;
    try{await api.openOpikDashboard();parent?.querySelector("[data-action-error]")?.remove();}
    catch(error){if(parent)inlineError(parent,error);}
    finally{button.disabled=false;}
    return;
  }
  if(syncingOpik.has(id))return;
  syncingOpik.add(id);opikWarnings.delete(id);button.disabled=true;button.textContent="Syncing…";
  try{await api.syncOpikExperiment(id);}catch(error){opikWarnings.set(id,errorText(error));}
  finally{syncingOpik.delete(id);if(trail()[0]==="history" && document.querySelector<HTMLButtonElement>("[data-opik-sync]")?.dataset.opikSync===id)await render();}
});

function syncDisclosure(settings:UiAutomaticOpik,scope?:"dataset"|"quick"){
  if(!settings.enabled)return "Automatic Opik sync is off. DASH keeps the run and its trace review in this workspace.";
  if(!settings.configured)return "Automatic sync is on. Configure an Opik destination to publish future runs. Trace review runs locally.";
  const cases=scope==="dataset"?"Opik receives the full pinned dataset, including held-out references and SME guidance, even when evaluating one case. Larger snapshots stay local.":
    scope==="quick"?"Opik receives the approved prompt. The private Quick compare answer key stays on this device.":
    "Dataset runs share the full pinned dataset, including held-out references and SME guidance. The private Quick compare answer key stays on this device.";
  return "New runs publish to "+settings.apiUrl+" · "+settings.workspace+" / "+settings.project+". "+cases+
    " Opik also receives evaluated prompts, answers, trace measurements and grades. Visual files stay on this device.";
}
function developerTraceSettings(){
  const settings=state.automaticOpik;
  if(!settings)return "";
  return '<section class="panel spacer" aria-labelledby="trace-settings-heading"><h3 id="trace-settings-heading">Run sync and trace review</h3>'+
    '<label class="trace-sync-choice"><input type="checkbox" data-automatic-opik aria-describedby="opik-sharing-scope" '+(settings.enabled?'checked':'')+'> Automatically sync new evaluations to Opik</label>'+
    '<p id="opik-sharing-scope">'+esc(syncDisclosure(settings))+'</p><p class="muted">Local trace reviewers send findings to Expert Log for human review. Turning off sync also stops queued automatic uploads.</p></section>';
}
function launchTraceDisclosure(scope:"dataset"|"quick"){
  const settings=state.automaticOpik;
  if(!settings && typeof api.runTraceProcessing!=="function")return "";
  return '<div class="trace-launch-note"><strong>After this run</strong><span id="launch-sharing-scope" data-launch-scope="'+scope+'">'+
    esc(settings?syncDisclosure(settings,scope):"Opik sharing settings could not be read. Check the destination before starting.")+'</span>'+
    link("Developer settings","developer","link")+'</div>';
}
async function verifyLaunchSharing(host:HTMLElement):Promise<boolean> {
  const disclosure=host.querySelector<HTMLElement>("[data-launch-scope]");
  const settings=(await api.list()).automaticOpik;
  if(!host.isConnected)return false;
  // A pre-sync desktop build has neither the launch policy nor the capability to publish automatically.
  if(!settings && !disclosure && !state.automaticOpik && typeof api.runTraceProcessing!=="function")return true;
  if(!settings || !disclosure)throw Error("DASH could not verify the Opik sharing scope. Reopen this setup before starting the run.");
  const scope=disclosure.dataset.launchScope;
  if(scope!=="quick" && scope!=="dataset")throw Error("The run sharing scope is unavailable. Reopen this setup.");
  const active=syncDisclosure(settings,scope);
  state.automaticOpik=settings;
  if(disclosure.textContent===active)return true;
  disclosure.textContent=active;
  throw Error("The Opik sharing settings changed. Review the updated destination and data scope, then start the run again.");
}
function caseRerunControl(m:UiManifest):string {
  if(!m.datasetId)return "";
  if(m.fixture)return '<div class="row case-rerun">'+btn("Rerun case","rerun")+'</div>';
  return '<section class="case-rerun" data-case-rerun>'+launchTraceDisclosure("dataset")+
    '<button data-act="rerun" aria-describedby="launch-sharing-scope">Rerun case</button></section>';
}
const deliveryLabel:Record<UiTraceProcessing["delivery"]["state"],string>={"not-enrolled":"Automatic delivery inactive",queued:"Queued",syncing:"Publishing",retrying:"Waiting to retry",synced:"Synced",paused:"Paused","action-required":"Needs attention","destination-changed":"Destination changed"};
function reviewCounts(counts:ExpertTraceReviewCounts){
  const labels=[];
  if(counts.reviewed)labels.push(counts.reviewed+" reviewed");
  if(counts.noFindings)labels.push(counts.noFindings+" without findings");
  if(counts.pending)labels.push(counts.pending+" queued");
  if(counts.partial)labels.push(counts.partial+" partially reviewed");
  if(counts.unavailable)labels.push(counts.unavailable+" unavailable");
  return labels.join(" · ");
}
const tracePanelTimers=new WeakMap<HTMLElement,number>();
async function paintTraceStatus(section:HTMLElement,run:string){
  clearTimeout(tracePanelTimers.get(section));
  let item:UiTraceProcessing;
  try{item=await api.runTraceProcessing(run);}
  catch{if(section.isConnected)section.querySelector("[data-processing-copy]")!.textContent="Processing status is unavailable. Refresh to retry.";return;}
  if(!section.isConnected || section.dataset.traceProcessing!==run)return;
  const {delivery,reviews,native}=item;
  const local=reviewCounts(reviews.local),remote=reviewCounts(reviews.opik);
  const content=section.querySelector<HTMLElement>("[data-processing-copy]")!;
  content.innerHTML='<p><strong>Opik · '+esc(deliveryLabel[delivery.state])+'</strong> '+esc(delivery.message)+
    (delivery.nextAttemptAt?' Next attempt '+esc(displayTime(delivery.nextAttemptAt))+'.':'')+'</p>'+
    (item.admitted?'<p><strong>Local trace reviewers</strong> '+esc(local || "Waiting for recorded cases.")+'</p>':'<p>This saved run is available for local trace review.</p>')+
    (remote || native.pending || native.ready || native.unavailable?'<p><strong>Opik trace review</strong> '+
      esc(remote || (native.ready?"Native evidence retrieved.":state.automaticOpik?.enabled===false?"Paused in Developer settings.":native.unavailable && !native.pending?"Native evidence could not be verified.":"Waiting for native evidence."))+
      (native.pending?' · '+native.pending+' awaiting readback':'')+(native.unavailable?' · '+native.unavailable+' unavailable':'')+'</p>':'');
  const analyze=section.querySelector<HTMLButtonElement>("[data-analyze-trace]");
  if(analyze){analyze.hidden=item.admitted && ((!native.unavailable && !native.ready) || state.automaticOpik?.enabled===false);
    analyze.textContent=!item.admitted?"Analyze saved traces":native.ready?"Check Opik for new feedback":"Retry Opik trace read";}
  if((["queued","syncing","retrying"].includes(delivery.state) || reviews.local.pending || reviews.opik.pending || native.pending ||
      (item.admitted && delivery.state==="synced" && !remote && !native.unavailable && !native.ready)) && !document.hidden){
    tracePanelTimers.set(section,window.setTimeout(()=>{if(section.isConnected)void paintTraceStatus(section,run);},8000));
  }
}
function runTraceStatus(run:UiRunDetail){
  if(run.manifest.fixture || !state.automaticOpik || typeof api.runTraceProcessing!=="function")return "";
  const id=run.manifest.id;
  return '<section class="panel spacer" data-trace-processing="'+esc(id)+'"><h3>Trace review and sync</h3><div data-processing-copy aria-live="polite">Checking saved trace status…</div>'+
    '<div class="row">'+link("Review findings in Expert Log",expertRunPath(id),"link")+
    '<button type="button" hidden class="secondary-action" data-analyze-trace>Analyze saved traces</button><button type="button" class="secondary-action" data-refresh-trace>Refresh status</button></div></section>';
}
document.addEventListener("change",async e=>{
  const field=e.target;
  if(!(field instanceof HTMLInputElement) || !field.hasAttribute("data-automatic-opik"))return;
  const prior=state.automaticOpik;field.disabled=true;
  try{
    state.automaticOpik=await api.setAutomaticOpik(field.checked);
    field.checked=state.automaticOpik.enabled;
    const scope=field.closest("section")?.querySelector("#opik-sharing-scope");
    if(scope)scope.textContent=syncDisclosure(state.automaticOpik);
  }catch(error){
    field.checked=Boolean(prior?.enabled);const section=field.closest("section");if(section)inlineError(section,errorText(error));
  }finally{field.disabled=false;}
});
document.addEventListener("click",async e=>{
  const button=e.target instanceof Element && e.target.closest<HTMLButtonElement>("[data-analyze-trace],[data-refresh-trace]");
  if(!button)return;
  const section=button.closest<HTMLElement>("[data-trace-processing]"),id=section?.dataset.traceProcessing;
  if(!section || !id)return;
  button.disabled=true;
  try{
    if(button.hasAttribute("data-analyze-trace"))await api.analyzeSavedTrace(id);
    await paintTraceStatus(section,id);
  }catch(error){inlineError(section,errorText(error));}
  finally{button.disabled=false;}
});
