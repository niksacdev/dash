import {fixtureScene} from "./noise-fixture.cjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {alpamayoVqa} from "../lib/alpamayo-contract.cjs";
import {Bench,replayCandidate} from "../lib/bench.cjs";
import {hash} from "../lib/content-hash.cjs";
import {decodeApprovedPrompt} from "../lib/outcome-contracts.cjs";
import type {DatasetCase,StartRun} from "../lib/run-types.cjs";
import type {LocalCandidate,RuntimeAdapters} from "../lib/runtime-types.cjs";
import {WorkbenchDrafts} from "../lib/workbench-drafts.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

const pictures={
  red:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  blue:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC",
};
function save(bench:Bench,colors:(keyof typeof pictures)[]){
  return bench.visualEvidence.save({kind:"images",frames:colors.map(color=>({bytes:Buffer.from(pictures[color],"base64")}))},
    // Isolate dispatch from the native JPEG encoder, which the Electron workflow exercises.
    buffer=>Buffer.concat([Buffer.from([255,216]),createHash("sha256").update(buffer).digest(),Buffer.from([255,217])]));
}
function runtime(){
  const models:LocalCandidate[]=["one","two"].map(model=>({provider:"lmstudio",kind:"model",id:"lmstudio/"+model,model,loaded:true,vision:true,revision:"fixture",maxOutputTokens:512}));
  const calls:{model:string;task:string;frames?:string[];outputCap?:number}[]=[];
  const counts:string[]=[];
  const adapters:RuntimeAdapters={
    discover:async()=>[inventory(models.map(item=>({...item})))],
    checkInputBudget:async({messages})=>{counts.push(JSON.stringify(messages));return {tokens:12,contextTokens:1024,source:"text-only test tokenizer"};},
    invoke:async(candidate,messages,options)=>{
      calls.push({model:candidate.id,task:JSON.stringify(messages),frames:options.visualFrames?.map(frame=>{
        const digest=createHash("sha256").update(Buffer.from(frame.dataUrl.split(",")[1],"base64")).digest("hex");
        assert.equal(digest,frame.sha256);return digest;
      }),outputCap:options.maxTokens});
      return reply("red",{input_tokens:27,output_tokens:1},"stop");
    },
  };
  return {models,adapters,calls,counts};
}
function dataset(bench:Bench){
  return bench.importRows("reference","Receiving scenes",["scene","text"].map(case_id=>({
    case_id,prompt:case_id==="scene"?"Describe the signal in this image.":"Name the sign color.",reference:"red",
    sme_rationale:"PRIVATE_SCENE_KEY",dataset_version:"1",split:"development",
  })));
}
async function finish(bench:Bench,request:StartRun){
  const id=await bench.startReviewed(request,async()=>assert.fail("Unexpected judge warning."));
  if(bench.active)await bench.active.done;
  const run=bench.detail(id);
  assert.equal(run.status,"completed",run.manifest.error);
  return run;
}

