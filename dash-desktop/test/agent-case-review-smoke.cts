import assert from "node:assert/strict";
import {mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {mock} from "node:test";
import {BrowserWindow} from "electron";
import {Bench} from "../lib/bench.cjs";
import type {AgentCandidate,LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

interface CaseWindow {
  profile:string;
  route:(name:string)=>Promise<void>;
  click:(selector:string)=>Promise<void>;
  fill:(selector:string,value:string)=>Promise<void>;
  wait:(check:()=>unknown,message:string)=>Promise<void>;
  js:(source:string)=>Promise<unknown>;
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
  await route(caseRoute);
  await wait(()=>js("!!document.querySelector("+JSON.stringify(judgeLink)+")"),"Agent detail offers human review of an original passing judge receipt");
  const visible=String(await js("document.querySelector('#screen').innerText"));
  for(const term of ["Request accepted by Hermes","CLOSE","Not assessed","Reference check","Agent action check","LLM judge","lookup_packet","The handoff mentions a signed checklist.","Checked output field · disposition","Packet register returned","Required signed revision C"])assert.ok(visible.includes(term),term);
  assert.ok(!visible.includes("synthetic-host-run-"));
  assert.equal(await js("document.querySelectorAll('.agent-tool-operation').length"),1);
  const unpaired=await js("recordedOperations({traceCoverage:'partial',actions:[{seq:1,tool:'lookup',phase:'started'},{seq:2,tool:'lookup',phase:'started'},{seq:3,tool:'lookup',phase:'completed'}]}).length");
  assert.equal(unpaired,3);
  const missing=String(await js("recordedAgentTrace({traceCoverage:'unavailable',sessionKey:'s',actions:[],status:'completed'},undefined)"));
  assert.ok(missing.includes("did not supply tool events") && !missing.includes("reported no tool calls"));
  const zero=String(await js("recordedAgentTrace({traceCoverage:'complete',sessionKey:'s',status:'completed',actions:[{seq:1,tool:'read',phase:'completed',durationMs:0}]},undefined)"));
  assert.ok(zero.includes("Duration unreported") && !zero.includes("0 ms reported"));
  const matching=String(await js("recordedAgentTrace({traceCoverage:'complete',sessionKey:'s',servedRevision:'digest',status:'completed',actions:[{seq:1,tool:'read',phase:'completed',durationMs:0,durationSource:'event-interval'}]},{revision:'digest'})"));
  assert.ok(matching.includes("Same recorded timestamp") && !matching.includes("0 ms") && !matching.includes("Owner deployment revision"));
  const directory=process.env.DASH_AGENT_CASE_SCREENSHOTS;
  const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes("index.html"));
  assert.ok(win);
  const size=win.getContentSize();
  const appearance=await js("document.documentElement.dataset.appearance");
  try {
    for(const [width,theme] of [[1280,"light"],[390,"dark"]] as const){
      win.setMinimumSize(320,480);win.setContentSize(width,850);
      await js("document.querySelector('#appearance input[value="+theme+"]').click()");
      await wait(()=>js("getComputedStyle(document.documentElement).colorScheme==="+JSON.stringify(theme)),"Opening the selected appearance");
      await wait(()=>js("window.innerWidth<="+width),"Trace layout has resized");
      assert.ok(await js("document.documentElement.scrollWidth<=window.innerWidth+1"),"No horizontal overflow at "+width);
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
  await click(judgeLink);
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
