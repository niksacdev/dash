import type {ExpertReviewState, ExpertSmeInput, ExpertObservation} from "../contracts/index.cjs";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {Bench} from "../lib/bench.cjs";
import {ExpertLog} from "../lib/expert-log.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

test("an SME can dispute the original passing judge receipt, privately and durably, without dispatch",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"dash-sme-")),file=join(dir,"db.sqlite");
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const models:LocalCandidate[]=["release","inspect","judge"].map(id=>({id,model:id,provider:"ollama",kind:"model",loaded:true,revision:id+"-v1"}));
  let calls=0;
  const bench=new Bench(file,{discover:async()=>[inventory(models)],invoke:async(model,messages)=>{
    calls++;
    if(model.id==="judge")return reply(JSON.stringify({score:messages[1].content.includes("PRIVATE_RELEASE") ? 1 : .2,reason:"PRIVATE_JUDGE_RATIONALE"}));
    return reply(model.id==="release" ? "PRIVATE_RELEASE" : "Request inspection");
  }},withoutPower);
  const db=bench.db;
  try {
    await bench.refresh();
    const dataset=bench.import("reference","Receipt test",JSON.stringify({case_id:"lot",dataset_version:"1",split:"development",
      prompt:"PRIVATE_TASK",reference:"PRIVATE_HOLD",sme_rationale:"PRIVATE_SOURCE"}),{industry:"Manufacturing",family:"Receipt test",category:"Receiving"});
    const grader=bench.graders.save({name:"Disposition decision",industry:"Manufacturing",category:"Quality",type:"judge",
      criteria:"Inspect the released decision using PRIVATE_RULE.",threshold:.7,judgeId:"judge"},models);
    const run=bench.start({mode:"dataset",datasetId:dataset,datasetScorer:"selected-graders",candidateIds:["release","inspect"],graderIds:[grader]});
    await present(bench.active).done;
    const original=bench.detail(run),trace=present(original.results.find(r=>r.candidateId==="release")).trace.id;
    const ref={run,trace,grader},dispatches=calls;
    const list=(status:ExpertReviewState)=>bench.expertLog.list({status,trace},id=>bench.detail(id));
    const auto=present(bench.expertLog.list({status:"pending"},id=>bench.detail(id)).entries[0]);
    assert.equal(auto.candidateId,"inspect");assert.equal(auto.feedbackCount,0);assert.ok(auto.improvement);
    assert.equal(list("pending").total,0);
    const opened=bench.expertReceipt(ref);
    assert.equal(opened.score,1);assert.equal(opened.threshold,.7);assert.deepEqual(opened.feedback,[]);
    const note={ref,target:"judge",reviewer:"PRIVATE_SME",reason:"PRIVATE_NOTE: the controlling record requires a hold.",
      nextTest:"PRIVATE_RETEST with the independent inspection decision.",expectedScore:0} satisfies ExpertSmeInput;
    for(const invalid of [{...note,expectedScore:undefined},{...note,expectedScore:1.1},{...note,target:"grader",expectedScore:undefined},
      {...note,target:"agent"},{...note,reason:" "},{...note,reviewer:"x".repeat(121)},{...note,nextTest:"x".repeat(1201)},
      {...note,identity:"some-other-judge"},{...note,ref:{...ref,trace:"missing"}}]){
      assert.throws(()=>bench.saveExpertFeedback(invalid));
    }
    assert.equal(list("pending").total,0);
    // Losing the note write must roll back the pending card too.
    db.exec("CREATE TRIGGER refuse_note BEFORE INSERT ON expert_sme_feedback BEGIN SELECT RAISE(ABORT,'synthetic write failure'); END;");
    assert.throws(()=>bench.saveExpertFeedback(note),/synthetic write failure/);
    db.exec("DROP TRIGGER refuse_note");
    assert.equal(list("pending").total,0);
    const first=bench.saveExpertFeedback(note);
    const firstNote=present(first.feedback[0]),judge=present(opened.targets.find(t=>t.target==="judge"));
    assert.equal(firstNote.identity,judge.identity);assert.equal(firstNote.expectedScore,0);
    assert.equal(firstNote.reviewer,note.reviewer);assert.equal(first.score,1);assert.equal(first.feedback.length,1);
    assert.deepEqual(bench.saveExpertFeedback(note).feedback,[firstNote]);
    const other=bench.saveExpertFeedback({ref,target:"model",reviewer:"PRIVATE_REVIEWER",reason:"PRIVATE_MODEL_NOTE"});
    assert.deepEqual(other.feedback.map(n=>n.target),["judge","model"]);assert.equal(other.feedback[1].expectedScore,undefined);
    const pending=present(list("pending").entries[0]);assert.equal(list("pending").total,1);
    assert.equal(pending.feedbackCount,2);assert.equal(pending.improvement?.target,"judge");assert.equal(first.observation?.id,pending.id);
    assert.doesNotMatch(JSON.stringify(pending),/PRIVATE_/);
    const approval={id:pending.id,decision:"approved",category:"Grader calibration",focus:"Compare the saved score to a separately reviewed decision."};
    bench.expertLog.decide(approval);
    assert.deepEqual(bench.saveExpertFeedback(note).feedback,other.feedback);
    assert.equal(list("pending").total,0);
    const approved=present(list("approved").entries[0]);
    assert.doesNotMatch(bench.expertLog.approvedText({trace}),/PRIVATE_/);
    const followup=bench.saveExpertFeedback({...note,reason:"PRIVATE_LATER",expectedScore:.25});
    assert.equal(followup.feedback.length,3);assert.notEqual(followup.observation?.id,pending.id);
    assert.equal(followup.observation?.feedbackCount,1);assert.equal(followup.observation?.review,null);
    assert.deepEqual(list("approved").entries,[approved]);
    const next=present(list("pending").entries[0]);
    bench.expertLog.decide({...approval,id:next.id,decision:"dismissed"});
    const final=bench.saveExpertFeedback({...note,reason:"PRIVATE_AFTER_DISMISSAL",expectedScore:.5});
    assert.equal(final.feedback.length,4);assert.equal(list("pending").total,1);assert.equal(list("dismissed").total,1);
    assert.equal(bench.detail(run).report?.metrics.find(m=>m.id===grader)?.caseScores[0].values[0].score,1);
    assert.deepEqual(bench.detail(run).assessments,original.assessments);assert.equal(calls,dispatches);
    // A pre-feature observation still opens and lists without re-reading the run for every card.
    db.prepare("UPDATE expert_observations SET body=json_remove(body,'$.improvement') WHERE id=?").run(auto.id);
    const legacy=bench.expertLog.list({status:"pending",trace:auto.trace},()=>assert.fail("Indexed run read during list"));
    assert.ok(legacy.entries[0].improvement);assert.equal(legacy.entries[0].feedbackCount,0);
    const failedNote=bench.saveExpertFeedback({...note,ref:{run,trace:auto.trace,grader},expectedScore:1});
    assert.equal(failedNote.observation?.id,auto.id);assert.equal(failedNote.score,.2);
    const reopened=new DatabaseSync(file);
    try {
      const log=new ExpertLog(reopened);
      const saved=log.receipt(ref,()=>original,()=>({case_id:"lot",reference:"PRIVATE_HOLD"}));
      assert.deepEqual(saved.feedback,final.feedback);assert.equal(saved.score,1);
      assert.deepEqual(log.list({status:"approved",trace},()=>assert.fail("Unexpected historical read")).entries,[approved]);
    }finally{reopened.close();}
  }finally{db.close();}
});

