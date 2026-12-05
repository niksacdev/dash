import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {writeFileSync} from "node:fs";
import {createServer} from "node:http";
import {join} from "node:path";
import {mock} from "node:test";
import {dialog} from "electron";
import {z} from "zod";
import type {RunManifest} from "../lib/run-types.cjs";
import {alpamayoVqa} from "../lib/alpamayo-contract.cjs";
import {lmClient} from "../lib/lmstudio-client.cjs";
import type {ChatTurn} from "../lib/runtime-types.cjs";

const models=["qa-scene-alpha","qa-scene-bravo"];
const textModel="qa-ledger-2b";
const unloaded="qa-scene-on-disk";
export const visualModelRows=[...models,textModel,unloaded].map(key=>({
  key,type:"llm",capabilities:{vision:key!==textModel},max_context_length:8192,
  loaded_instances:key===unloaded?[]:[{id:key,config:{context_length:8192}}],
}));
const part=z.discriminatedUnion("type",[
  z.object({type:z.literal("text"),text:z.string()}),
  z.object({type:z.literal("image_url"),image_url:z.object({url:z.string()})}),
]);
const candidateRequest=z.object({model:z.string(),messages:z.array(z.object({
  role:z.enum(["system","user","assistant"]),content:z.union([z.string(),z.array(part)]),
})).min(1),stream:z.boolean().optional()});
const answer="Review the observed scene.";
const requestDigests=(urls:readonly string[])=>urls.map(url=>{
  const match=/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(url);
  assert.ok(match,"Candidate must receive decoded image bytes");
  return createHash("sha256").update(Buffer.from(match[1],"base64")).digest("hex");
});
const heldOut="QA_ANCHOR_PRIVATE_39";

