import assert from "node:assert/strict";
import {test} from "node:test";
import {isCandidate} from "../lib/runtime-types.cjs";
import {Bench} from "../lib/bench.cjs";
import {agentRuntimeOperations} from "../lib/agent-provider-registry.cjs";
import type {AgentProvider,AgentProviderAdapter} from "../lib/agent-providers.cjs";
import type {AgentRunReceipt} from "../lib/runtime-types.cjs";

test("a pair of registered adapters owns discovery, preflight and the normalized case receipt across two lanes",async t=>{
  const discovery:string[]=[],checks:string[]=[],calls:{provider:AgentProvider;key?:string;input:string;session:string}[]=[];
  let limit=8,foreignRelease=false,foreignConnection=false;
  const digest="e".repeat(64);
  // This fixture uses a native profile address outside the Runs /v1 protocol.
  // No HTTP Runs discover, catalogue, or invocation methods participate.
  function native(provider:AgentProvider):AgentProviderAdapter {
    return {
      endpoint(value){const url=new URL(value);assert.equal(url.protocol,"https:");return foreignConnection?"https://foreign.example.test/native":url.href;},
      releaseEndpoint(root,digest){return (foreignRelease?"https://foreign.example.test/native":root)+"/releases/"+digest;},
      async discover(endpoint,key){
        const root="https://"+provider+".example.test/native/profile",model=provider+"-reader";
        assert.equal(key,"synthetic-"+provider);discovery.push(endpoint);
        const profile={model,toolEvents:false,keyRequired:true};
        if(provider==="hermes"){assert.equal(endpoint,root);return profile;}
        if(root===endpoint)return {...profile,catalog:{schema:1,flowId:"alternate",name:"Native flow",description:"Synthetic release",versions:[{digest,model,label:"Study"}]}};
        assert.equal(endpoint,root+"/releases/"+digest);
        return {...profile,version:{flowId:"alternate",digest}};
      },
      async check(candidate,key){assert.equal(candidate.provider,provider);assert.equal(key,"synthetic-"+provider);checks.push(provider);
        return {maxInputBytes:provider==="pi"?limit:100000};},
      async invoke(candidate,input,options){
        assert.equal(candidate.provider,provider);calls.push({provider,key:options.apiKey,input,session:options.sessionKey});
        const agent:AgentRunReceipt={provider,remoteRunId:"run-"+options.sessionKey,sessionKey:options.sessionKey,...(candidate.flow && {servedRevision:candidate.flow.digest}),status:"completed",traceCoverage:"unavailable",actions:[]};
        options.onConfirmedAnswer?.("HOLD",agent);
        return {agent,output:"HOLD",finishReason:"completed",telemetry:{input_tokens:null,output_tokens:null,latency_ms:1,first_token_ms:null}};
      }
    };
  }
  const bench=new Bench(":memory:",{...agentRuntimeOperations({pi:native("pi"),hermes:native("hermes")}),discover:async()=>[],invoke:async()=>{throw Error("Unexpected model dispatch");}},async()=>{throw Error("Fixture has no power meter");});
  t.after(()=>bench.db.close());
  const ids:string[]=[];
  for(const provider of ["pi","hermes"] as const)ids.push(await bench.agentEndpoints.connect({provider,baseUrl:"https://"+provider+".example.test/native/profile",key:"synthetic-"+provider}));
  assert.deepEqual(discovery,["https://pi.example.test/native/profile","https://pi.example.test/native/profile/releases/"+digest,"https://hermes.example.test/native/profile"]);
  const pi=bench.agentEndpoints.list().find(candidate=>candidate.provider==="pi");assert.ok(pi);
  assert.ok(isCandidate(pi));assert.equal(pi.flow?.releasePath,"/native/profile/releases/"+digest);
  const rows=[{case_id:"short",prompt:"Short",reference:"HOLD",dataset_version:"1",split:"development" as const},
    {case_id:"long",prompt:"ééééé",reference:"HOLD",dataset_version:"1",split:"development" as const}];
  const datasetId=bench.importRows("reference","Adapter limits",rows,{industry:"General",family:"Coverage",category:"Cases",tags:[],source:"Synthetic",changeNote:"",parentId:null});
  const setup={mode:"dataset" as const,candidateScope:"agents" as const,candidateIds:ids,datasetId,datasetScorer:"exact-reference" as const};
  await assert.rejects(bench.startReviewed(setup,async()=>true),/case long needs 10 UTF-8 bytes.*up to 8 bytes/);
  assert.equal(calls.length,0);
  assert.equal(bench.db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n,0);
  assert.deepEqual(checks.slice().sort(),["hermes","pi"]);
  limit=10;
  const id=await bench.startReviewed(setup,async()=>true);
  await bench.active?.done;
  const saved=bench.detail(id);assert.equal(saved.status,"completed");
  for(const provider of ["pi","hermes"] as const){
    const lane=calls.filter(c=>c.provider===provider);
    assert.deepEqual(lane.map(c=>c.input),["Short","ééééé"]);assert.ok(lane.every(c=>c.key==="synthetic-"+provider));
    assert.ok(saved.results.filter(r=>r.candidateId.startsWith(provider+"/")).every(r=>r.agent?.provider===provider && r.output==="HOLD"));
  }
  assert.equal(calls.length,4);assert.equal(new Set(calls.map(c=>c.session)).size,4);
  foreignRelease=true;const before=discovery.length;
  await assert.rejects(bench.agentEndpoints.connect({provider:"pi",baseUrl:"https://pi.example.test/native/profile",key:"synthetic-pi"}),/registered origin/);
  assert.deepEqual(discovery.slice(before),["https://pi.example.test/native/profile"]);
  foreignConnection=true;
  await assert.rejects(bench.agentEndpoints.connect({provider:"pi",baseUrl:"https://pi.example.test/native/profile",key:"synthetic-pi"}),/registered origin/);
  assert.equal(discovery.length,before+1);
});
