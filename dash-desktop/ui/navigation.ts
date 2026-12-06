"use strict";

// The same navigation tree is a native dismissible menu when space is limited.
function bindWorkspaceNavigation() {
  const sidebar=document.getElementById("workspace-sidebar"), trigger=document.getElementById("nav-toggle");
  if (!sidebar || !trigger) return;
  const compact=matchMedia("(max-width:720px)");
  const resize=()=>{
    if (compact.matches) {
      if(!sidebar.hasAttribute("popover"))sidebar.setAttribute("popover","auto");
    }
    else {
      if (sidebar.matches(":popover-open")) sidebar.hidePopover();
      sidebar.removeAttribute("popover");
      trigger.setAttribute("aria-expanded","false");
    }
  };
  compact.addEventListener("change",resize);
  trigger.addEventListener("click",resize);
  resize();
  sidebar.addEventListener("toggle",()=>{
    const open=sidebar.matches(":popover-open");
    trigger.setAttribute("aria-expanded",String(open));
    if(open)(sidebar.querySelector<HTMLAnchorElement>('a[aria-current="page"]') ?? sidebar.querySelector<HTMLAnchorElement>('.brand'))?.focus();
  });
  sidebar.addEventListener("click",event=>{
    if(event.target instanceof Element && event.target.closest("a") && sidebar.matches(":popover-open")) sidebar.hidePopover();
  });
}
bindWorkspaceNavigation();

// Only mark edits that live in the current DOM. Workflow and retry drafts have their own owners.
const volatileForms:Record<string,string>={
  "requested-items-setup":"unsaved local judge settings","grade-create":"manual grader edits","grade-sample":"the unsaved test input",
  "catalog-import":"dataset import metadata","endpoint-form":"unsaved endpoint settings","agent-endpoint-form":"unsaved agent connection",
  "planner-fallback":"unsaved fallback settings","case-concurrency":"unsaved case concurrency setting"
};
type NavField=HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement;
const navEdited="[data-nav-edited]";
// A delayed save can establish a new dirty baseline without replacing the form's original reset values.
const navSavedValues=new WeakMap<NavField,string>();
function navFieldChanged(field:NavField) {
  const saved=navSavedValues.get(field);
  if(saved!==undefined)return field.value!==saved;
  if (field instanceof HTMLSelectElement) {
    const original=Array.from(field.options).find(o=>o.defaultSelected) || field.options[0];
    return field.value!==(original?.value || "");
  }
  if (field instanceof HTMLInputElement && (field.type==="checkbox" || field.type==="radio")) return field.checked!==field.defaultChecked;
  return field.value!==field.defaultValue;
}
function trackNavigationEdit(event:Event) {
  const field=event.target;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement)) return;
  if (!field.form?.matches("[data-expert-review],[data-expert-feedback],[data-occupational-editor]") && !field.matches("[data-quick-assignment]") && !(field.name==="output" && field.form?.hasAttribute("data-industry-test-form")) && !volatileForms[field.form?.id || ""]) return;
  document.querySelector("[data-nav-recent]")?.removeAttribute("data-nav-recent");
  const edited=navFieldChanged(field);field.toggleAttribute("data-nav-edited",edited);field.toggleAttribute("data-nav-recent",edited);
}
document.addEventListener("input",trackNavigationEdit);
document.addEventListener("change",trackNavigationEdit);
function forgetNavigationEdits(owner:Element) {
  for(const field of owner.querySelectorAll(navEdited)){field.removeAttribute("data-nav-edited");field.removeAttribute("data-nav-recent");}
}
function consumeSavedForm(form:HTMLFormElement) {
  forgetNavigationEdits(form);
  form.dataset.navSaved="";
  for (const button of form.querySelectorAll<HTMLButtonElement>("button")) if(button.type==="submit")button.disabled=true;
}
function lockNavigationWrite(form:HTMLFormElement) {
  const controls=[...form.querySelectorAll<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement|HTMLButtonElement>("input,textarea,select,button")].filter(control=>!control.disabled);
  for (const control of controls)control.disabled=true;
  form.dataset.navSaving="";form.setAttribute("aria-busy","true");
  return ()=>{for(const control of controls)control.disabled=false;delete form.dataset.navSaving;form.removeAttribute("aria-busy");};
}

