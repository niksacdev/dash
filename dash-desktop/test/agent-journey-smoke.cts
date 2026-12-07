import assert from "node:assert/strict";
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {mock} from "node:test";
import {dialog} from "electron";
import {z} from "zod";
import {agentRunReceiptSchema} from "../../packages/service/dist/lib/runtime-types.cjs";
import {agentJourneyCases,journeyGraderName} from "./agent-journey-cases.cjs";
import {agentGateway,attachGrader,type WindowChecks} from "./agent-workflow-smoke.cjs";

const q=JSON.stringify;
const saved=z.object({
  manifest:z.object({candidateScope:z.literal("agents"),caseIds:z.array(z.string()),candidates:z.tuple([z.object({id:z.string(),revision:z.string()})]),
    graders:z.array(z.object({id:z.string(),name:z.string()}))}),
  results:z.array(z.object({caseId:z.string(),candidateId:z.string(),output:z.string(),error:z.null(),score:z.object({pass:z.boolean()}),
    trace:z.object({id:z.string(),runId:z.string(),caseId:z.string(),candidateId:z.string()}),agent:agentRunReceiptSchema})),
  assessments:z.array(z.object({candidate:z.string(),caseId:z.string(),graderId:z.string(),value:z.number().nullable(),pass:z.boolean().nullable()})),
});

export async function verifyAgentJourneyReport(ui:WindowChecks,runId:string) {
  const detail=saved.parse(await ui.js("window.dash.detail("+q(runId)+")"));
  assert.deepEqual(detail.manifest.caseIds,[...agentJourneyCases].map(c=>c.id));
  const [agent]=detail.manifest.candidates;
  const grader=detail.manifest.graders.find(g=>g.name===journeyGraderName);assert.ok(grader);
  assert.equal(detail.results.length,agentJourneyCases.length);
  for(const unique of [detail.results.map(r=>r.trace.id),detail.results.map(r=>r.agent.sessionKey),detail.results.map(r=>r.agent.remoteRunId)]){
    assert.equal(new Set(unique).size,agentJourneyCases.length);
    assert.ok(unique.every(Boolean));
  }
  await ui.route("run/"+runId);
  await ui.click('.agent-development-review [data-finding-kind="tool-failure"] a[href*="/event-"]');
  await ui.wait(()=>ui.exists('.agent-case-card [data-step-panel="tool"]:not([hidden])'),"Open the failed tool directly from the improvement report");
  assert.match(await ui.text("document.querySelector('.agent-case-card [role=tabpanel]:not([hidden])').innerText"),/lookup_policy/);
  await ui.route("run/"+runId);
  await ui.click('.agent-development-review [data-finding-kind="below-threshold"] a[href$="/grading"]');
  await ui.wait(()=>ui.exists('.agent-case-card [data-step-panel="grading"]:not([hidden])'),"Open the scored business miss");
  assert.match(await ui.text("document.querySelector('.agent-case-card [role=tabpanel]:not([hidden])').innerText"),/Below threshold/);
  for(const [index,c] of agentJourneyCases.entries()){
    const row=detail.results.find(r=>r.caseId===c.id);
    assert.ok(row);assert.equal(row.candidateId,agent.id);
    assert.deepEqual([row.trace.runId,row.trace.caseId,row.trace.candidateId],[runId,c.id,agent.id]);
    assert.equal(row.output,c.output);assert.equal(row.score.pass,c.expectPass,"Whole answer reference for "+c.id);
    const scores:typeof detail.assessments=detail.assessments.filter(a=>a.graderId===grader.id && a.caseId===c.id && a.candidate===agent.id);
    assert.deepEqual(scores.map(a=>[a.value,a.pass]),[[Number(c.expectPass),c.expectPass]],"Pinned business decision grade for "+c.id);
    const receipt=row.agent,call={tool:c.tool,callId:"public-lookup"};
    assert.equal(receipt.servedRevision,agent.revision);assert.equal(receipt.runtime?.model,"case-reviewer-fixture");
    assert.equal(receipt.traceCoverage,"complete");
    assert.deepEqual(receipt.actions.map(a=>[a.tool,a.phase]),[[c.tool,"started"],[c.tool,c.toolError?"failed":"completed"]]);
    assert.deepEqual(receipt.actions[0].request,c.packetId?{packet_id:c.packetId}:undefined);
    assert.deepEqual(receipt.actions[1].evidence,c.evidence);
    assert.deepEqual(receipt.turns?.map(t=>[t.turn,t.requestedTools,t.receivedToolResults]),[[1,[call],undefined],[2,undefined,[{...call,error:c.toolError}]]]);

    // Enter each trace via its own response card, including after restarting the main process.
    await ui.route("run/"+runId);
    await ui.fill("[data-response-pager] [name=caseNumber]",String(index+1));
    await ui.click("[data-response-pager] button[type=submit]");
    const card='[data-response-case="'+c.id+'"]';
    await ui.wait(()=>ui.exists(card),"Select recorded report case "+c.id);
    await ui.click(card+' .er-response-actions a[href^="#run/"]');
    await ui.wait(()=>ui.exists(".agent-case-card .agent-trace"),"Open recorded journey for "+c.id);
    const panel=async(kind:string)=>{
      await ui.click(".agent-case-card [data-journey-kind="+kind+"]");
      return ui.text("document.querySelector('.agent-case-card [role=tabpanel]:not([hidden])').innerText");
    };
    const answer=await panel("answer");
    assert.ok(answer.includes(z.object({disposition:z.string()}).parse(JSON.parse(c.output)).disposition),"Report renders actual answer for "+c.id);
    const verdict=await panel("grading");
    assert.ok(verdict.includes(journeyGraderName) && verdict.includes(c.expectPass?"Passed":"Below threshold"),verdict);
    const tool=await panel("tool");
    if(c.handoff){
      assert.ok(tool.includes("Specialist journey") && tool.includes("AP-1001") && tool.includes("Prior payment found") && tool.includes("Result in model turn 2"),tool);
      assert.deepEqual(receipt.actions[0].handoff,c.handoff);
      const selection=await panel("model");
      assert.ok(selection.includes("position 2 of 2") && selection.includes("check_policy"),selection);
    }else assert.ok(tool.includes(c.tool),tool);
    if(c.evidence?.status==="found")assert.ok(tool.includes(c.evidence.packetId) && tool.includes("Signed revisions on file"),tool);
    if(c.evidence?.status==="not_found")assert.ok(tool.includes("No matching packet"),tool);
    if(c.toolError)assert.ok(tool.includes("Tool failed"),tool);
    if(!c.packetId)assert.ok(!tool.includes("Packet register returned"),tool);
  }
}

