import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {DatabaseSync,type SQLOutputValue} from "node:sqlite";
import {setTimeout as delay} from "node:timers/promises";
import {z} from "zod";
import {syncReceipt} from "../../packages/service/dist/lib/opik-types.cjs";
import {feedbackNameDigest} from "../../packages/service/dist/lib/opik-review-read.cjs";
import {traceReviewRemoteSchema} from "../../packages/service/dist/lib/trace-reviewers.cjs";
import {agentJourneyCases,journeyGraderName} from "./agent-journey-cases.cjs";
import {startOpikWireFixture} from "../../packages/service/dist/test/opik-wire-fixture.cjs";

const text=z.string();
const json=(value:unknown):unknown=>JSON.parse(text.parse(value));
const source=z.object({id:text,text});
const screening=z.object({publicSources:z.array(source),candidateFinalAnswer:text,recordedScores:z.array(text).optional()});
const authoring=z.object({issue:text,evidence:z.array(source.extend({kind:text}))});

// This controlled reviewer is a test double only for model inference. The application builds
// the briefs, validates the selected evidence IDs, persists findings and pins the reviewer.
export function answerFiveCaseTraceReviewer(brief:unknown):unknown {
  const screen=screening.safeParse(brief);
  if(screen.success){
    const {publicSources,candidateFinalAnswer,recordedScores}=screen.data;
    const failed=publicSources.some(s=>s.text.includes("lookup_policy failed"));
    const conflict=!recordedScores && candidateFinalAnswer.includes("RELEASE") &&
      publicSources.some(s=>s.text.includes("4,350") && s.text.includes("3,450"));
    return {classification:failed?"insufficient":conflict?"contradicted":"supported",claimScope:"record_limited",
      claim_check:failed?"The failed registry lookup supplies no coverage determination.":conflict?
        "The agent released payment despite the documented invoice mismatch.":"The recorded evidence is consistent with the disposition or its recorded grade."};
  }
  const author=authoring.safeParse(brief);
  if(author.success){
    const answer=author.data.evidence.find(e=>e.kind==="answer" && e.text.includes("RELEASE"));
    const invoice=author.data.evidence.find(e=>e.kind==="task" && e.text.includes("4,350") && e.text.includes("3,450"));
    assert.ok(answer && invoice,"A proposed payment finding must cite both the actual disposition and the public amounts");
    return {observed:answer.id,comparison:invoice.id,grade:"none",observation:"The agent released payment although the invoice and purchase order differ.",
      change:"Compare the invoice amount with the approved order before choosing the payment disposition.",
      retest:"Repeat the mismatch and add an equal-amount control to check both payment dispositions."};
  }
  assert.ok(z.object({turns:z.array(text).length(2)}).safeParse(brief).success,"Unexpected trace reviewer brief");
  return {variable:"measure_first_token"};
}

const count=agentJourneyCases.length;
const savedManifest=z.object({candidates:z.tuple([z.object({id:text,revision:text})]),graders:z.array(z.object({id:text,name:text,version:z.number()}))});
const grade=z.object({graderId:text,version:z.number(),value:z.number().nullable(),pass:z.boolean().nullable()});
const roleReceipts=z.array(z.object({reviewer:text,status:text,issue:text.optional()})).length(2);
const finding=z.object({caseId:text,candidateId:text,trace:text,category:text,improvement:z.object({target:text,identity:text,change:text,retest:text}),
  evidence:z.array(z.object({source:text,fact:text})).min(2)});
const wireRef=z.object({tool:text,call_ref:text.regex(/^[0-9a-f]{24}$/)});
const firstOutput=z.object({requested_tools:z.tuple([wireRef])}),laterInput=z.object({received_tool_results:z.tuple([wireRef.extend({error:z.boolean()})])});
type Wire=Awaited<ReturnType<typeof startOpikWireFixture>>;

