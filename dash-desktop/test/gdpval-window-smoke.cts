import assert from "node:assert/strict";
import {once} from "node:events";
import {BrowserWindow} from "electron";
import {z} from "zod";
import {mock} from "node:test";
import {Bench} from "../../packages/service/dist/lib/bench.cjs";
import {industrialWindowTask,industrialCriterion} from "./gdpval-window-fixture.cjs";
import source=require("../../packages/service/dist/lib/gdpval-source.cjs");
import examples=require("../../packages/service/dist/lib/gdpval-example.cjs");
import {inventory,reply,present,useSavedDataset} from "../../packages/service/dist/test/runtime-fixtures.cjs";
import {opikJudgeRequest} from "../../packages/service/dist/test/opik-judge-fixture.cjs";
import type {LocalCandidate} from "../../packages/service/dist/lib/runtime-types.cjs";

type Js=(code:string)=>Promise<unknown>;

/** Real renderer, IPC, snapshots and scoring. CI uses synthetic task wording and local model transports. */
export async function checkGdpvalWindow(bench:Bench,js:Js,wait:(expression:string)=>Promise<void>){
  const q=JSON.stringify,reads:{id:string;offline:boolean}[]=[],inputs:string[]=[];
  const prompt="Synthetic source request.\nPrepare the proposed content in a Word document. Explain the exception handoff.";
  const criterion="Synthetic expert criterion: name the escalation owner.";
  const pricingPrompt="Compare the option pricing methods. Document the convergence results.";
  const purchaseNoise="My other vendor handoff is still open in the next tab.";
  const pricingNoise="My worksheet also has a tab for last month’s rate comparison.";
  const purchaseAmbiguity="that handoff";
  const reviewNote="The added sentence leaves the requested comparison or handoff intact.";
  const pricingCriterion="Synthetic expert criterion: report the convergence result.";
  const planningCalls:{occupation:string;review:boolean;publicRequest:string;wording?:string}[]=[];
  const fetchTask=mock.method(source,"loadGdpvalTask",async(id:string,_cache:string,options?:source.GdpvalLoadOptions):Promise<source.GdpvalTask>=>{
    const pin=present(source.gdpvalTaskPins.find(t=>t.taskId===id));reads.push({id,offline:options?.offline===true});
    if(pin.collectionId==="manufacturing")return industrialWindowTask(pin);
    const pricing=pin.collectionId==="financial-services";
    return {...pin,prompt:pricing?pricingPrompt:prompt,rubric:[{id:pin.rubricItemIds[0],weight:3,criterion:pricing?pricingCriterion:criterion}],deliverableFiles:["handoff.docx"],
      referenceFiles:[],revision:source.gdpvalRevision,sourceUrl:source.gdpvalSourceUrl};
  });
  const runtimes:LocalCandidate[]=["candidate-a","candidate-b","reviewer"].map(model=>({id:"ollama/gdpval-"+model,model:"gdpval-"+model,kind:"model",provider:"ollama",loaded:true}));
  const [first,second,judge]=runtimes;
  first.model="lfm3-omni-2b";
  judge.model="gemma3:4b";
  const previous={...bench.adapters};
  let holdReview:((signal:AbortSignal)=>Promise<void>)|undefined;
  bench.adapters.discover=async()=>[inventory(runtimes)];
  bench.adapters.probeChatJudge=async()=>{};
  bench.adapters.invoke=async(c,messages,options)=>{
    if(options.planning){
      const data=z.object({occupation:z.string(),publicRequest:z.string(),proposedRequest:z.string().optional(),wording:z.string().optional(),
        conditions:z.array(z.object({kind:z.string(),wording:z.string().optional()})).optional()})
        .parse(JSON.parse(present(messages.find(m=>m.role==="user")).content));
      const review=data.proposedRequest!==undefined;
      planningCalls.push({occupation:data.occupation,publicRequest:data.publicRequest,wording:data.wording ?? data.conditions?.map(condition=>condition.wording).join(" + "),review});
      assert.ok(!messages.some(m=>m.content.includes(criterion) || m.content.includes(pricingCriterion)),"The author and reviewer receive public wording only");
      if(review){
        await holdReview?.(options.signal);
        if(data.conditions)return reply(JSON.stringify({grounded:true,preservesTask:true,checks:data.conditions.map(({kind})=>({kind,matches:true})),observation:reviewNote}));
        return reply(JSON.stringify({grounded:true,preservesTask:true,matchesCondition:true,observation:reviewNote}));
      }
      if(data.conditions){
        assert.deepEqual(data.conditions.map(({kind})=>kind),["ambiguity","noise"]);
        assert.equal(data.publicRequest,prompt);
        return reply(JSON.stringify({edits:[
          {kind:"ambiguity",anchor:"the exception handoff",wording:purchaseAmbiguity},
          {kind:"noise",anchor:"Synthetic source request.",wording:purchaseNoise}
        ],gdpvalSearch:""}));
      }
      const pricing=data.occupation==="Financial and Investment Analysts";
      return reply(JSON.stringify({anchor:pricing?"Compare the option pricing methods.":"Synthetic source request.",
        wording:pricing?pricingNoise:purchaseNoise,gdpvalSearch:""}));
    }
    if(c.id!==judge.id){inputs.push(messages.map(m=>m.content).join("\n"));return reply("Send the exception to the shift lead.",{},"stop");}
    const request=present(opikJudgeRequest(messages));
    return request.stage==="geval-steps"?reply("Check the submitted response against the criterion."):reply(JSON.stringify({score:10,reason:"The answer names the shift lead."}));
  };
  const click=async(selector:string)=>{
    const stage=await js("document.querySelector("+q(selector)+")?.closest('[data-stage-surface][hidden]')?.dataset.stageSurface");
    if(typeof stage==="string")await js("document.querySelector("+q('.run-stages [data-stage-target="'+stage+'"]')+").click()");
    return js("document.querySelector("+q(selector)+").click()");
  };
  const choose=(selector:string,value:string)=>js("(()=>{const el=document.querySelector("+q(selector)+");el.value="+q(value)+";el.dispatchEvent(new Event('change',{bubbles:true}));})()");
  const at=(selector:string)=>"!!document.querySelector("+q(selector)+")";
  const route=(screen:string)=>js("location.hash="+q(screen));
  const active="[data-gdpval-mode]";
  const picker=active+" [data-gdpval-collection]";
  const sample=(collection:string)=>active+' [data-gdpval-sample="'+present(source.gdpvalTaskPins.find(pin=>pin.collectionId===collection)).taskId+'"]';
  const currentStage=()=>js("document.querySelector('.run-stages [aria-current=step]').dataset.stageTarget");
  const industrialPin=present(source.gdpvalTaskPins.find(pin=>pin.collectionId==="manufacturing"));
  const industrialTask=industrialWindowTask(industrialPin);
  const industrialQuestion=present(industrialPin.writtenQuestion);
  const verifyPreviousRunner=async()=>{
    // This is the response returned by the previous release's previewGdpvalTask IPC method.
    const previous=mock.method(examples,"previewGdpvalTask",async()=>({
      id:industrialPin.taskId,title:industrialPin.title,occupation:industrialPin.occupation,sector:industrialPin.sector,
      scope:"Published written-content criteria.",referenceFiles:[],status:"ready" as const,prompt:industrialTask.prompt,
      rubricItems:industrialTask.rubric.map(item=>({id:item.id,criterion:item.criterion,points:item.weight})),
      totalRubricItems:industrialPin.originalRubricCount
    }));
    try{
      await click(sample("manufacturing"));
      await wait("document.querySelector('[data-gdpval-status]')?.textContent.includes('Quit and reopen DASH')");
      assert.equal(await js("document.querySelector('[data-gdpval-load]').disabled"),true);
      assert.equal(await js("document.querySelector('[data-gdpval-preview]').hidden"),true);
      assert.doesNotMatch(String(await js("document.querySelector('[data-gdpval-preview-body]').textContent")),/Retry/);
      await click(active+" [data-gdpval-close]");
    }finally{previous.mock.restore();}
  };
  const awaitCriteria=()=>wait("!!document.querySelector('[data-gdpval-scored]') && !document.querySelector('[data-gdpval-load]').disabled");
  const finishRun=async()=>{
    await wait("location.hash.startsWith('#run/') && current?.status==='completed'");
    const id=await js("current.manifest.id");assert.equal(typeof id,"string");
    return bench.detail(String(id));
  };
  try{
    await bench.refresh();
    await js("localStorage.setItem('dash.overviewTour.seen','1')");
    await route("home");await wait(at('a[href="#compare/gdpval"]'));
    const catalog=examples.gdpvalCatalog;
    let giveCatalog=()=>{};
    const catalogGate=new Promise<void>(resolve=>{giveCatalog=resolve;});
    const delayedCatalog=mock.method(examples,"gdpvalCatalog",async()=>{await catalogGate;return catalog();});
    try{
      await click('a[href="#new/gdpval"]');
      await wait("document.querySelector('[data-gdpval-body]')?.textContent.includes('Reading the sample catalogue')");
      await useSavedDataset(js,wait);
      await wait("document.querySelector('.run-stages [data-stage-target=candidates]')?.disabled===false");
      await click('.run-stages [data-stage-target="candidates"]');
      await click('.run-stages [data-stage-target="input"]');
      giveCatalog();await wait(at(picker));
    }finally{giveCatalog();delayedCatalog.mock.restore();}
    await route("home");await wait(at('dialog[open] button[value=leave]'));await click('dialog[open] button[value=leave]');
    await wait(at('a[href="#compare/gdpval"]'));
    const overviewCopy=String(await js("document.querySelector('.overview-gdpval p')?.textContent"));
    assert.match(overviewCopy,/synthetic evaluation/);
    assert.match(overviewCopy,/graders score.*published rubric/);
    await click('a[href="#compare/gdpval"]');await wait(at(picker));
    assert.equal(reads.length,0,"Opening the local inventory requires no source download");
    assert.deepEqual(await js("Array.from(document.querySelector('[data-gdpval-collection]').options,o=>o.text)"),["Manufacturing","Automotive","Financial Services"]);
    const firstSample=String(await js("document.querySelector('[data-gdpval-sample]').dataset.gdpvalSample"));
    assert.equal(firstSample,industrialPin.taskId);
    await verifyPreviousRunner();
    const temporary=mock.method(examples,"previewGdpvalTask",async()=>{throw Error("The verified source read was interrupted.");});
    try{
      await click(sample("manufacturing"));
      await wait("document.querySelector('[data-gdpval-status]')?.textContent.includes('interrupted')");
      assert.equal(await js("document.querySelector('[data-gdpval-preview]').checkVisibility()"),true);
      assert.equal(await js("document.querySelector('[data-gdpval-preview]').disabled"),false);
    }finally{temporary.mock.restore();}
    const preview=examples.previewGdpvalTask;
    const empty=mock.method(examples,"previewGdpvalTask",async(...args:Parameters<typeof preview>)=>{
      const row=await preview(...args);
      return {...row,rubricItems:[]};
    });
    const approval=mock.method(examples,"loadGdpvalExample");
    try{
      await click(sample("manufacturing"));
      await wait("document.querySelector('[data-gdpval-preview]')?.disabled===false && document.querySelector('[data-gdpval-load]')?.disabled && document.querySelector('[data-gdpval-status]')?.textContent.length>0");
      assert.match(String(await js("document.querySelector('[data-gdpval-status]').textContent")),/criteria|rubric/i);
      assert.equal(empty.mock.callCount(),1);
      assert.equal(approval.mock.callCount(),0);
      assert.equal(await currentStage(),"input");
    }finally{empty.mock.restore();approval.mock.restore();}
    await click(active+" [data-gdpval-preview]");await awaitCriteria();
    assert.equal(await js("document.querySelector('[data-gdpval-format-choice]').value"),"written");
    assert.equal(await js("document.querySelector('.gdpval-request').textContent"),industrialQuestion.prompt);
    assert.equal(await js("document.querySelector('[data-gdpval-preview-body] details pre').textContent"),industrialTask.prompt);
    assert.match(String(await js("document.querySelector('[data-gdpval-scored]').textContent")),/exception handoff/);
    assert.equal(await js("document.querySelector('[data-gdpval-scored]').textContent.includes('facility diagram')"),false);
    assert.ok(String(await js("document.querySelector('[data-gdpval-full]').textContent")).includes("accompanying facility diagram"));
    assert.equal(await js("document.querySelectorAll('input[data-case-condition]').length"),4);
    assert.equal(await js("document.querySelectorAll('input[data-case-condition]:checked').length"),0);
    assert.equal(await js("document.querySelector('[data-gdpval-generate]').disabled"),true);
    assert.equal(inputs.length,0);assert.equal(planningCalls.length,0);
    await click(active+" [data-gdpval-load]");await wait(at("[data-gdpval-judge] select"));
    await wait("!!document.querySelector('[data-gdpval-attribution]') && quickGradePlan()?.options");
    assert.match(String(await js("document.querySelector('[data-gdpval-attribution]').innerText")),/Industrial Engineers/);
    assert.equal(await currentStage(),"candidates");
    const approved=await js("workflows.quick.approved.prompt");
    assert.ok(typeof approved==="string" && approved===industrialQuestion.prompt && !approved.includes(industrialCriterion));
    await click('[data-model="'+judge.id+'"]');
    await wait("document.querySelector('[data-gdpval-judge] select').value===''");
    await click('[data-remove="'+judge.id+'"]');
    await click('[data-model="'+first.id+'"]');await click('[data-model="'+second.id+'"]');
    assert.equal(await js("document.querySelector('[data-gdpval-judge] select').value"),judge.id);
    await wait("!document.querySelector('[data-picker-submit=quick]').disabled");
    await click("[data-qc-inspect]");await wait("!document.querySelector('[data-picker-submit=quick]').disabled");
    assert.equal(await js("document.querySelector('[data-picker-submit=quick]').textContent.includes('answer inspection')"),true);
    await click("[data-qc-inspect]");await wait(at("[data-gdpval-judge] select"));
    assert.equal(await js("document.querySelector('[data-gdpval-judge] select').value"),judge.id);
    await wait("!document.querySelector('[data-picker-submit=quick]').disabled");
    await js("location.reload()");await wait("document.querySelector('[data-gdpval-judge] select')?.value==="+q(judge.id));
    await wait("!document.querySelector('[data-picker-submit=quick]').disabled");
    assert.equal(inputs.length,0);
    await click("[data-picker-submit=quick]");
    const quick=await finishRun();
    assert.ok(quick.manifest.graders.some(g=>g.id.startsWith("gdpval-content-v1/")));
    assert.ok(quick.assessments.some(a=>a.graderId.startsWith("gdpval-content-v1/") && a.value===1));
    const savedRubric=".wf-run-plan [data-gdpval-approved]";
    const reopenSavedRubric=async(version:1|null)=>{
      await js("location.reload()");await wait(at(savedRubric));
      await js("render(true)");await wait(at(savedRubric));
      assert.equal(await js("state.gdpvalSourceReviewVersion ?? null"),version);
      await js("document.querySelector('.wf-run-plan').closest('details').open=true");
      await click(savedRubric+" > summary");
    };
    const list=bench.list.bind(bench);
    const oldRunner=mock.method(bench,"list",()=>{const old=list();Reflect.deleteProperty(old,"gdpvalSourceReviewVersion");return old;});
    const savedReads=mock.method(examples,"previewGdpvalTask");
    try{
      await reopenSavedRubric(null);
      await wait("document.querySelector("+q(savedRubric+" [data-gdpval-saved-body]")+")?.textContent.includes('Quit and reopen DASH')");
      assert.equal(await js(at(savedRubric+" [data-gdpval-retry-saved]")),false);
      assert.equal(savedReads.mock.callCount(),0,"The previous runner rejects a datasetId lookup. Do not send it.");
    }finally{oldRunner.mock.restore();savedReads.mock.restore();}
    const interrupted=mock.method(examples,"previewGdpvalTask",async()=>{throw Error("The local source read was interrupted.");});
    try{
      await reopenSavedRubric(1);await wait(at(savedRubric+" [data-gdpval-retry-saved]"));
      assert.match(String(await js("document.querySelector("+q(savedRubric+" [role=alert]")+").textContent")),/interrupted/);
    }finally{interrupted.mock.restore();}
    await click(savedRubric+" [data-gdpval-retry-saved]");await wait(at(savedRubric+" [data-gdpval-scored] li"));
    assert.equal(await js("document.querySelector('.wf-run-plan h2').textContent"),"GDPval written question · "+industrialQuestion.title);
    const rows=(selector:string)=>js("Array.from(document.querySelectorAll("+q(savedRubric+" "+selector+" li")+"),li=>li.firstElementChild.textContent)");
    assert.deepEqual(await rows("[data-gdpval-scored]"),industrialTask.rubric.map(item=>item.criterion));
    assert.deepEqual(await rows("[data-gdpval-full]"),industrialTask.publishedRubric?.map(item=>item.criterion));
    assert.equal(inputs.length,2);
    await route("home");await wait(at('a[href="#new/gdpval"]'));await click('a[href="#new/gdpval"]');await wait(at(picker));
    const persistedReads=reads.length;
    await verifyPreviousRunner();
    await useSavedDataset(js,wait);await wait(at(picker));
    await click("[data-save-run-draft]");await wait("document.querySelector('[data-saved-time]')?.textContent.includes('Saved draft')");
    await click(sample("manufacturing"));await awaitCriteria();
    assert.equal(await currentStage(),"input");
    const appearance=String(await js("document.querySelector('#appearance input:checked').value"));
    const samplePaint=()=>js(`(()=>{
      const button=document.querySelector('[data-gdpval-load]'),style=getComputedStyle(button);
      const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
      const paint=color=>{ctx.fillStyle=color;ctx.fillRect(0,0,1,1);};
      const rgb=()=>Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3);
      const luminance=bytes=>bytes.map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
      paint("white");
      const path=[];for(let el=button.parentElement;el;el=el.parentElement)path.push(el);
      for(const el of path.reverse())paint(getComputedStyle(el).backgroundColor);
      const surface=rgb();paint(style.backgroundColor);const fill=rgb();
      paint(style.color);const a=luminance(rgb()),b=luminance(fill);
      return {surface,fill,textContrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
    })()`);
    const paintShape=z.object({surface:z.array(z.number()),fill:z.array(z.number()),textContrast:z.number()});
    const client=present(BrowserWindow.getAllWindows().find(window=>window.webContents.getURL().endsWith("index.html") || window.webContents.getURL().includes("index.html#")) ?? BrowserWindow.getAllWindows()[0]).webContents.debugger;
    const attached=client.isAttached();if(!attached)client.attach();
    try{
      for(const theme of ["light","dark"]){
        await click('#appearance input[value="'+theme+'"] + span');
        const normal=paintShape.parse(await samplePaint());
        assert.notDeepEqual(normal.fill,normal.surface,theme+" dataset approval has a distinct filled background");
        assert.ok(normal.textContrast>=4.5,theme+" dataset approval text contrast "+normal.textContrast.toFixed(2));
        if(await js("document.querySelector('[data-variation-panel]').open"))await click(active+" [data-variation-panel]>summary");
        await js("document.querySelector('[data-variation-panel]>summary').focus()");
        for(const type of ["keyDown","keyUp"])await client.sendCommand("Input.dispatchKeyEvent",{type,key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        assert.equal(await js("document.activeElement.matches('[data-gdpval-load]:focus-visible') && parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2"),true,theme+" keyboard focus reaches the approval button with a visible outline");
        await click(active+" [data-variation-panel]>summary");await click(active+' [data-case-condition][value="noise"]');
        assert.equal(await js("document.querySelector('[data-gdpval-load]').disabled"),true);
        const disabled=paintShape.parse(await samplePaint());
        assert.notDeepEqual(disabled.fill,normal.fill,theme+" disabled and enabled approval actions look distinct");
        await click(active+' [data-case-condition][value="noise"]');await click(active+" [data-variation-panel]>summary");
      }
    }finally{
      if(!attached)client.detach();
      await click('#appearance input[value="'+appearance+'"] + span');
    }
    const initialDataset=await js("document.querySelector('#ds').value");
    let allowLoad=()=>{},started=()=>{};
    const release=new Promise<void>(resolve=>{allowLoad=resolve;});
    const loading=new Promise<void>(resolve=>{started=resolve;});
    const load=examples.loadGdpvalExample;
    const delayed=mock.method(examples,"loadGdpvalExample",async(...args:Parameters<typeof load>)=>{
      started();await release;return load(...args);
    });
    try {
      await click(active+" [data-gdpval-load]");await loading;
      await click('.run-stages [data-stage-target="candidates"]');
      await click('.run-stages [data-stage-target="input"]');
      allowLoad();
      await wait("!document.querySelector('[data-gdpval-load]').disabled");
      assert.equal(await js("document.querySelector('#ds').value"),initialDataset,"An import abandoned during navigation cannot replace the active setup");
      assert.equal(await js("document.querySelector('.run-stages [aria-current]').dataset.stageTarget"),"input");
    }finally{allowLoad();delayed.mock.restore();}
    await click(active+" [data-gdpval-load]");
    await wait(at("#dataset-run-form [name=caseJudgeId]"));
    assert.equal(await js("document.querySelector('.run-stages [aria-current]').dataset.stageTarget"),"candidates");
    assert.ok(await js("document.activeElement.closest('[data-stage-surface=candidates]')?.checkVisibility()"));
    assert.ok(String(await js("document.querySelector('#ds').selectedOptions[0].textContent")).includes("GDPval"));
    assert.equal(await js("document.querySelector('#dataset-run-form [name=caseJudgeId]').value"),judge.id);
    await click('[data-model="'+first.id+'"]');
    await wait("!document.querySelector('[data-picker-submit=dataset]').disabled");
    await click("[data-picker-submit=dataset]");
    const dataset=await finishRun();
    assert.equal(dataset.manifest.datasetId,z.object({datasetId:z.string()}).parse(quick.manifest.approvedPrompt?.gdpvalSource).datasetId);
    assert.equal(dataset.results.length,1);
    assert.deepEqual(inputs,[approved,approved,approved]);
    assert.ok(dataset.assessments.some(a=>a.graderId.startsWith("gdpval-content-v1/") && a.value===1));
    assert.ok(reads.slice(persistedReads).every(read=>read.offline),"A saved snapshot reads only its cached full rubric");
    const original=bench.dataset(present(dataset.manifest.datasetId));
    const ordinary=bench.import("reference",original.name,JSON.stringify({case_id:"ordinary",dataset_version:"ordinary-labels",
      split:"development",prompt:"Respond to the ordinary test case.",reference:"Ordinary response"}),original.metadata);
    await route("new");await useSavedDataset(js,wait);await wait(at("#ds"));
    await wait("Array.from(document.querySelector('#ds').options,o=>o.value).includes("+q(ordinary)+")");
    await choose("#ds",ordinary);
    await wait("document.querySelector('#ds')?.value==="+q(ordinary)+" && !!document.querySelector('select[name=datasetScorer]')");
    assert.equal(await js("!!document.querySelector('[data-gdpval-attribution]')"),false);
    assert.equal(await js("Array.from(document.querySelector('select[name=datasetScorer]').options,o=>o.value).includes('exact-reference')"),true);


    // Exercise the review and operator approval in the window before looking at the candidate transport.
    const checked=()=>js("Array.from(document.querySelectorAll('input[data-case-condition]:checked'),el=>el.value)");
    const toggle=(kind:string)=>click(active+' [data-case-condition][value="'+kind+'"]');
    const openVariation=async(collection:string)=>{
      if(await js("document.querySelector('[data-gdpval-format-choice]')?.value")==="written"){
        await choose("[data-gdpval-format-choice]","original");
        await wait("document.querySelector('[data-gdpval-format-choice]')?.value==='original' && !!document.querySelector('[data-gdpval-task]')");
      }
      await click(sample(collection));
      await wait(at("[data-gdpval-scored]")+" && "+at("[data-gdpval-generate]"));
      const closedPanel=active+" [data-variation-panel]:not([open])>summary";
      if(await js(at(closedPanel)))await click(closedPanel);
    };
    const startVariation=async(collection:string,kinds=["noise"])=>{
      await openVariation(collection);
      assert.deepEqual(await checked(),[],"A new source task starts with published wording");
      for(const kind of kinds)await toggle(kind);
      assert.equal(await js("document.querySelector('[data-gdpval-load]').disabled"),true);
      await click(active+" [data-gdpval-generate]");
    };
    const generate=async(collection:string,wording:string,kinds=["noise"])=>{
      await startVariation(collection,kinds);
      await wait("Array.from(document.querySelectorAll('.variation-proposal mark'),el=>el.textContent).includes("+q(wording)+")");
      const card=z.array(z.string()).parse(await js("Array.from(document.querySelectorAll('.variation-proposal'),el=>el.textContent)"));
      assert.ok(card.some(text=>text.includes(wording) && text.includes(reviewNote) && text.includes(kinds.length===1?"case-variation-reviewer":"case-variation-set-reviewer")));
    };
    await route("home");
    await wait(at('dialog[open] button[value=leave]'));await click('dialog[open] button[value=leave]');
    await wait(at('a[href="#compare/gdpval"]'));await click('a[href="#compare/gdpval"]');await wait(at(picker));
    await openVariation("automotive");
    const originalCapability=await js("state.gdpvalConditionSetsVersion");assert.equal(originalCapability,1);
    await js("delete state.gdpvalConditionSetsVersion");
    try{
      await toggle("noise");await toggle("anchoring");
      assert.deepEqual(await checked(),["noise","anchoring"]);
      assert.equal(await js("document.querySelector('[data-gdpval-generate]').disabled"),true);
      assert.match(String(await js("document.querySelector('[data-variation-panel] [role=alert]').textContent")),/reopen DASH/);
      await toggle("noise");await toggle("anchoring");
      assert.equal(await js("document.querySelector('[data-gdpval-load]').disabled"),false);
      assert.equal(planningCalls.length,0);
      const single=mock.method(bench,"prepareGdpvalVariation");
      try{
        await generate("financial-services",pricingNoise);
        const request=z.object({kind:z.literal("noise"),kinds:z.never().optional()}).parse(single.mock.calls[0].arguments[0]);
        assert.equal(request.kind,"noise","Previous hosts receive the original single-condition contract");
      }finally{single.mock.restore();}
    }finally{await js("state.gdpvalConditionSetsVersion=1");}
    const priorQuickPrompt=await js("workflows.quick.approved?.id ?? null");
    await click(sample("automotive"));await awaitCriteria();
    await wait("document.querySelector('[data-gdpval-case]')?.textContent.includes('Buyers and Purchasing Agents')");
    assert.equal(await js("!!document.querySelector('.variation-proposal, [data-use-variations]')"),false,
      "Switching the Quick source removes the previous task’s proposal and approval action");
    assert.equal(await js("workflows.quick.approved?.id ?? null"),priorQuickPrompt);
    assert.equal(planningCalls.length,2,"Switching the source does not generate another proposal");
    await generate("automotive",purchaseNoise,["ambiguity","noise"]);
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.variation-proposal mark'),el=>[el.dataset.conditionKind,el.textContent])"),[["ambiguity",purchaseAmbiguity],["noise",purchaseNoise]]);
    await toggle("noise");
    assert.equal(await js(at("[data-use-variations]")),false,"Changing conditions retires the reviewed wording");
    assert.equal(await js("document.querySelector('[data-gdpval-load]').disabled"),true);
    await toggle("ambiguity");
    assert.deepEqual(await checked(),[]);
    assert.equal(await js("document.querySelector('[data-gdpval-load]').disabled"),false);
    await generate("automotive",purchaseNoise,["ambiguity","noise"]);
    assert.equal(inputs.length,3,"Previewing the alteration cannot dispatch candidates");
    const variationText=String(await js("document.querySelector('.variation-request').textContent"));
    assert.equal(variationText,prompt.replace("the exception handoff",purchaseAmbiguity)+" "+purchaseNoise);
    await click(active+" [data-use-variations]");
    await wait("workflows.quick.approved?.prompt?.startsWith("+q(variationText)+") && quickGradePlan()?.options");
    const quickPrompt=String(await js("workflows.quick.approved.prompt"));
    await click('[data-model="'+first.id+'"]');await click('[data-model="'+second.id+'"]');
    await wait("!document.querySelector('[data-picker-submit=quick]').disabled");
    await click("[data-picker-submit=quick]");await finishRun();
    assert.deepEqual(inputs.slice(3),[quickPrompt,quickPrompt]);
    assert.ok(!quickPrompt.includes(criterion));

    await route("home");await wait(at('a[href="#new/gdpval"]'));await click('a[href="#new/gdpval"]');await wait(at(picker));
    await generate("financial-services",pricingNoise);
    await openVariation("automotive");await toggle("false-premise");
    assert.equal(await js("document.querySelector('[data-use-variations]').disabled"),true,"A pending task cannot be silently omitted from a paired dataset");
    await toggle("false-premise");
    assert.equal(await js("document.querySelector('[data-use-variations]').disabled"),false);
    await generate("automotive",purchaseNoise,["ambiguity","noise"]);
    assert.equal(await js("document.querySelectorAll('.variation-proposal').length"),2);
    await click(active+" [data-use-variations]");
    await wait("!!document.querySelector('#dataset-run-form') && dataset()?.derivedGdpval");
    const pairedId=String(await js("dataset().id"));
    const pairs=bench.dataset(pairedId).rows;
    assert.equal(pairs.length,4);
    assert.ok(pairs[0].prompt?.startsWith(pricingPrompt) && !pairs[0].prompt.includes(pricingNoise));
    assert.ok(pairs[1].prompt?.startsWith(pricingPrompt+" "+pricingNoise));
    assert.ok(pairs[2].prompt?.startsWith(prompt) && !pairs[2].prompt.includes(purchaseNoise));
    assert.ok(pairs[3].prompt?.startsWith(variationText));
    const pairedCriteria=pairs.map(row=>z.object({items:z.array(z.object({criterion:z.string()}))}).parse(row.reference).items.map(item=>item.criterion));
    assert.deepEqual(pairedCriteria,[[pricingCriterion],[pricingCriterion],[criterion],[criterion]]);
    assert.deepEqual(planningCalls.map(call=>[call.occupation,call.review]),[
      ["Financial and Investment Analysts",false],["Financial and Investment Analysts",true],
      ["Buyers and Purchasing Agents",false],["Buyers and Purchasing Agents",true],
      ["Buyers and Purchasing Agents",false],["Buyers and Purchasing Agents",true],
      ["Financial and Investment Analysts",false],["Financial and Investment Analysts",true],
      ["Buyers and Purchasing Agents",false],["Buyers and Purchasing Agents",true],
    ]);
    assert.deepEqual(planningCalls.filter(call=>call.review).map(call=>call.wording),[pricingNoise,purchaseAmbiguity+" + "+purchaseNoise,purchaseAmbiguity+" + "+purchaseNoise,pricingNoise,purchaseAmbiguity+" + "+purchaseNoise]);
    await js("location.reload()");await wait("dataset()?.id==="+q(pairedId)+" && !!document.querySelector('[data-picker-submit=dataset]')");
    const lane='[data-model="'+first.id+'"]';
    if(!await js("!!document.querySelector("+q('[data-remove="'+first.id+'"]')+")"))await click(lane);
    await wait("!document.querySelector('[data-picker-submit=dataset]').disabled");
    const priorInputs=inputs.length;
    await click("[data-picker-submit=dataset]");const completedPairs=await finishRun();
    assert.equal(completedPairs.manifest.datasetId,pairedId);
    assert.deepEqual(inputs.slice(priorInputs),pairs.map(row=>row.prompt));
    assert.ok(inputs.every(value=>!value.includes(criterion) && !value.includes(pricingCriterion)));
    const reportRows='[aria-labelledby="variation-comparison"] tbody tr';
    await wait("document.querySelectorAll("+q(reportRows)+").length===2");
    const reported=z.array(z.array(z.string())).parse(await js("Array.from(document.querySelectorAll("+q(reportRows)+"),r=>Array.from(r.cells,c=>c.textContent.trim()))"));
    for(const [index,occupation] of ["Financial and Investment Analysts","Buyers and Purchasing Agents"].entries()){
      assert.ok(reported[index][0].includes(occupation));
      assert.match(reported[index][1],/Incidental detail/);
      if(index===1)assert.match(reported[index][1],/Ambiguity/);
      assert.deepEqual(reported[index].slice(3),["100%","100%","0 pp"]);
    }

    await route("home");await wait(at('a[href="#new/gdpval"]'));await click('a[href="#new/gdpval"]');await wait(at(picker));
    await useSavedDataset(js,wait);await wait(at(picker));
    const priorDataset=await js("document.querySelector('#ds').value");
    let reviewStarted=(_signal:AbortSignal)=>{},releaseReview=()=>{};
    const startedReview=new Promise<AbortSignal>((resolve,reject)=>{
      const deadline=setTimeout(()=>reject(Error("The variation reviewer did not start.")),10000);
      reviewStarted=signal=>{clearTimeout(deadline);resolve(signal);};
    });
    const heldReview=new Promise<void>(resolve=>{releaseReview=resolve;});
    holdReview=async signal=>{reviewStarted(signal);await heldReview;};
    const preparing=mock.method(bench,"prepareGdpvalVariation");
    try{
      const [,signal]=await Promise.all([startVariation("financial-services"),startedReview]);
      const request=present(preparing.mock.calls[0]);
      const {requestId}=z.object({requestId:z.uuid()}).parse(request.arguments[0]);
      const stopped=assert.rejects(present(request.result),/canceled|aborted/i);
      const canceled=once(signal,"abort",{signal:AbortSignal.timeout(5000)});
      await click('.run-stages [data-stage-target="candidates"]');await canceled;
      await click('.run-stages [data-stage-target="input"]');
      assert.match(String(await js("document.querySelector('[data-gdpval-status]').textContent")),/Generation canceled/);
      assert.equal(await js("document.querySelector('[data-gdpval-load]').disabled"),true);
      assert.deepEqual(await checked(),["noise"]);
      releaseReview();await stopped;
      await wait("!document.querySelector('[data-gdpval-generate]').disabled");
      assert.match(String(await js("document.querySelector('[data-gdpval-status]').textContent")),/Generation canceled/);
      assert.equal(await js(at(".variation-proposal, [data-use-variations]")),false);
      assert.equal(await js("document.querySelector('#ds').value"),priorDataset);
      assert.equal(bench.db.prepare("SELECT id FROM gdpval_variations WHERE id=?").get(requestId),undefined,
        "A late reviewer reply cannot persist an abandoned proposal");
      assert.equal(inputs.length,priorInputs+pairs.length);
    }finally{releaseReview();holdReview=undefined;preparing.mock.restore();}
  }finally{fetchTask.mock.restore();Object.assign(bench.adapters,previous);}
}