test("a stored visual source permits a concrete Quick question without scene authorship or score generation",async t=>{
  const {models,adapters}=runtime(),calls:string[]=[];
  models[0]={...models[0],id:"lmstudio/lfm3-test",model:"lfm3-test"};
  adapters.invoke=async(_model,messages)=>{
    calls.push(JSON.stringify(messages));
    if(messages[1]?.content.includes('"businessTask"'))return reply(JSON.stringify({colleagueQuestion:"Which lane in the supplied image contains the orange traffic cone?"}));
    return reply(JSON.stringify(fixtureScene(JSON.parse(messages[1].content))));
  };
  const bench=new Bench(":memory:",adapters,withoutPower);t.after(()=>bench.db.close());await bench.refresh();
  const receipt=await save(bench,["blue"]);
  const input={mode:"quick",workflowVersion:2,domain:"Manufacturing",
    objective:"Which lane contains the orange traffic cone in the supplied image? Reply with one word: left, right, none, or unknown."};
  const visual={...input,visualEvidenceId:receipt.evidenceId};
  assert.throws(()=>bench.generateQuickPrompt({...input,visualEvidenceId:"f".repeat(64)}),/missing or has changed/);
  const prompt=await bench.generateQuickPrompt(visual);
  assert.ok("draftId" in prompt);
  assert.equal(prompt.prompt,input.objective);assert.equal(prompt.promptRationale?.kind,"retained");
  assert.equal(prompt.designer,null);assert.equal(prompt.criteriaStage,"pending");assert.deepEqual(prompt.metrics,[]);
  const vague=await bench.generateQuickPrompt({...visual,objective:"Test our robot"});
  assert.ok("draftId" in vague);assert.match(vague.prompt,/robot.*\?/i);assert.equal(vague.simulation?.scene?.inferred,true);
  const answered=await bench.generateQuickPrompt({...visual,objective:"Test our robot",planningAnswers:[{missing:"decision",answer:input.objective}]});
  assert.ok("draftId" in answered);assert.equal(answered.prompt,"Test our robot\n\n"+input.objective);assert.equal(answered.criteriaStage,"pending");
  assert.equal(calls.length,1,"The explicit visual question is retained; only the vague task needs a scene selection");
  for(const request of [{...input,hasVerifiedVisualEvidence:true},{...visual,difficulties:["ambiguity"]}]){
    const result=await bench.generateQuickPrompt(request);assert.ok("draftId" in result);
    assert.match(result.prompt,/Which lane in the supplied image contains the orange traffic cone/);assert.deepEqual(result.metrics,[]);
  }
  assert.equal(calls.length,5,"The scene planner and request writer prepare each review without invoking a scorer");
  assert.ok(calls.every(call=>!call.includes(receipt.evidenceId) && !call.includes("data:image")));
});

test("both dataset lanes receive the same ordered pixels, mixed text cases use the text tokenizer, and saved case reruns survive restart",async t=>{
  const directory=mkdtempSync(join(tmpdir(),"dash-visual-run-"));t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const file=join(directory,"test.db"),{models,adapters,calls,counts}=runtime();
  let bench=new Bench(file,adapters,withoutPower);t.after(()=>bench.db.close());
  await bench.refresh();
  const datasetId=dataset(bench),frames=await save(bench,["red","blue"]);
  const setup:StartRun={mode:"dataset",datasetId,candidateIds:models.map(m=>m.id),datasetScorer:"exact-reference",outputCap:64};
  const links=[{caseId:"scene",evidenceId:frames.evidenceId}];
  const draftId=randomUUID(),draft={mode:"dataset",datasetId,approvedId:null,preparedId:null,parentId:null,sourceRunId:null,
    objective:"",metrics:"",domain:"Manufacturing",chosenMetrics:null,criteria:"",inputCap:"",outputCap:"64",structuredOutput:false,
    variant:false,reviewPrompt:"",reviewMetrics:"",reviewSchema:"",reviewInput:"",lanes:setup.candidateIds,graderIds:[],measures:[],
    designed:false,inspectionOnly:false,scorer:"exact-reference",caseJudgeId:"",weights:null,visualEvidence:links};
  new WorkbenchDrafts(bench.db,bench.workflow).save({id:draftId,revision:0,body:draft});
  const run=await finish(bench,{...setup,visualEvidence:links,launchRequestId:randomUUID()});
  assert.deepEqual(run.manifest.visualEvidence,[{caseId:"scene",...frames}]);
  assert.equal(calls.length,4);
  for(const model of models){
    const requests=calls.filter(call=>call.model===model.id);
    assert.deepEqual(requests.find(call=>call.task.includes("signal"))?.frames,frames.frames.map(f=>f.sha256));
    assert.equal(requests.find(call=>call.task.includes("sign color"))?.frames,undefined);
  }
  assert.ok(calls.every(call=>call.outputCap===64 && !call.task.includes("PRIVATE_SCENE_KEY") && !call.task.includes("red")));
  assert.equal(counts.length,2);assert.ok(counts.every(request=>request.includes("sign color")));
  assert.ok(run.results.filter(r=>r.caseId==="scene").every(r=>r.guardrail?.status==="unverified" && r.guardrail.inputTokens===null && r.telemetry?.input_tokens===27));
  assert.doesNotMatch(JSON.stringify(bench.exportRun(run.manifest.id)),/data:image|base64/);

  bench.db.close();bench=new Bench(file,adapters,withoutPower);await bench.refresh();
  assert.deepEqual(new WorkbenchDrafts(bench.db,bench.workflow).open(draftId).body.visualEvidence,links);
  const repeat=await finish(bench,{...setup,parentId:run.manifest.id,caseId:"scene",candidateIds:[models[0].id]});
  assert.deepEqual(repeat.manifest.visualEvidence,run.manifest.visualEvidence);
  const plain=await finish(bench,setup);
  assert.equal(plain.manifest.visualEvidence,undefined);
  assert.equal(plain.manifest.caseSetHash,hash(bench.dataset(datasetId).rows));
  const reversed=await save(bench,["blue","red"]);
  const changed=await finish(bench,{...setup,lineageParentId:run.manifest.id,visualEvidence:[{caseId:"scene",evidenceId:reversed.evidenceId}]});
  assert.equal(changed.lineage?.seriesId,run.lineage?.seriesId);
  assert.notEqual(changed.manifest.caseSetHash,run.manifest.caseSetHash);
  assert.notEqual(changed.manifest.promptHash,run.manifest.promptHash);
});