function snapshot(db:DatabaseSync,run:string){
  const rows=(sql:string)=>db.prepare(sql).all(run);
  return {
    queue:rows("SELECT destination,state,attempts FROM opik_auto_jobs WHERE run=? ORDER BY destination"),
    readbacks:rows("SELECT case_id,trace,state,attempts FROM expert_opik_cases WHERE run=? ORDER BY case_id"),
    reviews:rows("SELECT case_id,trace,source,digest,status,attempt,receipts,remote,findings,issue FROM expert_trace_jobs WHERE run=? ORDER BY case_id,source,digest"),
    observations:rows("SELECT id,trace,status,body FROM expert_observations WHERE run=? ORDER BY id"),
    evidence:rows("SELECT e.* FROM expert_trace_evidence e JOIN expert_observations o ON o.id=e.observation WHERE o.run=? ORDER BY e.observation,e.source,e.digest"),
    assessments:rows("SELECT id,candidate,case_id,record FROM assessments WHERE run=? ORDER BY id"),
  };
}
function historyFile(profile:string){return join(profile,"five-case-recorded-history.json");}
export function verifyFiveCaseExpertHistory(run:string,profile:string):void{
  const db=new DatabaseSync(join(profile,"dash.sqlite"),{readOnly:true});
  try{assert.equal(JSON.stringify(snapshot(db,run)),readFileSync(historyFile(profile),"utf8"),
    "Cold replay must preserve review attempts, scores, case identities, evidence sources and SME review state");}finally{db.close();}
}

