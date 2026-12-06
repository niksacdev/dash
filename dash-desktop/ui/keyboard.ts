"use strict";

function plainNavigationKey(event:KeyboardEvent):boolean {
  return !event.defaultPrevented && !event.isComposing && !event.repeat &&
    !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

(() => {
  const panel=document.querySelector<HTMLElement>("#keyboard-actions")!;
  const opener=document.querySelector<HTMLButtonElement>("#keyboard-open")!;
  const list=panel.querySelector<HTMLElement>("[data-keyboard-list]")!;
  const newRuns=document.querySelector<HTMLElement>("#new-run-choices")!;
  const main=document.querySelector<HTMLElement>("#screen")!;
  const entries=new Map<string,HTMLElement>();

  // Each shortcut moves focus to the existing control. Its native activation
  // still owns validation, confirmation and dispatch.
  function available(selector:string):HTMLElement|undefined {
    return [...document.querySelectorAll<HTMLElement>(selector)].find(el=>
      el.checkVisibility() && !el.matches(":disabled,[aria-disabled=true]") && !el.closest("[inert]"));
  }
  function fillActions() {
    entries.clear();
    const actions:[string,string,HTMLElement|undefined][]=[
      ["N","New run",available("#new-run-trigger")],
      ["S","Save draft",available("[data-save-run-draft]")],
      ["T","Evaluation stages",available(".run-stages [aria-current=step]")],
      ["C","",available('[data-stage-surface] :is(#wf-design,#wf-approve,#wf-generate-criteria,[data-gdpval-load],.stage-next,[data-picker-submit])')],
      ["R","Candidate outputs",available(".er-response-heading h2")],
      ["E","Evaluation scores and evidence",available("[data-report-scores]")],
    ];
    const choices=actions.flatMap(([key,label,control])=>{
      if(!control)return [];
      entries.set(key,control);
      return [{key,label:label || control.textContent?.trim() || "Continue"}];
    });
    const current=[...list.querySelectorAll<HTMLButtonElement>("button")];
    if(current.length===choices.length && choices.every(({key,label},i)=>current[i].dataset.focusKey===key && current[i].textContent===key+label))return;
    const focusKey=current.find(b=>b===document.activeElement)?.dataset.focusKey;
    const buttons=choices.map(({key,label},index)=>{
      const button=document.createElement("button"),keycap=document.createElement("kbd");
      button.type="button";button.dataset.focusKey=key;
      button.autofocus=index===0;
      button.setAttribute("aria-keyshortcuts",key);
      keycap.textContent=key;
      button.append(keycap,label);
      return button;
    });
    list.replaceChildren(...buttons);
    if(focusKey)(buttons.find(b=>b.dataset.focusKey===focusKey) ?? buttons[0])?.focus({preventScroll:true});
  }
  function moveTo(key:string) {
    const target=entries.get(key);
    if(!target || !panel.matches(":popover-open"))return;
    panel.hidePopover();
    if(!target.isConnected || !target.checkVisibility() || target.matches(":disabled")){opener.focus();return;}
    if(target.matches("h1,h2,h3"))target.tabIndex=-1;
    target.focus();
  }
  // A running evaluation can become a saved report while this menu has focus.
  const changes=new MutationObserver(fillActions);
  panel.addEventListener("beforetoggle",event=>{
    if(!(event instanceof ToggleEvent))return;
    if(event.newState==="open"){
      fillActions();
      changes.observe(main,{childList:true,subtree:true,attributes:true,attributeFilter:["disabled","aria-disabled","hidden","inert","open","class"]});
    }else{
      changes.disconnect();
      entries.clear();
    }
  });
  panel.addEventListener("click",event=>{
    const key=event.target instanceof Element?event.target.closest<HTMLElement>("[data-focus-key]")?.dataset.focusKey:undefined;
    if(key)moveTo(key);
  });
  newRuns.addEventListener("toggle",()=>{
    if(newRuns.matches(":popover-open") && document.activeElement?.id==="new-run-trigger")
      newRuns.querySelector<HTMLElement>("button")?.focus();
  });
  document.getElementById("skip-workspace")!.addEventListener("click",()=>{
    main.focus();main.scrollIntoView({block:"start"});
  });
  document.addEventListener("keydown",event=>{
    if(!plainNavigationKey(event) || !(event.target instanceof HTMLButtonElement) || document.querySelector("dialog:modal"))return;
    const group=event.target.closest<HTMLElement>("#keyboard-actions, #new-run-choices, .run-stages");
    if(!group || (group.hasAttribute("popover") && !group.matches(":popover-open")))return;
    if(group===panel && event.key.length===1 && entries.has(event.key.toUpperCase())){
      event.preventDefault();moveTo(event.key.toUpperCase());return;
    }
    const buttons=[...group.querySelectorAll<HTMLButtonElement>("button:enabled")],index=buttons.indexOf(event.target);
    if(index<0)return;
    const stages=group.classList.contains("run-stages");
    const key=event.key;
    const destination=key==="Home"?0:key==="End"?buttons.length-1:
      key===(stages?"ArrowRight":"ArrowDown")?(index+1)%buttons.length:
      key===(stages?"ArrowLeft":"ArrowUp")?(index+buttons.length-1)%buttons.length:-1;
    if(destination>=0){event.preventDefault();buttons[destination].focus();}
  });
})();
