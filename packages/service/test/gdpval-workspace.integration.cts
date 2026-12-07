import assert from "node:assert/strict";
import {once} from "node:events";
import {createServer} from "node:http";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {z} from "zod";
import {openWorkspace} from "../lib/workspace-service.cjs";
import {gdpvalBootstrapDirectory,gdpvalRevision,gdpvalTaskPins,loadGdpvalTask} from "../lib/gdpval-source.cjs";
import {readGdpvalRubric} from "../lib/gdpval-grading.cjs";
import {opikVersion} from "../lib/graders.cjs";
import {invoke} from "../lib/providers.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import type {UiRunDetail} from "../contracts/index.cjs";
import {opikJudgeRequest} from "./opik-judge-fixture.cjs";
import {inventory,present} from "./runtime-fixtures.cjs";

// These are simulated responses to the pinned public tasks. Published task and rubric text comes only from the verified source.
const answers = new Map<string,{output:string|null;score:number|null}>([
  ["8a7b6fca-60cc-4ae3-b649-971753cbf8b9",{output:"Unload and induct parcels. Divert automation-ready parcels by conveyor to destination chutes. Triage exceptions manually, relabel and rescan them, then manually sort by destination.",score:1}],
  ["1b1ade2d-f9f6-4a04-baa5-aa15012b53be",{output:"At supplier nomination, Finance must sign off. Use electronic approval signatures throughout.",score:4/11}],
  ["15ddd28d-8445-4baa-ac7f-f41372e1344e",{output:null,score:null}],
  ["c7d83f01-2874-4876-b7fd-52582ec99e1a",{output:"Ship a single European closed-form price for every trade.",score:0}],
  ["9e8607e7-a38a-491f-ace1-e5ea7dc477cb",{output:"Latin America macro overview: discuss regional demand and access to capital.",score:null}],
]);
const financeAndSignatures = new Set(["a219e78d-97aa-4d8d-9de6-0ed247d5fd70","9a16c32a-b580-4360-bda6-fbd1d6c50870"]);
const candidate:LocalCandidate={kind:"model",id:"ollama/candidate",model:"candidate",provider:"ollama",loaded:true};
const judge:LocalCandidate={...candidate,id:"ollama/independent-reviewer",model:"independent-reviewer"};
const messagesSchema=z.array(z.object({role:z.string(),content:z.string()}));
const requestSchema=z.object({model:z.string(),messages:messagesSchema});
type Evidence={id:string;prompt:string;items:{id:string;criterion:string;points:number}[];originalCount:number};