test("invalid case references, strict visual input caps, unavailable candidates and corrupt frame bytes fail before inference",async t=>{
  const {models,adapters,calls}=runtime(),bench=new Bench(":memory:",adapters,withoutPower);t.after(()=>bench.db.close());
  await bench.refresh();const datasetId=dataset(bench),frames=await save(bench,["red","blue"]);
  const link={caseId:"scene",evidenceId:frames.evidenceId};
  const setup:StartRun={mode:"dataset",datasetId,candidateIds:models.map(m=>m.id),datasetScorer:"exact-reference",visualEvidence:[link]};
  assert.throws(()=>bench.start({...setup,inputCap:50}),/strict input token limit/i);
  assert.throws(()=>bench.start({...setup,visualEvidence:[link,link]}),/one saved visual attachment/);
  assert.throws(()=>bench.start({...setup,visualEvidence:[{...link,caseId:"other"}]}),/different case/);
  assert.throws(()=>bench.start({...setup,visualEvidence:[{...link,evidenceId:"f".repeat(64)}]}),/missing or has changed/);
  const bundled=bench.list().datasets.find(s=>s.pack!=="reference");assert.ok(bundled);
  assert.throws(()=>bench.start({mode:"dataset",datasetId:bundled.id,candidateIds:[replayCandidate.id],
    visualEvidence:[{...link,caseId:bench.dataset(bundled.id).rows[0].case_id}]}),/visual evidence requires|visual candidates|vision model/i);
  models[1].loaded=false;
  await assert.rejects(bench.startReviewed(setup,async()=>true),/load|unavailable/i);
  models[1].loaded=true;models[1].vision=false;await bench.refresh();
  assert.throws(()=>bench.start(setup),/text only/i);
  models[1].vision=true;await bench.refresh();
  bench.db.prepare("UPDATE visual_frames SET bytes=x'00000000' WHERE sha256=?").run(frames.frames[1].sha256);
  await assert.rejects(bench.startReviewed(setup,async()=>true),/missing or has changed/);
  assert.equal(calls.length,0);assert.equal(bench.list().runs.length,0);
});

