import assert from "node:assert/strict";
import test from "node:test";
import {Bench} from "../lib/bench.cjs";
import {inventory,withoutPower} from "./runtime-fixtures.cjs";
import {discover,invoke} from "../lib/providers.cjs";
import {isCandidate,ProviderFailure,ProviderPreflightError,visualCandidateIssue,type LocalCandidate} from "../lib/runtime-types.cjs";

const candidate:LocalCandidate={kind:"model",provider:"lmstudio",id:"lmstudio/camera",model:"image-instance",nativeKey:"camera",nativeChat:true,loaded:true,vision:true};
const turns=[{role:"system" as const,content:"Describe what you see."},{role:"user" as const,content:"Which lane contains the crate?"}];
const signal=()=>AbortSignal.timeout(2000);
const images=["AAAA","AQID"].map((base64,index)=>({
  sha256:String(index).repeat(64),dataUrl:"data:image/jpeg;base64,"+base64,timestampMs:index*500,camera:"Front wide",
}));
const nativeModel=(vision:unknown=true,instance:string|null=candidate.model)=>({
  key:"camera",type:"llm",capabilities:{vision},loaded_instances:instance?[{id:instance}]:[],
});

test("only confirmed native image support on a loaded LM Studio model authorizes visual evidence",async t=>{
  let type:string|null="llm";
  let capability:unknown=true;
  let instance:string|null=candidate.model;
  let native=true;
  t.mock.method(globalThis,"fetch",async (input:unknown)=>{
    const path=new URL(String(input)).pathname;
    if(path==="/api/v1/models")return native?Response.json({models:[{...nativeModel(capability,instance),type}]}):new Response(null,{status:404});
    if(path==="/v1/models")return Response.json({data:[{id:"camera",capabilities:{vision:true}}]});
    return Response.json({models:[]});
  });
  async function entry() {
    const [model]=(await discover()).flatMap(runtime=>runtime.models);
    assert.ok(model);return model;
  }
  assert.equal(visualCandidateIssue(await entry()),null);
  type=null;
  assert.match(visualCandidateIssue(await entry())??"",/has not confirmed/i);
  type="llm";
  assert.equal(isCandidate({...candidate,vision:"true"}),false);
  instance=null;
  assert.match(visualCandidateIssue(await entry())??"",/load this image model/i);
  capability=false;
  assert.match(visualCandidateIssue(await entry())??"",/text only/i);
  capability="true";
  assert.equal((await entry()).vision,undefined);
  native=false;
  assert.match(visualCandidateIssue(await entry())??"",/has not confirmed/i);
});

test("both visual candidates receive the same ordered public bytes in the final turn, including JSON-schema runs",async t=>{
  const sent:string[]=[];
  const sibling={...candidate,model:"second-instance"};
  t.mock.method(globalThis,"fetch",async(input:unknown,options:RequestInit)=>{
    const path=new URL(String(input)).pathname;
    if(path==="/api/v1/models")return Response.json({models:[{...nativeModel(),loaded_instances:[{id:candidate.model},{id:sibling.model}]}]});
    assert.equal(path,"/v1/chat/completions");
    assert.equal(options.redirect,"error");
    const body=JSON.parse(String(options.body));
    assert.deepEqual(body.messages,[
      turns[0],{role:"user",content:[{type:"text",text:turns[1].content},
        {type:"text",text:"Frame 1 · 0 ms · Front wide"},{type:"image_url",image_url:{url:images[0].dataUrl}},
        {type:"text",text:"Frame 2 · 500 ms · Front wide"},{type:"image_url",image_url:{url:images[1].dataUrl}}]},
    ]);
    assert.equal(body.response_format.type,"json_schema");
    assert.equal(body.max_tokens,64);
    assert.equal(body.tools,undefined);
    assert.ok(!String(options.body).includes(images[0].sha256));
    sent.push(JSON.stringify(body.messages));
    return new Response("data: "+JSON.stringify({model:body.model,choices:[{delta:{content:"right"},finish_reason:"stop"}]})+"\ndata: [DONE]\n");
  });
  for(const model of [candidate,sibling]){
    const result=await invoke(model,turns,{signal:signal(),structured:{type:"object"},visualFrames:images,maxTokens:64,observeStart:true});
    assert.equal(result.output,"right");
    assert.equal(result.telemetry.start_evidence,"inventory-loaded");
    assert.equal(result.telemetry.model_instance_id,model.model);
    assert.equal(result.telemetry.input_tokens,null);
    assert.equal(result.telemetry.output_tokens,null);
  }
  assert.equal(sent.length,2);assert.equal(sent[0],sent[1]);
  assert.equal(typeof turns[1].content,"string");
});