// Reuse private form nodes without serializing their values. A refresh can update the
// selected dataset, receipt and runtime roster while an independent editor stays intact.
function paintWorkspace(screen:HTMLElement,html:string,preserve:boolean) {
  if(!preserve){screen.innerHTML=html;return;}
  const fields=screen.querySelectorAll<HTMLElement>(navEdited+",[data-nav-saving]");
  if(!fields.length){screen.innerHTML=html;return;}
  const template=document.createElement("template");template.innerHTML=html;
  const retained=new Map<Element,Element>();
  for(const field of fields) {
    const panel=field.closest<HTMLElement>(".gc-target"),card=panel?.closest<HTMLElement>("[data-use-version]");
    const owner=panel || field.closest("form");
    if(!owner || retained.has(owner))continue;
    let replacement:Element|null=null;
    if(card?.dataset.useVersion && panel){
      const selector='[data-use-version="'+CSS.escape(card.dataset.useVersion)+'"] .gc-target';
      if(card.closest("#grader-receipt"))replacement=template.content.querySelector("#grader-receipt "+selector);
      replacement ??=template.content.querySelector("[data-grade-version] "+selector);
    }else if(owner.id)replacement=template.content.querySelector("#"+CSS.escape(owner.id));
    if(replacement)retained.set(owner,replacement);
  }
  const active=document.activeElement;
  for(const [owner,replacement] of retained)replacement.replaceWith(owner);
  screen.replaceChildren(template.content);
  if(active instanceof HTMLElement && active.isConnected && [...retained.keys()].some(owner=>owner.contains(active)))active.focus({preventScroll:true});
}
function navigationLoss(owner?:Element) {
  const reasons=new Set<string>();
  for (const field of (owner || document).querySelectorAll<NavField>(navEdited)) {
    if (!navFieldChanged(field)) continue;
    if (field.form?.id==="grade-sample" && (pendingSample || retrySample)) continue;
    if (field.form?.id==="catalog-import" && !importDraft) continue;
    const reason=field.form?.hasAttribute("data-occupational-editor")?"the unsaved occupational profile":field.form?.matches("[data-expert-review],[data-expert-feedback]")?"the unsubmitted Expert Log review":field.matches("[data-quick-assignment]")?"the unapplied grader assignment":field.form?.hasAttribute("data-industry-test-form")?"the unsubmitted industry case answer":volatileForms[field.form?.id || ""];
    if(reason)reasons.add(reason);
  }
  return [...reasons].join(" and ");
}
let discardDecision:HTMLDialogElement|null=null;
let navigationDecisionResult:Promise<boolean>|null=null;
function confirmNavigationLoss(loss:string,action:string,draftMode?:UiMode|null):Promise<boolean> {
  if (!loss && !draftMode) return Promise.resolve(true);
  if (discardDecision) return Promise.resolve(false);
  const dialog=document.createElement("dialog");
  discardDecision=dialog;
  dialog.className="navigation-decision";
  dialog.setAttribute("aria-labelledby","nav-dialog-title");
  dialog.setAttribute("aria-describedby","nav-dialog-description");
  dialog.innerHTML='<form method="dialog"><h2 id="nav-dialog-title">Discard unsaved changes?</h2><p id="nav-dialog-description">Continuing will discard '+esc(loss)+'.</p><div><button value="stay" autofocus>Stay here</button><button value="leave">'+esc(action)+'</button></div></form>';
  if(draftMode){
    dialog.innerHTML='<form method="dialog"><h2 id="nav-dialog-title">Save this evaluation draft?</h2><p id="nav-dialog-description">Resume it later in Workbench → Drafts. Save includes confirmed grader choices. Re-enter private case answer keys, custom grader rubric text and connection keys on resume. Discard closes this working copy. Earlier saves remain in Drafts.</p>'+
      (mountedDrafts.get(draftMode)?.saving?'<p>A save is in progress. Discard clears changes made after you submitted that save.</p>':"")+
      (loss?'<p>'+esc(loss)+' will be discarded if you leave.</p>':"")+
      '<p role="alert"></p><div><button value="stay" autofocus>Stay here</button><button value="leave">Discard changes</button><button value="save">Save and leave</button></div></form>';
  }
  const focus=document.querySelector("[data-nav-recent]") || document.activeElement;
  document.body.append(dialog);
  navigationDecisionResult=new Promise<boolean>(resolve=>{
    function finish(leave:boolean) {
      if(discardDecision!==dialog)return;
      discardDecision=null;navigationDecisionResult=null;dialog.close();dialog.remove();
      if (!leave && focus instanceof HTMLElement && focus.isConnected) {
        const target=focus.closest("#workspace-sidebar[popover]") && !focus.checkVisibility()
          ? document.getElementById("nav-toggle") : focus;
        target?.focus({preventScroll:true});
      }
      resolve(leave);
    }
    let pending=false;
    dialog.addEventListener("submit",async event=>{
      event.preventDefault();
      if(pending)return;
      const choice=event.submitter instanceof HTMLButtonElement?event.submitter.value:"stay";
      if(!draftMode || choice==="stay"){finish(choice==="leave");return;}
      pending=true;
      try{
        const workflow=workflows[draftMode];
        if(workflow.busy && !cancelableDraftPlanning(workflow))throw Error("The evaluation setup is being submitted. Wait for its result before leaving.");
        if(choice==="save"){
          if(workflow.busy)throw Error("Preparation is still running. Stay to save the result, or discard this working copy.");
          if(!await saveNamedDraft(draftMode) || mountedIsDirty(draftMode))throw Error("The setup changed while saving. Review it or save again to include the latest edits.");
          const saved=mountedDrafts.get(draftMode);
          if(saved)installDraft(saved.initial,saved.prepared);
        }else{
          if(cancelableDraftPlanning(workflow)){
            if(workflow.activity)await api.cancelDesign(workflow.activity.requestId);
            if(workflows[draftMode]!==workflow)return finish(false);
          }
          clearActiveRun(draftMode);
        }
        finish(true);
      }catch(error){const status=dialog.querySelector('[role="alert"]');if(status)status.textContent=errorText(error);}
      finally{pending=false;}
    });
    dialog.addEventListener("cancel",event=>{event.preventDefault();if(!pending)finish(false);});
    dialog.showModal();
  });
  return navigationDecisionResult;
}
async function allowPageReplacement(action:string,extra="",owner:Element=document.body) {
  const loss=[navigationLoss(owner),extra].filter(Boolean).join(" and ");
  if(loss && !await confirmNavigationLoss(loss,action))return false;
  return true;
}
function unapprovedWorkflowLoss(w:UiWorkflow) {
  return !w.approved && (w.draft || w.objective.trim() || w.metrics.trim()) ? "the current unapproved "+(w.mode==="quick"?"Quick compare":"dataset")+" objective and its edits" : "";
}