test("Quick repeat pins the source evidence, an offline retry returns the recorded run and a changed request cannot reuse its launch ID",async t=>{
  const {models,adapters,calls}=runtime(),bench=new Bench(":memory:",adapters,withoutPower);t.after(()=>bench.db.close());
  await bench.refresh();const frames=await save(bench,["red"]);
  const approved=decodeApprovedPrompt({id:randomUUID(),familyId:randomUUID(),version:1,title:"Obstruction review",mode:"quick",
    domain:"Manufacturing",prompt:"Which lane contains the obstruction?",objective:"Identify the obstruction.",metrics:[],requirements:[]});
  t.mock.method(bench.workflow,"get",()=>approved);
  const base:StartRun={mode:"quick",candidateIds:models.map(m=>m.id),approvedPromptId:approved.id};
  const request={...base,launchRequestId:randomUUID(),visualEvidence:[{caseId:"prompt",evidenceId:frames.evidenceId}],inspectionOnly:true as const};
  const baseline=await finish(bench,request);
  const strict={...base,repeatOf:baseline.manifest.id,repeatRequestId:randomUUID()};
  assert.throws(()=>bench.start({...strict,visualEvidence:[]}),/uses the visual evidence pinned/);
  const next=await finish(bench,strict);
  assert.equal(next.lineage?.seriesId,baseline.lineage?.seriesId);
  assert.equal(next.manifest.caseSetHash,baseline.manifest.caseSetHash);
  assert.equal(next.manifest.promptHash,baseline.manifest.promptHash);
  assert.deepEqual(next.manifest.visualEvidence,baseline.manifest.visualEvidence);
  bench.servers=[];
  assert.equal(await bench.startReviewed(strict,async()=>assert.fail("already launched")),next.manifest.id);
  assert.equal(await bench.startReviewed(request,async()=>assert.fail("already launched")),baseline.manifest.id);
  assert.throws(()=>bench.start({...request,visualEvidence:[]}),/different setup/);
  assert.equal(calls.length,4);
});

