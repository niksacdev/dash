import assert from "node:assert/strict";
import {once} from "node:events";
import {createServer} from "node:http";
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {mock} from "node:test";
import {app,dialog} from "electron";
import {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import type {RunManifest} from "../lib/run-types.cjs";

interface WindowChecks {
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
  allowOrigin:(url:string)=>void;
  reload:()=>Promise<void>;
  profile:string;
}

async function agentGateway() {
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
      const [,name,route]=/^\/p\/(current|archive)\/v1\/(.+)$/.exec(req.url ?? "") ?? [];
      assert.ok(name && route,"Unknown fixture profile URL");
      assert.equal(req.headers.authorization,"Bearer session-only-"+name);
      visits.push(name+" "+route);
      res.setHeader("content-type","application/json");
      if(route==="capabilities")return void res.end(JSON.stringify({object:"hermes.api_server.capabilities",platform:"hermes-agent",
        features:{run_submission:true,run_status:true,run_stop:true,run_events_sse:!withoutEvents.has(name),tool_progress_events:!withoutEvents.has(name)}}));
      if(route==="models")return void res.end(JSON.stringify({data:[{id:name+"-receiver",parent:null,owned_by:"hermes"}]}));
      if(req.method==="POST" && route==="runs"){
        let body="";for await(const chunk of req)body+=chunk;
        const task=z.strictObject({session_id:z.string().min(1),input:z.string().min(1)}).parse(JSON.parse(body));
        assert.ok(!sessions.has(task.session_id),"Each case and lane opens its own session");
        sessions.add(task.session_id);
        const id="run-"+(requests.length+1);
        requests.push({...task,id,profile:name});
        res.writeHead(202);return void res.end(JSON.stringify({run_id:id,status:"started"}));
      }
      if(req.method==="POST" && route==="runs/run-4/stop"){
        // An unresponsive stop endpoint must not block quitting or imply that the worker exited.
        return;
      }
      const [,id,events]=/^runs\/(run-\d+)(\/events)?$/.exec(route) ?? [];
      const known=requests.find(row=>row.id===id);assert.equal(known?.profile,name);
      const completed={output:name==="current"?"HOLD":"CLOSE",runtime:{provider:"local-fixture",model:"receiving-test"},usage:{input_tokens:17,output_tokens:3}};
      if(events) {
        res.writeHead(200,{"content-type":"text/event-stream"});
        const frame=(seq:number,event:string,fields:Record<string,unknown>={})=>
          "id: "+seq+"\ndata: "+JSON.stringify({seq,run_id:id,event,...fields})+"\n\n";
        res.write(frame(0,"run.started"));
        if(id==="run-4"){res.write(frame(1,"clarify.request"));return;}
        const first=id==="run-1";
        if(first){
          res.write(frame(1,"approval.request"));
          await humanReview;
        }
        const seq=first?2:1;
        return void res.end(frame(seq,"tool.started",{tool:"lookup_packet",tool_call_id:"call-1",preview:"PRIVATE_TOOL_ARGUMENTS"})+
          frame(seq+1,"tool.completed",{tool:"lookup_packet",tool_call_id:"call-1",duration:.012,error:name==="archive",preview:"PRIVATE_TOOL_RESULT"})+
          frame(seq+2,"run.completed",completed));
      }
      if(id==="run-4")return void res.end(JSON.stringify({run_id:id,status:"waiting_for_input"}));
      if(id==="run-1" && pendingReview)return void res.end(JSON.stringify({run_id:id,status:"waiting_for_approval"}));
      return void res.end(JSON.stringify({run_id:id,status:"completed",...completed}));
    }catch(error){
      errors.push(error instanceof Error?error.message:"Fixture request failed");
      res.statusCode=500;res.end();
    }
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const address=server.address();assert.ok(address && typeof address!=="string");
  return {requests,visits,errors,withoutEvents,reviewedInGateway,origin:"http://127.0.0.1:"+address.port,async close(){
    reviewedInGateway();server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));
  }};
}

