import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {join} from "node:path";
import {test} from "node:test";
import {opikJudgeRequest} from "./opik-judge-fixture.cjs";
import {Bench} from "../lib/bench.cjs";
import {invoke} from "../lib/providers.cjs";
import {isRecord,type LocalCandidate,type RuntimeAdapters} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";
import {temporaryDatabaseDirectory} from "./temporary-database-fixture.cjs";

for(const scenario of ["judge","opik","opik-score","decision","decision-pass"] as const) test(scenario+" preserves candidate and judge outcomes separately after offline reopen",async t=>{
  const engine=scenario==="opik-score"?"opik":scenario==="decision-pass"?"decision":scenario;
  const {directory,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-grader-capacity-");
  const candidate:LocalCandidate={id:"ollama/dispatcher",model:"dispatcher",provider:"ollama",kind:"model",loaded:true};
  const judge:LocalCandidate={...candidate,id:"ollama/reviewer",model:"reviewer"};
  let candidatePosts=0,judgePosts=0;
  const server=createServer(async(req,res)=>{
    if(req.url==="/v1/models"){
      res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify({data:[{id:"decision-reviewer",architecture:{output_modalities:["decisions"]}}]}));
      return;
    }
    let input="";
    for await(const chunk of req)input+=chunk;
    const body:unknown=JSON.parse(input);
    if(req.method!=="POST" || req.url!==(engine==="decision"?"/v1/systemone":"/api/chat") || !isRecord(body) ||
       body.model!==(engine==="decision"?"decision-reviewer":"reviewer")){res.writeHead(400).end();return;}
    judgePosts++;
    if(scenario==="opik-score" && opikJudgeRequest(body.messages)?.stage==="geval-steps"){
      res.end(JSON.stringify({message:{content:"1. Compare the disposition with the reference."},done:true,done_reason:"stop"})+"\n");
      return;
    }
    if(scenario==="decision-pass"){res.end(JSON.stringify({model:"decision-reviewer",answers:{criterion:{type:"noul",noul:0.98}}}));return;}
    res.writeHead(429,{"Retry-After":engine==="judge"?"0":engine==="decision"?"2":"private judge header"}).end("private judge body");
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  t.after(()=>{server.closeAllConnections();return new Promise<void>(resolve=>server.close(()=>resolve()));});
  const address=server.address();assert.ok(address && typeof address==="object");
  const endpoint="http://127.0.0.1:"+address.port;
  if(engine!=="decision"){
    // Preserve the actual Ollama request and response stream, directing the fixed local URL to this fixture.
    const fetchLocal=globalThis.fetch;
    t.mock.method(globalThis,"fetch",(url:unknown,init:RequestInit)=>{
      assert.equal(new URL(String(url)).pathname,"/api/chat");
      return fetchLocal(endpoint+"/api/chat",init);
    });
  }
  const adapters:RuntimeAdapters={discover:async()=>[inventory([candidate,judge])],invoke:async (model,messages,options)=>{
    if(model.id===judge.id)return invoke(model,messages,options);
    assert.equal(model.id,candidate.id);candidatePosts++;return reply("HOLD",{},"stop");
  }};
  const file=join(directory,"run.sqlite");
  let bench=new Bench(file,adapters,withoutPower);closeAfterTest(()=>bench.db.close());
  await bench.refresh();
  const datasetId=bench.importRows("reference","Disposition",[{case_id:"sample",prompt:"What is the disposition?",reference:"HOLD",dataset_version:"1",split:"development"}]);
  const graderId=bench.graders.save({type:engine,name:"Disposition review",category:"Decision",industry:"General",criteria:"The response must give the verified disposition.",threshold:0.9,
    ...(engine==="decision"?{decision:{provider:"local",model:"decision-reviewer",endpoint,failAt:0.1}}:{judgeId:judge.id})},[judge]);
  const runId=bench.start({mode:"dataset",datasetId,datasetScorer:"exact-reference",candidateIds:[candidate.id],graderIds:[graderId]});
  await present(bench.active).done;
  bench.db.close();bench=new Bench(file,adapters,withoutPower);
  const detail=bench.detail(runId),[row]=detail.results;
  assert.equal(row.output,"HOLD");assert.equal(row.score?.pass,true);assert.equal(row.error,null);assert.equal(row.rateLimit,undefined);
  const grade=present(detail.assessments.find(g=>g.graderId===graderId));
  assert.equal(grade.version,1);assert.equal(grade.judge,engine==="decision"?"decision-reviewer":judge.id);
  assert.equal(candidatePosts,1);
  if(scenario==="decision-pass"){
    assert.equal(grade.value,1);assert.equal(grade.pass,true);assert.equal(grade.rateLimit,undefined);assert.equal(judgePosts,1);
    return;
  }
  assert.equal(grade.value,null);assert.equal(grade.pass,null);
  assert.deepEqual(grade.rateLimit,{operation:"judge_submission",status:429,...(engine==="judge"?{retryAfterMs:0}:engine==="decision"?{retryAfterMs:2000}:{})});
  assert.match(grade.reason,/judge.*429/i);assert.doesNotMatch(JSON.stringify(grade),/private judge/);
  assert.equal(judgePosts,scenario==="opik-score"?2:1);
});