test("the pinned Alpamayo operation admits a single image and rejects unsupported settings, history or incomplete camera coverage",async t=>{
  const {models,adapters,calls}=runtime();
  const vehicle:LocalCandidate={provider:"alpamayo",kind:"model",model:alpamayoVqa.model,id:"alpamayo/"+alpamayoVqa.model,
    revision:alpamayoVqa.checkpoint,maxOutputTokens:alpamayoVqa.maxOutputTokens,loaded:true,vision:true};
  adapters.discover=async()=>[inventory(models),inventory([vehicle],"alpamayo")];
  const invoke=adapters.invoke;
  adapters.invoke=async(candidate,messages,options)=>{
    if(candidate.provider==="alpamayo"){
      assert.equal(options.sampling,undefined);assert.equal(options.maxTokens,512);
    }
    return invoke(candidate,messages,options);
  };
  const bench=new Bench(":memory:",adapters,withoutPower);t.after(()=>bench.db.close());
  await bench.refresh();
  const datasetId=dataset(bench),one=await save(bench,["red"]),two=await save(bench,["red","blue"]);
  const setup:StartRun={mode:"dataset",datasetId,candidateIds:[vehicle.id,models[0].id],caseId:"scene",datasetScorer:"exact-reference"};
  const visualEvidence=[{caseId:"scene",evidenceId:one.evidenceId}];
  assert.throws(()=>bench.start(setup),/camera evidence/);
  assert.throws(()=>bench.start({...setup,caseId:undefined,visualEvidence}),/every case/);
  assert.throws(()=>bench.start({...setup,visualEvidence:[{caseId:"scene",evidenceId:two.evidenceId}]}),/four synchronized|six.*camera/i);
  assert.throws(()=>bench.start({...setup,visualEvidence,sampling:{temperature:0.2}}),/temperature override/);
  const bundled=present(bench.list().datasets.find(row=>row.pack!=="reference"));
  const sample=bench.dataset(bundled.id).rows[0].case_id;
  assert.throws(()=>bench.start({...setup,datasetId:bundled.id,caseId:sample,visualEvidence:[{caseId:sample,evidenceId:one.evidenceId}]}),/required JSON schema/);
  const chat=bench.importRows("reference","History",[{case_id:"scene",reference:"red",dataset_version:"1",split:"development",
    messages:[{role:"user",content:"Where?"},{role:"assistant",content:"On the left."},{role:"user",content:"Which lane?"}]}]);
  assert.throws(()=>bench.start({...setup,datasetId:chat,visualEvidence}),/prior turns/);
  const first:DatasetCase={case_id:"first",prompt:"Describe the lane.",reference:"red",dataset_version:"1",split:"development"};
  const prompt="Which lane?",prefix=prompt+"\n\nCase input:\n",limit=alpamayoVqa.maxTurnCharacters;
  const caseInput="🚦".repeat(limit-prefix.length);
  const second:DatasetCase={...first,case_id:"late",prompt,input:caseInput};
  const evidenceForBoth=[{caseId:"first",evidenceId:one.evidenceId},{caseId:"late",evidenceId:one.evidenceId}];
  const multiple={...setup,caseId:undefined,visualEvidence:evidenceForBoth};
  const tooLong=bench.importRows("reference","Oversized late question",[first,{...second,input:caseInput+"!"}]);
  await assert.rejects(bench.startReviewed({...multiple,datasetId:tooLong},async()=>true),/late .*scene question including its case input.*16,000/);
  const systemTooLong=bench.importRows("reference","Oversized late system",[first,{...second,prompt:undefined,input:undefined,
    messages:[{role:"system",content:"🚦".repeat(limit+1)},{role:"user",content:prompt}]}]);
  assert.throws(()=>bench.start({...multiple,datasetId:systemTooLong}),/late .*system instruction.*16,000/);
  assert.equal(calls.length,0);assert.equal(bench.list().runs.length,0);
  const exact=bench.importRows("reference","Unicode boundary",[first,second]);
  const cameras=["front-left","front-wide","front-right","rear-left","rear-right","front-telephoto"];
  const rigSource=await save(bench,Array.from({length:24},(_,index)=>index%2?"red":"blue"));
  const metadata=cameras.flatMap((camera,c)=>[0,100,200,300].map((timestampMs,i)=>({index:4*c+i,camera,timestampMs})));
  const wrong=bench.visualEvidence.revise(rigSource.evidenceId,[metadata[1],metadata[0],...metadata.slice(2)]);
  const right=bench.visualEvidence.revise(rigSource.evidenceId,metadata);
  assert.notEqual(wrong.evidenceId,right.evidenceId);
  const lateRig=(id:string)=>[evidenceForBoth[0],{caseId:"late",evidenceId:id}];
  await assert.rejects(bench.startReviewed({...multiple,datasetId:exact,visualEvidence:lateRig(wrong.evidenceId)},async()=>true),/late .*order the rig/i);
  assert.equal(calls.length,0);assert.equal(bench.list().runs.length,0);
  const checked=await finish(bench,{...multiple,datasetId:exact,visualEvidence:lateRig(right.evidenceId)});
  assert.deepEqual(checked.manifest.visualEvidence?.[1],{caseId:"late",...right});
  const rigCalls=calls.filter(call=>call.task.includes(caseInput));
  assert.equal(rigCalls.length,2);
  for(const call of rigCalls)assert.deepEqual(call.frames,right.frames.map(frame=>frame.sha256));
  calls.length=0;
  const run=await finish(bench,{...setup,visualEvidence});
  assert.equal(calls.length,2);assert.deepEqual(calls[0].frames,calls[1].frames);
  assert.equal(run.manifest.candidates.find(c=>c.id===vehicle.id)?.revision,alpamayoVqa.checkpoint);
});