export async function visualGateway() {
  const received:{model:string;task:string;digests:string[];transport:"sdk"|"http"}[]=[];
  // Text-only cases on loaded models use the SDK tokenizer and its matching handle.
  const client=await lmClient();
  const handles=[...models,textModel].map(identifier=>{
    const handle=Object.assign(client.llm.createDynamicHandle(identifier),{identifier});
    mock.method(handle,"applyPromptTemplate",async(messages:ChatTurn[])=>JSON.stringify(messages));
    mock.method(handle,"countTokens",async()=>25);
    mock.method(handle,"getContextLength",async()=>8192);
    mock.method(handle,"respond",async(raw:unknown)=>{
      const turns=z.array(z.object({role:z.string(),content:z.string()})).parse(raw);
      const task=turns.map(turn=>turn.content).join("\n");assert.ok(!task.includes(heldOut));
      received.push({model:identifier,task,digests:[],transport:"sdk"});
      return {nonReasoningContent:answer,stats:{stopReason:"eosFound",promptTokensCount:25,predictedTokensCount:6}};
    });
    return handle;
  });
  const loaded=mock.method(client.llm,"listLoaded",async()=>handles);
  const errors:string[]=[];
  const server=createServer(async(req,res)=>{
    try {
      if(req.method==="GET" && req.url==="/v1/models"){
        res.writeHead(200,{"content-type":"application/json"});
        res.end(JSON.stringify({object:"list",data:[{id:alpamayoVqa.model,object:"model",owned_by:"local-mlx-vqa",dash_visual:{
          protocol:1,operation:"scene-vqa",ready:true,checkpoint:alpamayoVqa.checkpoint,runtime:alpamayoVqa.runtime,inputs:["image","six-camera-four-frame"],
        }}]}));return;
      }
      assert.equal(req.method,"POST");assert.equal(req.url,"/v1/chat/completions");
      let raw="";for await(const chunk of req)raw+=chunk;
      const body=candidateRequest.parse(JSON.parse(raw));
      assert.ok(models.includes(body.model) || body.model===textModel || body.model===alpamayoVqa.model);
      const urls:string[]=[],text:string[]=[];
      for(const [i,message] of body.messages.entries()){
        if(typeof message.content==="string")text.push(message.content);
        else for(const item of message.content){
          if(item.type==="text")text.push(item.text);
          else{
            assert.equal(i,body.messages.length-1,"Evidence belongs to the current user turn");
            assert.equal(message.role,"user");urls.push(item.image_url.url);
          }
        }
      }
      const task=text.join("\n");
      assert.ok(!task.includes(heldOut),"A reference leaked into a candidate request");
      assert.doesNotMatch(task,/private-operator|base64,/);
      received.push({model:body.model,task,digests:requestDigests(urls),transport:"http"});
      if(body.stream){
        res.writeHead(200,{"content-type":"text/event-stream"});
        res.end("data: "+JSON.stringify({model:body.model,choices:[{delta:{content:answer},finish_reason:"stop"}],usage:{prompt_tokens:25,completion_tokens:6}})+"\n\ndata: [DONE]\n\n");
      }else{
        res.writeHead(200,{"content-type":"application/json"});
        res.end(JSON.stringify({object:"chat.completion",model:body.model,choices:[{message:{role:"assistant",content:answer},finish_reason:"stop"}],usage:{prompt_tokens:25,completion_tokens:6}}));
      }
    }catch(error){errors.push(String(error));res.writeHead(500);res.end("Fixture rejected request");}
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const address=server.address();assert.ok(address && typeof address!=="string");
  return {origin:"http://127.0.0.1:"+address.port,received,errors,
    close:async()=>{const closed=once(server,"close");server.close();server.closeAllConnections();await closed;loaded.mock.restore();await client[Symbol.asyncDispose]();}};
}

interface WindowChecks {
  route:(name:string)=>Promise<void>;fill:(selector:string,value:string)=>Promise<void>;
  click:(selector:string)=>Promise<void>;wait:(check:()=>unknown,message:string)=>Promise<void>;
  js:(source:string)=>Promise<unknown>;text:(source:string)=>Promise<string>;
  exists:(selector:string)=>Promise<unknown>;generateCriteria:()=>Promise<void>;
  completedRun:(count:number)=>Promise<RunManifest>;reload:()=>Promise<void>;resize:(w:number)=>void;profile:string;
}

// A two-second, 64px VP8 WebM with one second of blue followed by one of yellow.
// Encoded once so Chromium tests can exercise a real seekable clip without requiring ffmpeg.
const videoFixture="GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAL8EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggLU7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDFXQYxMYXZmNjMuMS4xMDFEiYhAn0AAAAAAABZUrmvXrgEAAAAAAABO14EBc8WIsEwiP8BgVNCcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QO5rKA4JCwgUC6gUCagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYzLjEuMTAxc3PVY8CLY8WIsEwiP8BgVNBnyKBFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAxIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDIuMDAwMDAwMDAwAB9DtnVBHeeBAKPDgQAAgJADAJ0BKkAAQAAARwiFhYiFhIgCAgJ1qgP4AgboQVwx0hMAVVgA/v9NEv/8WFfxYV/FhX/xYV/8/M7txfzmAKOWgQD6ANEBAAEQEAAYABhYL/QACI6AAKOWgQH0ANEBAAEQEAAYABhYL/QACI6AAKOWgQLuANEBAAEQEAAYABhYL/QACI6AAKPDgQPogJADAJ0BKkAAQAAARwiFhYiFhIgCAgJ1qgP4AgboQVwx0hMAVVgA/v8TS3/8XxfxfF/F8X/xfF/89M15g/wsAKOWgQTiANEBAAEQEAAYABhYL/QACI6AAKOWgQXcANEBAAEQEAAYABhYL/QACI6AAKOWgQbWANEBAAEQEAAYABhYL/QACI6AABxTu2uju4+zgQC3iveBAfGCAbHwgQO7kLOCA+i3iveBAfGCAbHwgZA=";
const imageFile=`async color=>{
  const canvas=document.createElement("canvas");canvas.width=64;canvas.height=64;
  const ctx=canvas.getContext("2d");ctx.fillStyle=color;ctx.fillRect(0,0,64,64);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
  return new File([blob],"private-operator.png",{type:"image/png"});
}`;
export async function attachRestartImage(js:(script:string)=>Promise<unknown>,color:string){
  await js(`(async()=>{const files=new DataTransfer();files.items.add(await (${imageFile})(${JSON.stringify(color)}));
    const el=document.querySelector('input[data-visual-files]');el.files=files.files;el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
}
export async function verifyVisualWorkflow(ui:WindowChecks,wire:Awaited<ReturnType<typeof visualGateway>>){
  const {fill,click,wait,js,exists,route,text}=ui,q=JSON.stringify;
  const alpa='[data-model="alpamayo/'+alpamayoVqa.model+'"]';
  const input="input[data-visual-files]",review="[data-visual-review]",picture="img[data-visual-image]";
  const card=(id:string)=>'[data-model="lmstudio/'+id+'"]';
  const waitFor=(selector:string)=>wait(()=>exists(selector),"Expected "+selector);
  const objective="Which lane contains the orange traffic cone in the supplied image? Reply with one word: left, right, none, or unknown.";
  async function approveVisualQuestion(){
    await click("#wf-design");await waitFor("#wf-prompt");
    assert.equal(await text("document.querySelector('#wf-prompt').value"),objective,"The candidate keeps the operator's question and allowed answers");
    assert.equal(await js("document.querySelector('#wf-generate-criteria').disabled"),false);
    await ui.generateCriteria();await click("#wf-approve");
  }
  async function attach(files:string){
    await waitFor(input);
    await js(`(async()=>{const dt=new DataTransfer();for(const file of await (${files}))dt.items.add(file);
      const input=document.querySelector(${q(input)});input.files=dt.files;input.dispatchEvent(new Event("change",{bubbles:true}));return true;})()`);
    await wait(()=>exists("[data-visual-remove]"),"A successfully saved attachment can be removed");
  }
  async function rejectLargeReplacement(makeFiles:string,message:string){
    const previous=await text("document.querySelector('[data-visual-review]').dataset.visualReview");
    const requests=wire.received.length;
    assert.match(await text("document.getElementById(document.querySelector('[data-visual-files]').getAttribute('aria-describedby')).textContent"),/12 MiB each and 96 MiB total.*32 MiB and 60 seconds/);
    await js(`(()=>{
      const bitmap=window.createImageBitmap,url=URL.createObjectURL;
      const calls={image:0,video:0};
      window.createImageBitmap=(...args)=>{calls.image++;return bitmap.apply(window,args);};
      URL.createObjectURL=(...args)=>{calls.video++;return url.apply(URL,args);};
      window.restoreVisualDecodeProbe=()=>{
        window.createImageBitmap=bitmap;URL.createObjectURL=url;delete window.restoreVisualDecodeProbe;return calls;
      };return true;
    })()`);
    try {
      await js(`(async()=>{
        const mb=new Blob([new Uint8Array(1024*1024)]);
        const pad=(file,mib,extra=0)=>new File([file,...Array(mib-1).fill(mb),mb.slice(0,mb.size-file.size+extra)],file.name,{type:file.type});
        const files=new DataTransfer();
        for(const item of ${makeFiles})files.items.add(item);
        const input=document.querySelector('[data-visual-files]');input.files=files.files;
        input.dispatchEvent(new Event("change",{bubbles:true}));return true;
      })()`);
      await wait(async()=>(await text("document.querySelector('[data-visual-status]').textContent")).includes(message),"Oversized replacement explains the applicable file limit");
    } finally {
      assert.deepEqual(await js("window.restoreVisualDecodeProbe()"),{image:0,video:0},"Reject before starting any media decoding");
    }
    assert.equal(await text("document.querySelector('[data-visual-review]').dataset.visualReview"),previous);
    assert.equal(wire.received.length,requests,"Rejected replacement makes no candidate call");
  }
  async function preview(expectedDigest?:string){
    await waitFor(review);
    await js("document.querySelector("+q(review)+").open=true");
    await click("button[data-visual-frame]");
    await wait(()=>js("document.querySelector("+q(picture)+")?.naturalWidth>0"),"Saved frame renders from its stored bytes");
    if(expectedDigest)assert.deepEqual(requestDigests([await text("document.querySelector("+q(picture)+").src")]),[expectedDigest]);
  }
  async function runReport(id:string){
    await route("run/"+id);await waitFor("[data-response-case]");await ui.reload();await waitFor("[data-response-case]");
  }
  async function restoreSaved(){
    await waitFor("[data-open-run-draft]");await click("[data-open-run-draft]");await waitFor(input);await waitFor(review);
  }
  async function verifyRoster(){
    await wait(()=>js("document.querySelector("+q(card(textModel))+")?.disabled===true"),"Text-only model is disabled for visual evidence");
    await wait(()=>js("document.querySelector("+q(card(unloaded))+")?.disabled===true"),"Downloaded vision weights require a loaded native instance");
    for(const id of models)await click(card(id));
  }
  const grader=await text("window.dash.saveGrader("+q({intent:"create",name:"Observed scene requested",type:"contains",criteria:"observed scene",industry:"Manufacturing",category:"Scene review",threshold:1})+")");
  await route("compare");await fill("#wf-objective",objective);
  await attach('Promise.all(Array.from({length:24},(_,i)=>"#"+(0x080000+i).toString(16).padStart(6,"0")).map('+imageFile+'))');
  await click("[data-visual-edit]");await waitFor("[data-visual-sort]");
  await js(`(()=>{const cameras=["front-telephoto","rear-right","rear-left","front-right","front-wide","front-left"];
    document.querySelectorAll("[data-visual-label-row]").forEach((row,i)=>{row.querySelector("[data-camera]").value=cameras[Math.floor(i/4)];row.querySelector("[data-time]").value=String((3-i%4)*100);});return true;})()`);
  await click("[data-visual-sort]");await click(".visual-label-dialog button[type=submit]");
  await wait(async()=>!await exists(".visual-label-dialog"),"Canonical six-camera order committed");
  const rig=z.array(z.tuple([z.string(),z.number()])).parse(await js("window.dash.readVisualEvidence(document.querySelector('[data-visual-review]').dataset.visualReview).then(d=>d.frames.map(f=>[f.camera,f.timestampMs]))"));
  assert.deepEqual(rig,["front-left","front-wide","front-right","rear-left","rear-right","front-telephoto"].flatMap(camera=>[0,100,200,300].map(t=>[camera,t])));
  await click("[data-visual-remove]");
  await attach('Promise.all(["#034187","#e86a19"].map('+imageFile+'))');
  await preview();
  const [originalFirst]=requestDigests([await text("document.querySelector("+q(picture)+").src")]);
  await rejectLargeReplacement(`[pad(await (${imageFile})("red"),12,1)]`,"Resize this image to 12 MiB");
  await rejectLargeReplacement(`Array(8).fill(pad(await (${imageFile})("red"),12)).concat(await (${imageFile})("blue"))`,"96 MiB");
  await preview(originalFirst);
  const originalId=await text("document.querySelector('[data-visual-review]').dataset.visualReview");
  await click("[data-visual-edit]");
  const labelRow=(n:number)=>".visual-label-dialog [data-visual-label-row]:nth-of-type("+n+") ";
  await fill(labelRow(1)+"[data-order]","2");await fill(labelRow(1)+"[data-camera]","front-wide");await fill(labelRow(1)+"[data-time]","20");
  await fill(labelRow(2)+"[data-order]","1");await fill(labelRow(2)+"[data-camera]","rear-left");await fill(labelRow(2)+"[data-time]","0");
  await click(".visual-label-dialog button[type=submit]");
  await wait(async()=>!await exists(".visual-label-dialog"),"Reordered frames saved");
  const editedId=await text("document.querySelector('[data-visual-review]').dataset.visualReview");
  assert.notEqual(editedId,originalId,"Changing metadata produces a new evidence version");
  await click('#work a[href="#drafts"]');await click('dialog button[value=save]');
  await waitFor("[data-open-run-draft]");await ui.reload();await restoreSaved();
  assert.equal(await text("document.querySelector('[data-visual-review]').dataset.visualReview"),editedId);
  await click("[data-visual-edit]");await waitFor(labelRow(1)+"[data-camera]");
  assert.equal(await text("document.querySelector("+q(labelRow(1)+"[data-camera]")+").value"),"rear-left");
  assert.equal(await text("document.querySelector("+q(labelRow(2)+"[data-time]")+").value"),"20");
  await click(".visual-label-dialog [data-cancel]");
  await click("[data-visual-remove]");await wait(async()=>!await exists("[data-visual-remove]"),"Remove detaches only the current edit");
  await click('#work a[href="#drafts"]');await click('dialog button[value=leave]');await restoreSaved();
  await approveVisualQuestion();
  await waitFor("#setup");await waitFor(review);
  await click('.wf-steps [data-wf-step="0"]');await click('.wf-steps [data-wf-step="3"]');await waitFor(review);
  await verifyRoster();await wait(()=>js("document.querySelector("+q(alpa)+")?.disabled===true"),"An unmatched two-camera sequence cannot select Alpamayo");
  const mapped='[data-qc-measure="0"] [data-qc-field=choice]';
  await waitFor(mapped+' option[value="saved:'+grader+'"]');await fill(mapped,"saved:"+grader);
  assert.equal(wire.received.length,0,"Preparation and changing lanes cannot run a candidate");
  await click("[data-picker-submit=quick]");const baseline=await ui.completedRun(1);
  assert.equal(baseline.approvedPrompt?.prompt,objective);
  assert.deepEqual(wire.errors,[]);assert.equal(wire.received.length,2);
  const quick=wire.received.slice();
  assert.deepEqual(quick.map(r=>r.model).sort(),[...models].sort());
  assert.ok(quick.every(r=>r.task.includes(objective)));assert.deepEqual(quick[0].digests,quick[1].digests);
  assert.equal(new Set(quick[0].digests).size,2,"Two different stills were dispatched in order");
  assert.deepEqual(baseline.visualEvidence?.[0]?.frames.map(f=>f.sha256),quick[0].digests);
  assert.equal(quick[0].digests[1],originalFirst,"Both candidates received the committed frame order");
  assert.deepEqual(baseline.visualEvidence?.[0]?.frames.map(f=>[f.camera,f.timestampMs]),[["rear-left",0],["front-wide",20]]);
  await runReport(baseline.id);await preview(quick[0].digests[0]);
  ui.resize(390);await wait(()=>js("innerWidth===390"),"Narrow report viewport");
  assert.equal(await js("(()=>{const r=document.querySelector('[data-visual-review]').getBoundingClientRect();return r.left>=0 && r.right<=innerWidth+1})()"),true);
  ui.resize(1280);

  const cases=[
    {case_id:"gate-A",prompt:"Review camera A for the obstruction."},
    {case_id:"gate-B",prompt:"Review successive frames from camera B."},
    {case_id:"text-C",prompt:"Review the text-only shift note without camera evidence."},
  ];
  const path=join(ui.profile,"qa-scenes.jsonl");
  writeFileSync(path,cases.map(row=>JSON.stringify({...row,dataset_version:"1",split:"development",reference:heldOut})).join("\n")+"\n");
  const chooser=mock.method(dialog,"showOpenDialog",async()=>({canceled:false,filePaths:[path]}));
  let dataset:string;
  try{dataset=await text("window.dash.import('reference').then(d=>window.dash.commitImport(d.token,"+q({industry:"Manufacturing",family:"Receiving scenes",category:"Receiving",tags:[],source:"Synthetic",changeNote:"",parentId:null})+"))");}finally{chooser.mock.restore();}
  await route("new");await fill("#pack","reference");await fill("#ds",dataset);
  const chooseCase="select[data-visual-case]";
  await waitFor(chooseCase+' option[value="gate-A"]');
  await fill(chooseCase,"gate-A");await attach('Promise.all(["#243423"].map('+imageFile+'))');
  await rejectLargeReplacement(`[pad(new File([Uint8Array.from(atob(${q(videoFixture)}),s=>s.charCodeAt(0))],"clip.webm",{type:"video/webm"}),32,1)]`,"trim clips to 32 MiB");
  // At the exact source limits, the size check lets the selection proceed to media validation.
  assert.equal(await js(`(()=>{
    const mb=new Blob([new Uint8Array(1024*1024)]);
    const image=new File(Array(12).fill(mb),"view.png");
    const clip=new File(Array(32).fill(mb),"clip.webm");
    checkVisualSourceSizes(Array(8).fill(image));checkVisualSourceSizes([clip]);return true;
  })()`),true);
  await fill(chooseCase,"gate-B");await wait(async()=>!await exists("[data-visual-remove]"),"Adjacent case starts empty");
  await attach(`Promise.resolve([new File([Uint8Array.from(atob(${q(videoFixture)}),s=>s.charCodeAt(0))],"private-operator.webm",{type:"video/webm"})])`);
  await preview();await click("[data-visual-edit]");await waitFor(".visual-label-dialog");
  assert.equal(await js("Array.from(document.querySelectorAll('.visual-label-dialog [data-time],.visual-label-dialog [data-order]')).every(input=>input.readOnly)"),true,"Clip sample positions and capture times are fixed");
  await click(".visual-label-dialog [data-cancel]");await fill(chooseCase,"text-C");await wait(async()=>!await exists("[data-visual-remove]"),"Text-only control case has no clip");
  await verifyRoster();await click("[data-picker-submit=dataset]");const data=await ui.completedRun(2);
  assert.deepEqual(wire.errors,[]);
  const observations=wire.received.slice(2);assert.equal(observations.length,6);
  for(const [index,entry] of cases.entries()){
    const pair=observations.filter(r=>r.task.includes(entry.prompt));assert.deepEqual(pair.map(r=>r.model).sort(),[...models].sort());
    assert.deepEqual(pair[0].digests,pair[1].digests,"Identical case evidence at both lanes");
    const pinned=data.visualEvidence?.find(v=>v.caseId===entry.case_id);
    assert.deepEqual(pinned?.frames.map(f=>f.sha256) ?? [],pair[0].digests,"Manifest records exactly what the HTTP server saw");
    if(index===1)assert.deepEqual(pinned?.frames.map(f=>f.timestampMs),[0,500,1000,1500]);
    if(index===0){assert.equal(pair[0].digests.length,1);assert.ok(!quick[0].digests.includes(pair[0].digests[0]));}
    if(index===1){assert.equal(pair[0].digests.length,4);assert.ok(new Set(pair[0].digests).size>=2,"Chromium decoded visibly different times from the clip");}
    assert.ok(pair.every(r=>r.transport===(index===2?"sdk":"http")));
    if(index===2)assert.deepEqual(pair[0].digests,[],"Adjacent frames never leak into a text-only request");
  }
  await runReport(data.id);
  for(const [index,id] of data.caseIds.entries()){
    if(index)await click('button[data-case-step="1"]');
    await waitFor('[data-response-case="'+id+'"]');
    if(id!=="text-C")await preview(data.visualEvidence?.find(v=>v.caseId===id)?.frames[0]?.sha256);
    else assert.equal(await exists(review),false,"Saved text-only case cannot display another case's frames");
  }

  await click("#new-run-trigger");await click('[data-new-run="dataset"]');
  await fill("#pack","reference");await fill("#ds",dataset);await waitFor(card(textModel));
  assert.equal(await exists(review),false,"A new run starts with empty evidence bindings");
  assert.equal(await js("document.querySelector("+q(alpa)+")?.disabled"),true,"Scene Q&A is unavailable before attaching a scene");
  await click(card(textModel));await click("[data-picker-submit=dataset]");
  const textRun=await ui.completedRun(3);
  assert.equal(textRun.visualEvidence,undefined);
  const textReplies=wire.received.slice(8);assert.equal(textReplies.length,3);
  assert.ok(textReplies.every(row=>row.model===textModel && row.transport==="sdk" && !row.digests.length));
  await runReport(textRun.id);
  for(let index=0;index<textRun.caseIds.length;index++){
    if(index)await click('button[data-case-step="1"]');
    await waitFor('[data-response-case="'+textRun.caseIds[index]+'"]');
    assert.equal(await exists(review),false,"A reopened text run has no visual preview");
  }
  await click("#new-run-trigger");await click('[data-new-run="quick"]');
  await fill("#wf-objective",objective);await attach('Promise.all(["#e86a19"].map('+imageFile+'))');
  await approveVisualQuestion();
  await waitFor("#setup");await click(card(models[0]));await click(alpa);
  await fill(mapped,"saved:"+grader);await click("[data-picker-submit=quick]");
  const scene=await ui.completedRun(4),bridge=wire.received.slice(11);
  assert.deepEqual(wire.errors,[]);assert.deepEqual(bridge.map(r=>r.model).sort(),[alpamayoVqa.model,models[0]].sort());
  assert.deepEqual(bridge[0].digests,bridge[1].digests);assert.equal(bridge[0].digests.length,1);
  assert.equal(bridge[0].task,bridge[1].task);assert.ok(bridge.every(row=>row.transport==="http"));
  await runReport(scene.id);await preview(bridge[0].digests[0]);

}
