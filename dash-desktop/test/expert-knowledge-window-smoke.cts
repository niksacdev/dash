import assert from "node:assert/strict";
import {mock} from "node:test";
import {BrowserWindow} from "electron";
import {industrialCriterion as criterion,industrialWindowTask} from "./gdpval-window-fixture.cjs";
import source=require("../../packages/service/dist/lib/gdpval-source.cjs");
import type {Bench} from "../../packages/service/dist/lib/bench.cjs";
import {inventory,reply,present,useSavedDataset} from "../../packages/service/dist/test/runtime-fixtures.cjs";
import type {LocalCandidate} from "../../packages/service/dist/lib/runtime-types.cjs";

export async function checkKnowledgeWindow(bench:Bench,js:(expression:string)=>Promise<unknown>,wait:(expression:string)=>Promise<void>){
  const pin=present(source.gdpvalTaskPins.find(t=>t.collectionId==="manufacturing"));
  const proposed="Trace every exception to its responsible handoff owner.";
  const edited="Verify the receiving role before accepting an exception handoff.";
  const author:LocalCandidate={id:"ollama/knowledge-author",kind:"model",provider:"ollama",model:"knowledge-author",loaded:true,revision:"source-test-v1",contextTokens:16000};
  const sourceMock=mock.method(source,"loadGdpvalTask",async(id:string):Promise<source.GdpvalTask>=>{
    assert.equal(id,pin.taskId);
    return industrialWindowTask(pin);
  });
  let calls=0;
  const old={...bench.adapters};
  bench.adapters.discover=async()=>[inventory([author])];
  bench.adapters.invoke=async (candidate,messages)=>{
    calls++;assert.equal(candidate.id,author.id);
    if(String(messages[1].content).includes("professionalRequest"))return reply(JSON.stringify({items:[1]}));
    return reply(JSON.stringify({observations:[{principle:proposed,appliesWhen:"The work involves a routing exception between functional teams.",
      evidence:"Check for a receiving role at each operational handoff.",citations:[{item:1,anchor:"exception handoff"}]}]}));
  };
  const q=JSON.stringify,panel='[data-knowledge-domain="Manufacturing"]',card=panel+" [data-knowledge-id]";
  const click=(s:string)=>js("document.querySelector("+q(s)+").click()");
  const at=(s:string)=>"!!document.querySelector("+q(s)+")";
  const set=(s:string,value:string)=>js("(()=>{const f=document.querySelector("+q(s)+");f.value="+q(value)+";f.dispatchEvent(new Event(f.tagName==='SELECT'?'change':'input',{bubbles:true}));})()");
  // Other desktop journeys can leave a synthetic working draft. Use the normal Discard action before this journey.
  const arrive=async(selector:string)=>{
    const discard=".navigation-decision[open] button[value=leave]";
    await wait(at(selector)+" || "+at(discard));
    if(await js(at(discard)))await click(discard);
    await wait(at(selector));
  };
  try{
    await bench.refresh();
    await js("location.hash='roles'");
    await arrive(panel);await wait("document.querySelectorAll('[data-occupational-card]').length>=4");
    assert.equal(await js("document.querySelectorAll('[data-wf-role]').length>=4"),true);
    const buyer='[data-occupational-card="manufacturing-purchasing-expert"]',engineer='[data-occupational-card="industrial-engineering-expert"]';
    const visible="[data-occupational-card]:not([hidden])";
    await set("#occupational-search","manufacturing");assert.equal(await js("document.querySelectorAll("+q(visible)+").length"),2);
    await set("#occupational-search","supplier");assert.equal(await js("document.querySelector("+q(buyer)+").hidden"),false);
    await set("#occupational-search","no-match-unlisted");assert.equal(await js("document.querySelectorAll("+q(visible)+").length"),0);
    assert.match(String(await js("document.querySelector('[data-profile-count]').textContent")),/No matching/);
    await set("#occupational-search","Buyers and Purchasing Agents");assert.equal(await js("document.querySelectorAll("+q(visible)+").length"),1);
    const win=present(BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes("index.html")));
    const client=win.webContents.debugger;client.attach();
    try{
      await client.sendCommand("Emulation.setDeviceMetricsOverride",{width:320,height:800,deviceScaleFactor:1,mobile:false});
      await client.sendCommand("Emulation.setFocusEmulationEnabled",{enabled:true});
      const summary=buyer+" [data-profile-edit]>summary";
      await js("document.querySelector("+q(summary)+").focus()");
      await client.sendCommand("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:"\r"});
      await client.sendCommand("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
      await wait("document.querySelector("+q(buyer+" [data-profile-edit]")+").open");
      await client.sendCommand("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
      await client.sendCommand("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
      assert.equal(await js("document.activeElement?.name"),"instructions");
      for(const theme of ["light","dark"]){
        await js("document.querySelector('#appearance input[value="+theme+"]').click()");
        const accessible=await js("(()=>{const e=document.querySelector("+q(buyer)+"),tags=[...e.querySelectorAll('[data-profile-tag]')],lum=v=>{const c=v.match(/[0-9.]+/g).slice(0,3).map(n=>Number(n)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2];};return e.scrollWidth<=e.clientWidth+1 && tags.every(t=>{const style=getComputedStyle(t),a=lum(style.color),b=lum(style.backgroundColor);return t.getBoundingClientRect().width>0 && (Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5 && t.textContent.startsWith(t.dataset.profileTag==='industry'?'Industry':'Occupation')}) && getComputedStyle(tags[0]).color!==getComputedStyle(tags[1]).color})()");
        assert.equal(accessible,true,theme+" specialist tags contrast and card width");
      }
    }finally{await client.sendCommand("Emulation.clearDeviceMetricsOverride");client.detach();}
    const profileField=(name:string)=>buyer+" [data-occupational-editor] [name="+name+"]";
    const originalBuyer=present(bench.workflow.occupationalProfiles.history("manufacturing-purchasing-expert")[0]);
    const buyerInstructions="Check supplier capacity against the purchase order. Confirm qualifications before deciding on an award.";
    const firstEngineer=String(await js("document.querySelector("+q(engineer+" [data-profile-version]")+").textContent"));
    await set(profileField("instructions"),buyerInstructions);await set(profileField("modelId"),author.id);await click(profileField("allowGdpvalSearch"));
    const saveBuyer=buyer+" [data-occupational-editor] [type=submit]",status=buyer+" [data-profile-status]";
    const interrupted=mock.method(bench,"saveOccupationalProfile",()=>{throw Error("Synthetic profile write interrupted.");});
    try{
      await click(saveBuyer);await wait("document.querySelector("+q(status)+")?.textContent.includes('interrupted')");
      assert.equal(await js("document.querySelector("+q(profileField("instructions"))+").value"),buyerInstructions);
      assert.equal(bench.workflow.occupationalProfiles.history("manufacturing-purchasing-expert").length,1);
    }finally{interrupted.mock.restore();}
    const write=bench.saveOccupationalProfile.bind(bench);
    let releaseSave=()=>{};
    const release=new Promise<void>(done=>{releaseSave=done;});
    const delayed=mock.method(bench,"saveOccupationalProfile",async (payload:unknown)=>{await release;return write(payload);});
    try{
      await click(saveBuyer);await wait("document.querySelector("+q(saveBuyer)+")?.disabled");
      const later=buyerInstructions+" Confirm the delivery window.";await set(profileField("instructions"),later);
      releaseSave();await wait("document.querySelector("+q(status)+")?.textContent.includes('Later edits remain unsaved')");
      assert.equal(await js("document.querySelector("+q(profileField("instructions"))+").value"),later);
      assert.equal(await js("document.querySelector("+q(profileField("instructions"))+").hasAttribute('data-nav-edited')"),true);
      await set(profileField("instructions"),buyerInstructions);
    }finally{releaseSave();delayed.mock.restore();}
    assert.equal(await js("document.querySelector("+q(engineer+" [data-profile-version]")+").textContent"),firstEngineer);
    await js("location.reload()");await wait(at(buyer));
    await click(buyer+" [data-profile-history]>summary");
    const history=(version:number)=>buyer+' [data-profile-revision="'+version+'"]';
    const editedBuyerVersion=originalBuyer.version+1;
    await wait(at(history(editedBuyerVersion)));
    await click(history(editedBuyerVersion)+">summary");
    const second=String(await js("document.querySelector("+q(history(editedBuyerVersion))+").textContent"));
    assert.ok(second.includes(buyerInstructions));assert.ok(second.includes(author.id));assert.ok(second.includes("lookup · Off"));
    const first=String(await js("document.querySelector("+q(history(originalBuyer.version))+").textContent"));
    assert.ok(!first.includes(buyerInstructions));assert.ok(first.includes("lookup · Allowed"));
    assert.equal(await js("document.querySelector("+q(engineer+" [data-profile-version]")+").textContent"),firstEngineer);
    const role='[data-wf-role][data-role="expert"][data-domain="Manufacturing"]';
    const editor=role+" [name=instructions]";
    const current=String(await js("document.querySelector("+q(editor)+").value"));
    const unsaved=current+"\nSynthetic local editor change.";await set(editor,unsaved);
    await click(buyer+" [data-profile-guidance] summary");await click(buyer+" [data-profile-sources]");
    await wait(at(panel+" [data-knowledge-extract]"));
    assert.match(String(await js("document.querySelector("+q(panel+' [name=source]')+").selectedOptions[0].textContent")),/Buyers and Purchasing/);
    await set(panel+" [name=source]",pin.taskId);
    await click('[data-knowledge-domain="Financial Services"]>summary');
    await wait(at('[data-knowledge-domain="Financial Services"] [name=source]'));
    for(const domain of ["Manufacturing","Financial Services"]){
      const select='[data-knowledge-domain="'+domain+'"] [name=source]';
      const expected=source.gdpvalCollections.filter(collection=>collection.industry===domain).flatMap(collection=>collection.taskIds);
      assert.deepEqual(await js("Array.from(document.querySelector("+q(select)+").options,o=>o.value).sort()"),expected.sort(),domain+" exposes every pinned source for its occupations");
    }
    const debuggerClient=win.webContents.debugger;debuggerClient.attach();
    try{
      for(const width of [390,1150]){
        await debuggerClient.sendCommand("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:false});
        assert.equal(await js("(()=>{const panel=document.querySelector("+q(panel)+");return panel.scrollWidth<=panel.clientWidth+1})()"),true,"Knowledge form overflows at "+width);
      }
    }finally{await debuggerClient.sendCommand("Emulation.clearDeviceMetricsOverride");debuggerClient.detach();}
    assert.equal(calls,0);
    await click(panel+" [data-knowledge-extract] [type=submit]");await wait(at(card));
    assert.equal(calls,2);assert.equal((await bench.workflow.knowledge.list("Manufacturing"))[0].status,"proposed");
    await click(card+">summary");await click(card+" [data-knowledge-keep]");
    assert.equal(await js("document.querySelector("+q(card)+").open"),false);
    await click(card+">summary");await click(card+" .knowledge-provenance>summary");await click(card+" [data-knowledge-source]");
    await wait("document.querySelector("+q(card+" [data-knowledge-proof]")+")?.textContent.includes("+q(criterion)+")");
    assert.equal(calls,2,"Inspecting pinned criteria makes no authoring call");
    await set(card+" [name=principle]",edited);
    await click(card+" [value=adopt]");await wait(at(panel+" [data-knowledge-group=adopted]"));
    assert.equal(await js("document.querySelector("+q(editor)+").value"),unsaved,"Adoption preserves independent manual edits");
    const result=present(bench.workflow.knowledge.list("Manufacturing")[0]);
    assert.equal(result.principle,edited);assert.equal(result.original.principle,proposed);assert.ok(result.roleVersion);
    assert.ok(bench.workflow.roles().find(r=>r.domain==="Manufacturing" && r.role==="expert")?.knowledge?.some(k=>k.id===result.id));
    await js("location.reload()");await wait(at(panel));await js("document.querySelector("+q(panel)+").open=true");
    await wait(at(panel+" [data-knowledge-group=adopted]"));
    assert.ok(String(await js("document.querySelector("+q(engineer+" [data-profile-guidance]")+").textContent")).includes(edited));
    assert.ok(!String(await js("document.querySelector("+q(buyer+" [data-profile-guidance]")+").textContent")).includes(edited));
    const receipt=String(await js("document.querySelector("+q(card)+").textContent"));
    for(const fact of [edited,proposed,pin.taskId,pin.rubricItemIds[0],author.model,"Operator-edited guidance"])assert.ok(receipt.includes(fact),fact);
    await click("#new-run-trigger");await click("[data-new-run=quick]");await arrive('[name=expertOccupation]');
    const occupation='[name=expertOccupation]';
    assert.equal(await js("document.querySelector("+q(occupation)+").selectedOptions[0].textContent"),"Choose from task");
    await set(occupation,pin.occupation);
    assert.equal(await js("workflowDesignInput(workflows.quick).expertOccupation"),pin.occupation);
    assert.equal(await js("captureRunDraft('quick').expertOccupation"),pin.occupation);
    assert.equal(await js("workflowDesignInput(workflows.quick).domain"),undefined);
    await set(occupation,"");assert.equal(await js("Object.hasOwn(workflowDesignInput(workflows.quick),'expertOccupation')"),false);
    await click("#new-run-trigger");await click("[data-new-run=dataset]");await arrive("[data-use-saved-dataset],#pack");await useSavedDataset(js,wait);await arrive("#pack");await set("#pack","manufacturing");await wait(at("#wf-variant"));await click("#wf-variant");await wait(at(occupation));
    assert.equal(await js("document.querySelector("+q(occupation)+").value"),"");
    const datasetOccupation=String(await js("document.querySelector("+q(occupation)+").options[1].value"));
    await set(occupation,datasetOccupation);
    assert.equal(await js("workflowDesignInput(workflows.dataset).expertOccupation"),datasetOccupation);
    assert.equal(await js("captureRunDraft('dataset').expertOccupation"),datasetOccupation);
    const provenance=await js("(()=>{const role=state.occupationalExperts[0],base={occupationalExpert:{...role,source:'task'}};return ['found','no-match','unavailable'].map(status=>expertLookupEvidence({...base,expertLookup:{query:'Bearer sk-test-PRIVATE-legacy-lookup',status,sources:status==='found'?[{taskId:"+q(pin.taskId)+",revision:"+q(source.gdpvalRevision)+",sourceUrl:"+q(source.gdpvalRowUrl(pin.rowIndex))+",occupation:role.occupation,sector:role.domain,retrievedFrom:'cache'}]:[]}}));})()");
    assert.ok(Array.isArray(provenance));assert.doesNotMatch(provenance.join(" "),/sk-test-PRIVATE-legacy-lookup/);assert.match(provenance[0],/Matched published sources/);assert.match(provenance[0],/data-knowledge-link/);assert.match(provenance[0],/data-knowledge-row/);
    assert.match(provenance[1],/No matching source/);assert.match(provenance[2],/lookup was unavailable/);
    assert.equal(calls,2);
  }finally{sourceMock.mock.restore();Object.assign(bench.adapters,old);}
}