export async function verifyHermesWorkflow(ui:WindowChecks) {
  const {route,click,fill,js,text,wait,exists}=ui;
  const gateway=await agentGateway();ui.allowOrigin(gateway.origin);
  const q=JSON.stringify,form="#agent-endpoint-form",singleTask="Check whether receiving packet RC-17 can close.";
  async function connect(name:string) {
    await ui.reveal(form);await fill(form+' [name=baseUrl]',gateway.origin+"/p/"+name+"/v1");
    await fill(form+' [name=revision]',"deployment-"+name);await fill(form+' [name=key]',"session-only-"+name);
    await click(form+" button[type=submit]");
    await wait(()=>js("state.agentEndpoints?.some(a=>a.model==="+q(name+"-receiver")+")"),"Authenticated Hermes discovery returns "+name);
    const id=await text("state.agentEndpoints.find(a=>a.model==="+q(name+"-receiver")+").id");
    assert.ok(gateway.visits.includes(name+" capabilities") && gateway.visits.includes(name+" models"));
    return id;
  }
  const card=(id:string)=>'[data-model="'+id+'"]';
  const chooseGrader=async(id:string)=>{
    await click("[data-run-choose-graders]");
    const version='[data-grade-version="'+id+'"] [data-use-version="'+id+'"]';
    await click(version+" [data-quick-attach]");await click(version+" [data-quick-confirm]");
    await wait(()=>exists('[data-selected-graders] [data-run-remove="'+id+'"]'),"Grader attaches to the same setup");
  };
  try{
    await route("providers");const current=await connect("current");assert.equal(gateway.requests.length,0);
    await route("compare");await fill("#wf-objective","Write an incoming inspection handoff for the receiving lead.");
    await click("#wf-design");await fill("#wf-prompt",singleTask);await ui.generateCriteria();await click("#wf-approve");
    await wait(()=>exists("#setup"),"Approved Quick opens the shared roster");
    const archive=await connect("archive");
    const save=async(name:string,type:string,criteria:string)=>text("window.dash.saveGrader("+q({
      intent:"create",name,type,criteria,industry:"Manufacturing",category:"Receiving",threshold:1})+")");
    const answer=await save("Verified packet hold","contains","HOLD");
    const action=await save("Read the current packet","trajectory","lookup_packet");
    // Refresh the saved version inventory after creating these fixtures with the normal library operation.
    await ui.reload();await wait(()=>exists(card(current)),"Registered profiles survive reload");
    await click(card(current));
    const mapped='[data-qc-measure="0"] [data-qc-field=choice]';
    const option=mapped+' option[value="saved:'+action+'"]';
    await wait(()=>exists(option),"The traced profile can select an ordered-action grader");
    assert.equal(await js("document.querySelector("+q(option)+").disabled"),false);
    await fill(mapped,"saved:"+action);
    await click(card("lmstudio/qa-ledger-2b"));
    await wait(()=>js("document.querySelector("+q(option)+")?.disabled && document.querySelector('[data-picker-submit=quick]')?.disabled"),"Mixed Quick lanes disable the tool grader and require changing its existing measure mapping");
    assert.equal(gateway.requests.length,0);
    await click('[data-remove="lmstudio/qa-ledger-2b"]');
    const rows=z.array(z.string()).parse(await js("Array.from(document.querySelectorAll('[data-qc-measure]'),e=>e.dataset.qcMeasure)"));
    assert.ok(rows.length);for(const index of rows)await fill('[data-qc-measure="'+index+'"] [data-qc-field=choice]',"saved:"+answer);
    assert.equal(await js("document.querySelector('[data-picker-submit=quick]').disabled"),false);
    assert.equal(gateway.requests.length,0);
    await click("[data-picker-submit=quick]");
    await wait(()=>js("document.querySelector('[data-agent-wait]')?.textContent.includes('run-1') && document.querySelector('.run-activity [role=status]')?.textContent.includes('Review the approval request in Hermes')"),"Live Quick displays the remote approval request and its Hermes run");
    assert.equal(await js("Array.from(document.querySelectorAll('.run-activity button')).some(button=>/approv/i.test(button.textContent))"),false);
    gateway.reviewedInGateway();
    const baseline=await ui.completedRun(1);
    assert.deepEqual(baseline.candidates.map(c=>c.id),[current]);assert.equal(gateway.requests[0]?.input,singleTask);
    const imported=join(ui.profile,"agent-packet.jsonl"),heldOut="SME_APPROVED_RECEIVING_KEY";
    writeFileSync(imported,JSON.stringify({case_id:"RC-18",dataset_version:"1",split:"development",prompt:"Review receiving packet RC-18.",reference:heldOut})+"\n");
    const pick=mock.method(dialog,"showOpenDialog",async()=>({canceled:false,filePaths:[imported]}));
    let datasetId:string;
    try{
      datasetId=await text("window.dash.import('reference').then(d=>window.dash.commitImport(d.token,"+
        q({industry:"Manufacturing",family:"Agent test packets",category:"Receiving",tags:[],source:"Synthetic",changeNote:"",parentId:null})+"))");
    }finally{pick.mock.restore();}
    await route("new");await fill("#pack","reference");await fill("#ds",datasetId);
    await fill("[name=datasetScorer]","selected-graders");
    await click(card(current));await click(card(archive));await chooseGrader(action);await chooseGrader(answer);
    await click('[data-remove="'+archive+'"]');await click(card("lmstudio/qa-ledger-2b"));
    await wait(()=>js("document.querySelector('[data-picker-submit=dataset]')?.disabled"),"A model lane cannot supply an agent action");
    assert.equal(gateway.requests.length,1);
    await click('[data-remove="lmstudio/qa-ledger-2b"]');await click(card(archive));
    await click("[data-picker-submit=dataset]");const run=await ui.completedRun(2);
    assert.deepEqual(run.candidates.map(c=>c.id),[current,archive]);
    assert.equal(gateway.requests.length,3);assert.equal(gateway.requests[1].input,gateway.requests[2].input);
    assert.ok(gateway.requests[2].input.includes("RC-18"));assert.ok(gateway.requests.every(row=>!row.input.includes(heldOut)));
    const result=z.object({results:z.array(z.object({candidateId:z.string(),agent:z.object({remoteRunId:z.string(),traceCoverage:z.string()})})),
      assessments:z.array(z.object({candidate:z.string(),graderId:z.string(),value:z.number().nullable()}))}).parse(await js("window.dash.detail("+q(run.id)+")"));
    for(const grade of [action,answer]){
      assert.equal(result.assessments.find(row=>row.candidate===current && row.graderId===grade)?.value,1);
      assert.equal(result.assessments.find(row=>row.candidate===archive && row.graderId===grade)?.value,0);
    }
    await route("history");await click('a.history-choice[href^="#history/'+run.id+'"]');
    await click('.inspected-run a[href="#run/'+run.id+'"]');
    const index=result.results.findIndex(r=>r.candidateId===archive);assert.ok(index>=0);
    await click('a[href="#run/'+run.id+'/'+index+'"]');await ui.reload();
    await wait(()=>js("document.querySelector('#screen')?.textContent.includes('Agent trace · Hermes')"),"Saved case reopens with its tool receipt");
    const caseView=await text("document.querySelector('#screen').textContent");
    for(const expected of ["All reported tool events received","lookup_packet","failed","deployment-archive","Public input sent to Hermes","RC-18",result.results[index].agent.remoteRunId])assert.ok(caseView.includes(expected),expected);
    assert.doesNotMatch(caseView,/PRIVATE_TOOL_ARGUMENTS|PRIVATE_TOOL_RESULT|session-only-/);
    assert.equal(result.results[index].agent.traceCoverage,"complete");
    // Re-register the same deployment without event support. Its identity and the saved case remain stable.
    gateway.withoutEvents.add("archive");
    await route("providers");await connect("archive");
    await wait(()=>js("state.agentEndpoints?.some(a=>a.id==="+q(archive)+" && a.toolEvents===false)"),"Capability refresh records final-answer-only profiles");
    assert.ok(baseline.approvedPromptId);
    await route("prompts");await click('[data-wf-use="'+baseline.approvedPromptId+'"]');
    await wait(()=>exists(card(archive)),"Reuse the approved prompt to inspect the final-answer-only profile");
    const selected=z.array(z.string()).parse(await js("Array.from(document.querySelectorAll('[data-remove]'),el=>el.dataset.remove)"));
    for(const id of selected)await click('[data-remove="'+id+'"]');
    await click(card(current));await click(card(archive));
    await wait(()=>js("document.querySelector("+q(option)+")?.disabled"),"Quick trace graders require event support from both registered profiles");
    await route("run/"+run.id+"/"+index);
    await wait(()=>js("document.querySelector('#screen')?.textContent.includes('All reported tool events received')"),"Reconnecting a profile preserves the saved case evidence");
    assert.deepEqual(gateway.errors,[]);assert.equal(gateway.requests.length,3);
    // Send a real app quit while a fourth admitted agent is waiting on the host.
    // Cancel only the final will-quit so the smoke can inspect the durable checkpoint.
    const closingRun=await text("window.dash.start("+q({mode:"dataset",datasetScorer:"exact-reference",datasetId,candidateIds:[current]})+")");
    await wait(()=>js("window.dash.detail("+q(closingRun)+").then(d=>d.candidatePartials?.[0]?.agentProgress?.status==='waiting-for-input')"),"Fourth case is admitted before quitting");
    let finished:()=>void=()=>{};
    const quiesced=new Promise<void>(resolve=>{finished=resolve;});
    const keepTestProcess=(event:Electron.Event)=>{event.preventDefault();finished();};
    app.once("will-quit",keepTestProcess);
    const timeout=AbortSignal.timeout(8000);
    try{
      app.quit();app.quit();
      await Promise.race([quiesced,new Promise<never>((_,reject)=>timeout.addEventListener("abort",()=>reject(Error("Agent quit did not drain within eight seconds")),{once:true}))]);
    }finally{app.removeListener("will-quit",keepTestProcess);}
    assert.equal(gateway.visits.filter(route=>route==="current runs/run-4/stop").length,1);
    assert.equal(gateway.requests.length,4);
    const afterQuit=new DatabaseSync(join(ui.profile,"dash.sqlite"),{readOnly:true});
    try{
      assert.equal(afterQuit.prepare("SELECT status FROM runs WHERE id=?").get(closingRun)?.status,"canceled");
      const row=afterQuit.prepare("SELECT json_extract(record,'$.agent.remoteRunId') remote,json_extract(record,'$.agent.status') observed,json_extract(record,'$.output') answer,json_extract(record,'$.dispatchState') dispatch FROM results WHERE run=?").get(closingRun);
      assert.equal(row?.remote,"run-4");assert.equal(row.observed,"waiting-for-input");assert.equal(row.answer,null);assert.equal(row.dispatch,"canceled");
    }finally{afterQuit.close();}
  }finally{ui.allowOrigin("");await gateway.close();}
}