// Chromium's native index covers Back/Forward entries created before DASH loaded.
let visibleHash=location.hash;
let navigationAttempts=0;
function launchOwnsSetup() {
  const attempt=navigationAttempts,origin=visibleHash,stillHere=currentVisit();
  return ()=>stillHere() && navigationAttempts===attempt && visibleHash===origin && location.hash===origin && !navigationDecisionResult;
}
function nativeStep() {
  const index=window.navigation?.currentEntry?.index;
  return typeof index==="number" && index>=0 ? index : undefined;
}
let visibleStep=nativeStep();
let allowedHash:string|null=null;
function navigateAfterDecision(hash:string) {
  allowedHash="#"+hash;location.hash=hash;
}
let rollingBack=false;
function cancelableDraftPlanning(workflow:UiWorkflow):boolean {
  return ["design","suggest","optimize","simulate"].includes(workflow.busy);
}
function runResetScopes(mode:UiMode) {
  const scopes=new Set([cardScope(mode)]);
  const snapshot=mode==="dataset"?dataset():undefined;
  if(snapshot)scopes.add("dataset:"+snapshot.id);
  return scopes;
}
function clearActiveRun(mode:UiMode) {
  const workflow=workflows[mode];
  cancelVisualPreparation(workflow);
  if(workflow.activity)planningRequests.delete(workflow.activity.requestId);
  for(const scope of runResetScopes(mode)){
    graderDesignDrafts.delete(graderRunKey(scope,mode));
    cardSuggestions.delete(graderRunKey(scope,mode));
  }
  detachWorkbenchDraft(mode);
  workflows[mode]=plannerState(mode);
  resetModelSelection(mode);
  if(mode==="quick"){
    leaveQuickSetup();
  }else{
    resetDatasetSetupReceipt();
    readDatasetSetup=true;
    const snapshot=dataset();
    if(snapshot){
      datasetScorerChoices.delete(snapshot.id);
      const scope=activeDatasetGraderScope();
      datasetGradeSelections.delete(scope);
      writeGraderAttachment(scope,[]);
      installScorecardDraft("dataset",scope,null);
    }
    datasetId="";
  }
}
async function startFreshRun(mode:UiMode, targetSetup:"new"|"dataset-instructions"="new",agentIds:string[]=[],scope:UiCandidateScope=agentIds.length?"agents":"models") {
  if(!state){message("The workspace is loading. Choose New run again when it opens.");return;}
  navigationAttempts++;
  const origin=currentDraftMode();
  const resetScopes=runResetScopes(mode);
  const pendingScopes=new Set([...resetScopes].map(subject=>graderRunKey(subject,mode,scope)));
  if(origin)pendingScopes.add(graderRunKey(cardScope(origin),origin));
  const gradingPending=[...pendingScopes].some(scope=>graderDesignDrafts.get(scope)?.busy);
  if(gradingPending || [mode,origin].some(target=>target && workflows[target].busy && !cancelableDraftPlanning(workflows[target]))){
    message("Wait for the current setup operation to finish, then choose New run.");
    return;
  }
  const stillHere=currentVisit();
  const nativeSnapshot=targetSetup==="dataset-instructions" ? dataset() : undefined;
  const parentRun=targetSetup==="dataset-instructions" ? workflows.dataset.lineageParentId : undefined;
  const sampling=parentRun?workflows.dataset.sampling:undefined;
  const active=origin && hasDepartureChanges(origin) ? origin : null;
  const pendingPlan=[...resetScopes].some(subject=>graderDesignDrafts.get(graderRunKey(subject,mode,scope))?.hasPlan);
  const loss=[navigationLoss(),pendingPlan?"the unconfirmed grader plan":""].filter(Boolean).join(" and ");
  if(!await confirmNavigationLoss(loss,"Discard and start a new run",active) || !stillHere())return;
  if(agentIds.some(id=>!state.agentEndpoints?.some(agent=>agent.id===id && !agentUnavailable(agent)))){
    message("A chosen agent version is unavailable. Refresh the connected agent and choose an available version.");return;
  }
  // Check the workspace that will be replaced, including a parked model or agent draft.
  const previousScope=activeScopes[mode];
  activateScope(mode,scope);
  if((mode!==origin || previousScope!==scope) && hasDepartureChanges(mode) &&
      (!await confirmNavigationLoss("","Start a new run",mode) || !stillHere())){
    if(stillHere())activateScope(mode,previousScope);
    return;
  }
  clearActiveRun(mode);
  if(nativeSnapshot){
    packId=nativeSnapshot.pack;datasetId=nativeSnapshot.id;workflows.dataset.datasetId=nativeSnapshot.id;
    rememberDatasetSetup();
  }
  if(agentIds.length){
    selectAgentVersions(mode,agentIds);
    if(mode==="dataset")rememberDatasetSetup();
  }
  if(parentRun){workflows.dataset.lineageParentId=parentRun;workflows.dataset.sampling=sampling;rememberDatasetSetup();}
  const target=modeRoute(mode);
  if(visibleHash==="#"+target){
    forgetNavigationEdits(document.body);
    finishWorkspaceNavigation();
  }else navigateAfterDecision(target);
}
document.addEventListener("click",async event=>{
  if(event.target instanceof Element && event.target.closest("[data-new-agent-bench]")){
    document.getElementById("new-run-choices")?.hidePopover();
    location.hash="eval-agent";return;
  }
  const choice=event.target instanceof Element?event.target.closest<HTMLButtonElement>("button[data-new-run]"):null;
  if(!choice || !isRunMode(choice.dataset.newRun))return;
  document.getElementById("new-run-choices")?.hidePopover();
  try{await startFreshRun(choice.dataset.newRun);}
  catch(error){message(errorText(error));}
});
function openProjectResource(event:MouseEvent):void {
  if (!(event.target instanceof Element) || (event.type==="auxclick" && event.button!==1)) return;
  const link=event.target.closest<HTMLAnchorElement>("#repository-link, #overview-tour a[data-tour-link]");
  if (!link) return;
  event.preventDefault();
  const isGuide=link.dataset.tourLink==="guide";
  const open=isGuide ? api.openGettingStartedGuide : api.openRepository;
  const showFailure=(text:string)=>{
    const notice=document.getElementById("tour-error");
    if(link.isConnected && link.closest("dialog[open]") && notice){
      notice.textContent=text;
      notice.hidden=false;
    }else if(link.id==="repository-link")message(text);
  };
  if(!open){showFailure("Reopen the updated DASH app to open this link in your browser.");return;}
  void open().catch(error=>showFailure(errorText(error)));
}
document.addEventListener("click",openProjectResource);
document.addEventListener("auxclick",openProjectResource);

