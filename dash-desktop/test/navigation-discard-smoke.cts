import assert from "node:assert/strict";
import {inspectionDecisionObjective} from "../../packages/service/dist/lib/domain-starters.cjs";

interface NavigationHarness {
  chooseSaved():Promise<void>;
  click(selector:string):Promise<void>;fill(selector:string,value:string):Promise<void>;
  wait(check:()=>unknown,message:string):Promise<void>;js(code:string):Promise<unknown>;
  exists(selector:string):Promise<unknown>;text(code:string):Promise<string>;reload():Promise<void>;holdReply(channel:string):{pending():boolean;release():void};
}

// Enter through the actual sidebar and browser navigation. Opening Drafts explicitly is the only
// action here that should resume the saved stage after the operator chose Discard.
export async function verifyDiscardedSetups({chooseSaved,click,fill,wait,js,exists,text,reload,holdReply}:NavigationHarness,quickDraftId:string){
  const nav=(route:string)=>'#work a[href="#'+route+'"]';
  const value=(selector:string)=>text("document.querySelector("+JSON.stringify(selector)+").value");
  await fill("[data-case-key=quick] [data-key-part=sample]","discard-this-synthetic-sample");
  await click(nav("home"));await click("dialog button[value=leave]");await wait(()=>exists(".overview-work"),"Discard leaves the previously saved Quick setup");
  await click(nav("compare"));await wait(()=>exists("#wf-objective"),"Sidebar Quick must start at Business outcome after Discard");
  assert.equal(await value("#wf-objective"),"");assert.equal(await exists("#setup"),false);
  await reload();await wait(()=>exists("#wf-objective"),"Reload cannot restore the discarded stage");
  assert.equal(await value("#wf-objective"),"");
  await click(nav("drafts"));await click('[data-open-run-draft="'+quickDraftId+'"]');
  await wait(()=>exists("#qc-inspection-key"),"Explicit Resume restores the saved approval and graders");
  assert.equal(await value("#qc-inspection-key"),"");
  for(const entry of [nav("compare"),'.overview-work .tile[href="#compare"]']){
    await click(nav("home"));await wait(()=>exists(".overview-work"),"Leave the saved Quick setup");
    await reload();await wait(()=>exists(".overview-work"),"Restart Overview with the approved setup on disk");
    await click(entry);await wait(()=>exists("#wf-objective"),"Quick compare starts at Define outcome from "+entry);
    assert.equal(await value("#wf-objective"),"");
    assert.equal(await js("document.querySelector('.run-stages [aria-current=step]').dataset.stageTarget"),"input");
    await click(nav("drafts"));await click('[data-open-run-draft="'+quickDraftId+'"]');
    await wait(()=>exists("#qc-inspection-key"),"Resume still opens the saved grading setup");
  }
  await click(nav("new"));await chooseSaved();const cap='#dataset-run-form [name=outputCap]';
  await fill(cap,"125");await click("[data-save-run-draft]");
  await wait(()=>js("document.querySelector('[data-saved-time]')?.textContent.includes('Saved draft')"),"Dataset budget saved");
  await wait(()=>js("!document.querySelector('[data-save-run-draft]').disabled"),"Dataset save confirmed");
  await fill(cap,"321");await click(nav("home"));await click("dialog button[value=leave]");
  await wait(()=>exists(".overview-work"),"Discard leaves Dataset setup");
  await js("history.back()");await chooseSaved();await wait(()=>exists(cap),"Browser Back returns to a fresh Dataset run");
  assert.equal(await value(cap),"");

  // A delayed explicit Save owns its submitted snapshot even after a second edit is discarded.
  await click("#new-run-trigger");await click('[data-new-run="quick"]');await click('dialog button[value=leave]');await fill("#wf-objective","Synthetic submitted draft.");
  const save=holdReply("saveWorkbenchDraft");
  try{
    await js("window.pendingDraftForTest=mountedDrafts.get('quick')");
    await click("[data-save-run-draft]");await wait(save.pending,"SQLite accepted the submitted snapshot");
    await fill("#wf-objective","Changes while Save was running.");await click(nav("home"));await click("dialog button[value=leave]");
    await wait(()=>exists(".overview-work"),"Discard can close a working copy with a pending save");
    await click(nav("compare"));await wait(()=>exists("#wf-objective"),"New Quick setup opens before save acknowledgement");
    save.release();await wait(()=>js("!window.pendingDraftForTest.saving"),"Saved acknowledgement reached the detached working copy");
    await wait(()=>js("!document.querySelector('[data-saved-time]')?.textContent && !sessionStorage.getItem('dash.workbenchDraft.quick')"),"Late save must not attach the old draft to a new Quick setup");
    await reload();await wait(()=>exists("#wf-objective"),"Fresh setup survives reload after delayed Save");
    assert.equal(await value("#wf-objective"),"");
  }finally{save.release();}
  await click(nav("drafts"));await wait(()=>exists('button[aria-label="Resume Synthetic submitted draft."]'),"Explicitly saved text remains separately resumable");
  await click('button[aria-label="Resume Synthetic submitted draft."]');await wait(()=>exists("#wf-objective"),"Open the submitted version");
  assert.equal(await value("#wf-objective"),"Synthetic submitted draft.");

  // Both run types may receive the old planner reply after the operator moved on to a new setup.
  for(const mode of ["quick","dataset"] as const){
    if(mode==="dataset"){await click(nav("new"));await chooseSaved();await fill("#pack","earnings");await click("#wf-variant");}
    await fill("#wf-objective","Identify which reported financial facts need analyst verification.");
    const planner=holdReply(mode==="quick"?"generatePrompt":"designPrompt");
    try{
      await js("window.pendingPlannerForTest=workflows["+JSON.stringify(mode)+"]");
      await click("#wf-design");await wait(planner.pending,"The real planner completed before its reply was returned");
      await click(nav("home"));await click("dialog button[value=leave]");await wait(()=>exists(".overview-work"),"Discard releases pending "+mode+" preparation");
      await click(nav("compare"));await fill("#wf-objective","A different active task.");
      planner.release();await wait(()=>js("!window.pendingPlannerForTest.busy && planningRequests.size===0"),"Released stale planner stops sending activity");
      assert.equal(await value("#wf-objective"),"A different active task.");
      assert.equal(await exists("#wf-prompt"),false);
      await click(nav("home"));await click("dialog button[value=leave]");await wait(()=>exists(".overview-work"),"Later working copy has its own Discard");
      await click(nav(mode==="quick"?"compare":"new"));if(mode==="dataset")await chooseSaved();
      await wait(()=>exists(mode==="quick"?"#wf-objective":cap),"Normal entry opens a fresh "+mode+" run after late preparation");
      assert.equal(await value(mode==="quick"?"#wf-objective":cap),"");
    }finally{planner.release();}
  }

  // A named draft may be resumed while the former window still awaits its expert reply.
  await click(nav("compare"));await click("dialog button[value=leave]");await fill("#wf-objective",inspectionDecisionObjective);await click("#wf-design");
  await wait(()=>exists("#wf-prompt"),"Original request prepared before the criteria call");
  await click("[data-save-run-draft]");await wait(()=>js("document.querySelector('[data-saved-time]')?.textContent.includes('Saved draft')"),"Saved the request stage before dispatch");
  const saved=await text("mountedDrafts.get('quick').info.id");
  await js("const editor=document.querySelector('#wf-prompt');editor.focus();editor.setSelectionRange(0,0)");
  await fill("#wf-prompt","Please look at this. "+await value("#wf-prompt"));
  const criteria=holdReply("generateSuccessCriteria");
  try{
    await js("window.pendingCriteriaForTest=workflows.quick");
    await click("#wf-generate-criteria");await wait(criteria.pending,"The expert finished while its old renderer awaits the reply");
    await click(nav("drafts"));await click("dialog button[value=leave]");await wait(()=>exists('[data-open-run-draft="'+saved+'"]'),"Discard leaves the held expert and lists saved drafts");
    await click('[data-open-run-draft="'+saved+'"]');await wait(()=>exists("#wf-prompt"),"Explicit Resume opens the saved request");
    await js("history.back()");await wait(()=>exists('[data-open-run-draft="'+saved+'"]'),"Browser Back returns to Drafts");
    await click('[data-open-run-draft="'+saved+'"]');await wait(()=>exists("#wf-prompt"),"Reopen the saved working copy while the earlier expert call is pending");
    criteria.release();await wait(()=>js("!window.pendingCriteriaForTest.busy"),"Original caller observed its late response");
    assert.equal(await exists("#wf-business-checks"),false);
    assert.ok(!(await value("#wf-prompt")).startsWith("Please look at this."));
  }finally{criteria.release();}
  await click(nav("new"));await chooseSaved();await wait(()=>exists(cap),"Return to case instructions");
  await click("#wf-variant");await fill("#wf-objective","Saved variant for receiving inspection.");
  await click("[data-save-run-draft]");await wait(()=>js("!document.querySelector('[data-save-run-draft]').disabled"),"Dataset variant saved");
  await fill("#wf-objective","Discard my variant edit.");await click("#dataset-native");await click("dialog button[value=leave]");
  await wait(()=>exists(cap),"Using dataset instructions closes the variant working copy");
  await reload();await wait(()=>exists(cap),"Reload keeps native instructions after discarding a saved variant");
  assert.equal(await exists("#wf-objective"),false);

  await click(nav("drafts"));await click('[data-open-run-draft="'+quickDraftId+'"]');
  await click('.run-stages [data-stage-target="input"]');await click('[data-wf-step="1"]');await click("[data-save-run-draft]");
  await wait(()=>js("!document.querySelector('[data-save-run-draft]').disabled"),"Saved at the inspected Review prompt step");
  await click('[data-wf-step="0"]');await click(nav("drafts"));
  const resume='[data-open-run-draft="'+quickDraftId+'"]';
  await wait(()=>exists(resume),"Browsing existing steps alone does not require another Discard");
  assert.ok(await js("document.querySelector("+JSON.stringify(resume)+").closest('tr').textContent.includes('Prompt review')"));
  await click(resume);await wait(()=>js("!!document.querySelector('.wf-past-step pre')"),"Resume opens the explicitly saved step");
  await click('.run-stages [data-stage-target="graders"]');await wait(()=>exists("#qc-inspection-key"),"Approval and earlier grader selections are still available");
}
