import assert from "node:assert/strict";
import {test} from "node:test";
import {homedir} from "node:os";
import {join} from "node:path";
import {d1Panel,withAutomotivePanelTask,decodePanelAnswers,nativePanelQuestions,panelDecisionReceipt} from "../lib/automotive-visual-contract.cjs";
import {discover,invoke,loadLocalModel} from "../lib/providers.cjs";
import {discoverD1Panel} from "../lib/d1-panel-provider.cjs";
import {isRecord,ProviderPreflightError,type ChatTurn,type LocalCandidate} from "../lib/runtime-types.cjs";
import {decodeResult} from "../lib/run-decode.cjs";
import type {VisualWireFrame} from "../lib/visual-evidence.cjs";

const model=join(homedir(),".lmstudio","models",d1Panel.checkpoint);
const healthy={status:"healthy",preload_in_progress:false,loaded_models:{decision:{model,model_kind:"decision",adapter:null}}};
const candidate:LocalCandidate={id:d1Panel.id,kind:"model",provider:"d1-omni",model:d1Panel.model,revision:null,vision:true,loaded:true};
const task:ChatTurn[]=[{role:"user",content:withAutomotivePanelTask("Inspect the door.")}];
const frames:VisualWireFrame[]=["AA==","Ag=="].map((data,i)=>({sha256:"a".repeat(64),timestampMs:i*1000,dataUrl:"data:image/jpeg;base64,"+data}));
const answers=()=>Object.fromEntries(Object.keys(nativePanelQuestions()).map(key=>[key,{type:"bool",value:key==="right_scratch",probability:key==="right_scratch"?.85:.15}]));

test("D1 discovery requires the preloaded, unadapted Omni decision checkpoint and returns no private local path",async t=>{
  let decision:{model:string;model_kind:string;adapter:string|null}=healthy.loaded_models.decision,status=healthy.status,loading=false;
  t.mock.method(globalThis,"fetch",async(input:unknown,options:RequestInit)=>{
    assert.equal(input,d1Panel.origin+"/health");assert.equal(options.redirect,"error");
    return Response.json({status,preload_in_progress:loading,loaded_models:{decision}});
  });
  const online=()=>discoverD1Panel(AbortSignal.timeout(5000));
  assert.equal((await online())?.models[0].id,candidate.id);assert.doesNotMatch(JSON.stringify(await online()),new RegExp(homedir()));
  decision={...decision,model_kind:"chat"};assert.equal(await online(),null);
  decision={...healthy.loaded_models.decision,model:model+"-other"};assert.equal(await online(),null);
  decision={...healthy.loaded_models.decision,adapter:"other"};assert.equal(await online(),null);
  decision=healthy.loaded_models.decision;loading=true;assert.equal(await online(),null);
  loading=false;status="unavailable";assert.equal(await online(),null);
});

test("native panel requests use the exact public task and ordered clip bytes; the journal reopens without pixels or a checkpoint path",async t=>{
  let healthChecks=0,requests=0,replyModel=model,ret:unknown=answers();
  t.mock.method(globalThis,"fetch",async(input:unknown,options:RequestInit)=>{
    if(input===d1Panel.origin+"/health"){healthChecks++;return Response.json(healthy);}
    assert.equal(input,d1Panel.origin+"/v1/decisions");assert.equal(options.redirect,"error");requests++;
    const body:unknown=JSON.parse(String(options.body));assert.ok(isRecord(body));
    assert.deepEqual(body,{model,state:{turns:task,frames:["Frame 1 · 0 ms","Frame 2 · 1000 ms"]},questions:nativePanelQuestions(),images:frames.map(f=>f.dataUrl)});
    return Response.json({model:replyModel,answers:ret,usage:{input_tokens:94,output_tokens:0}});
  });
  const options={signal:AbortSignal.timeout(5000),visualFrames:frames};
  const result=await invoke(candidate,task,options);
  assert.deepEqual(JSON.parse(result.output),{findings:[{zone:"right",defect:"scratch"}],unassessable_zones:[]});
  assert.equal(result.panelDecision?.decisions.length,8);
  assert.equal(result.panelDecision?.decisions.find(d=>d.key==="right_scratch")?.probability,.85);
  assert.equal(result.telemetry.input_tokens,94);assert.equal(result.telemetry.output_tokens,0);
  const caseRecord={candidateId:candidate.id,caseId:"panel",trace:{id:"t",caseId:"panel",candidateId:candidate.id,runId:"r",started:"now",finished:"done",steps:[]},error:null,score:null,...result};
  assert.deepEqual(decodeResult(JSON.stringify(caseRecord)).panelDecision,result.panelDecision);
  assert.ok(!JSON.stringify(caseRecord).includes(homedir()));assert.doesNotMatch(JSON.stringify(caseRecord),/data:image/);
  assert.equal(healthChecks,1);assert.equal(requests,1);
  replyModel=model+"-other";await assert.rejects(invoke(candidate,task,options),/checkpoint identity/);
  replyModel=model;ret={};await assert.rejects(invoke(candidate,task,options),/incomplete or inconsistent/);
  assert.equal(requests,3);
  await assert.rejects(invoke(candidate,[{role:"user",content:"Automotive inspection without an approved protocol"}],options),ProviderPreflightError);
  await assert.rejects(invoke(candidate,task,{...options,structured:{type:"string"}}),ProviderPreflightError);
  await assert.rejects(invoke(candidate,task,{...options,visualFrames:[]}),ProviderPreflightError);
  await assert.rejects(invoke(candidate,task,{...options,visualFrames:undefined}),ProviderPreflightError);
  await assert.rejects(invoke(candidate,task,{...options,sampling:{temperature:.3}}),ProviderPreflightError);
  await assert.rejects(invoke(candidate,task,{...options,maxTokens:1}),/Remove explicit token limits/);
  assert.equal(healthChecks,3);assert.equal(requests,3);
});