test("all five verified GDPval tasks pass through the public workspace, Ollama wire and native Opik G-Eval", {timeout:180_000}, async t=>{
  assert.deepEqual(new Set(gdpvalTaskPins.map(pin=>pin.taskId)),new Set(answers.keys()));
  // A cold cache must download the original row and pass its pinned digest. A failed fetch fails this integration check.
  for(const pin of gdpvalTaskPins)await loadGdpvalTask(pin.taskId,gdpvalBootstrapDirectory);
  const evidence=new Map<string,Evidence>();
  const submissions:string[]=[],steps:string[]=[],scores:string[]=[];
  const unexpected:unknown[]=[];
  const server=createServer(async(req,res)=>{
    try{
      if(req.method==="GET" && req.url==="/api/ps"){res.end(JSON.stringify({models:[]}));return;}
      assert.equal(req.method,"POST");assert.equal(req.url,"/api/chat");
      let json="";for await(const chunk of req)json+=chunk;
      const body=requestSchema.parse(JSON.parse(json));
      let output:string;
      if(body.model===candidate.model){
        const row=present([...evidence.values()].find(row=>body.messages.at(-1)?.content===row.prompt));
        // The complete candidate request contains only the reviewed public prompt plus DASH's written-delivery instruction.
        assert.deepEqual(body.messages,[{role:"user",content:row.prompt}]);
        submissions.push(row.id);
        const answer=present(answers.get(row.id));
        if(answer.output===null){res.writeHead(503).end("synthetic candidate unavailable");return;}
        output=answer.output;
      }else{
        assert.equal(body.model,judge.model);
        const stage=present(opikJudgeRequest(body.messages));
        const message=present(body.messages.at(-1)).content;
        const matches=[...evidence.values()].flatMap(row=>row.items.filter(item=>message.includes("Score exactly this checkpoint: "+item.criterion)).map(item=>({row,item})));
        assert.equal(matches.length,1,"Each G-Eval request must contain one selected published checkpoint.");
        const [{row,item}]=matches,answer=present(answers.get(row.id));
        if(stage.stage==="geval-steps"){
          steps.push(item.id);output="Compare the single published criterion with the submitted answer.";
        }else{
          scores.push(item.id);
          assert.deepEqual(stage.evidence,{input:[{role:"user",content:row.prompt}],output:answer.output});
          if(answer.score===null){res.writeHead(429,{"Retry-After":"0"}).end("synthetic judge busy");return;}
          const met=answer.score===1 || financeAndSignatures.has(item.id);
          output=JSON.stringify({score:met?10:0,reason:met?"The answer supplies the required content.":"The answer omits this requirement."});
        }
      }
      res.end(JSON.stringify({model:body.model,message:{role:"assistant",content:output},done:true,done_reason:"stop"})+"\n");
    }catch(error){unexpected.push(error);res.writeHead(500).end();}
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  t.after(()=>{server.closeAllConnections();return new Promise<void>(resolve=>server.close(()=>resolve()));});
  const address=server.address();assert.ok(address && typeof address==="object");
  const fetchLocal=globalThis.fetch;
  let offline=false;
  t.mock.method(globalThis,"fetch",(input:RequestInfo|URL,init?:RequestInit)=>{
    if(offline){unexpected.push("Network access during offline reopen");throw Error("Offline");}
    const url=new URL(String(input));
    assert.ok(url.hostname==="127.0.0.1" || url.hostname==="localhost");
    assert.ok(url.pathname==="/api/chat" || url.pathname==="/api/ps");
    return fetchLocal("http://127.0.0.1:"+address.port+url.pathname,init);
  });
  const profileDirectory=mkdtempSync(join(tmpdir(),"dash-gdpval-workspace-"));
  const options={profileDirectory,backgroundProcessing:false,adapters:{discover:async()=>[inventory([candidate,judge])],invoke}};
  t.after(()=>rmSync(profileDirectory,{recursive:true,force:true}));
  const runs=new Map<string,UiRunDetail>();
  const workspace=openWorkspace(options);
  try{
    await workspace.invoke("refresh");
    await workspace.invoke("setCaseConcurrency",{mode:"manual",limit:2});
    const catalog=await workspace.invoke("gdpvalCatalog");
    assert.equal(catalog.length,3);
    for(const collection of catalog){
      const reviewed:{taskId:string;reviewDigest:string}[]=[];
      for(const task of collection.tasks){
        const source=await workspace.invoke("previewGdpvalTask",{collectionId:collection.id,taskId:task.id});
        const pin=present(gdpvalTaskPins.find(pin=>pin.taskId===task.id));
        assert.equal(source.status,"ready");assert.equal(source.revision,gdpvalRevision);
        assert.equal(source.occupation,pin.occupation);assert.equal(source.sourceRow,pin.rowIndex);
        assert.equal(source.publishedRubric?.length,pin.originalRubricCount);
        assert.deepEqual(source.rubricItems?.map(item=>item.id),pin.rubricItemIds);
        reviewed.push({taskId:task.id,reviewDigest:present(source.reviewDigest)});
      }
      const loaded=await workspace.invoke("loadGdpvalExample",{mode:"dataset",collectionId:collection.id,scope:"occupation",reviewed});
      const dataset=await workspace.invoke("dataset",loaded.datasetId);
      for(const row of dataset.rows){
        const rubric=readGdpvalRubric(row.reference),pin=present(gdpvalTaskPins.find(pin=>pin.taskId===row.case_id));
        assert.equal(rubric.taskId,row.case_id);assert.equal(rubric.revision,gdpvalRevision);
        assert.equal(z.object({sha256:z.string()}).parse(row.source_locator).sha256,pin.sha256);
        const source=await workspace.invoke("previewGdpvalTask",{datasetId:loaded.datasetId,taskId:row.case_id});
        assert.deepEqual(rubric.items,source.rubricItems);assert.equal(rubric.totalItems,source.totalRubricItems);
        const prompt=present(row.prompt);
        assert.ok(prompt.startsWith(present(source.prompt)));
        for(const item of rubric.items){assert.ok(!prompt.includes(item.id));assert.ok(!prompt.includes(item.criterion));}
        evidence.set(row.case_id,{id:row.case_id,prompt,items:rubric.items,originalCount:rubric.totalItems});
      }
      const id=await workspace.invoke("start",{mode:"dataset",datasetId:loaded.datasetId,candidateIds:[candidate.id],graderIds:loaded.graderIds,caseJudgeId:judge.id,animation:false});
      await workspace.waitForRun(id);
      const detail=await workspace.invoke("detail",id);
      assert.deepEqual(unexpected,[]);
      assert.equal(detail.manifest.caseExecution?.limit,Math.min(2,dataset.rows.length));
      assert.deepEqual(new Set(detail.manifest.caseIds),new Set(reviewed.map(r=>r.taskId)));
      const grader=present(detail.manifest.graders.find(g=>g.id.startsWith("gdpval-content-v1/")));
      assert.equal(grader.type,"opik");assert.equal(grader.judge?.id,judge.id);
      assert.equal(z.object({opikEngine:z.string()}).parse(grader).opikEngine,opikVersion);
      const metric=present(detail.report?.metrics.find(metric=>metric.id===grader.id));
      assert.equal(metric.method,"opik-judge");
      for(const id of detail.manifest.caseIds){
        const row=present(detail.results.find(result=>result.caseId===id)),answer=present(answers.get(id)),item=present(evidence.get(id));
        assert.equal(row.candidateId,candidate.id);
        assert.deepEqual(row.dispatchedMessages,[{role:"user",content:item.prompt}]);
        assert.equal(row.output,answer.output);
        const reported=present(metric.caseScores?.find(c=>c.caseId===id)?.values.find(v=>v.candidateId===candidate.id));
        assert.equal(reported.score,answer.score);
        assert.equal(reported.pass,answer.score===null?null:answer.score>=grader.threshold);
        const grade=detail.assessments.find(g=>g.caseId===id && g.graderId===grader.id);
        const attemptedScores=scores.filter(caseItem=>item.items.some(x=>x.id===caseItem));
        const attemptedSteps=steps.filter(caseItem=>item.items.some(x=>x.id===caseItem));
        assert.deepEqual(attemptedSteps,attemptedScores);
        if(answer.output===null){
          assert.ok(row.error);assert.equal(attemptedScores.length,0);assert.equal(grade?.value??null,null);continue;
        }
        assert.equal(row.error,null);
        assert.ok(grade);assert.equal(grade.version,grader.version);assert.equal(grade.judge,judge.id);
        if(answer.score===null){
          assert.deepEqual(attemptedScores,[item.items[0].id]);assert.equal(grade.value,null);assert.equal(grade.pass,null);
          assert.deepEqual(grade.rateLimit,{operation:"judge_submission",status:429,retryAfterMs:0});continue;
        }
        assert.deepEqual(attemptedScores,item.items.map(x=>x.id));
        assert.equal(z.object({evaluator:z.string()}).parse(grade).evaluator,opikVersion);
        assert.equal(grade.value,answer.score,grade.reason);assert.equal(grade.pass,answer.score>=grader.threshold);
        assert.ok(grade.reason.includes(item.items.length+" of "+item.originalCount+" published criteria"));
        for(const check of item.items)assert.ok(grade.reason.includes(check.id));
      }
      runs.set(id,detail);
    }
    assert.deepEqual([...submissions].sort(),[...answers.keys()].sort());
    assert.equal(runs.size,3);
    evidence.clear();
    for(const collection of catalog){
      const selected=collection.tasks.filter(task=>task.writtenTitle);
      const reviewed=await Promise.all(selected.map(async task=>{
        const preview=await workspace.invoke("previewGdpvalTask",{collectionId:collection.id,taskId:task.id,format:"written"});
        const pin=present(gdpvalTaskPins.find(p=>p.taskId===task.id)?.writtenQuestion);
        assert.equal(preview.prompt,pin.prompt);
        assert.deepEqual(preview.rubricItems?.map(item=>item.id),pin.rubricItemIds);
        assert.ok(preview.publishedPrompt && preview.publishedPrompt!==preview.prompt);
        evidence.set(task.id,{id:task.id,prompt:pin.prompt,items:present(preview.rubricItems),originalCount:present(preview.totalRubricItems)});
        return {taskId:task.id,reviewDigest:present(preview.reviewDigest)};
      }));
      const loaded=await workspace.invoke("loadGdpvalExample",{mode:"dataset",collectionId:collection.id,scope:"occupation",format:"written",reviewed});
      const id=await workspace.invoke("start",{mode:"dataset",datasetId:loaded.datasetId,candidateIds:[candidate.id],graderIds:[],caseJudgeId:judge.id,animation:false});
      await workspace.waitForRun(id);
      const detail=await workspace.invoke("detail",id);
      assert.deepEqual(new Set(detail.manifest.caseIds),new Set(selected.map(task=>task.id)));
      for(const row of detail.results)assert.deepEqual(row.dispatchedMessages,[{role:"user",content:present(evidence.get(row.caseId)).prompt}]);
      runs.set(id,detail);
    }
    assert.equal(submissions.length,9);assert.equal(runs.size,6);
  }finally{await workspace.close();}
  offline=true;
  const readback=openWorkspace({...options,adapters:{discover:async()=>assert.fail("Offline read attempted discovery"),invoke:async()=>assert.fail("Offline read attempted inference")}});
  try{
    for(const [id,saved] of runs){
      const reopened=await readback.invoke("detail",id);
      assert.deepEqual(reopened.manifest,saved.manifest);assert.deepEqual(reopened.report,saved.report);
      assert.deepEqual(reopened.assessments,saved.assessments);assert.deepEqual(reopened.results,saved.results);
    }
    assert.deepEqual(unexpected,[]);
    t.diagnostic(runs.size+" occupation runs across published and adapted formats, "+submissions.length+" candidate submissions, "+
      steps.length+" G-Eval step requests and "+scores.length+" G-Eval scoring requests, all reports reopened offline.");
  }finally{await readback.close();}
});
