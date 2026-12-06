// Child-process fixture. Exit immediately when the provider requests optional
// metadata, after the native stream confirms the answer, without closing SQLite.
import {createServer} from "node:http";
import {once} from "node:events";
import {Bench} from "../lib/bench.cjs";
import {invokeHermes} from "../lib/hermes-provider.cjs";
import type {AgentCandidate} from "../lib/runtime-types.cjs";
import {present,withoutPower} from "./runtime-fixtures.cjs";

async function crashDuringMetadata(file:string){
  let submissions=0,sentAnswer=false;
  const server=createServer((request,response)=>{
    response.setHeader("Content-Type","application/json");
    if(request.url==="/v1/capabilities")return void response.end(JSON.stringify({object:"hermes.api_server.capabilities",platform:"hermes-agent",
      features:{run_submission:true,run_status:true,run_stop:true,run_events_sse:true,tool_progress_events:true}}));
    if(request.url==="/v1/models")return void response.end(JSON.stringify({data:[{id:"crash-fixture",parent:null,owned_by:"hermes"}]}));
    if(request.method==="POST" && request.url==="/v1/runs"){submissions++;response.writeHead(202);return void response.end('{"run_id":"durable-8","status":"started"}');}
    if(request.url==="/v1/runs/durable-8/events"){
      sentAnswer=true;response.writeHead(200,{"Content-Type":"text/event-stream"});
      return void response.end('id: 0\ndata: {"seq":0,"event":"run.completed","run_id":"durable-8","output":"Packet held."}\n\n');
    }
    if(request.url==="/v1/runs/durable-8"){
      if(sentAnswer)process.exit(submissions===1?86:87);
      return void response.end('{"run_id":"durable-8","status":"running"}');
    }
    response.writeHead(404).end();
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const address=server.address();if(!address || typeof address==="string")throw Error("Expected a TCP port.");
  const profile:AgentCandidate={kind:"agent",id:"hermes/crash",model:"crash-fixture",provider:"hermes",
    endpoint:"http://127.0.0.1:"+address.port,toolEvents:true,keyRequired:true};
  const bench=new Bench(file,{discover:async()=>[],invoke:async()=>{throw Error("Unexpected model");},invokeAgent:invokeHermes},withoutPower);
  bench.agentEndpoints.list=()=>[profile];bench.agentEndpoints.keys.set(profile.id,"synthetic-fixture-key");
  const datasetId=bench.importRows("reference","Crash receipt",[{case_id:"C",prompt:"Review packet",reference:"Packet held.",dataset_version:"1",split:"development"}]);
  bench.start({mode:"dataset",datasetId,datasetScorer:"exact-reference",candidateIds:[profile.id]});
  await present(bench.active).done;
  throw Error("The gateway did not receive an optional status request.");
}
void crashDuringMetadata(process.argv[2]).catch(error=>{console.error(error);process.exit(2);});