function navDiscardLabel(hash:string) {
  return ((hash==="#compare" && runLibraryRoute()?.mode==="quick") || (hash==="#new" && runLibraryRoute()?.mode==="dataset")) ? "Discard and return to setup" : "Discard and leave";
}
document.addEventListener("click",async event=>{
  if (event.button!==0 || event.defaultPrevented || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey || !(event.target instanceof Element)) return;
  const anchor=event.target.closest<HTMLAnchorElement>('a[href^="#"]');
  if (!anchor || anchor.target || anchor.hasAttribute("download"))return;
  // Workbench entry points start a case. Contextual returns and reload keep the open setup.
  if(anchor.hash==="#compare" && (anchor.closest("#work") || anchor.matches(".overview-work .tile"))){
    event.preventDefault();
    try{await startFreshRun("quick");}catch(error){message(errorText(error));}
    return;
  }
  if(anchor.hash===visibleHash)return;
  navigationAttempts++;
  const loss=navigationLoss(),draft=departureMode(anchor.hash);
  if(!loss && !draft)return;
  event.preventDefault();event.stopImmediatePropagation();
  const stillHere=currentVisit(),target=anchor.hash,focus=anchor.dataset.quickFocus;
  if (await confirmNavigationLoss(loss,navDiscardLabel(target),draft) && stillHere()){
    if(focus==="design" || focus==="grading")quickReturnFocus=focus;
    navigateAfterDecision(target.slice(1));
  }
},true);
window.addEventListener("hashchange",async (event:HashChangeEvent)=>{
  const next=new URL(event.newURL).hash;
  if(next!==location.hash)return;
  if(rollingBack && next===visibleHash){rollingBack=false;return;}
  const nextStep=nativeStep();
  if(next===visibleHash){visibleStep=nextStep;return;}
  navigationAttempts++;
  const allow=allowedHash===next;
  allowedHash=null;
  const loss=!allow && navigationLoss();
  const draft=!allow && departureMode(next);
  if((loss || draft) && !await confirmNavigationLoss(loss || "",navDiscardLabel(next),draft || null)) {
    if(location.hash!==next)return;
    if(visibleStep!==undefined && nextStep!==undefined && visibleStep!==nextStep) {
      rollingBack=true;history.go(visibleStep-nextStep);
    } else {
      history.replaceState(history.state,"",visibleHash || location.pathname);
    }
    return;
  }
  if(location.hash!==next)return;
  visibleHash=next;visibleStep=nextStep;rollingBack=false;
  forgetNavigationEdits(document.body);
  finishWorkspaceNavigation();
});
