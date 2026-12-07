import {z} from "zod";
import assert from "node:assert/strict";
import {mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {mock} from "node:test";
import {BrowserWindow} from "electron";
import {Bench} from "../../packages/service/dist/lib/bench.cjs";
import type {AgentCandidate,LocalCandidate} from "../../packages/service/dist/lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "../../packages/service/dist/test/runtime-fixtures.cjs";

interface CaseWindow {
  profile:string;
  route:(name:string)=>Promise<void>;
  click:(selector:string)=>Promise<void>;
  fill:(selector:string,value:string)=>Promise<void>;
  wait:(check:()=>unknown,message:string)=>Promise<void>;
  js:(source:string)=>Promise<unknown>;
}

async function verifyToolJourneyEvidence(ui:CaseWindow) {
  const start={seq:0,tool:"lookup_packet",phase:"started",turn:1,callId:"call-17",request:{packet_id:"RC-17"}};
  const found={kind:"commissioning-packet",status:"found",packetId:"RC-17",requiredSignedRevision:"C",signedRevisions:["B"],
    record:{cell:"4",document:"commissioning checklist",inventoryComplete:true,inventory:[{revision:"B",signed:true}]}};
  const end={seq:1,tool:"lookup_packet",phase:"completed",turn:1,callId:"call-17",evidence:found};
  const turns=[{turn:1,requestedTools:[{tool:"lookup_packet",callId:"call-17"}]},
    {turn:2,receivedToolResults:[{tool:"lookup_packet",callId:"call-17",error:false}]}];
  async function panels(actions:unknown[],modelTurns:unknown[]=turns,traceCoverage="complete"){
    const receipt={agent:{provider:"pi",traceCoverage,status:"completed",sessionKey:"synthetic",actions,turns:modelTurns},
      output:JSON.stringify({disposition:"CLOSE"})};
    const html=await ui.js("(()=>{const t=document.createElement('template');t.innerHTML=agentJourney('proof',"+JSON.stringify(receipt)+
      ",{provider:'pi'},'Saved synthetic answer','','No graders',true);return Array.from(t.content.querySelectorAll('[data-step-panel=tool]'),p=>p.textContent+(p.querySelector('template')?.content.textContent || ''));})()");
    return z.array(z.string()).parse(html);
  }
  // A duplicate terminal event can be omitted by the provider during normalization.
  // The retained lifecycle and model references still look like a unique execution.
  for(const coverage of ["partial","unavailable"]){
    const [limited]=await panels([{...start,request:undefined},{...end,evidence:undefined}],turns,coverage);
    assert.ok(limited?.includes("Completed") && limited.includes("Saved answer · CLOSE") && limited.includes("tool trace is incomplete"));
    assert.ok(!limited.includes("Issuing model turn") && !limited.includes("Associated model turn") && !limited.includes("Result in model turn"),
      "Incomplete coverage cannot establish a handoff from a unique-looking retained execution");
  }
  const [missing]=await panels([start,end]);
  for(const phrase of ["Observed tool argument","RC-17","does not list the required signed revision C","Revision B · Signed","Result in model turn 2","Saved answer · CLOSE"])assert.ok(missing?.includes(phrase),phrase);
  const [complete]=await panels([start,{...end,evidence:{...found,signedRevisions:["C"],record:{...found.record,inventory:[{revision:"C",signed:true}]}}}]);
  assert.ok(complete?.includes("includes the required signed revision C"));
  const [mismatch]=await panels([start,{...end,evidence:{...found,packetId:"RC-18"}}]);
  assert.ok(mismatch?.includes("request names RC-17, but the register returned RC-18"));
  const indexTool="lookup_checklist_index",inventoryTool="lookup_signed_inventory";
  const [indexPanel]=await panels([{...start,tool:indexTool},{...end,tool:indexTool,evidence:undefined,
    section:{kind:"checklist-index",status:"found",packetId:"RC-17",requiredSignedRevision:"C"}}]);
  assert.ok(indexPanel?.includes("Checklist index") && indexPanel.includes("Required signed revision") && !indexPanel.includes("Signed revisions on file"));
  const [inventoryPanel]=await panels([{...start,tool:inventoryTool},{...end,tool:inventoryTool,evidence:undefined,
    section:{kind:"signed-inventory",status:"found",packetId:"RC-17",signedRevisions:["B"]}}]);
  assert.ok(inventoryPanel?.includes("Signed revisions on file") && !inventoryPanel.includes("Required signed revision"));
  const [emptyPanel]=await panels([{...start,tool:inventoryTool},{...end,tool:inventoryTool,evidence:undefined,
    section:{kind:"signed-inventory",status:"not_found"}}]);
  assert.ok(emptyPanel?.includes("No matching packet in this section"));
  const [absent]=await panels([start,{...end,evidence:{kind:"commissioning-packet",status:"not_found"}}]);
  assert.ok(absent?.includes("No matching packet") && !absent.includes("Tool failed"));
  const [failed]=await panels([start,{...end,phase:"failed",evidence:undefined}]);
  assert.ok(failed?.includes("Tool failed") && !failed.includes("Result in model turn 2"));
  const [unfinished]=await panels([start]);
  assert.ok(unfinished?.includes("completion event was not recorded") && !unfinished.includes("Result in model turn 2"));
  const [legacy]=await panels([end],[]);
  assert.ok(legacy?.includes("does not include the arguments") && legacy.includes("RC-17") && !legacy.includes("Observed tool argument"));
  const [opaque]=await panels([{seq:0,tool:"review_stage",phase:"completed"}],[]);
  assert.ok(opaque?.includes("did not share returned fields") && !opaque.includes("commissioning"));
  const ambiguous=[
    ...await panels([start,{...start,seq:1},{...end,seq:2}]),
    ...await panels([start,end,{...start,seq:2},{...end,seq:3}]),
    ...await panels([start,{...end,turn:2}]),
    ...await panels([start,end],[{...turns[0],turn:2},{...turns[1],turn:3}]),
    ...await panels([start,end],[turns[0],{...turns[0],turn:2},{...turns[1],turn:3}]),
  ];
  assert.ok(ambiguous.every(panel=>!panel.includes("Issuing model turn") && !panel.includes("Result in model turn")),
    "Repeated executions and conflicting turn labels cannot attribute the same tool to a model");
  const [replayed]=await panels([start,end],[turns[0],{...turns[1],turn:3},turns[1]]);
  assert.ok(replayed?.includes("Result in model turn 2") && !replayed.includes("Result in model turn 3"));
  const [first,second]=await panels([start,{...start,seq:1,callId:"call-18",request:{packet_id:"RC-18"}},
    {...end,seq:2,callId:"call-18",evidence:{...found,packetId:"RC-18"}},{...end,seq:3}]);
  assert.ok(first?.includes("RC-17") && !first.includes("RC-18") && first.includes("Result in model turn 2"));
  assert.ok(second?.includes("RC-18") && !second.includes("RC-17") && !second.includes("Result in model turn 2"));
}

export async function verifyAgentCaseReview(ui:CaseWindow) {
  const judge:LocalCandidate={id:"independent-case-judge",model:"independent-case-judge",provider:"lmstudio",kind:"model",loaded:true};
  const digest="7".repeat(64),root="http://127.0.0.1:8642";
  const agent:AgentCandidate={id:"hermes/receipt-check",model:"commissioning-2",revision:digest,kind:"agent",provider:"hermes",
    endpoint:root+"/p/"+digest+"/v1",toolEvents:true,keyRequired:false,flow:{available:true,current:true,id:"commissioning",
      name:"Commissioning reviewer",label:"Trial 2",description:"Reviews the signed register.",endpoint:root+"/v1",digest}};
  let admissions=0,judgments=0;
  const answer=JSON.stringify({disposition:"CLOSE",handoff:"The folder contains signed revision B.",next_step:"Close the commissioning packet."});
  const bench=new Bench(join(ui.profile,"dash.sqlite"),{discover:async()=>[inventory([judge])],
    invoke:async lane=>{assert.equal(lane.id,judge.id);judgments++;return reply(JSON.stringify({score:1,reason:"The handoff mentions a signed checklist."}));},
    invokeAgent:async(_candidate,input,o)=>{
      admissions++;assert.ok(input.includes("RC-71") && !input.includes("HOLD"));
      return {...reply(answer,{},"completed"),agent:{provider:"hermes",remoteRunId:"synthetic-host-run-"+o.sessionKey,servedRevision:digest,sessionKey:o.sessionKey,
        runtime:{provider:"fixture-owner",model:"packet-reviewer-model"},status:"completed",traceCoverage:"complete",
        actions:[{seq:1,phase:"started",tool:"lookup_packet",callId:"tool-71"},
          {seq:2,phase:"completed",tool:"lookup_packet",callId:"tool-71",durationMs:12,durationSource:"native",
            evidence:{kind:"commissioning-packet",status:"found",packetId:"RC-71",requiredSignedRevision:"C",signedRevisions:["B"]}}]}};
    }},withoutPower);
  const registered=mock.method(bench.agentEndpoints,"list",()=>[agent]);
  let runId="",judgeId="",skippedId="";
  try {
    await bench.refresh();
    const datasetId=bench.import("reference","Commissioning packet evidence",JSON.stringify({case_id:"RC-71",dataset_version:"1",split:"development",
      prompt:"Check commissioning packet RC-71. Can the coordinator close it? The index requires signed revision C. The folder has signed revision B.",
      reference:{disposition:"HOLD"}}),{industry:"Manufacturing",family:"Commissioning review",category:"Receiving"});
    const scope={industry:"Manufacturing",category:"Receiving",threshold:1};
    const fact=bench.graders.save({...scope,name:"Required disposition",type:"field",criteria:JSON.stringify({outputField:"disposition",referenceField:"disposition"})},[]);
    const action=bench.graders.save({...scope,name:"Consult the register",type:"trajectory",criteria:"lookup_packet"},[]);
    judgeId=bench.graders.save({...scope,name:"Commissioning handoff",type:"judge",criteria:"Award credit only when the decision follows from the signed revision on file.",judgeId:judge.id},[judge]);
    runId=bench.start({mode:"dataset",datasetId,datasetScorer:"selected-graders",candidateIds:[agent.id],graderIds:[fact,action,judgeId],candidateScope:"agents"});
    await present(bench.active).done;
    const run=bench.detail(runId);
    assert.equal(run.assessments.find(a=>a.graderId===fact)?.value,0);
    assert.equal(run.assessments.find(a=>a.graderId===judgeId)?.value,1);
    assert.equal(run.assessments.find(a=>a.graderId===action)?.value,1);
    bench.adapters.probeChatJudge=async()=>{throw Error("Synthetic judge temporarily unavailable");};
    skippedId=await bench.startReviewed({mode:"dataset",datasetId,datasetScorer:"selected-graders",candidateIds:[agent.id],graderIds:[fact,judgeId],candidateScope:"agents"},async warnings=>warnings.length===1);
    await present(bench.active).done;
    const skipped=bench.detail(skippedId);
    assert.deepEqual(skipped.manifest.skippedJudges?.map(g=>g.graderId),[judgeId]);
    assert.ok(!skipped.assessments.some(a=>a.graderId===judgeId));
    await bench.graders.record(bench.graders.get(judgeId),{input:"Review RC-71.",output:answer,reference:{disposition:"HOLD"}},
      {source:"saved-output",run:skippedId,candidate:agent.id,caseId:"RC-71"},bench.adapters,AbortSignal.timeout(3000));
    assert.equal(bench.detail(skippedId).report?.metrics.find(m=>m.id===judgeId)?.caseScores[0].values[0].score,null);
  } finally {registered.mock.restore();bench.db.close();}
  const {route,click,fill,js,wait}=ui;
  const caseRoute="run/"+runId+"/0";
  const judgeLink='.agent-case-card .expert-receipt-link[href$="/'+judgeId+'"]';
  await route("run/"+runId);
  const coverageSelector='.agent-grade-coverage';
  await wait(()=>js("!!document.querySelector('.agent-grade-coverage a')"),"Agent report offers saved-answer review");
  await click(coverageSelector+" a");
  await wait(()=>js("document.querySelector('[data-agent-regrade]')?.open && document.activeElement?.name==='grader'"),"Report opens existing grader selector on the selected saved output");
  await route(caseRoute);
  await wait(()=>js("!!document.querySelector("+JSON.stringify(judgeLink)+")"),"Agent detail offers human review of an original passing judge receipt");
  const semanticCoverage=String(await js("document.querySelector('.agent-grade-coverage').textContent"));
  for(const term of ["What the graders checked","disposition","lookup_packet","Commissioning handoff","original criteria"])assert.ok(semanticCoverage.includes(term),term);
  assert.ok(!semanticCoverage.includes("without an original content score"),"A semantic rubric can assess prose without declaring its JSON field");
  await click(coverageSelector+" button");
  assert.equal(await js("document.querySelector('[data-agent-regrade]').open && document.activeElement?.name==='grader'"),true);
  // The frozen RC-18 Pi run scored precisely these two measures and returned this two-field handoff.
  const piOutput={disposition:"CLOSE",handoff:"No documents are missing. You may proceed with closing the paperwork."};
  const scopeFor=async(score:number|null,unknownPin=false)=>{
    const html=await js("(()=>{const rows=current.report.metrics.flatMap(m=>{const pin=current.manifest.graders.find(g=>g.id===m.id);"+
      "return ['field','trajectory'].includes(pin?.type)?[{metric:m,pin:"+(unknownPin?"undefined":"pin")+
      ",values:[{candidateId:'agent-v2',score:"+JSON.stringify(score)+"}]}]:[];});return agentGradeCoverage(rows,'agent-v2',"+JSON.stringify(JSON.stringify(piOutput))+",'');})()");
    return String(html);
  };
  const bounded=await scopeFor(1);
  for(const term of ["disposition","lookup_packet","Answer text without an original content score · <code>handoff</code>"])assert.ok(bounded.includes(term),term);
  assert.ok(!bounded.includes("No documents are missing"),"Coverage discloses the scope of the score without labeling candidate prose as an error");
  assert.ok((await scopeFor(null)).includes("No original business grader returned a score"));
  assert.ok(!(await scopeFor(1,true)).includes("without an original content score"),"An older unknown rule might have evaluated that field");
  const inspect=async(kind:string)=>{
    await click(".agent-trace [data-journey-kind="+kind+"]");
    return String(await js("document.querySelector('.agent-trace [role=tabpanel]:not([hidden])').innerText"));
  };
  assert.ok((await inspect("request")).includes("Request accepted by Hermes"));
  assert.ok((await inspect("answer")).includes("CLOSE"));
  const grade=await inspect("grading");
  for(const term of ["Not assessed","Reference check","Agent action check","LLM judge","The handoff mentions a signed checklist.","Checked output field · disposition"])assert.ok(grade.includes(term),term);
  const tool=await inspect("tool");
  for(const term of ["lookup_packet","Packet register returned","Required signed revision","Signed revisions on file"])assert.ok(tool.includes(term),term);
  assert.ok(!String(await js("document.querySelector('#screen').innerText")).includes("synthetic-host-run-"));
  assert.equal(await js("document.querySelectorAll('.agent-tool-operation').length"),1);
  const exchange='[data-step-panel=tool]:not([hidden]) [data-tool-exchange]';
  assert.equal(await js("document.querySelector("+JSON.stringify(exchange+" [data-trace-exchange-body]")+").childElementCount"),0);
  await click(exchange+">summary");
  await wait(()=>js("document.querySelector("+JSON.stringify(exchange+" [data-trace-exchange-body]")+")?.innerText.includes('RC-71')"),"Open the recorded owner fields using the common tool reader");
  assert.match(String(await js("document.querySelector("+JSON.stringify(exchange+" [data-trace-exchange-body]")+").innerText")),/does not include the arguments/);
  await click('.agent-tool-follow [data-journey-target]:last-child');
  await wait(()=>js("document.activeElement?.dataset.journeyKind==='answer' && document.querySelector('[data-step-panel=answer]:not([hidden])')?.textContent.includes('CLOSE')"),
    "Review the saved decision from the actual tool inspector");
  assert.equal(await js("document.querySelector('[data-trace-exchange-body]').childElementCount"),0,"Leaving the customer tool clears the shared reader");
  await inspect("tool");await verifyToolJourneyEvidence(ui);
  const unpaired=await js("recordedOperations({traceCoverage:'partial',actions:[{seq:1,tool:'lookup',phase:'started'},{seq:2,tool:'lookup',phase:'started'},{seq:3,tool:'lookup',phase:'completed'}]}).length");
  assert.equal(unpaired,3);
  const path=(receipt:string)=>js("agentJourney('test',{agent:"+receipt+"},{provider:'hermes'},'','','Unscored',true)");
  const missing=String(await path("{provider:'hermes',traceCoverage:'unavailable',sessionKey:'s',actions:[],status:'interrupted'}"));
  assert.ok(missing.includes("did not supply tool events") && !missing.includes("reported no tool calls") && !missing.includes(">Final answer<"));
  const zero=String(await path("{provider:'hermes',traceCoverage:'complete',sessionKey:'s',status:'completed',actions:[{seq:1,tool:'read',phase:'completed',durationMs:0}]}"));
  assert.ok(zero.includes("Duration unreported") && !zero.includes("0 ms reported"));
  const matching=String(await js("agentJourney('test',{agent:{provider:'hermes',traceCoverage:'complete',sessionKey:'s',servedRevision:'digest',status:'completed',actions:[{seq:1,tool:'read',phase:'completed',durationMs:0,durationSource:'event-interval'}]}},{provider:'hermes',revision:'digest'},'','','Unscored',true)"));
  assert.ok(matching.includes("Same recorded timestamp") && !matching.includes("0 ms") && !matching.includes("Owner deployment revision"));
  const uncertain=await js("agentActivitySteps({turns:[{turn:1}],retries:[{attempt:3,phase:'started'}],actions:[{seq:5,tool:'lookup',phase:'started',turn:2}]},'Pi').unplaced.map(s=>s.kind)");
  assert.deepEqual(uncertain,["tool","retry"]);
  const lateId=String(await path("{provider:'hermes',traceCoverage:'complete',sessionKey:'s',status:'completed',actions:[{seq:1,tool:'read',phase:'started'},{seq:2,tool:'read',phase:'completed',callId:'end-only-id'}]}"));
  assert.ok(lateId.includes("end-only-id"));
  const historical=String(await js("agentJourney('history',{dispatchState:'interrupted'},{provider:'hermes'},'','','Unscored',true)"));
  assert.ok(historical.includes("Acceptance unconfirmed") && !historical.includes("No dispatch recorded"));
  const ownerTime=(second:number)=>new Date(second*1000).toISOString();
  const sequenceFor=(start:number|null,end:number|null)=>js("agentActivitySteps("+JSON.stringify({
    turns:[{turn:1,startedAt:ownerTime(99),finishedAt:ownerTime(100)},{turn:2,startedAt:ownerTime(106)}],
    actions:[{seq:1,turn:1,tool:"lookup",phase:"started",callId:"id",at:start===null?undefined:ownerTime(start)},
      {seq:2,turn:1,tool:"lookup",phase:"completed",callId:"id",at:end===null?undefined:ownerTime(end)}],
    retries:[{attempt:1,phase:"started",at:ownerTime(102)}]
  })+",'Pi')");
  const order=z.object({steps:z.array(z.object({kind:z.string()})),unplaced:z.array(z.object({kind:z.string()}))});
  for(const [start,end,expected] of [[100,101,["model","tool","retry","model"]],[103,104,["model","retry","tool","model"]]] as const){
    assert.deepEqual(order.parse(await sequenceFor(start,end)).steps.map(s=>s.kind),expected);
  }
  for(const [start,end] of [[101,104],[101,102],[null,null]] as const){
    const trace=order.parse(await sequenceFor(start,end));
    assert.deepEqual(trace.unplaced.map(s=>s.kind),["retry"]);
  }
  const directory=process.env.DASH_AGENT_CASE_SCREENSHOTS;
  const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes("index.html"));
  assert.ok(win);
  const size=win.getContentSize();
  const appearance=await js("document.documentElement.dataset.appearance");
  try {
    for(const [width,theme] of [[1280,"light"],[1280,"dark"],[390,"light"],[390,"dark"]] as const){
      win.setMinimumSize(320,480);win.setContentSize(width,850);
      await js("document.querySelector('#appearance input[value="+theme+"]').click()");
      await wait(()=>js("getComputedStyle(document.documentElement).colorScheme==="+JSON.stringify(theme)),"Opening the selected appearance");
      await wait(()=>js("window.innerWidth<="+width),"Trace layout has resized");
      assert.ok(await js("document.documentElement.scrollWidth<=window.innerWidth+1"),"No horizontal overflow at "+width);
      await js("document.querySelector('[data-journey-kind=tool]').focus()");
      win.webContents.sendInputEvent({type:"keyDown",keyCode:"End"});
      win.webContents.sendInputEvent({type:"keyUp",keyCode:"End"});
      await wait(()=>js("document.activeElement?.getAttribute('data-journey-kind')==='grading' && document.activeElement.getAttribute('aria-selected')==='true'"),"Keyboard selects the final grading step");
      await inspect("tool");
      assert.ok(await js("document.querySelector('[data-step-panel=tool]:not([hidden])').getBoundingClientRect().width>120"));
      if(directory){
        mkdirSync(directory,{recursive:true});
        await js("document.querySelector('#screen').scrollTo(0,0);new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
        writeFileSync(join(directory,"case-"+width+"-"+theme+".png"),(await win.webContents.capturePage()).toPNG());
        await js("document.querySelector('.agent-trace').scrollIntoView({block:'start'});new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
        writeFileSync(join(directory,"tool-trace-"+width+"-"+theme+".png"),(await win.webContents.capturePage()).toPNG());
      }
    }
  }finally{
    win.setContentSize(size[0],size[1]);await js("document.querySelector('#appearance input[value="+(appearance==="dark"?"dark":"light")+"]').click()");
  }
  await inspect("grading");await click(judgeLink);
  await wait(()=>js("!!document.querySelector('[data-expert-feedback]')"),"Open the selected judge’s original receipt");
  const form="[data-expert-feedback]";
  for(const target of ["judge","agent"]){
    await fill(form+" [name=target]",target);await fill(form+" [name=reviewer]","Synthetic case reviewer");
    await fill(form+" [name=reason]",target==="judge"?"Mentioning a checklist cannot earn decision credit.":"The returned handoff closed a packet missing the required signed revision.");
    if(target==="judge")await fill(form+" [name=expectedScore]","0");
    await fill(form+" [name=nextTest]","Compare the fixed and unchanged version with a complete and an incomplete packet.");
    await click(form+" button[type=submit]");
    await wait(()=>js("document.querySelectorAll('.expert-notes li').length==="+(target==="judge"?1:2)),"Save human feedback for "+target);
  }
  await route(caseRoute);
  await wait(()=>js("document.querySelector("+JSON.stringify(judgeLink)+")?.textContent.includes('SME feedback')"),"Original judge links to both local human feedback targets");
  const label=String(await js("document.querySelector("+JSON.stringify(judgeLink)+").textContent"));
  assert.ok(label.includes("AI judge") && label.includes("Agent"));
  assert.equal(await js("document.querySelector("+JSON.stringify(judgeLink)+").closest('li').querySelector('[data-verdict]').textContent"),"Passed");
  const summary=await js("window.dash.detail("+JSON.stringify(runId)+").then(r=>r.smeFeedbackTargets)");
  assert.ok(Array.isArray(summary) && summary.length===2 && !JSON.stringify(summary).includes("Synthetic case reviewer"));
  await route("run/"+skippedId+"/0");
  await wait(()=>js("document.querySelector('.agent-case-card')?.textContent.includes('operator continued')"),"The original skipped judge stays unscored after a later grade");
  await click(".agent-followup details summary");
  const regrade=String(await js("Array.from(document.querySelectorAll('.agent-followup .grade-receipt')).find(row=>row.querySelector('.grade-identity')?.textContent.includes('Commissioning handoff'))?.innerText"));
  for(const expected of ["Commissioning handoff","100%","The handoff mentions a signed checklist."])assert.ok(regrade.includes(expected),expected+" in "+regrade);
  assert.equal(admissions,2);assert.equal(judgments,2);
}