export async function launchAgentJourneys(ui:WindowChecks):Promise<string>{
  const host=await agentGateway("pi","qa-dataset-session",undefined,true);
  try {
    ui.allowOrigin(host.origin);
    const file=join(ui.profile,"agent-journeys.jsonl");
    writeFileSync(file,agentJourneyCases.map(c=>q({case_id:c.id,split:"development",dataset_version:"1",
      prompt:c.prompt,reference:c.reference,sme_rationale:"PRIVATE SME CONTROL "+c.id})).join("\n"));
    const picker=mock.method(dialog,"showOpenDialog",async()=>({canceled:false,filePaths:[file]}));
    let snapshot:string;
    try{
      snapshot=await ui.text("window.dash.import('reference').then(d=>window.dash.commitImport(d.token,"+q({
        industry:"Cross-industry",family:"Agent decisions",category:"Operations",tags:[],source:"Synthetic",changeNote:"",parentId:null})+"))");
    }finally{picker.mock.restore();}
    const grader=await ui.text("window.dash.saveGrader("+q({name:journeyGraderName,intent:"create",type:"field",threshold:1,
      industry:"Cross-industry",category:"Business decision",criteria:q({outputField:"disposition",referenceField:"disposition"})})+")");
    await ui.reload();
    await ui.click('#work a[href="#eval-agent"]');
    const form="#agent-endpoint-form";
    await ui.reveal(form);await ui.fill(form+" [name=provider]","pi");
    await ui.fill(form+" [name=baseUrl]",host.origin+"/v1");await ui.fill(form+" [name=key]","qa-dataset-session");
    await ui.click(form+" button[type=submit]");
    await ui.wait(()=>ui.exists("[data-agent-version]"),"Discover owner-published deployments");
    const version=await ui.text("state.agentEndpoints.find(a=>a.provider==='pi' && a.flow?.label==='v2').id");
    await ui.click('[data-agent-version="'+version+'"]');await ui.click('[data-agent-launch="dataset"]');await ui.chooseSaved();
    await ui.fill("#pack","reference");await ui.fill("#ds",snapshot);
    await ui.fill("[name=datasetScorer]","exact-reference");
    await attachGrader(ui,grader);
    assert.equal(host.requests.length,0,"Preparing a dataset must not dispatch the agent.");
    await ui.click("[data-picker-submit=dataset]");
    const run=await ui.completedRun(1);
    assert.deepEqual(host.requests.map(r=>r.input).sort(),agentJourneyCases.map(c=>c.prompt).sort());
    assert.ok(host.requests.every(r=>r.profile==="current" && !r.input.includes("PRIVATE SME CONTROL")));
    assert.deepEqual(host.errors,[]);
    await verifyAgentJourneyReport(ui,run.id);
    assert.equal(host.requests.length,agentJourneyCases.length,"Inspecting the report must not redispatch a case.");
    return run.id;
  }finally{ui.allowOrigin();await host.close();}
}
