import assert from "node:assert/strict";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {mock} from "node:test";
import {app,dialog} from "electron";
import {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import localSample = require("../../packages/service/dist/lib/local-agent-sample.cjs");
import type {RunManifest} from "../../packages/service/dist/lib/run-types.cjs";
import {verifyDelayedGraderScope,verifyLegacyGrading} from "./agent-workbench-recovery-smoke.cjs";
import {agentJourneyCases} from "./agent-journey-cases.cjs";
import {verifyAgentCaseReview} from "./agent-case-review-smoke.cjs";
import gdpval=require("../../packages/service/dist/lib/gdpval-source.cjs");
import {industrialWindowTask} from "./gdpval-window-fixture.cjs";

export interface WindowChecks {
  chooseSaved():Promise<void>;
  route:(name:string)=>Promise<void>;
  fill:(selector:string,value:string)=>Promise<void>;
  click:(selector:string)=>Promise<void>;
  reveal:(selector:string)=>Promise<void>;
  wait:(check:()=>unknown,message:string)=>Promise<void>;
  js:(source:string)=>Promise<unknown>;
  text:(source:string)=>Promise<string>;
  exists:(selector:string)=>Promise<unknown>;
  generateCriteria:()=>Promise<void>;
  completedRun:(count:number)=>Promise<RunManifest>;
  allowOrigin:(...urls:string[])=>void;
  reload:()=>Promise<void>;
  holdQuickGraders:()=>{pending:()=>boolean;release:()=>void};
  profile:string;
}

export async function agentGateway(provider:"pi"|"hermes",key="session-only-fixture",fixedDecision?:"HOLD"|"CLOSE",journeys=false) {
  const versions=[{label:"v2",digest:"2".repeat(64),model:"current-receiver"},{label:"v1",digest:"1".repeat(64),model:"archive-receiver"}];
  let published=2, waitingRun:string|undefined;
  const requests:{profile:string;session_id:string;input:string;id:string}[]=[];
  const visits:string[]=[];
  const withoutEvents=new Set<string>();
  const errors:string[]=[];
  const sessions=new Set<string>();
  let pendingReview=true,finishReview:()=>void=()=>{};
  const humanReview=new Promise<void>(resolve=>{finishReview=resolve;});
  function reviewedInGateway(){pendingReview=false;finishReview();}
  const server=createServer(async(req,res)=>{
    try {
      const match=/^\/(?:p\/([0-9a-f]{64})\/)?v1\/(.+)$/.exec(req.url ?? "");
      assert.ok(match,"Unknown fixture profile URL");
      const [,digest,route]=match;
      const version=versions.find(v=>v.digest===digest);
      const name=version?.model.split("-")[0] ?? "root";
      assert.equal(req.headers.authorization,"Bearer "+key);
      visits.push(name+" "+route);
      res.setHeader("content-type","application/json");
      if(route==="capabilities"){
        const native={object:provider+".api_server.capabilities",platform:provider+"-agent",features:{run_submission:true,run_status:true,run_stop:true,
          run_events_sse:!withoutEvents.has(name),tool_progress_events:!withoutEvents.has(name)}};
        return void res.end(JSON.stringify({...native,...(digest?{dash_agent_version:{schema:1,flowId:"receiving",digest},...(provider==="pi" && {dash_tool_evidence:{schema:1,kinds:["commissioning-packet"]}})}:
          {dash_agent_versions:{schema:1,flowId:"receiving",name:"Receiving packet reviewer",description:"Review the signed packet register.",
          versions:versions.slice(0,published)}})}));
      }
      if(route==="models")return void res.end(JSON.stringify({data:[{id:name+"-receiver",parent:null,owned_by:provider}]}));
      if(req.method==="POST" && route==="runs"){
        let body="";for await(const chunk of req)body+=chunk;
        const task=z.strictObject({session_id:z.string().min(1),input:z.string().min(1)}).parse(JSON.parse(body));
        assert.ok(!sessions.has(task.session_id),"Each case and lane opens its own session");
        sessions.add(task.session_id);
        const id="run-"+(requests.length+1);
        requests.push({...task,id,profile:name});
        res.setHeader("X-Dash-Agent-Version",digest);res.writeHead(202);return void res.end(JSON.stringify({run_id:id,status:"started",provider,session_id:task.session_id}));
      }
      if(req.method==="POST" && route==="runs/"+waitingRun+"/stop"){
        // An unresponsive stop endpoint must not block quitting or imply that the worker exited.
        return;
      }
      const [,id,events]=/^runs\/(run-\d+)(\/(?:events|tool-evidence))?$/.exec(route) ?? [];
      const known=requests.find(row=>row.id===id);assert.ok(known);assert.equal(known.profile,name);
      const identity={run_id:id,provider,session_id:known.session_id};
      const frame=(seq:number,event:string,fields:Record<string,unknown>={})=>
        "id: "+seq+"\ndata: "+JSON.stringify({seq,...identity,event,...fields})+"\n\n";
      if(journeys){
        const item=agentJourneyCases.find(c=>c.prompt===known.input);
        assert.ok(item,"The agent must receive exactly one public task, with no private grading fields.");
        const call={tool:item.tool,callId:"public-lookup"};
        if(events==="/tool-evidence"){
          assert.ok(digest);res.setHeader("X-Dash-Agent-Version",digest);
          return void res.end(JSON.stringify({schema:1,digest,runId:id,sessionId:known.session_id,
            actions:item.evidence?[{...call,evidence:item.evidence}]:[]}));
        }
        const runtime={provider:"qa-owner",model:"case-reviewer-fixture"};
        const done={output:item.output,runtime,usage:{input_tokens:48,output_tokens:9}};
        if(!events)return void res.end(JSON.stringify({...identity,status:"completed",...done}));
        const duration=item.id==="release-signed"?4.6:.25;
        res.writeHead(200,{"content-type":"text/event-stream"});
        res.end([
          frame(0,"run.started"),
          frame(1,"model.started",{turn:1,timestamp:100,runtime}),
          frame(2,"model.completed",{turn:1,timestamp:100+duration,duration,runtime,stop_reason:"toolUse",requested_tools:[call],usage:{input_tokens:20,output_tokens:4}}),
          frame(3,"tool.started",{turn:1,timestamp:105,tool:item.tool,tool_call_id:call.callId,...(item.packetId && {request:{packet_id:item.packetId}})}),
          frame(4,"tool.completed",{turn:1,timestamp:105.05,duration:.05,tool:item.tool,tool_call_id:call.callId,error:item.toolError}),
          frame(5,"model.started",{turn:2,timestamp:106,runtime}),
          frame(6,"model.completed",{turn:2,timestamp:106.3,duration:.3,runtime,stop_reason:"stop",received_tool_results:[{...call,error:item.toolError}],usage:{input_tokens:28,output_tokens:5}}),
          frame(7,"run.completed",done)
        ].join(""));
        return;
      }
      if(events==="/tool-evidence"){
        assert.ok(digest);res.setHeader("X-Dash-Agent-Version",digest);
        const packetId=known.input.match(/RC-\d+/)?.[0];
        return void res.end(JSON.stringify({schema:1,digest,runId:id,sessionId:known.session_id,actions:packetId?[{callId:"call-1",tool:"lookup_packet",
          evidence:{kind:"commissioning-packet",status:"found",packetId,requiredSignedRevision:"C",signedRevisions:["B"]}}]:[]}));
      }
      const disposition=fixedDecision ?? (name==="current"?"HOLD":"CLOSE");
      const rationale="The register and packet list different checklist revisions.";
      const piAnswer={output:JSON.stringify({disposition,rationale}),public_rationale:{source:"final-answer",field:"rationale"}};
      const completed={...(provider==="pi"?piAnswer:{output:disposition}),runtime:{provider:"local-fixture",model:"receiving-test"},usage:{input_tokens:17,output_tokens:3}};
      if(events) {
        res.writeHead(200,{"content-type":"text/event-stream"});
        res.write(frame(0,"run.started"));
        if(id===waitingRun){res.write(frame(1,"clarify.request"));return;}
        const first=id==="run-1" && pendingReview;
        if(first){
          res.write(frame(1,"approval.request"));
          await humanReview;
        }
        let seq=first?2:1;
        const turn=provider==="pi"?{turn:1}:{};
        if(provider==="pi"){
          res.write(frame(seq++,"model.started",{turn:1,timestamp:100,runtime:{provider:"local",model:"fixture-alpha"}}));
          res.write(frame(seq++,"model.completed",{turn:1,timestamp:100.12,duration:.12,runtime:{provider:"local",model:"fixture-alpha"},
            usage:{input_tokens:13,output_tokens:3,cache_read_tokens:2,cache_write_tokens:0},thinking:{observed:true,tokens:0},stop_reason:"toolUse",private_thought:"PRIVATE_THOUGHT",
            public_note:{source:"assistant-commentary",text:"I’ll check the register for the parts &amp; tooling entry."}}));
        }
        res.write(frame(seq++,"tool.started",{...turn,...(provider==="pi" && {timestamp:100.3}),tool:"lookup_packet",tool_call_id:"call-1",preview:"PRIVATE_TOOL_ARGUMENTS"}));
        res.write(frame(seq++,"tool.completed",{...turn,...(provider==="pi" && {timestamp:100.5}),tool:"lookup_packet",tool_call_id:"call-1",duration:.012,error:name==="archive",preview:"PRIVATE_TOOL_RESULT"}));
        if(provider==="pi"){
          res.write(frame(seq++,"retry.started",{attempt:1,timestamp:101}));
          res.write(frame(seq++,"retry.completed",{attempt:1,timestamp:102,success:true}));
          res.write(frame(seq++,"model.started",{turn:2,timestamp:103,runtime:{provider:"local",model:"fixture-beta"}}));
          res.write(frame(seq++,"model.completed",{turn:2,timestamp:103.5,duration:.5,stop_reason:"stop",thinking:{tokens:7},runtime:{provider:"local",model:"fixture-beta"}}));
        }
        return void res.end(frame(seq,"run.completed",completed));
      }
      if(id===waitingRun)return void res.end(JSON.stringify({...identity,status:"waiting_for_input"}));
      if(id==="run-1" && pendingReview)return void res.end(JSON.stringify({...identity,status:"waiting_for_approval"}));
      return void res.end(JSON.stringify({...identity,status:"completed",...completed}));
    }catch(error){
      errors.push(error instanceof Error?error.message:"Fixture request failed");
      res.statusCode=500;res.end();
    }
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const address=server.address();assert.ok(address && typeof address!=="string");
  return {requests,visits,errors,withoutEvents,reviewedInGateway,waitForInputOnNext(){return waitingRun="run-"+(requests.length+1);},publish(count:0|1|2){published=count;},origin:"http://127.0.0.1:"+address.port,async close(){
    reviewedInGateway();server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));
  }};
}

export async function attachGrader(ui:WindowChecks,id:string) {
  const choice='[data-inline-grader="'+id+'"]',page=await ui.text("location.hash");
  await ui.reveal(choice);
  assert.ok(await ui.exists("#qc-grading .gc-auto + [data-run-grader-design] + [data-inline-choices]"),"Agent grading uses the shared automatic checks, designer and recommendations");
  await ui.click(choice);
  await ui.wait(()=>ui.exists('[data-selected-graders] [data-run-remove="'+id+'"]'),"Pinned grader attaches inline");
  assert.equal(await ui.text("location.hash"),page);
  assert.ok(await ui.exists(choice+'[aria-pressed="true"]'));
}

async function verifyPiGdpvalDataset(ui:WindowChecks,gateway:Awaited<ReturnType<typeof agentGateway>>,archive:string,current:string) {
  const {route,click,wait,js,text}=ui,q=JSON.stringify;
  const pin=gdpval.gdpvalTaskPins.find(task=>task.collectionId==="manufacturing");assert.ok(pin);
  const sample=industrialWindowTask(pin);
  const source=mock.method(gdpval,"loadGdpvalTask",async(taskId:string)=>{assert.equal(taskId,pin.taskId);return sample;});
  try {
    await route("eval-agent");gateway.publish(2);gateway.withoutEvents.delete("archive");
    await click("[data-agent-refresh]");
    const checkbox=(id:string)=>'input[data-agent-version="'+id+'"]';
    await wait(()=>js("document.querySelector("+q(checkbox(archive))+")?.disabled===false"),"Both immutable Pi releases are available");
    for(const id of [archive,current]){
      const control=checkbox(id);
      if(await js("document.querySelector("+q(control)+").checked"))await click(control);
    }
    await click(checkbox(archive));await click(checkbox(current));
    const before=gateway.requests.length;
    const completed=z.number().parse(await js("window.dash.list().then(s=>s.runs.filter(r=>r.status==='completed').length)"));
    await click('[data-agent-launch="dataset"]');
    const picker='[data-gdpval-mode="dataset"]';
    await click(picker+' [data-gdpval-sample="'+pin.taskId+'"]');
    await wait(()=>js("document.querySelector("+q(picker+' [data-gdpval-load]')+")?.disabled===false"),"The published task and scored criteria are ready for approval");
    assert.deepEqual(await js("Array.from(document.querySelectorAll('[data-gdpval-scored] li'),e=>e.firstElementChild.textContent)"),
      sample.rubric.map(item=>item.criterion));
    await click(picker+" [data-gdpval-load]");
    await wait(()=>js("document.querySelector('.run-stages [aria-current=step]')?.dataset.stageTarget==='graders'"),"Approving GDPval goes directly to Choose graders for the two releases already selected");
    assert.deepEqual(await js("modelSelections.dataset.lanes"),[archive,current]);
    const design='[data-stage-surface="graders"] details[data-gd-scope]';
    const summary=design+">summary";
    assert.ok(await js("document.querySelector("+q(summary)+")?.checkVisibility()"),"The grader designer is reachable without revisiting candidates");
    assert.equal(await text("document.querySelector("+q(summary)+").textContent"),"Design your grader");
    await click(summary);assert.ok(await js("document.querySelector("+q(design)+").open"));
    const judge=await text("document.querySelector('#dataset-run-form [name=caseJudgeId]').value");
    assert.ok(judge);assert.equal(gateway.requests.length,before);
    await click('.stage-next[data-stage-target="execute"]');
    await click('[data-picker-submit="dataset"]');
    const run=await ui.completedRun(completed+1);
    assert.equal(run.candidateScope,"agents");assert.deepEqual(run.caseIds,[pin.taskId]);assert.deepEqual(run.candidates.map(c=>c.id),[archive,current]);
    const criterion=run.graders.find(g=>g.id.startsWith("gdpval-content-v1/"));assert.ok(criterion);assert.equal(criterion.judge?.id,judge);
    assert.equal(criterion.name,"GDPval · written-content points");
    const dataset=z.object({rows:z.array(z.object({case_id:z.string(),source_locator:z.object({taskId:z.string(),revision:z.string(),sha256:z.string(),sourceUrl:z.string()}),
      reference:z.object({items:z.array(z.object({id:z.string(),criterion:z.string(),points:z.number()}))})}))})
      .parse(await js("window.dash.dataset("+q(run.datasetId)+")"));
    assert.equal(dataset.rows.length,1);
    const saved=dataset.rows[0];assert.equal(saved.case_id,pin.taskId);
    assert.deepEqual(saved.source_locator,{taskId:pin.taskId,revision:gdpval.gdpvalRevision,sha256:pin.sha256,sourceUrl:gdpval.gdpvalSourceUrl});
    assert.deepEqual(saved.reference.items,sample.rubric.map(({id,criterion,weight})=>({id,criterion,points:weight})));
    const detail=z.object({results:z.array(z.object({candidateId:z.string(),agent:z.object({servedRevision:z.string()})})),
      assessments:z.array(z.object({candidate:z.string(),graderId:z.string(),value:z.number().nullable()}))}).parse(await js("window.dash.detail("+q(run.id)+")"));
    for(const [id,digest] of [[archive,"1".repeat(64)],[current,"2".repeat(64)]]){
      assert.equal(detail.results.find(r=>r.candidateId===id)?.agent.servedRevision,digest);
      assert.ok(detail.assessments.some(r=>r.candidate===id && r.graderId===criterion.id && r.value!==null));
    }
    const submitted=gateway.requests.slice(before);
    assert.deepEqual(submitted.map(r=>r.profile).sort(),["archive","current"]);
    assert.equal(submitted[0].input,submitted[1].input);assert.ok(submitted[0].input.startsWith(sample.prompt));
    assert.ok(sample.rubric.every(r=>!submitted[0].input.includes(r.criterion)));
  } finally {source.mock.restore();}
}

export async function verifyAgentWorkflow(ui:WindowChecks,provider:"pi"|"hermes") {
  const providerName=provider==="pi"?"Pi":"Hermes";
  const {route,click,fill,js,text,wait,exists}=ui;
  const gateway=await agentGateway(provider);ui.allowOrigin(gateway.origin);
  const q=JSON.stringify,form="#agent-endpoint-form",singleTask="Check whether receiving packet RC-17 can close.";
  async function connect(){
    await ui.reveal(form);
    assert.equal(await text("document.querySelector('#agent-endpoint-form [name=provider]').value"),"pi");
    assert.equal(await text("document.querySelector('#agent-endpoint-form [name=baseUrl]').value"),"http://127.0.0.1:18654/v1");
    await fill(form+' [name=key]',"prior-provider-fixture-key");await fill(form+' [name=provider]',"hermes");
    assert.equal(await text("document.querySelector('#agent-endpoint-form [name=key]').value"),"","Changing providers clears the prior bearer key");
    if(provider==="pi")await fill(form+' [name=provider]',"pi");
    await fill(form+' [name=key]',"different-endpoint-fixture-key");
    await fill(form+' [name=baseUrl]',gateway.origin+"/v1");
    assert.equal(await text("document.querySelector('#agent-endpoint-form [name=key]').value"),"","Changing destinations clears credentials even on the same provider");
    await fill(form+' [name=key]',"session-only-fixture");await click(form+" button[type=submit]");
    await wait(()=>exists("[data-agent-version]"),"One connection discovers both deployed versions");
    assert.ok(gateway.visits.includes("current models") && gateway.visits.includes("archive models"));
  }
  const card=(id:string)=>'[data-model="'+id+'"]';
  const catalogue=(id:string)=>'[data-agent-version="'+id+'"]';
  const choose=async(id:string)=>click(card(id));
  const chooseGrader=(id:string)=>attachGrader(ui,id);
  async function reconnectFromRoster(mode:"quick"|"dataset",id:string){
    const picker="#"+mode+"-models",stage='.run-stages [data-stage-target="candidates"]';
    await click(stage);
    const lanes=await js("modelSelections."+mode+".lanes.slice()"),requests=gateway.requests.length;
    // Present the same session-expired inventory the service returns after restarting.
    await js("state.agentEndpoints.forEach(a=>{if(a.flow?.endpoint==="+q(gateway.origin+"/v1")+")a.needsKey=true;});updateGrid(document.querySelector("+q(picker)+"));true");
    const action=picker+" [data-agent-reconnect]";
    await wait(()=>exists(action),"Unavailable family has a reconnect action at the selection step");
    assert.match(await text("document.querySelector("+q(picker+" .agent-family")+").innerText"),/Session key required/);
    await click(action);
    assert.ok(await js("document.activeElement.matches('#agent-endpoint-form [name=key]')"));
    assert.equal(await text("document.querySelector('#agent-endpoint-form [name=baseUrl]').value"),gateway.origin+"/v1");
    await fill(form+" [name=key]","session-only-fixture");await click(form+" button[type=submit]");
    await wait(()=>js("document.activeElement?.matches('[data-model]:enabled')"),"Discovery returns focus to a selectable agent version");
    assert.ok(await exists(card(id)));
    assert.deepEqual(await js("modelSelections."+mode+".lanes"),lanes);
    assert.equal(gateway.requests.length,requests,"Reconnect must only discover versions");
  }
  try{
    await route("eval-agent");
    await wait(()=>js("document.querySelector('#screen h1')?.textContent==='Agent EvalBench'"),"Agent EvalBench offers the live catalogue");
    assert.equal(await js("inferredScope(['pi','hermes'])"),"models","A model name alone does not identify a hosted agent lane");
    const older=await js("(()=>{const providers=state.agentProviders;try{delete state.agentProviders;const temp=document.createElement('div');temp.innerHTML=agentConnections(false);return {default:temp.querySelector('select').value,blocked:temp.querySelector('option[value=pi]').disabled,hint:temp.textContent.includes('reopen')};}finally{state.agentProviders=providers;}})()");
    assert.deepEqual(older,{default:"hermes",blocked:true,hint:true},"Last-shipped runner keeps Hermes operational without offering an unsupported Pi call");
    const admitted=await js("(()=>{const providers=state.agentProviders;try{state.agentProviders=['hermes'];const view=document.createElement('template');view.innerHTML=agentConnections(false);return Array.from(view.content.querySelectorAll('select option'),el=>el.value);}finally{state.agentProviders=providers;}})()");
    assert.deepEqual(admitted,["hermes"],"The connection form offers only providers registered with this runner");
    assert.equal(await js("(()=>{const present=state.localPiSampleConnection;try{delete state.localPiSampleConnection;const v=document.createElement('div');v.innerHTML=agentConnections(false);return !!v.querySelector('[data-connect-local-pi]');}finally{state.localPiSampleConnection=present;}})()"),false,
      "A previous runner keeps manual discovery without offering a dead local-connect action");
    await connect();
    const flowId=(label:string)=>text("state.agentEndpoints.find(a=>a.flow?.label==="+q(label)+").id");
    const current=await flowId("v2"),archive=await flowId("v1");
    assert.equal(await text("document.querySelector('#agent-available-heading').textContent"),"Agents available");
    assert.equal(await text("document.querySelector('.agent-family h3').textContent"),"Receiving packet reviewer");
    assert.equal(await text("document.querySelector('.agent-provider-tag').textContent"),providerName);
    assert.match(await text("document.querySelector('.agent-purpose').textContent"),/Review the signed packet register/);
    const hosting=await text("document.querySelector('.agent-hosting dd').textContent");
    assert.ok(hosting.includes("Local endpoint") && hosting.includes(gateway.origin),hosting);
    assert.match(await text("document.querySelector('[data-agent-available-count]').textContent"),/1 agent.*2 versions/);
    assert.equal(await js("document.querySelectorAll('.agent-version-current').length"),1);
    await click(catalogue(current));await click('[data-agent-launch="quick"]');
    assert.equal(gateway.requests.length,0);
    await fill("#wf-objective","Write an incoming inspection handoff for the receiving lead.");
    const imageUpload="[data-visual-files],[data-visual-editor],[data-visual-setup]";
    assert.equal(await exists(imageUpload),false,"A single-case agent task offers no empty image upload");
    await click("#wf-design");await fill("#wf-prompt",singleTask);await ui.generateCriteria();await click("#wf-approve");
    await wait(()=>exists("#setup"),"Approved Quick opens the shared roster");
    assert.deepEqual(await js("modelSelections.quick.lanes"),[current,null],"Approving the task retains the single release selected on the landing page");
    const stages='.run-stages [data-stage-target="';
    assert.match(await text("document.querySelector("+q(stages+'input"]')+").textContent"),/Define outcome/);
    assert.match(await text("document.querySelector("+q(stages+'candidates"]')+").textContent"),/Choose agents/);
    for(const stage of ["graders","execute","input","candidates"]){
      await click(stages+stage+'"]');
      await wait(()=>js("document.querySelector('.run-stages [aria-current=step]')?.dataset.stageTarget==="+q(stage)),"Visit "+stage+" on Agent EvalBench");
    }
    assert.equal(gateway.requests.length,0,"Inspecting an approved setup cannot dispatch an agent");
    assert.equal(await exists(imageUpload),false,"Single-case agent setup only offers evidence its endpoints can receive");
    assert.deepEqual(await js("modelSelections.quick.lanes"),[current,null]);
    await reconnectFromRoster("quick",current);
    await click('a[href^="#agents/agent-quick/"].link');
    await wait(()=>exists('[data-agent-attach="quick"]'),"Contextual agent catalogue opens for this approved Quick case");
    await ui.reload();
    await wait(()=>js("document.querySelector("+q(catalogue(current))+")?.checked===true"),"Reload retains the pinned Quick lane inside the catalogue");
    await click('[data-agent-attach="quick"]');
    const save=async(name:string,type:string,criteria:string)=>text("window.dash.saveGrader("+q({
      intent:"create",name,type,criteria,industry:"Manufacturing",category:"Receiving",threshold:1})+")");
    const answer=await save("Verified packet hold","contains","HOLD");
    const action=await save("Read the current packet","trajectory","lookup_packet");
    // Refresh the saved version inventory after creating these fixtures with the normal library operation.
    await ui.reload();await wait(()=>exists(card(current)),"Registered profiles survive reload");
    assert.equal(await js("document.querySelector("+q(card(current))+").getAttribute('aria-pressed')"),"true");
    const mapped='[data-qc-measure="0"] [data-qc-field=choice]';
    const option=mapped+' option[value="saved:'+action+'"]';
    await wait(()=>exists(option),"The traced profile can select an ordered-action grader");
    assert.equal(await js("document.querySelector("+q(option)+").disabled"),false);
    await fill(mapped,"saved:"+action);
    assert.equal(await exists(card("lmstudio/qa-ledger-2b")),false,"Agent EvalBench offers only agent releases");
    assert.equal(await exists("[data-roster-kind]"),false);
    assert.equal(gateway.requests.length,0);
    const rows=z.array(z.string()).parse(await js("Array.from(document.querySelectorAll('[data-qc-measure]'),e=>e.dataset.qcMeasure)"));
    assert.ok(rows.length);for(const index of rows)await fill('[data-qc-measure="'+index+'"] [data-qc-field=choice]',"saved:"+answer);
    assert.equal(await js("document.querySelector('[data-picker-submit=quick]').disabled"),false);
    assert.equal(gateway.requests.length,0);
    await click("[data-picker-submit=quick]");
    await wait(()=>js("document.querySelector('[data-agent-wait]')?.textContent.includes('run-1') && document.querySelector('.run-activity [role=status]')?.textContent.includes("+q("Review the approval request in "+providerName)+")"),"Live Quick identifies the connected host that owns the approval");
    assert.equal(await js("Array.from(document.querySelectorAll('.run-activity button')).some(button=>/approv/i.test(button.textContent))"),false);
    gateway.reviewedInGateway();
    const baseline=await ui.completedRun(1);
    assert.deepEqual(baseline.candidates.map(c=>c.id),[current]);assert.equal(gateway.requests[0]?.input,singleTask);
    if(provider==="pi"){
      await route("run/"+baseline.id+"/0");
      await wait(()=>js("document.querySelector('[data-agent-turn=\"1\"] .agent-tool-evidence')?.textContent.includes('RC-17')"),"The captured lookup evidence is associated with its issuing Pi turn");
    }
    await route("run/"+baseline.id);await click('[data-repeat-run="'+baseline.id+'"]');
    await wait(()=>exists("[data-repeat-customize]"),"A single-agent baseline reopens with its pinned grading");
    assert.deepEqual(await js("modelSelections.quick.lanes"),[current,null]);
    await choose(archive);await click('[data-save-run-draft="quick"]');
    await wait(()=>js("document.querySelector('[data-saved-time]')?.textContent.includes('Saved draft')"),"Paired next iteration can be saved");
    const draftId=await text("mountedDrafts.get('quick').info.id");
    await route("drafts");await click('[data-open-run-draft="'+draftId+'"]');
    await wait(()=>exists("[data-repeat-customize]"),"Reopen a saved agent iteration at its setup");
    assert.deepEqual(await js("modelSelections.quick.lanes"),[current,archive]);
    assert.deepEqual(await js("workflows.quick.repeat.pins.graders.map(g=>g.id)"),baseline.graders.map(g=>g.id));
    assert.equal(gateway.requests.length,1,"Saving and reopening never reruns an agent");
    await route("prompts");await click('[data-wf-use="'+baseline.approvedPromptId+'"]:not([data-for-agents])');
    await wait(()=>exists(card("lmstudio/qa-ledger-2b")),"A model prompt opens Quick compare");
    assert.equal(await text("location.hash"),"#compare");
    assert.equal(await exists(card(current)),false,"Model-only Quick never offers a connected agent");
    assert.equal(await exists("[data-roster-kind],#agent-endpoint-form"),false);
    await click(card("lmstudio/qa-ledger-2b"));await click('[data-save-run-draft="quick"]');
    await wait(()=>js("document.querySelector('[data-saved-time]')?.textContent.includes('Saved draft')"),"Save the independent model draft");
    const modelDraft=await text("mountedDrafts.get('quick').info.id");assert.notEqual(modelDraft,draftId);
    assert.deepEqual(await js("window.dash.openWorkbenchDraft("+q(draftId)+").then(r=>[r.body.candidateScope,r.body.lanes])"),["agents",[current,archive]]);
    assert.deepEqual(await js("window.dash.openWorkbenchDraft("+q(modelDraft)+").then(r=>[r.body.candidateScope,r.body.lanes])"),["models",["lmstudio/qa-ledger-2b",null]]);
    const legacyId=randomUUID(),legacy=new DatabaseSync(join(ui.profile,"dash.sqlite"));
    try{
      // Reopen the exact persisted shape from before typed workbench scopes existed.
      legacy.prepare("INSERT INTO workbench_drafts(id,revision,mode,title,snapshot,stage,updated,body,prepared) "+
        "SELECT ?,1,mode,'Earlier comparison',snapshot,stage,updated,json_set(json_remove(body,'$.candidateScope'),'$.lanes',json(?)),prepared FROM workbench_drafts WHERE id=?")
        .run(legacyId,JSON.stringify(["lmstudio/qa-ledger-2b",current]),modelDraft);
    }finally{legacy.close();}
    await route("drafts");await click('[data-open-run-draft="'+legacyId+'"]');
    await wait(()=>exists("#quick-models"),"A historical mixed comparison reopens at its setup");
    assert.equal(await text("location.hash"),"#eval-agent/legacy-single");
    assert.deepEqual(await js("modelSelections.quick.lanes"),["lmstudio/qa-ledger-2b",current]);
    assert.ok((await text("document.querySelector('#screen h1').textContent")).includes("Legacy mixed comparison"));
    assert.equal(gateway.requests.length,1);
    const designScope="prompt:"+baseline.approvedPromptId;
    const designer='[data-gd-scope="'+designScope+'"]';
    // Two plans on the same approved prompt, using the designer’s result shape without judge inference.
    const seedPlan=async(label:string)=>{
      await js("(()=>{const scope="+q(designScope)+",d=gradeDesignerDraft(scope);d.hasPlan=true;d.summary="+q(label)+
        ";cardSuggestions.set(graderRunKey(scope),new Map([['review',{priority:2,reason:"+q(label)+"}]]));repaintGradeDesigner(scope,false);})()");
      await ui.reveal(designer+" [data-gd-action=discard]");
    };
    await route("prompts");await click('[data-for-agents][data-wf-use="'+baseline.approvedPromptId+'"]');await wait(()=>exists(designer),"Agent grader designer");
    await seedPlan("Agent release scoring priority");
    await route("prompts");await click('[data-wf-use="'+baseline.approvedPromptId+'"]:not([data-for-agents])');await wait(()=>exists(designer),"Model grader designer on the same prompt");
    assert.equal(await js("gradeDesignerDraft("+q(designScope)+").hasPlan"),false);
    await seedPlan("Model scoring priority");await click(designer+" [data-gd-action=discard]");
    await route("eval-agent/single");await wait(()=>exists(designer),"Return to the agent designer");
    assert.equal(await js("gradeDesignerDraft("+q(designScope)+").summary"),"Agent release scoring priority");
    assert.equal(await js("cardSuggestions.get(graderRunKey("+q(designScope)+")).get('review').reason"),"Agent release scoring priority");
    await click(designer+" [data-gd-action=discard]");
    assert.ok(baseline.approvedPromptId);
    await verifyDelayedGraderScope(ui,baseline.approvedPromptId,answer,action);
    const imported=join(ui.profile,"agent-packet.jsonl"),heldOut="SME_APPROVED_RECEIVING_KEY";
    writeFileSync(imported,JSON.stringify({case_id:"RC-18",dataset_version:"1",split:"development",prompt:"Review receiving packet RC-18.",reference:heldOut})+"\n");
    const pick=mock.method(dialog,"showOpenDialog",async()=>({canceled:false,filePaths:[imported]}));
    let datasetId:string;
    try{
      datasetId=await text("window.dash.import('reference').then(d=>window.dash.commitImport(d.token,"+
        q({industry:"Manufacturing",family:"Agent test packets",category:"Receiving",tags:[],source:"Synthetic",changeNote:"",parentId:null})+"))");
    }finally{pick.mock.restore();}
    await route("agents");await click(catalogue(archive));await click(catalogue(current));await click('[data-agent-launch="dataset"]');await ui.chooseSaved();await fill("#pack","reference");await fill("#ds",datasetId);
    await fill("[name=datasetScorer]","selected-graders");
    assert.equal(await exists(imageUpload),false,"Dataset agent setup offers no empty image upload");
    assert.deepEqual(await js("modelSelections.dataset.lanes"),[archive,current]);
    await click('a[href^="#agents/agent-dataset/"].link');
    await ui.reload();await click('[data-agent-attach="dataset"]');
    await wait(()=>exists("#dataset-models"),"Reloaded catalogue returns to the same Dataset setup");
    await reconnectFromRoster("dataset",archive);
    assert.deepEqual(await js("modelSelections.dataset.lanes"),[archive,current],"Keep lane order even when catalogue order differs");
    await chooseGrader(action);await chooseGrader(answer);
    assert.equal(await exists(card("lmstudio/qa-ledger-2b")),false,"Agent dataset setup excludes ordinary models");
    assert.equal(gateway.requests.length,1);
    await click("[data-picker-submit=dataset]");const run=await ui.completedRun(2);
    assert.deepEqual(run.candidates.map(c=>c.id),[archive,current]);
    assert.equal(await js("window.dash.detail("+q(run.id)+").then(r=>r.manifest.candidateScope)"),"agents");
    await route("history/agents");await wait(()=>exists(".history-choice"),"Agent evaluation history lists saved releases");
    assert.ok((await text("document.querySelector('#screen h1').textContent")).includes("Agent EvalBench"));
    assert.equal(gateway.requests.length,3);assert.equal(gateway.requests[1].input,gateway.requests[2].input);
    assert.ok(gateway.requests[2].input.includes("RC-18"));assert.ok(gateway.requests.every(row=>!row.input.includes(heldOut)));
    const result=z.object({results:z.array(z.object({candidateId:z.string(),agent:z.object({remoteRunId:z.string(),traceCoverage:z.string()})})),
      report:z.object({candidates:z.array(z.object({id:z.string(),label:z.string()}))}),
      assessments:z.array(z.object({candidate:z.string(),graderId:z.string(),value:z.number().nullable()}))}).parse(await js("window.dash.detail("+q(run.id)+")"));
    for(const grade of [action,answer]){
      assert.equal(result.assessments.find(row=>row.candidate===current && row.graderId===grade)?.value,1);
      assert.equal(result.assessments.find(row=>row.candidate===archive && row.graderId===grade)?.value,0);
    }
    await route("history");await click('a.history-choice[href^="#history/'+run.id+'"]');
    await click('.inspected-run a[href="#run/'+run.id+'"]');
    const summary="Array.from(document.querySelectorAll('details>summary')).find(s=>s.textContent==='Inference reliability and paired results')";
    await wait(()=>js("!!("+summary+")"),"The saved report offers inference reliability and paired results");
    await js(summary+".click()");
    const disclosure=summary+".parentElement";
    await wait(()=>js(disclosure+".open"),"Open the reliability tables");
    const [counts,pairs]=z.tuple([z.array(z.array(z.string())),z.array(z.array(z.string()))]).parse(await js(
      "Array.from("+disclosure+".querySelectorAll('table'),table=>Array.from(table.rows,row=>Array.from(row.cells,cell=>cell.textContent.trim())))"));
    assert.deepEqual(counts[0],["Candidate","Measurement","Count / eligible observations"]);
    assert.deepEqual(result.report.candidates.map(c=>c.id),[archive,current]);
    const [before,after]=result.report.candidates.map(c=>c.label);
    for(const [label,closures] of [[before,"0 / 1"],[after,"1 / 1"]]){
      const measurement=(name:string)=>counts.find(row=>row[0]===label && row[1]===name)?.[2];
      assert.equal(measurement("Final answers / assigned cases"),"1 / 1");
      assert.equal(measurement("Complete tool traces / admitted agent cases"),"1 / 1");
      assert.equal(measurement("Successful tool calls / observed terminal tool events"),closures);
    }
    assert.ok((await text(disclosure+".innerText")).includes(after+" compared with "+before));
    assert.deepEqual(pairs[0],["Grading criterion","Paired cases","Gained a pass","Lost a pass","Same verdict"]);
    for(const name of ["Read the current packet","Verified packet hold"]){
      assert.deepEqual(pairs.find(row=>row[0]===name),[name,"1","1","0","0"]);
    }
    const index=result.results.findIndex(r=>r.candidateId===archive);assert.ok(index>=0);
    await click('a[href="#run/'+run.id+'/'+index+'"]');await ui.reload();
    await wait(()=>js("document.querySelector('.journey-heading>span')?.textContent==="+q(providerName)),"Saved case reopens with its tool receipt");
    const caseView=await text("document.querySelector('#screen').textContent");
    for(const expected of ["All reported tool events received","lookup_packet","failed","Receiving packet reviewer · v1","Served revision","Public input sent to "+providerName,"RC-18",result.results[index].agent.remoteRunId])assert.ok(caseView.includes(expected),expected);
    assert.doesNotMatch(caseView,/PRIVATE_TOOL_ARGUMENTS|PRIVATE_TOOL_RESULT|PRIVATE_THOUGHT|session-only-/);
    assert.equal(await js("document.querySelector('.agent-trace [role=tab][aria-selected=true]').dispatchEvent(new KeyboardEvent('keydown',{key:'End',metaKey:true,cancelable:true,bubbles:true}))"),true,"A saved agent trace leaves operating-system navigation unclaimed");
    if(provider==="pi"){
      const ordered=await js("Array.from(document.querySelectorAll('.agent-trace [role=tab]'),tab=>tab.dataset.journeyKind)");
      assert.deepEqual(ordered,["request","model","tool","retry","retry","model","answer","grading"]);
      const inspect=async(index:number)=>{
        await click(".agent-trace [role=tab]:nth-of-type("+index+")");
        return text("document.querySelector('.agent-trace [role=tabpanel]:not([hidden])').innerText");
      };
      const first=await inspect(2);
      for(const expected of ["fixture-alpha","Total input tokens","13","Output tokens","Cache read tokens","Thinking block","Thinking tokens","Tool requested","Agent note before tool use","I’ll check the register for the parts &amp; tooling entry.","Source · Public assistant message"])assert.ok(first.includes(expected),expected);
      const turnTokens=(n:number)=>js("Array.from(document.querySelectorAll('[data-step-panel=model][data-agent-turn=\""+n+"\"] dt')).find(el=>el.textContent==='Thinking tokens')?.nextElementSibling?.textContent");
      assert.equal(await turnTokens(1),"0");
      const second=await inspect(6);
      assert.ok(second.includes("fixture-beta") && second.includes("Unreported") && second.includes("Finished"));
      assert.equal(await turnTokens(2),"7");assert.ok(!second.includes("Thinking block") && !second.includes("Agent note before tool use"));
      assert.ok(!first.includes("parts & tooling"),"Public notes preserve literal text");
      assert.ok((await inspect(3)).includes("Tool failed"));
      assert.ok((await inspect(5)).includes("Succeeded"));
      const final=await inspect(7);
      assert.ok(final.includes("Agent’s public rationale") && final.includes("Source · Final answer"));
    }else{
      assert.ok(caseView.includes("No per-turn model measurements were recorded."));
      assert.equal(await exists("[data-agent-turn], .agent-rationale"),false);
    }
    assert.equal(result.results[index].agent.traceCoverage,"complete");
    await verifyAgentCaseReview(ui);
    // Re-register the same deployment without event support. Its identity and the saved case remain stable.
    gateway.withoutEvents.add("archive");
    await route("agents");await click("[data-agent-refresh]");
    await wait(()=>js("state.agentEndpoints?.some(a=>a.id==="+q(archive)+" && a.toolEvents===false)"),"Capability refresh records final-answer-only profiles");
    assert.ok(baseline.approvedPromptId);
    await route("prompts");await click('[data-wf-use="'+baseline.approvedPromptId+'"][data-for-agents]');
    await wait(()=>exists(card(archive)),"Reuse the approved prompt to inspect the final-answer-only profile");
    const selected=z.array(z.string()).parse(await js("Array.from(document.querySelectorAll('[data-remove]'),el=>el.dataset.remove)"));
    for(const id of selected)await click('[data-remove="'+id+'"]');
    await choose(current);await choose(archive);
    await wait(()=>js("document.querySelector("+q(option)+")?.disabled"),"Quick trace graders require event support from both registered profiles");
    await route("run/"+run.id+"/"+index);
    await wait(()=>js("document.querySelector('#screen')?.textContent.includes('All reported tool events received')"),"Reconnecting a profile preserves the saved case evidence");
    await route("agents");
    gateway.publish(1);await click("[data-agent-refresh]");
    await wait(()=>js("document.querySelector("+q(catalogue(archive))+")?.disabled===true"),"Retired version remains visible and cannot launch");
    assert.ok((await text("document.querySelector('[data-agent-catalog]').textContent")).includes("No longer served"));
    gateway.publish(0);await click("[data-agent-refresh]");
    await wait(()=>js("document.querySelectorAll('input[data-agent-version]:disabled').length===2"),"The owner can retire all versions");
    await click("[data-agent-reconnect]");
    assert.equal(await text("document.querySelector('#agent-endpoint-form [name=baseUrl]').value"),gateway.origin+"/v1");
    gateway.publish(1);await fill(form+' [name=key]',"session-only-fixture");await click(form+" button[type=submit]");
    await wait(()=>js("document.querySelector("+q(catalogue(current))+")?.disabled===false"),"Reconnect reactivates the owner’s republished version");
    assert.deepEqual(gateway.errors,[]);assert.equal(gateway.requests.length,3);
    await verifyLegacyGrading(ui,baseline.approvedPromptId,datasetId,current,answer,action);
    if(provider==="pi")await verifyPiGdpvalDataset(ui,gateway,archive,current);
    // Send a real app quit while the next admitted agent is waiting on the host.
    const beforeQuitRequests=gateway.requests.length,waitingRun=gateway.waitForInputOnNext();
    // Cancel only the final will-quit so the smoke can inspect the durable checkpoint.
    const closingRun=await text("window.dash.start("+q({mode:"dataset",datasetScorer:"exact-reference",datasetId,candidateIds:[current]})+")");
    await wait(()=>js("window.dash.detail("+q(closingRun)+").then(d=>d.candidatePartials?.[0]?.agentProgress?.status==='waiting-for-input')"),"The waiting case is admitted before quitting");
    let finished:()=>void=()=>{};
    const quiesced=new Promise<void>(resolve=>{finished=resolve;});
    const keepTestProcess=(event:Electron.Event)=>{event.preventDefault();finished();};
    app.once("will-quit",keepTestProcess);
    const timeout=AbortSignal.timeout(8000);
    try{
      app.quit();app.quit();
      await Promise.race([quiesced,new Promise<never>((_,reject)=>timeout.addEventListener("abort",()=>reject(Error("Agent quit did not drain within eight seconds")),{once:true}))]);
    }finally{app.removeListener("will-quit",keepTestProcess);}
    assert.equal(gateway.visits.filter(route=>route==="current runs/"+waitingRun+"/stop").length,1);
    assert.equal(gateway.requests.length,beforeQuitRequests+1);
    const afterQuit=new DatabaseSync(join(ui.profile,"dash.sqlite"),{readOnly:true});
    try{
      assert.equal(afterQuit.prepare("SELECT status FROM runs WHERE id=?").get(closingRun)?.status,"canceled");
      const row=afterQuit.prepare("SELECT json_extract(record,'$.agent.remoteRunId') remote,json_extract(record,'$.agent.status') observed,json_extract(record,'$.output') answer,json_extract(record,'$.dispatchState') dispatch FROM results WHERE run=?").get(closingRun);
      assert.equal(row?.remote,waitingRun);assert.equal(row.observed,"waiting-for-input");assert.equal(row.answer,null);assert.equal(row.dispatch,"canceled");
    }finally{afterQuit.close();}
  }finally{ui.allowOrigin("");await gateway.close();}
}


/** Exercise the real renderer, IPC and discovery while substituting the local-owner credential acquisition. */
async function verifyLocalSampleConnection(ui:WindowChecks,gatewayOrigin:string) {
  const {route,click,fill,wait,exists,js,text}=ui;
  const button="[data-connect-local-pi]",form="#agent-endpoint-form",base="http://127.0.0.1:18654",endpoint=base+"/v1";
  const key="pi-only-fixture",read=globalThis.fetch;
  let attempts=0,release=()=>{};
  const held=new Promise<void>(done=>{release=done;});
  const connect=localSample.connectLocalPiSample;
  const lookup=mock.method(localSample,"connectLocalPiSample",(endpoints:Parameters<typeof connect>[0])=>
    connect(endpoints,async()=>{
      attempts++;
      if(attempts===1){await held;throw Error("Start the local Pi sample in Docker and try again.");}
      return key;
    }));
  // Keep the published address in the registration while limiting all HTTP to the synthetic owner.
  globalThis.fetch=(url,options)=>{
    const target=new URL(url instanceof Request?url.url:url);
    return read(target.origin===base?gatewayOrigin+target.pathname:url,options);
  };
  try {
    await route("agents");await ui.reveal(form);
    await wait(()=>exists(button),"Catalogue offers one-click local connection");
    await fill(form+" [name=baseUrl]","https://agent.example.test/v1");
    assert.equal(await js("!!document.querySelector('[data-connect-local-pi]:not([hidden])')?.getClientRects().length"),false,
      "A custom endpoint cannot receive the sample credential");
    assert.ok(await exists(form+" [name=key]"));
    await js("document.querySelector('[data-connect-local-pi]')?.click()");
    assert.equal(attempts,0,"A stale click for a custom address performs no local credential lookup");
    await fill(form+" [name=baseUrl]",endpoint);
    await route("eval-agent");await ui.reveal(form);
    await click(button);await wait(()=>attempts===1,"Local sample button invokes the main process");
    await js("document.querySelector('[data-connect-local-pi]').click()");
    assert.equal(attempts,1,"Ignore repeat clicks during discovery");
    release();
    await wait(()=>js("document.querySelector('[data-action-error]')?.textContent.includes('Docker')"),"The operator sees a recoverable connection error");
    await click(button);
    await wait(()=>js("document.activeElement?.matches('[data-agent-version]') && state.agentEndpoints.some(a=>a.id===document.activeElement.dataset.agentVersion && a.flow?.endpoint==="+JSON.stringify(endpoint)+")"),
      "Successful retry focuses a release from the local sample");
    assert.equal(attempts,2);
    assert.equal(await js("Array.from(document.querySelectorAll('[name=key]')).some(input=>input.value.length>0)"),false);
    assert.ok(!(await text("document.body.textContent")).includes(key),"The owner key never appears in the rendered connection");
    await route("agents");
    await wait(()=>js("state.agentEndpoints.filter(a=>a.flow?.endpoint==="+JSON.stringify(endpoint)+").length===2"),"Standalone catalogue retains the same two verified releases");
  }finally{release();globalThis.fetch=read;lookup.mock.restore();}
}

/** Same profile, version label and digest on two independent owners. Only their provider and endpoint distinguish these agents. */
export async function verifyCrossProviderWorkflow(ui:WindowChecks) {
  const {route,reveal,fill,click,wait,exists,js,text}=ui;
  const pi=await agentGateway("pi","pi-only-fixture","HOLD");
  try{
    const hermes=await agentGateway("hermes","hermes-only-fixture","CLOSE");
    try{
      pi.reviewedInGateway();hermes.reviewedInGateway();hermes.withoutEvents.add("current");
      ui.allowOrigin(pi.origin,hermes.origin);
      await route("eval-agent");
      const form="#agent-endpoint-form";
      for(const [provider,host,key] of [["pi",pi,"pi-only-fixture"],["hermes",hermes,"hermes-only-fixture"]] as const){
        await reveal(form);await fill(form+" [name=provider]",provider);
        await fill(form+" [name=baseUrl]",host.origin+"/v1");await fill(form+" [name=key]",key);await click(form+" button[type=submit]");
        await wait(()=>js("state.agentEndpoints.some(a=>a.provider==="+JSON.stringify(provider)+")"),"Provider connection is registered");
      }
      const ids=await js("['pi','hermes'].map(p=>state.agentEndpoints.find(a=>a.provider===p && a.flow?.label==='v2').id)");
      const [piId,hermesId]=z.tuple([z.string().startsWith("pi/"),z.string().startsWith("hermes/")]).parse(ids);
      assert.deepEqual(await js("Array.from(document.querySelectorAll('.agent-family'),el=>[el.querySelector('.agent-provider-tag').textContent,el.querySelector('h3').textContent]).sort()"),
        [["Hermes","Receiving packet reviewer"],["Pi","Receiving packet reviewer"]]);
      const rule=(name:string,type:string,criteria:string)=>text("window.dash.saveGrader("+JSON.stringify({
        name,intent:"create",type,criteria,threshold:1,category:"Packet checks",industry:"Manufacturing"})+")");
      const content=await rule("Common packet decision","contains","HOLD"),trace=await rule("Shared lookup","trajectory","lookup_packet");
      await ui.reload();
      const chooseBoth=async(mode:"quick"|"dataset")=>{
        await route("eval-agent");await click('[data-agent-version="'+piId+'"]');await click('[data-agent-version="'+hermesId+'"]');
        assert.equal(await text("document.querySelector('[data-agent-count]').innerText"),"2 of 2 selected");
        await click('[data-agent-launch="'+mode+'"]');
      };
      const checkSampling=async(mode:"quick"|"dataset")=>{
        await click('.run-stages [data-stage-target="candidates"]');
        // Older saved lineups can carry model overrides, even with no agent selected.
        await js("workflows["+JSON.stringify(mode)+"].sampling={temperature:'0.7',topP:'0.9',topK:'5'}");
        for(const id of [piId,hermesId])await click('[data-remove="'+id+'"]');
        assert.deepEqual(await js("selectedModels("+JSON.stringify(mode)+")"),[]);
        assert.equal(await exists("[data-sampling-panel], [data-sampling]"),false,"The empty Agent EvalBench lineup exposes no model settings");
        for(const id of [piId,hermesId])await click('[data-model="'+id+'"]');
        assert.equal(await exists("[data-sampling-panel], [data-sampling]"),false,"Pinned agent releases expose only owner-supported controls");
        assert.deepEqual(await js("samplingLaunch("+JSON.stringify(mode)+")"),{},"The agent launch omits stale model overrides");
        await click('.run-stages [data-stage-target="graders"]');
      };
      const checkRun=async(run:RunManifest,task:string)=>{
        assert.deepEqual(run.parameters,{},"The saved run has no candidate model parameters");
        assert.equal(run.candidateScope,"agents");assert.deepEqual(run.candidates.map(c=>c.id),[piId,hermesId]);
        const detail=z.object({results:z.array(z.object({candidateId:z.string(),agent:z.object({provider:z.string(),traceCoverage:z.string(),sessionKey:z.string()})})),
          assessments:z.array(z.object({candidate:z.string(),graderId:z.string(),value:z.number().nullable()}))}).parse(await js("window.dash.detail("+JSON.stringify(run.id)+")"));
        const first=detail.results.findIndex(row=>row.candidateId===piId),second=detail.results.findIndex(row=>row.candidateId===hermesId);
        assert.ok(first>=0 && second>=0);assert.deepEqual([first,second].map(i=>detail.results[i].agent.provider),["pi","hermes"]);
        assert.notEqual(detail.results[first].agent.sessionKey,detail.results[second].agent.sessionKey);
        assert.equal(detail.results[first].agent.traceCoverage,"complete");assert.equal(detail.results[second].agent.traceCoverage,"unavailable");
        for(const [id,expected] of [[piId,1],[hermesId,0]] as const)
          assert.equal(detail.assessments.find(a=>a.graderId===content && a.candidate===id)?.value,expected);
        assert.equal(pi.requests.at(-1)?.input,hermes.requests.at(-1)?.input);
        assert.ok(pi.requests.at(-1)?.input.includes(task));
        await route("run/"+run.id);await wait(()=>exists(".er-response-card .racer-lane"),"Comparison renders the two provider lanes");
        const headers=z.array(z.string()).parse(await js("Array.from(document.querySelectorAll('.er-response-card .racer-lane'),el=>el.textContent)"));
        assert.ok(headers.some(l=>l.includes("Pi")) && headers.some(l=>l.includes("Hermes")),JSON.stringify(headers));
        for(const [i,label,expected] of [[first,"Pi","Agent note before tool use"],[second,"Hermes","Tool trace unavailable"]] as const){
          await route("run/"+run.id+"/"+i);await ui.reload();
          await wait(()=>js("document.querySelector('.agent-case-card .journey-heading>span')?.textContent==="+JSON.stringify(label)),"Provider survives a cold case view");
          if(label==="Pi")await click(".agent-case-card [data-journey-kind=model]");
          assert.ok((await text("document.querySelector('.agent-case-card').innerText")).includes(expected));
        }
      };
      await chooseBoth("quick");await fill("#wf-objective","Write an incoming inspection handoff for the receiving lead.");
      await click("#wf-design");const task="Should receiving packet RC-17 stay open?";await fill("#wf-prompt",task);await ui.generateCriteria();await click("#wf-approve");
      await wait(()=>exists("#setup"),"Cross-provider agents reach the ordinary single-case setup");
      await checkSampling("quick");
      const lanes=await js("Array.from(document.querySelectorAll('.grid-slot.occupied strong'),e=>e.innerText)");
      assert.ok(Array.isArray(lanes) && lanes.some(x=>x.startsWith("Pi ·")) && lanes.some(x=>x.startsWith("Hermes ·")));
      const choices='[data-qc-measure="0"] [data-qc-field=choice]';
      assert.equal(await js("document.querySelector("+JSON.stringify(choices+' option[value="saved:'+trace+'"]')+").disabled"),true);
      const measures=z.array(z.string()).min(1).parse(await js("Array.from(document.querySelectorAll('[data-qc-measure]'),el=>el.dataset.qcMeasure)"));
      for(const i of measures)await fill('[data-qc-measure="'+i+'"] [data-qc-field=choice]',"saved:"+content);
      assert.equal(pi.requests.length+hermes.requests.length,0);
      await click("[data-picker-submit=quick]");await checkRun(await ui.completedRun(1),task);
      const heldOut="SME-REVIEW-ONLY",datasetFile=join(ui.profile,"same-agents.jsonl");
      writeFileSync(datasetFile,JSON.stringify({case_id:"RC-18",dataset_version:"1",split:"development",prompt:"Review packet RC-18.",reference:heldOut})+"\n");
      const file=mock.method(dialog,"showOpenDialog",async()=>({canceled:false,filePaths:[datasetFile]}));
      let snapshot:string;
      try{snapshot=await text("window.dash.import('reference').then(d=>window.dash.commitImport(d.token,"+JSON.stringify({
        industry:"Manufacturing",family:"Shared public packet",category:"Receiving",tags:[],source:"Synthetic",changeNote:"",parentId:null})+"))");}
      finally{file.mock.restore();}
      await chooseBoth("dataset");await ui.chooseSaved();await fill("#pack","reference");await fill("#ds",snapshot);await fill("[name=datasetScorer]","selected-graders");
      await checkSampling("dataset");
      await attachGrader(ui,content);await click("[data-picker-submit=dataset]");await checkRun(await ui.completedRun(2),"RC-18");
      assert.ok([...pi.requests,...hermes.requests].every(row=>!row.input.includes(heldOut)));
      await verifyLocalSampleConnection(ui,pi.origin);
      assert.deepEqual([pi.requests.length,hermes.requests.length],[2,2]);assert.deepEqual([...pi.errors,...hermes.errors],[]);
    }finally{await hermes.close();}
  }finally{ui.allowOrigin();await pi.close();}
}