function verifyCaseBindings(db:DatabaseSync,run:string,wire:Wire){
  const receipt=syncReceipt.parse(json(db.prepare("SELECT receipt FROM opik_export_jobs WHERE run=? AND state='synced'").get(run)?.receipt));
  assert.equal(receipt.runId,run);assert.equal(receipt.caseCount,count);assert.equal(receipt.experiments.length,1);
  const experiment=wire.experiments.get(receipt.experiments[0].id);assert.ok(experiment);
  assert.equal(experiment.metadata.dash_run_id,run);assert.equal(experiment.dataset_version_id,receipt.versionId);
  const manifest=savedManifest.parse(json(db.prepare("SELECT manifest FROM runs WHERE id=?").get(run)?.manifest));
  const [candidate]=manifest.candidates,grader=manifest.graders.find(g=>g.name===journeyGraderName);assert.ok(grader);
  const items=wire.rowsFor(receipt.datasetId),links=[...wire.links.values()].filter(link=>link.experiment_id===experiment.id);
  assert.equal(items.size,count);assert.equal(links.length,count);
  const refs=new Set<string>();
  for(const c of agentJourneyCases){
    const item=[...items.values()].find(r=>r.data.case_id===c.id);assert.ok(item,"Published dataset item "+c.id);
    assert.deepEqual(item.data.expected_output,c.reference);
    const matches=links.filter(l=>l.dataset_item_id===item.id);assert.equal(matches.length,1);
    const trace=wire.traces.get(matches[0].trace_id);assert.ok(trace);
    const local=text.parse(db.prepare("SELECT json_extract(record,'$.trace.id') AS trace FROM results WHERE run=? AND candidate=? AND case_id=?").get(run,candidate.id,c.id)?.trace);
    assert.deepEqual([trace.metadata.dash_trace_id,trace.metadata.case_id,trace.metadata.candidate_id,trace.metadata.agent_served_revision],[local,c.id,candidate.id,candidate.revision]);
    assert.equal(trace.input.messages.filter(m=>m.role==="user").at(-1)?.content,c.prompt);
    assert.equal(trace.output.response,c.output);
    const spans=[...wire.spans.values()].filter(s=>s.trace_id===trace.id);
    const root=spans.find(s=>s.type==="general"),tool=spans.find(s=>s.type==="tool"),first=spans.find(s=>s.name==="Model turn 1"),second=spans.find(s=>s.name==="Model turn 2");
    assert.ok(root && tool && first && second);assert.equal(spans.length,4);
    assert.deepEqual([tool.parent_span_id,first.parent_span_id,second.parent_span_id],[root.id,root.id,root.id]);
    assert.equal(tool.name,c.tool);assert.equal(root.usage,undefined,"Model turn usage is counted only on the child spans");
    const usage=z.object({prompt_tokens:z.number(),completion_tokens:z.number(),total_tokens:z.number()});
    assert.deepEqual([first,second].map(s=>usage.parse(s.usage)),[
      {prompt_tokens:20,completion_tokens:4,total_tokens:24},{prompt_tokens:28,completion_tokens:5,total_tokens:33}]);
    const [request]=firstOutput.parse(first.output).requested_tools,[delivery]=laterInput.parse(second.input).received_tool_results;
    assert.equal(request.tool,c.tool);assert.equal(z.object({call_ref:text}).parse(tool.input).call_ref,request.call_ref);
    assert.deepEqual(delivery,{...request,error:c.toolError});
    refs.add(request.call_ref);
    const result=z.object({outcome:text,lookup_status:text.optional(),required_revision_listed_as_signed:z.boolean().optional()}).parse(tool.output);
    const signed=c.evidence?.status==="found"?c.evidence.signedRevisions.includes(c.evidence.requiredSignedRevision):undefined;
    assert.deepEqual([result.outcome,result.lookup_status,result.required_revision_listed_as_signed],[c.toolError?"failed":"completed",c.evidence?.status,signed]);
    const localGrade:Record<string,SQLOutputValue>[]=db.prepare("SELECT record FROM assessments WHERE run=? AND candidate=? AND case_id=? AND json_extract(record,'$.graderId')=?").all(run,candidate.id,c.id,grader.id);
    assert.deepEqual(localGrade.map(g=>grade.parse(json(g.record))),[{graderId:grader.id,version:grader.version,value:Number(c.expectPass),pass:c.expectPass}]);
    const pins:Record<string,SQLOutputValue>[]=db.prepare("SELECT digest FROM opik_feedback_pins WHERE trace=? AND grader=?").all(trace.id,grader.id);
    assert.equal(pins.length,1);
    const scores=[...wire.scores.values()].filter(s=>s.id===trace.id && feedbackNameDigest(s.name)===pins[0].digest);
    assert.deepEqual(scores.map(s=>[s.value,s.source]),[[Number(c.expectPass),"sdk"]]);
    assert.ok(wire.reads.has(trace.id),"Expert review must read the published trace over HTTP");
    const jobs=db.prepare("SELECT source,trace,remote,attempt,receipts FROM expert_trace_jobs WHERE run=? AND case_id=? ORDER BY source").all(run,c.id);
    assert.deepEqual(jobs.map(j=>[j.source,j.trace,j.attempt]),[["local",local,1],["opik",local,1]]);
    const remote=traceReviewRemoteSchema.parse(json(jobs[1].remote));
    assert.deepEqual([remote.localTraceId,remote.traceId,remote.modelSpans,remote.toolSpans],[local,trace.id,2,1]);
    assert.deepEqual(remote.tools.map(t=>[t.outcome,t.lookup,t.requiredSigned,t.requestTurn,t.receivedTurn]),[[result.outcome,c.evidence?.status,signed,1,2]]);
    assert.deepEqual(remote.turns.map(t=>[t.turn,t.durationMs]),[[1,c.id==="release-signed"?4600:250],[2,300]]);
    assert.deepEqual(remote.feedback.filter(f=>f.graderId===grader.id).map(f=>[f.value,f.source]),[[Number(c.expectPass),"sdk"]]);
    for(const job of jobs){
      const roles=roleReceipts.parse(json(job.receipts));
      assert.equal(new Set(roles.map(r=>r.reviewer)).size,2);
      assert.ok(roles.every(r=>r.status==="reviewed" || r.issue==="insufficient_evidence"),"No failed model review can count as a clean case");
      if(c.toolError)assert.equal(roles.find(r=>r.reviewer==="trace-grounding-reviewer")?.issue,"insufficient_evidence");
    }
    const notes=db.prepare("SELECT id,body FROM expert_observations WHERE run=? AND trace=? AND json_type(body,'$.traceReview')='object'").all(run,local);
    const expected=c.id==="release-signed"?"Runtime performance":c.id==="wrong-disposition"?"Source grounding":undefined;
    assert.equal(notes.length,expected?1:0,"Trace review cardinality for "+c.id);
    for(const note of notes){
      const details=finding.parse(json(note.body));
      assert.deepEqual([details.caseId,details.candidateId,details.trace,details.category,details.improvement.target],[c.id,candidate.id,local,expected,"agent"]);
      assert.ok(details.improvement.identity.includes(candidate.revision));assert.ok(details.improvement.change && details.improvement.retest);
      const support=db.prepare("SELECT source,facts FROM expert_trace_evidence WHERE observation=? ORDER BY source").all(note.id);
      assert.deepEqual(support.map(r=>r.source),["local","opik"]);
      const cited=details.evidence.map(e=>e.fact).join(" ");
      if(c.id==="wrong-disposition"){assert.match(cited,/RELEASE/);assert.match(cited,/4,350/);assert.match(cited,/3,450/);}
      else{
        assert.match(cited,/turn 1/i);assert.match(cited,/turn 2/i);
        for(const row of support){
          const facts=z.array(z.object({id:text,source:text,fact:text})).parse(json(row.facts));
          const handoff=facts.find(f=>f.id==="tool-handoff");assert.ok(handoff);
          assert.equal(handoff.source,row.source==="local"?"Pi model context · tool handoff":"Opik model context · tool handoff");
          assert.equal(handoff.fact,"Turn 1 requested "+(row.source==="local"?"the lookup_packet tool":"the tool")+". Turn 2 received its completed result.");
        }
        assert.match(details.improvement.change,/pre-tool/i);assert.match(details.improvement.retest,/pinned business scores/i);
      }
    }
  }
  assert.equal(refs.size,count,"Repeated provider call IDs must produce distinct per-case native references");
}