test("stale visual eligibility and text-specific shortcuts never send a prediction",async t=>{
  let row=nativeModel();
  const stub=t.mock.method(globalThis,"fetch",async(input:unknown)=>{
    assert.equal(new URL(String(input)).pathname,"/api/v1/models");
    return Response.json({models:[row]});
  });
  const opts={signal:signal(),visualFrames:images};
  for(const update of [{inputBudget:{tokens:3,source:"text only"}},{planning:true},{judging:true}])
    await assert.rejects(invoke(candidate,turns,{...opts,...update}),ProviderPreflightError);
  for(const entry of [{...candidate,vision:false},{...candidate,loaded:false},{...candidate,provider:"ollama" as const}])
    await assert.rejects(invoke(entry,turns,opts),ProviderPreflightError);
  assert.equal(stub.mock.callCount(),0);
  for(row of [nativeModel(true,null),nativeModel(false),nativeModel(true,"renamed"),{...nativeModel(),key:"different/download"}])
    await assert.rejects(invoke(candidate,turns,opts),/no longer confirmed/i);
  assert.equal(stub.mock.callCount(),4);
  row=nativeModel();
  await assert.rejects(invoke(candidate,turns,{...opts,visualFrames:[]}),/at least one/i);
  await assert.rejects(invoke(candidate,turns,{...opts,visualFrames:[{...images[0],dataUrl:"https://fixture.invalid/evidence.jpg"}]}),/reattach/i);
});

test("a visual answer waits for model identity, while usage-only frames can omit it",async t=>{
  let predictions=0,identified=false;
  const observed:string[]=[];
  t.mock.method(globalThis,"fetch",async(input:unknown)=>{
    if(new URL(String(input)).pathname==="/api/v1/models")return Response.json({models:[nativeModel()]});
    predictions++;
    const frames=[{choices:[{delta:{content:"red"}}]},...(identified?[{model:candidate.model,choices:[{delta:{content:" signal"}}]}]:[]),
      {choices:[{finish_reason:"stop"}]},{usage:{prompt_tokens:10,completion_tokens:2}}];
    return new Response(frames.map(frame=>"data: "+JSON.stringify(frame)+"\n").join("")+"data: [DONE]\n");
  });
  const options={signal:signal(),visualFrames:images,onText:(text:string)=>observed.push(text)};
  await assert.rejects(invoke(candidate,turns,options),/did not identify the model/i);
  assert.deepEqual(observed,[]);
  assert.equal(predictions,1);
  identified=true;
  const answer=await invoke(candidate,turns,options);
  assert.deepEqual(observed,["red signal"]);
  assert.equal(answer.output,"red signal");
  assert.equal(answer.telemetry.model_instance_id,candidate.model);
  assert.equal(answer.telemetry.input_tokens,10);
  assert.equal(predictions,2);
});

test("an unidentified visual stream persists an interrupted trace without an answer, case score or grader receipt",async t=>{
  let predictions=0;
  const bench=new Bench(":memory:",{discover:async()=>[inventory([candidate])],invoke},withoutPower);
  t.after(()=>bench.db.close());
  t.mock.method(globalThis,"fetch",async(input:unknown)=>{
    if(new URL(String(input)).pathname==="/api/v1/models")return Response.json({models:[nativeModel()]});
    predictions++;
    return new Response('data: {"choices":[{"delta":{"content":"red"},"finish_reason":"stop"}]}\ndata: [DONE]\n');
  });
  await bench.refresh();
  const datasetId=bench.importRows("reference","Visual identity check",[{
    case_id:"signal",prompt:"What color is the signal?",reference:"red",dataset_version:"1",split:"development",
  }]);
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC","base64");
  // The mocked server only needs the validated frame envelope.
  const descriptor=await bench.visualEvidence.save({kind:"images",frames:[{bytes:png}]},()=>Buffer.from([255,216,255,217]));
  const id=await bench.startReviewed({mode:"dataset",datasetId,candidateIds:[candidate.id],datasetScorer:"exact-reference",
    visualEvidence:[{caseId:"signal",evidenceId:descriptor.evidenceId}]},async()=>assert.fail("Unexpected judge"));
  await bench.active?.done;
  const saved=bench.detail(id),[result]=saved.results;
  assert.equal(predictions,1);
  assert.equal(result.dispatchState,"interrupted");
  assert.equal(result.output,null);assert.equal(result.score,null);assert.equal(saved.assessments.length,0);
  assert.ok(result.trace.steps.some(step=>step.action.includes("did not identify the model")));
});

test("a different reported model identity cannot receive visual credit or trigger a second generation",async t=>{
  let predictions=0;
  t.mock.method(globalThis,"fetch",async(input:unknown)=>{
    if(new URL(String(input)).pathname==="/api/v1/models")return Response.json({models:[nativeModel()]});
    predictions++;
    return new Response('data: {"model":"other-instance","choices":[{"delta":{"content":"ready"}}]}\ndata: [DONE]\n');
  });
  await assert.rejects(invoke(candidate,turns,{signal:signal(),visualFrames:images}),ProviderFailure);
  assert.equal(predictions,1);
});