test("uncertain probabilities stay measured, inconsistent or refused results cannot produce a complete verdict",()=>{
  const a=answers();a.left_contour_deformation={type:"bool",value:true,probability:.5};
  a.left_unassessable={type:"bool",value:true,probability:.6};
  const conflict=decodePanelAnswers(a);assert.ok(conflict);
  // Retain the contradiction for the grader instead of silently improving the candidate response.
  assert.ok(conflict.output.findings.some(f=>f.zone==="left"));assert.deepEqual(conflict.output.unassessable_zones,["left"]);
  assert.equal(conflict.receipt.decisions.find(d=>d.key==="left_contour_deformation")?.probability,.5);
  assert.equal(decodePanelAnswers({...a,left_contour_deformation:{type:"bool",value:false,probability:.5}}),null);
  assert.equal(decodePanelAnswers({...a,left_scratch:{type:"refusal"}}),null);
  assert.equal(decodePanelAnswers({...a,undeclared:{type:"bool",value:false,probability:0}}),null);
  const reversed={...conflict.receipt,decisions:conflict.receipt.decisions.slice().reverse()};
  assert.equal(panelDecisionReceipt.safeParse(reversed).success,false);
  assert.equal(withAutomotivePanelTask(task[0].content),task[0].content);
});

test("the LM Studio D1 catalogue entry stays on disk with a native-service action and cannot launch chat inference",async t=>{
  const key="d1-omni-2b-mlx";let predictions=0;
  t.mock.method(globalThis,"fetch",async(input:unknown,options:RequestInit)=>{
    const url=new URL(String(input));
    if(options.method==="POST")predictions++;
    if(url.pathname==="/api/v1/models")return Response.json({models:[{key,type:"llm",publisher:"LiquidAI",capabilities:{vision:true},loaded_instances:[]}]});
    if(url.pathname==="/v1/models")return Response.json({data:[{id:key}]});
    return Response.json({models:[]});
  });
  const lm=(await discover()).flatMap(server=>server.models).find(model=>model.id==="lmstudio/"+key);
  assert.ok(lm);assert.equal(lm.loaded,false);assert.match(lm.loadIssue??"",/decision service/);
  await assert.rejects(loadLocalModel(key),/decision service/);
  await assert.rejects(invoke(lm,task,{signal:AbortSignal.timeout(1000),visualFrames:frames}),/decision service/);
  assert.equal(predictions,0);
});

test("a valid native inventory survives missing or malformed optional D1 usage",async t=>{
  let usage:unknown="unavailable";
  let dispatches=0;
  t.mock.method(globalThis,"fetch",async(input:unknown)=>{
    if(input===d1Panel.origin+"/health")return Response.json(healthy);
    dispatches++;
    return Response.json({model,answers:answers(),usage});
  });
  const options={signal:AbortSignal.timeout(5000),visualFrames:frames};
  for(const sample of ["unavailable",null,{input_tokens:"missing",output_tokens:0}]){
    usage=sample;
    const result=await invoke(candidate,task,options);
    assert.equal(result.panelDecision?.decisions.length,8);
    assert.deepEqual(JSON.parse(result.output),{findings:[{zone:"right",defect:"scratch"}],unassessable_zones:[]});
    assert.equal(result.telemetry.input_tokens,null);
    assert.equal(result.telemetry.output_tokens,sample && typeof sample==="object"?0:null);
  }
  assert.equal(dispatches,3);
});
