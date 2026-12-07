import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {mock} from "node:test";
import type {BrowserWindow} from "electron";
import {z} from "zod";
import type {Bench} from "../../packages/service/dist/lib/bench.cjs";
import type {LocalCandidate} from "../../packages/service/dist/lib/runtime-types.cjs";
import knowledgeSearch = require("../../packages/service/dist/lib/gdpval-knowledge-search.cjs");
import {auditReply} from "../../packages/service/dist/test/audit-fixture.cjs";
import {passages,verifiedRows} from "../../packages/service/dist/test/gdpval-search-fixture.cjs";
import {inventory,present,reply} from "../../packages/service/dist/test/runtime-fixtures.cjs";

export async function checkPlatformTraceWindow(bench:Bench,win:BrowserWindow,js:(command:string)=>Promise<unknown>,
    wait:(condition:string)=>Promise<void>,directory:string) {
  const planner:LocalCandidate={kind:"model",id:"lmstudio/lfm3-window",model:"lfm3-window",provider:"lmstudio",revision:"test-release",loaded:true,contextTokens:32768};
  const calls:string[]=[],rowReads:number[]=[];
  const reasoning="The handoff requires a verifiable measure of downstream throughput & ownership.";
  const query="weekly production output dashboard",metric="Source citations per answer";
  const objective="Our assembly line workstations have uneven cycle times. What should a production dashboard show the shift manager?";
  const expert="industrial-engineering-expert",requestId="window-platform-manufacturing";
  const original={...bench.adapters};
  const fetchMonitor=mock.method(globalThis,"fetch",verifiedRows(rowReads));
  // Exercise a first download even when this installation has prefetched the public rows.
  const readSource=knowledgeSearch.searchGdpvalKnowledge;
  const sourceReader=mock.method(knowledgeSearch,"searchGdpvalKnowledge",
    (query:Parameters<typeof readSource>[0])=>readSource(query,join(directory,requestId)));
  const privateReads=mock.method(bench.platformTraces,"readReasoning");
  const exchangeReads=mock.method(bench.platformTraces,"readExchange");
  bench.adapters.discover=async()=>[inventory([planner])];
  bench.adapters.invoke=async(candidate,turns,options)=>{
    assert.equal(candidate.id,planner.id);
    const fields=z.object({properties:z.record(z.string(),z.unknown())}).parse(options.structured).properties;
    if(fields.audit){calls.push("audit");return reply(JSON.stringify(auditReply(turns)));}
    if(fields.gdpvalSearch){calls.push("search");return reply(JSON.stringify({metrics:[],requirements:[],gdpvalSearch:query}));}
    calls.push("measures");options.onPlatformReasoning?.(1,reasoning);
    return reply(JSON.stringify({metrics:[metric],requirements:["Each cited claim identifies a supporting case record."]}),{input_tokens:131,output_tokens:17});
  };
  const q=JSON.stringify, collection=".platform-collection",row=collection+' [data-platform-request="'+requestId+'"]';
  const selected=row+' [role=tabpanel]:not([hidden])';
  const visible=(s:string)=>"!!document.querySelector("+q(s)+")";
  const click=(s:string)=>js("document.querySelector("+q(s)+").click()");
  const fill=(s:string,value:string)=>js("(()=>{const field=document.querySelector("+q(s)+");field.value="+q(value)+";field.dispatchEvent(new Event('input',{bubbles:true}));})()");
  try{
    await bench.refresh();
    await js("window.dash.suggestMetrics("+q({requestId,domain:"Manufacturing",mode:"quick",objective})+")");
    assert.deepEqual(calls,["search","measures","audit"]);
    assert.deepEqual(rowReads,[87]);
    const mixed="window-mixed-stages",recovered="window-recovered-retry";
    const attempt=(requestId:string,operationId:string,status:"failed"|"succeeded")=>{
      const id=randomUUID();
      bench.platformTraces.begin({requestId,id,operationId,stage:"Synthetic stage",startedAt:Date.now(),inputSummary:"Synthetic request"});
      bench.platformTraces.finish(requestId,id,{status,elapsedMs:3,outputSummary:"Recorded synthetic attempt"});
    };
    const recoveredOperation=randomUUID();
    attempt(mixed,randomUUID(),"failed");attempt(mixed,randomUUID(),"succeeded");
    attempt(recovered,recoveredOperation,"failed");attempt(recovered,recoveredOperation,"succeeded");
    await js("location.hash='developer';location.reload()");
    await wait(visible(row));
    assert.equal(await js("document.querySelector("+q(row)+").open"),false);
    await fill("[data-platform-status-filter]","failed");await wait("document.querySelector("+q(row)+").hidden");
    const visibleIds=()=>js("Array.from(document.querySelectorAll('[data-platform-request]:not([hidden])'),e=>e.dataset.platformRequest)");
    assert.deepEqual(new Set(z.array(z.string()).parse(await visibleIds())),new Set([mixed,recovered]));
    assert.match(String(await js("document.querySelector('[data-platform-request="+mixed+"] summary').textContent")),/Mixed outcomes · 1 failed attempt/);
    assert.match(String(await js("document.querySelector('[data-platform-request="+recovered+"] summary').textContent")),/Completed · 1 failed attempt/);
    await fill("[data-platform-status-filter]","mixed");assert.deepEqual(await visibleIds(),[mixed]);
    // A newer receipt can change the group while the filtered list is on screen.
    const pendingId=randomUUID();
    bench.platformTraces.begin({requestId:mixed,id:pendingId,stage:"Another attempt",startedAt:Date.now(),inputSummary:"Synthetic request"});
    await click("[data-platform-request="+mixed+"]>summary");await wait("document.querySelector('[data-platform-request="+mixed+"]').hidden");
    assert.equal(await js("document.querySelector('[data-platform-request="+mixed+"]').open"),false);
    assert.deepEqual(await visibleIds(),[]);
    await fill("[data-platform-status-filter]","succeeded");
    await fill("[data-platform-find]","not-a-platform-request");await wait("document.querySelector('[data-platform-count]').textContent==='0 matching requests'");
    await fill("[data-platform-find]",requestId);await wait("document.querySelector('[data-platform-count]').textContent==='1 matching request'");
    await click(row+">summary");await wait(visible(row+" .agent-trace [role=tab]"));
    const kinds=await js("Array.from(document.querySelectorAll("+q(row+" [role=tab]")+"),tab=>tab.dataset.journeyKind)");
    assert.deepEqual(kinds,["model","tool","model","model"]);
    assert.ok(String(await js("document.querySelector("+q(row+">summary")+").textContent")).includes("4 steps"));
    assert.equal(await js("document.querySelector("+q(selected)+").textContent.includes("+q(expert)+")"),true);
    assert.equal(privateReads.mock.callCount(),0);assert.equal(exchangeReads.mock.callCount(),0);
    await click(row+' [data-journey-move="1"]');
    await wait("document.activeElement?.dataset.journeyKind==='tool'");
    assert.equal(await js("!!document.querySelector("+q(selected+" .agent-tool-operation [data-tool-exchange]")+")"),true);
    assert.equal(exchangeReads.mock.callCount(),0,"Selecting a tool only shows its published metadata");
    await click(selected+" [data-trace-exchange] > summary");
    await wait("document.querySelector("+q(selected+" [data-trace-exchange-body]")+")?.textContent.includes("+q(present(passages.get(87)))+")");
    assert.ok(String(await js("document.querySelector("+q(selected)+").innerText")).includes(query));
    assert.equal(await js("document.body.textContent.includes('PRIVATE_RUBRIC')"),false);
    assert.equal(exchangeReads.mock.callCount(),1);
    const toolReader=selected+" [data-tool-exchange]";
    await click(toolReader+">summary");
    await wait("!document.querySelector("+q(toolReader+" [data-trace-exchange-body] > *")+")");
    let release=()=>{};
    const pending=new Promise<void>(resolve=>{release=resolve;});
    let delayedOutput:string|null=null;
    const delayed=mock.method(bench.platformTraces,"readExchange",async (request:string,step:string)=>{
      const data=exchangeReads.call(bench.platformTraces,request,step);await pending;delayedOutput=data?.output ?? null;return data;
    });
    try{
      await click(toolReader+">summary");
      await wait("document.querySelector("+q(toolReader+" [role=status]")+")?.textContent.includes('Reading')");
      await js("document.querySelector("+q(row+' [role=tab][aria-selected=true]')+").focus()");
      assert.equal(await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',altKey:true,ctrlKey:true,cancelable:true,bubbles:true}))"),true,"Developer leaves modified assistive navigation unclaimed");
      win.webContents.sendInputEvent({type:"keyDown",keyCode:"Down"});win.webContents.sendInputEvent({type:"keyUp",keyCode:"Down"});
      await wait("document.activeElement?.dataset.journeyKind==='model' && !document.querySelector('[data-trace-exchange] pre')");
      // Watch the actual renderer across both IPC replies. An added and removed
      // text node can disappear before a later DOM snapshot ever sees it.
      await js(`(() => {
        const passage=${q(present(passages.get(87)))}, marker="SMOKE_TRANSIENT_NODE";
        const root=document.body;
        let exposed=false, sawMarker=false;
        const inspectText=text=>{
          if(!text)return;
          exposed ||= text.includes(passage);
          sawMarker ||= text.includes(marker);
        };
        const inspect=records=>{
          inspectText(root.textContent);
          for(const record of records){
            inspectText(record.oldValue);
            for(const node of [...record.addedNodes,...record.removedNodes])inspectText(node.textContent);
            if(record.type==="characterData")inspectText(record.target.textContent);
          }
        };
        inspect([]);
        const observer=new MutationObserver(inspect);
        observer.observe(root,{subtree:true,childList:true,characterData:true,characterDataOldValue:true});
        const control=document.createTextNode(marker);
        root.append(control);control.remove();
        window.finishPlatformExposureCheck=()=>{
          inspect(observer.takeRecords());observer.disconnect();
          delete window.finishPlatformExposureCheck;
          return {exposed,sawMarker};
        };
      })()`);
      release();
      await delayed.mock.calls[0]?.result;
      assert.equal(delayed.mock.callCount(),1);
      assert.ok(String(delayedOutput).includes(present(passages.get(87))),"The late reply contained the real saved tool passage");
    }finally{release();delayed.mock.restore();}
    await click(selected+" [data-trace-exchange] > summary");
    await wait("document.querySelector("+q(selected+" [data-trace-exchange-body] pre")+")?.textContent.includes("+q(metric)+")");
    assert.deepEqual(await js("window.finishPlatformExposureCheck()"),{exposed:false,sawMarker:true},
      "The renderer detected a transient control but never displayed the prior tool passage on the selected model turn");
    await click(selected+" .provider-reasoning > summary");
    await wait("document.querySelector("+q(selected+" .provider-reasoning pre")+")?.textContent==="+q(reasoning));
    assert.equal(privateReads.mock.callCount(),1);
    assert.equal(await js("document.querySelector("+q(selected+" .provider-reasoning pre")+").childElementCount"),0);
    await js("document.querySelector("+q(row+" .agent-trace")+").scrollIntoView({block:'start'})");
    const debug=win.webContents.debugger;debug.attach();
    try{
      for(const width of [1150,390]){
        await debug.sendCommand("Emulation.setDeviceMetricsOverride",{width,height:850,deviceScaleFactor:1,mobile:false});
        await wait("innerWidth==="+width);
        assert.equal(await js("(()=>{const c=document.querySelector("+q(row+" .agent-trace")+");return c.scrollWidth<=c.clientWidth+1})()"),true);
        const frame=z.object({data:z.string()}).parse(await debug.sendCommand("Page.captureScreenshot",{format:"png"}));
        writeFileSync(join(directory,"platform-journey-"+width+".png"),Buffer.from(frame.data,"base64"));
      }
    }finally{await debug.sendCommand("Emulation.clearDeviceMetricsOverride");debug.detach();}
    await click(row+' [data-journey-move="-1"]');await wait("!document.body.textContent.includes("+q(reasoning)+")");
    await js("location.reload()");await wait(visible(row));assert.equal(privateReads.mock.callCount(),1);
    assert.deepEqual(calls,["search","measures","audit"]);
  }finally{
    privateReads.mock.restore();exchangeReads.mock.restore();sourceReader.mock.restore();fetchMonitor.mock.restore();Object.assign(bench.adapters,original);
  }
}