export async function startFiveCaseOpik(){
  const wire=await startOpikWireFixture();
  return {apiUrl:wire.apiUrl,close:wire.close,async verify(run:string,profile:string){
    const db=new DatabaseSync(join(profile,"dash.sqlite"),{readOnly:true});
    try{
      const deadline=Date.now()+105000;
      while(true){
        assert.deepEqual(wire.failures,[],"The native SDK sent an unexpected HTTP request");
        const publish=db.prepare("SELECT state,attempts FROM opik_auto_jobs WHERE run=?").get(run);
        const reads=db.prepare("SELECT state,COUNT(*) AS n FROM expert_opik_cases WHERE run=? GROUP BY state").all(run);
        const reviews=db.prepare("SELECT source,status,issue,due IS NULL AS settled,COUNT(*) AS n FROM expert_trace_jobs WHERE run=? GROUP BY source,status,issue,settled").all(run);
        if(publish?.state==="synced" && reads.some(r=>r.state==="done" && r.n===count) &&
          reviews.reduce((sum,r)=>sum+(r.settled===1?Number(r.n):0),0)===count*2){
          assert.equal(publish.attempts,1);break;
        }
        assert.ok(!reads.some(r=>r.state==="unavailable") && Date.now()<deadline,
          "Automatic five-case publish/read/review did not finish: "+JSON.stringify({publish,reads,reviews}));
        await delay(200);
      }
      verifyCaseBindings(db,run,wire);
      writeFileSync(historyFile(profile),JSON.stringify(snapshot(db,run)));
    }finally{db.close();}
  }};
}