import {alpamayoVqa} from "../lib/alpamayo-contract.cjs";
import {discoverAlpamayo} from "../lib/alpamayo-provider.cjs";

test("the fixed loopback Alpamayo bridge must attest the pinned native scene operation and receive genuine eligible geometry",async t=>{
  const proof={protocol:1,operation:"scene-vqa",checkpoint:alpamayoVqa.checkpoint,runtime:alpamayoVqa.runtime,ready:true,inputs:["image","six-camera-four-frame"]};
  const receipt={object:"list",data:[{id:alpamayoVqa.model,object:"model",owned_by:"local-mlx-vqa",dash_visual:proof}]};
  let predictions=0;
  const calls=t.mock.method(globalThis,"fetch",async(input:unknown,opts:RequestInit)=>{
    assert.ok(String(input).startsWith(alpamayoVqa.origin+"/v1/"));
    assert.equal(opts.redirect,"error");assert.equal(opts.credentials,"omit");
    if(!opts.body)return Response.json(receipt);
    assert.equal(String(input),alpamayoVqa.origin+"/v1/chat/completions");
    const body=JSON.parse(String(opts.body));
    assert.equal(body.stream,false);assert.equal(body.model,alpamayoVqa.model);assert.equal(body.max_tokens,128);
    assert.deepEqual(Object.keys(body).sort(),["max_tokens","messages","model","stream"]);
    assert.ok(body.messages[1].content.some((part:{type:string})=>part.type==="image_url"));
    predictions++;
    return Response.json({object:"chat.completion",model:alpamayoVqa.model,choices:[{message:{role:"assistant",content:"It is green."},finish_reason:null}]});
  });
  const available=await discoverAlpamayo(signal());
  assert.ok(available);
  const model=available.models[0];
  const options={signal:signal(),maxTokens:128,visualFrames:[images[0]]};
  assert.equal(isCandidate(model),true);
  assert.match(visualCandidateIssue(model,images)??"",/six named cameras/);
  const rig=["front-left","front-wide","front-right","rear-left","rear-right","front-telephoto"]
    .flatMap(camera=>[0,100,200,300].map(timestampMs=>({...images[0],width:64,height:32,camera,timestampMs})));
  assert.equal(visualCandidateIssue(model,rig),null);
  const shuffled=[rig[1],rig[0],...rig.slice(2)];
  assert.match(visualCandidateIssue(model,shuffled) ?? "",/order the rig/i);
  assert.match(visualCandidateIssue(model,[...rig.slice(4),...rig.slice(0,4)]) ?? "",/order the rig/i);
  await assert.rejects(invoke(model,turns,{...options,visualFrames:shuffled}),/order the rig/i);
  for(const update of [{camera:"front-left"},{timestampMs:100},{width:65}]){
    const changed=[...rig.slice(0,-1),{...rig.at(-1)!,...update}];
    assert.ok(visualCandidateIssue(model,changed));
  }
  for(const frames of [options.visualFrames,rig]){
    const answer=await invoke(model,turns,{...options,visualFrames:frames});
    assert.equal(answer.output,"It is green.");assert.equal(answer.telemetry.model_instance_id,alpamayoVqa.model);
    assert.equal(answer.telemetry.input_tokens,null);assert.equal(answer.finishReason,null);
  }
  const reads=calls.mock.callCount();
  await assert.rejects(invoke(model,turns,{signal:signal()}),ProviderPreflightError);
  await assert.rejects(invoke(model,turns,{...options,sampling:{topK:3}}),ProviderPreflightError);
  await assert.rejects(invoke(model,[turns[1],turns[1]],options),ProviderPreflightError);
  await assert.rejects(invoke(model,turns,{...options,structured:{type:"object"}}),ProviderPreflightError);
  await assert.rejects(invoke(model,turns,{...options,maxTokens:513}),ProviderPreflightError);
  await assert.rejects(invoke(model,[{role:"user",content:"🚦".repeat(alpamayoVqa.maxTurnCharacters+1)}],options),/scene question.*16,000/);
  await assert.rejects(invoke(model,[{role:"system",content:" ".repeat(16000)+"!"},turns[1]],options),/system instruction.*16,000/);
  await assert.rejects(invoke(model,[{role:"user",content:"\u001c\u0085"}],options),/nonempty/);
  assert.equal(calls.mock.callCount(),reads);
  assert.equal(predictions,2);
  proof.ready=false;
  assert.equal(await discoverAlpamayo(signal()),null);
  await assert.rejects(invoke(model,turns,options),ProviderPreflightError);
  assert.equal(predictions,2);
});
