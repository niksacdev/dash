import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import {readRunWindow,readRunWindowCase} from "../lib/run-window.cjs";
import {runWindowSize} from "../lib/run-window-limits.cjs";
import {setupBatchSummaries} from "../lib/large-run-summary.cjs";

test("a sparse 300K-case run has bounded first and last pages, original traces and missing evidence",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE runs(id TEXT PRIMARY KEY,status TEXT,manifest TEXT);CREATE TABLE results(run TEXT,candidate TEXT,case_id TEXT,record TEXT,PRIMARY KEY(run,candidate,case_id));CREATE TABLE assessments(id TEXT PRIMARY KEY,run TEXT,candidate TEXT,case_id TEXT,record TEXT);CREATE INDEX assessments_by_run ON assessments(run,candidate,case_id)");
    setupBatchSummaries(db);
    const count=300001,id="window-run",key="model/alpha",created="2026-12-01T00:00:00Z";
    const last="c300000",first="c0",cases=Array.from({length:count},(_,i)=>"c"+i);
    const manifest={id,format:2,title:"Receiving tests",created,mode:"dataset",fixture:false,executionMode:"parallel-cases",
      candidates:[{id:key,model:"A",provider:"lmstudio",kind:"model"},{id:"b",model:"B",provider:"lmstudio",kind:"model"}],
      caseIds:cases,pack:null,graders:[],prompt:null,datasetId:null,datasetVersion:null,split:null,policyHash:null,promptHash:"fixture",caseSetHash:"fixture",
      parameters:{},animation:false,device:{platform:"test",arch:"test",release:"test"}};
    db.prepare("INSERT INTO runs VALUES(?,?,?)").run(id,"completed",JSON.stringify(manifest));
    const put=db.prepare("INSERT INTO results VALUES(?,?,?,?)");
    function result(caseId:string,finalizedIndex:number){return {caseId,candidateId:key,output:"answer for "+caseId,error:null,
      score:{pass:false,reasons:["Verified field differs"]},finalizedIndex,telemetry:null,
      trace:{id:"trace-"+caseId,runId:id,candidateId:key,caseId,started:created,steps:[]}};}
    put.run(id,key,first,JSON.stringify(result(first,1)));
    put.run(id,key,last,JSON.stringify(result(last,0)));
    put.run(id,"b",first,JSON.stringify({...result(first,2),candidateId:"b",trace:{...result(first,2).trace,candidateId:"b"},output:null,dispatchState:"pending"}));
    const visible=(_id:string,stored:"queued"|"running"|"completed"|"failed"|"interrupted"|"canceled")=>stored;
    const page=(index:number)=>readRunWindow(db,{id,page:index},visible,{active:[]});
    const start=page(0),tail=page(99999);
    assert.equal(start.caseCount,count);assert.equal(start.recordCount,3);assert.equal(start.rows.length,runWindowSize*2);
    assert.equal(start.rows[1].observation,"pending");
    assert.deepEqual(tail.rows.map(r=>[r.caseId,r.observation,r.scenarioPass]),[[last,"response",false],[last,"waiting",null]]);
    assert.ok(JSON.stringify(start).length<12_000);assert.ok(!JSON.stringify(start).includes("answer for "));
    assert.equal(tail.page,12000);assert.throws(()=>page(-1));
    for(const request of [{id,caseId:last,candidateId:key},{id,traceId:"trace-"+last},{id,resultIndex:0}]){
      const {detail,candidateId,caseId}=readRunWindowCase(db,request,visible);
      assert.equal(caseId,last);assert.equal(candidateId,key);assert.deepEqual(detail.manifest.caseIds,[last]);
      assert.equal(detail.results[0].trace.id,"trace-"+last);assert.equal(detail.results[0].output,"answer for "+last);
    }
    const unconfirmed=readRunWindowCase(db,{id,caseId:first,candidateId:"b"},visible);
    assert.equal(unconfirmed.detail.results.find(r=>r.candidateId==="b")?.dispatchState,"interrupted");
    assert.throws(()=>readRunWindowCase(db,{id,caseId:last,candidateId:"b"},visible),/No saved response/);
    assert.throws(()=>readRunWindowCase(db,{id,candidateId:key,caseId:first,traceId:"trace-"+last},visible));
    put.run(id,key,"outside",JSON.stringify(result("outside",3)));
    assert.throws(()=>readRunWindowCase(db,{id,caseId:"outside",candidateId:key},visible),/outside this run/);
    put.run(id,key,"c1",JSON.stringify({...result("c1",4),trace:{...result("c1",4).trace,runId:"different-run"}}));
    const damaged=page(0).rows.find(r=>r.caseId==="c1" && r.candidateId===key);
    assert.equal(damaged?.observation,"unreadable");
    assert.equal(damaged?.scenarioPass,null);
    assert.throws(()=>readRunWindowCase(db,{id,caseId:"c1",candidateId:key},visible),/could not be verified/);
    put.run(id,"b",last,JSON.stringify({...result(last,3),candidateId:"b"}));
    assert.throws(()=>readRunWindowCase(db,{id,traceId:"trace-"+last},visible),/more than one saved response/);

    // Unverified judge scores stay private until the run-wide independence check finishes.
    const judge={id:"score",name:"Completeness",category:"Operations",criteria:"Names a disposition",version:1,threshold:1,
      type:"judge",judge:{id:"ollama/judge",model:"judge",provider:"ollama"}};
    const pi={...manifest.candidates[0],kind:"agent",provider:"pi",endpoint:"http://127.0.0.1:18654/v1",keyRequired:false,toolEvents:true};
    const hash="a".repeat(64);
    const visual=(caseId:string)=>({caseId,evidenceId:hash,kind:"images",frames:[{sha256:hash}]});
    db.prepare("UPDATE runs SET status='running',manifest=? WHERE id=?").run(JSON.stringify({...manifest,
      candidates:[pi,manifest.candidates[1]],graders:[judge],visualEvidence:[visual(first),visual(last)],
      deliverableChecklistHashes:{[first]:hash,[last]:hash}}),id);
    db.prepare("INSERT INTO assessments VALUES(?,?,?,?,?)").run("a1",id,key,first,JSON.stringify({
      id:"a1",created,graderId:judge.id,name:judge.name,category:judge.category,version:1,threshold:1,
      engine:"judge",judge:"ollama/judge",value:1,pass:true,reason:"Disposition given"}));
    const one=()=>readRunWindowCase(db,{id,caseId:first,candidateId:key},visible);
    const before=one();
    assert.equal(before.judgeVerificationPending,true);
    assert.deepEqual(before.detail.assessments,[]);
    assert.deepEqual(before.detail.manifest.visualEvidence,[visual(first)]);
    assert.deepEqual(before.detail.manifest.deliverableChecklistHashes,{[first]:hash});
    db.prepare("UPDATE runs SET status='completed' WHERE id=?").run(id);
    db.prepare("INSERT INTO batch_evaluation_rollups(run,case_count,cursor,metrics,conflicts) VALUES(?,?,?,?,?)")
      .run(id,count,1,"[]","[]");
    const checked=one();
    assert.equal(checked.judgeVerificationPending,undefined);
    assert.equal(checked.detail.assessments[0]?.value,1);
  }finally{db.close();}
});