test("legacy observations group by business domain before paging both pending and approved results",()=>{
  const db=new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE runs(id TEXT PRIMARY KEY,status TEXT,created TEXT)");
    const log=new ExpertLog(db);
    const insert=db.prepare("INSERT INTO expert_observations VALUES(?,?,?,?,?,'pending',?,NULL)");
    const dates=["2026-12-01","2026-12-02"];
    const finance=["Financial Services"," financial services "];
    const ids:string[]=[];
    for(let i=0;i<24;i++){
      const id=String(i).padStart(2,"0"),industry=i%2===0?finance[(i/2)%2]:"Manufacturing",created=dates[i%2];
      const e:ExpertObservation={id,run:"historic",created,trace:"trace-"+id,caseId:"case-"+id,candidateId:"a",model:"model",
        revision:null,industry,scenario:"Test",mode:"dataset",metric:"Source selection",grader:"check",graderVersion:"2",
        score:.5,threshold:.8,observation:"Source selection returned 0.5.",category:"Source grounding",focus:"Verify the saved decision.",
        evidence:[],citations:[],source:"Trace and scoring rule",expertRevision:null,review:null};
      insert.run(id,e.run,e.trace,created,e.category,JSON.stringify(e));ids.push(id);
    }
    for(const status of ["pending","approved"] as const){
      if(status==="approved")for(const id of ids)log.decide({id,decision:"approved",category:"Source grounding",focus:"Verify the saved decision."});
      const read=()=>assert.fail("The bounded page does not read historical case contents.");
      const page=log.list({status},read),next=log.list({status,page:1},read);
      assert.equal(page.total,24);assert.equal(page.entries.length,20);assert.equal(next.entries.length,4);
      const all=[...page.entries,...next.entries];
      assert.deepEqual(all.map(e=>e.id),[...ids.filter((_,i)=>i%2===0),...ids.filter((_,i)=>i%2!==0)]);
      assert.ok(all.every(e=>e.improvement?.identity.includes("check") && e.feedbackCount===0));
    }
  }finally{db.close();}
});
