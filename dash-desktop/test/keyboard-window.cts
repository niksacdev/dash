import assert from "node:assert/strict";
import {once} from "node:events";
import type {BrowserWindow} from "electron";
import {z} from "zod";

type Read=(source:string)=>Promise<unknown>;
type Wait=(predicate:string)=>Promise<void>;
type KeyboardSurface="entry"|"dataset"|"catalog"|{finishReplay:()=>void};

/** Trusted keys target the normal page controls in an isolated Electron profile. */
export async function checkKeyboardWindow(win:BrowserWindow,read:Read,wait:Wait,surface:KeyboardSurface){
  const client=win.webContents.debugger,q=JSON.stringify;
  const focus=async(selector:string)=>{await read("document.querySelector("+q(selector)+").focus()");};
  const focused=async(selector:string)=>wait("document.activeElement.matches("+q(selector)+")");
  const key=async(name:string,code:number,modifiers=0)=>{
    for(const type of ["keyDown","keyUp"])await client.sendCommand("Input.dispatchKeyEvent",{type,key:name,code:name.length===1?"Key"+name.toUpperCase():name,windowsVirtualKeyCode:code,modifiers,
      ...(type==="keyDown" && name==="Enter"?{text:"\r",unmodifiedText:"\r"}:{})});
  };
  const open=async()=>{
    await focus("#keyboard-open");await key("Enter",13);
    await focused("#keyboard-actions button");await wait("document.querySelector('#keyboard-actions').matches(':popover-open')");
  };
  const useShortcut=async(letter:string,selector:string)=>{
    // The live run may finish with Shortcuts already open. Only press an advertised key.
    await wait("document.querySelector('#keyboard-actions:popover-open [data-focus-key="+letter+"]')?.checkVisibility()");
    await key(letter,letter.charCodeAt(0));await focused(selector);
    assert.equal(await read("document.querySelector('#keyboard-actions').matches(':popover-open')"),false);
  };
  const jump=async(letter:string,selector:string)=>{await open();await useShortcut(letter,selector);};
  client.attach();
  try{
    // The smoke window is shown without activation. Give keyboard traversal
    // the same page focus an operator has, scoped to this debugger session.
    await client.sendCommand("Emulation.setFocusEmulationEnabled",{enabled:true});
    await wait("document.hasFocus()");
    if(surface==="entry"){
      // Start where an operator enters a fresh document. The sidebar brand is
      // hidden at narrow widths, and the previous tour has its own focus state.
      const loaded=once(win.webContents,"did-finish-load",{signal:AbortSignal.timeout(10000)});
      win.webContents.reload();await loaded;
      await wait("document.querySelector('.overview-work h1') && document.activeElement===document.body");
      await key("Tab",9);await focused("#skip-workspace");
      await key("Tab",9);await focused(".skip-actions");
      await key("Enter",13);await focused("#keyboard-actions button");await key("Escape",27);await focused(".skip-actions");
      await key("Tab",9,8);await focused("#skip-workspace");
      await key("Enter",13);await focused("#screen");assert.equal(await read("location.hash"),"#home");
      await open();await key("Escape",27);await focused("#keyboard-open");
      await jump("N","#new-run-trigger");await key("Enter",13);await focused("[data-new-run=quick]");
      await key("End",35);await focused("[data-new-run=dataset]");await key("Home",36);await focused("[data-new-run=quick]");
      await key("Enter",13);await wait("location.hash==='#compare' && !!document.querySelector('#wf-objective')");
      await jump("T",".run-stages [aria-current=step]");await key("End",35);await focused(".run-stages [data-stage-target=input]");
      await jump("S","[data-save-run-draft=quick]");
      await focus("#wf-objective");
      assert.equal(await read("!document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'s',cancelable:true,bubbles:true}))"),false);
      await focused("#wf-objective");
      await jump("N","#new-run-trigger");await key("Enter",13);await focused("[data-new-run=quick]");
      await key("ArrowDown",40);await focused("[data-new-agent-bench]");await key("Enter",13);
      await wait("!!document.querySelector('[data-agent-launch=quick]')");await focus("[data-agent-launch=quick]");await key("Enter",13);
      await wait("location.hash==='#eval-agent/single' && !!document.querySelector('#wf-objective')");
      await jump("T",".run-stages [data-stage-target=input]");await jump("S","[data-save-run-draft=quick]");
      await focus("#new-run-trigger");await key("Enter",13);await focused("[data-new-run=quick]");await key("End",35);
      await key("Enter",13);await wait("location.hash==='#new' && !!document.querySelector('[data-use-saved-dataset]')");
      await jump("T",".run-stages [data-stage-target=input]");await jump("S","[data-save-run-draft=dataset]");
      await read("location.hash='home'");await wait("!!document.querySelector('.overview-work h1')");
    }else if(surface==="dataset"){
      await jump("T",".run-stages [data-stage-target=input]");
      const unmodified=await read("['altKey','ctrlKey','metaKey','shiftKey','repeat','isComposing'].every(flag=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',[flag]:true,bubbles:true,cancelable:true})))");
      assert.equal(unmodified,true,"DASH leaves platform, assistive, repeated and composing key events unclaimed");
      await focused(".run-stages [data-stage-target=input]");
      await key("ArrowRight",39);await focused(".run-stages [data-stage-target=candidates]");
      assert.equal(await read("document.querySelector('.run-stages [aria-current]').dataset.stageTarget"),"input");
      await key("Enter",13);await focused(".run-stages [data-stage-target=candidates][aria-current]");
      await jump("C",".stage-next[data-stage-target=graders]");await key("Enter",13);await focused(".run-stages [data-stage-target=graders][aria-current]");
      await key("End",35);await focused(".run-stages [data-stage-target=execute]");
      await key("Enter",13);await focused(".run-stages [data-stage-target=execute][aria-current]");
      await key("Home",36);await key("Enter",13);await focused(".run-stages [data-stage-target=input][aria-current]");
    }else if(surface==="catalog"){
      const [first,second]=z.tuple([z.string(),z.string()]).parse(await read(`Array.from(document.querySelectorAll("[data-grader-details]")).filter(b=>b.checkVisibility()).slice(0,2).map(b=>'[data-grader-details][aria-controls="'+CSS.escape(b.getAttribute('aria-controls'))+'"]')`));
      const expanded=async(selector:string)=>read("document.querySelector("+q(selector)+").getAttribute('aria-expanded')");
      for(const selector of [first,second]){
        await focus(selector);await key("Enter",13);assert.equal(await expanded(selector),"true");
      }
      await open();await key("Escape",27);await focused("#keyboard-open");
      assert.equal(await expanded(first),"true","Dismissing shortcuts preserves expanded rubric evidence");
      assert.equal(await expanded(second),"true");
      await focus("#new-run-trigger");await key("Enter",13);await focused("[data-new-run=quick]");
      await key("Escape",27);await focused("#new-run-trigger");
      assert.equal(await expanded(first),"true","Dismissing New run preserves expanded rubric evidence");
      await focus(first);await key("Escape",27);await focused(first);
      assert.equal(await expanded(first),"false");assert.equal(await expanded(second),"true","Escape belongs to the focused disclosure");
      await focus(second);await key("Escape",27);
    }else{
      // Open Shortcuts on the real queued replay. Its poll will paint the terminal report.
      await open();
      for(const letter of ["R","E"]){
        assert.equal(await read("!!document.querySelector('#keyboard-actions [data-focus-key="+letter+"]')"),false,
          letter+" must only be advertised once the report contains its destination");
        await key(letter,letter.charCodeAt(0));await focused("#keyboard-actions button");
      }
      surface.finishReplay();
      await useShortcut("R",".er-response-heading h2");
      assert.equal(await read("document.activeElement.textContent"),"Candidate outputs");
      await read("render()");await focused(".er-response-heading h2");
      await jump("E","[data-report-scores]");
      await read("render()");await focused("[data-report-scores]");
      assert.equal(await read("document.activeElement.parentElement.open"),false);

      for(const width of [1280,390,320])for(const theme of ["light","dark"] as const){
        await client.sendCommand("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:false});
        await read("document.querySelector('#appearance input[value="+theme+"]').closest('label').click()");
        await open();
        assert.ok(await read("(()=>{const p=document.querySelector('#keyboard-actions').getBoundingClientRect();return p.x>=0 && p.right<=innerWidth+1 && p.y>=0 && p.bottom<=innerHeight+1})()"),"Shortcuts remain inside the "+width+"px "+theme+" viewport");
        await useShortcut("R",".er-response-heading h2");await jump("E","[data-report-scores]");
        assert.equal(await read("document.activeElement.parentElement.open"),false);
        await key("Enter",13);assert.equal(await read("document.activeElement.parentElement.open"),true);
        await key("Enter",13);await focused("[data-report-scores]");
      }
      // Refresh the saved report while its shortcut is focused. The destination is now a new DOM node.
      await open();await key("End",35);await focused("[data-focus-key=E]");
      await read("render()");
      await focused("#keyboard-actions [data-focus-key=E]");
      await key("E",69);await focused("[data-report-scores]");
    }
  }finally{
    await client.sendCommand("Emulation.clearDeviceMetricsOverride");
    client.detach();
  }
}
