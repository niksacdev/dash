import {temporaryDatabaseDirectory} from "./temporary-database-fixture.cjs";
import type {WorkbenchDraftBody} from "../contracts/index.cjs";
import {operationCounts} from "./monitor-observations.cjs";
import {appMonitor} from "../lib/application-monitor.cjs";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {WorkbenchDrafts} from "../lib/workbench-drafts.cjs";
import {Bench} from "../lib/bench.cjs";
import {createWorkspaceService} from "../lib/workspace-runtime.cjs";
import {setCaseConcurrency} from "../lib/case-concurrency.cjs";
import {stageDatasetStream} from "../lib/paged-datasets.cjs";
import {referencePack} from "../lib/evaluation-cases.cjs";
import {agentCaseInput} from "../lib/agent-case.cjs";
import {decodeApprovedPrompt} from "../lib/outcome-contracts.cjs";
import {AgentCredentialExposure} from "../lib/runtime-types.cjs";
import type {AgentCandidate,AgentRunReceipt,RuntimeAdapters} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

const profiles:AgentCandidate[]=["current","archived"].map(model=>({id:"hermes/"+model,model,kind:"agent",provider:"hermes",
  endpoint:"http://127.0.0.1:8642/p/"+model,revision:"fixture-1",toolEvents:true,keyRequired:true}));
const responseRule={type:"contains",criteria:"HOLD",name:"Packet disposition",industry:"Manufacturing",category:"Decision",threshold:1};
const toolRule={type:"trajectory",criteria:"lookup",name:"Inventory consulted",industry:"Manufacturing",category:"Action",threshold:1};

test("paired agents receive the same public case, produce independent receipts and keep their scores after restart",async t=>{
  const {directory:dir,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-local-agents-");
  const file=join(dir,"runs.db"), inputs=new Map<string,string[]>(),sessions=new Set<string>(),attempts=new Set<string>();
  const adapters:RuntimeAdapters={discover:async()=>[],invoke:async()=>assert.fail("A deployed agent uses its own runtime"),
    invokeAgent:async(candidate,input,options)=>{
      assert.equal(options.apiKey,"test-local-only");
      assert.ok(!input.includes("HIDDEN-SME") && !input.includes("private-marker"));
      assert.ok(!sessions.has(options.sessionKey));sessions.add(options.sessionKey);
      assert.ok(!attempts.has(options.idempotencyKey));attempts.add(options.idempotencyKey);
      const observed=inputs.get(candidate.id) ?? [];observed.push(input);inputs.set(candidate.id,observed);
      const agent:AgentRunReceipt={provider:"hermes",remoteRunId:"qa-"+options.sessionKey,sessionKey:options.sessionKey,status:"running",
        actions:[],traceCoverage:"partial"};
      options.onReceipt(agent);
      const current=candidate.model==="current";
      const tool= current || !input.includes("RC-18") ? "lookup" : "archive";
      agent.status="completed";agent.traceCoverage=current?"complete":"partial";
      agent.actions=[{tool,phase:"started",seq:1},{tool,phase:current?"completed":"failed",seq:2}];
      return {...reply(current?"HOLD":"CLOSE",{},"completed"),agent};
    }};
  let bench=new Bench(file,adapters,withoutPower);closeAfterTest(()=>bench.db.close());
  t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  for(const p of profiles)bench.agentEndpoints.keys.set(p.id,"test-local-only");
  const rows=["RC-17","RC-18"].map((case_id,i)=>({case_id,prompt:i?"Review this packet":"Which checklist controls?",input:case_id,
    reference:"HIDDEN-SME",sme_rationale:"private-marker",dataset_version:"1",split:"development" as const}));
  const datasetId=bench.importRows("reference","Commissioning intake",rows,{industry:"Manufacturing",family:"Commissioning",category:"Records",tags:[],source:"Synthetic",changeNote:"",parentId:null});
  const graderIds=[bench.graders.save(responseRule,[]),bench.graders.save(toolRule,[])];
  const options={mode:"dataset" as const,datasetId,candidateIds:profiles.map(p=>p.id),graderIds};
  assert.throws(()=>bench.start({...options,inputCap:32}),/host controls its token limits/);
  assert.throws(()=>bench.start({...options,sampling:{temperature:0.4}}),/override/);
  assert.equal(sessions.size,0);
  const attempted=operationCounts("agent.infer"),models=operationCounts("model.infer");
  const id=bench.start(options);await present(bench.active).done;
  assert.equal(bench.detail(id).status,"completed");
  assert.equal(sessions.size,4);assert.equal(attempts.size,4);
  assert.deepEqual(operationCounts("agent.infer"),{...attempted,completed:attempted.completed+4});
  assert.deepEqual(operationCounts("model.infer"),models);
  assert.deepEqual(inputs.get(profiles[0].id),inputs.get(profiles[1].id));
  bench.db.close();bench=new Bench(file,adapters,withoutPower);
  const run=bench.detail(id);
  assert.equal(run.results.length,4);
  assert.ok(present(run.manifest.harnessTiming?.externalByRoleMs?.candidate)>=0);
  assert.equal(run.report?.candidates.length,2);
  assert.deepEqual(run.report?.inferenceDiagnostics,[
    {candidateId:profiles[0].id,assignedCases:2,confirmedAnswers:2,agentTraces:{admittedCases:2,completeCases:2,toolClosures:{observed:2,successful:2}}},
    {candidateId:profiles[1].id,assignedCases:2,confirmedAnswers:2,agentTraces:{admittedCases:2,completeCases:0}},
  ]);
  assert.deepEqual(run.manifest.parameters,{});
  assert.equal(run.lineage?.version,1);
  for(const r of run.results){
    assert.equal(r.agent?.remoteRunId,"qa-"+r.agent?.sessionKey);assert.ok(sessions.has(present(r.agent).sessionKey));
    assert.equal(r.dispatchedMessages?.length,1);assert.equal(r.dispatchedMessages[0].role,"user");
    assert.ok(r.dispatchedMessages[0].content.includes(r.caseId));
    const grades=run.assessments.filter(x=>x.caseId===r.caseId && x.candidate===r.candidateId);
    const current=r.candidateId===profiles[0].id;
    assert.equal(grades.find(g=>g.graderId==="dash/completion/v1")?.value,1);
    assert.equal(grades.find(g=>g.graderId===graderIds[0])?.value,current?1:0);
    assert.equal(grades.find(g=>g.graderId===graderIds[1])?.value,current?1:null);
  }
  assert.ok(!JSON.stringify(bench.exportRun(id)).includes("test-local-only"));
  assert.equal(sessions.size,4);
});

test("single Quick agent establishes a baseline and an intentional repeat adds one isolated attempt",async t=>{
  const calls:string[]=[];
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("model invoked"),
    invokeAgent:async(_agent,input,o)=>{
      calls.push(o.sessionKey);assert.equal(input,"Review packet RC-17 now.");
      return {...reply("HOLD",{},"stop"),agent:{provider:"hermes",sessionKey:o.sessionKey,remoteRunId:"run-"+o.sessionKey,
        status:"completed",actions:[],traceCoverage:"unavailable"}};
    }},withoutPower);t.after(()=>bench.db.close());
  const approved=decodeApprovedPrompt({id:randomUUID(),familyId:randomUUID(),version:1,title:"Packet disposition",mode:"quick",
    domain:"Manufacturing",prompt:"Review packet RC-17 now.",objective:"Decide whether the packet can close.",metrics:[],requirements:[]});
  t.mock.method(bench.workflow,"get",()=>approved);
  t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  for(const p of profiles)bench.agentEndpoints.keys.set(p.id,"test-only");
  const grader=bench.graders.save(responseRule,[]);
  const setup={mode:"quick" as const,candidateScope:"agents" as const,candidateIds:[profiles[0].id],approvedPromptId:approved.id};
  const id=bench.start({...setup,graderIds:[grader]});await present(bench.active).done;
  const baseline=bench.detail(id);assert.equal(baseline.report?.verdict,"single");assert.equal(baseline.lineage?.version,1);
  const request={...setup,repeatOf:id,repeatRequestId:randomUUID()};
  const revision=bench.start(request);await present(bench.active).done;
  assert.equal(bench.start(request),revision);assert.equal(calls.length,2);
  assert.notEqual(calls[0],calls[1]);
  const next=bench.detail(revision);assert.equal(next.lineage?.version,2);assert.equal(next.lineage?.seriesId,baseline.lineage?.seriesId);
});

test("an abrupt process exit during optional status enrichment preserves the confirmed answer on restart",t=>{
  const {directory:dir,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-agent-crash-");
  const file=join(dir,"run.db");
  const child=spawnSync(process.execPath,[join(__dirname,"agent-terminal-crash.cjs"),file],{encoding:"utf8",timeout:12000});
  assert.equal(child.status,86,child.stderr);
  const reopened=new Bench(file,{discover:async()=>[],invoke:async()=>assert.fail("Recovery cannot resubmit inference")},withoutPower);
  closeAfterTest(()=>reopened.db.close());
  const run=reopened.detail(present(reopened.list().runs[0]).id);
  assert.equal(run.status,"interrupted");assert.equal(run.results.length,1);
  const row=run.results[0];assert.equal(row.output,"Packet held.");assert.equal(row.error,null);assert.equal(row.dispatchState,undefined);
  assert.equal(row.agent?.remoteRunId,"durable-8");assert.equal(row.agent.status,"completed");assert.equal(row.telemetry,null);
});

test("agent inference succeeds when its saved answer precedes failed optional enrichment",async t=>{
  const before=operationCounts("agent.infer");
  let submissions=0,notifySaved=()=>{},release=()=>{};
  let lateCheckpointParent:number|null|undefined;
  const saved=new Promise<void>(resolve=>{notifySaved=resolve;});
  const enrichment=new Promise<void>(resolve=>{release=resolve;});
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("unexpected model"),
    invokeAgent:async(_candidate,_input,options)=>{
      submissions++;
      const receipt:AgentRunReceipt={provider:"hermes",remoteRunId:"ticket-1",sessionKey:options.sessionKey,status:"completed",traceCoverage:"partial",actions:[]};
      options.onConfirmedAnswer?.("HOLD",receipt);
      notifySaved();
      await enrichment;
      options.onReceipt(receipt);
      const latest=appMonitor.snapshot().recent[0];
      assert.equal(latest.operation,"case.checkpoint");
      lateCheckpointParent=latest.parent;
      throw Error("Private enrichment failure");
    }},withoutPower);
  t.after(()=>bench.db.close());
  t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  const datasetId=bench.importRows("reference","Review ticket",[{case_id:"A",prompt:"Review this ticket",reference:"HOLD",dataset_version:"1",split:"development"}]);
  const id=bench.start({mode:"dataset",datasetScorer:"exact-reference",datasetId,candidateIds:[profiles[0].id]});
  const finished=present(bench.active).done;
  try {
    await saved;
    await new Promise<void>(resolve=>setImmediate(resolve));
    assert.equal(bench.detail(id).results[0].output,"HOLD");
    assert.deepEqual(operationCounts("agent.infer"),{...before,completed:before.completed+1});
  } finally {release();await finished;}
  const run=bench.detail(id),row=run.results[0];
  assert.equal(run.status,"completed");assert.equal(row.error,null);assert.equal(row.score?.pass,true);
  assert.equal(row.agent?.remoteRunId,"ticket-1");assert.equal(row.telemetry,null);
  assert.equal(lateCheckpointParent,present(appMonitor.snapshot().recent.find(event=>event.operation==="run.execute")).sequence);
  assert.deepEqual(operationCounts("agent.infer"),{...before,completed:before.completed+1});
  assert.equal(submissions,1);
});

test("agent inference fails for a completed answer returned under a different session",async t=>{
  const before=operationCounts("agent.infer");
  let submissions=0;
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("unexpected model"),
    invokeAgent:async(_candidate,_input,options)=>{
      submissions++;
      options.onReceipt({provider:"hermes",remoteRunId:"ticket-2",sessionKey:options.sessionKey,status:"running",traceCoverage:"partial",actions:[]});
      return {...reply("Answer from another session",{},"completed"),agent:{provider:"hermes",remoteRunId:"ticket-2",sessionKey:randomUUID(),status:"completed",traceCoverage:"complete",actions:[]}};
    }},withoutPower);
  t.after(()=>bench.db.close());
  t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  const datasetId=bench.importRows("reference","Review ticket",[{case_id:"B",prompt:"Review this ticket",reference:"HOLD",dataset_version:"1",split:"development"}]);
  const id=bench.start({mode:"dataset",datasetScorer:"exact-reference",datasetId,candidateIds:[profiles[0].id]});
  await present(bench.active).done;
  const run=bench.detail(id),row=run.results[0];
  assert.equal(run.status,"failed");assert.equal(row.output,null);assert.equal(row.score,null);
  assert.equal(row.dispatchState,"interrupted");assert.equal(row.agent?.remoteRunId,"ticket-2");
  assert.deepEqual(operationCounts("agent.infer"),{...before,failed:before.failed+1});
  assert.equal(submissions,1);
});

test("the public multi-turn case is quoted in one user request to the externally configured deployment",()=>{
  assert.equal(agentCaseInput([{role:"user",content:"Review receipt"}]),"Review receipt");
  const turns=[{role:"system" as const,content:"Report the packet ID."},{role:"assistant" as const,content:"Which packet?"},{role:"user" as const,content:"RC-17"}];
  assert.deepEqual(JSON.parse(agentCaseInput(turns)),{case_messages:turns});
});

test("an admitted agent with a broken observation is never submitted a second time in recovery",async t=>{
  const inference=operationCounts("agent.infer");
  const {directory:dir,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-agent-receipt-");
  const file=join(dir,"run.db");let calls=0;
  const adapters:RuntimeAdapters={discover:async()=>[],invoke:async()=>assert.fail("unexpected model"),
    invokeAgent:async(_profile,_input,options)=>{
      calls++;
      options.onReceipt({provider:"hermes",sessionKey:options.sessionKey,remoteRunId:"existing-run-7",actions:[],traceCoverage:"partial",status:"waiting-for-approval"});
      const lane=bench.detail(present(bench.active).id).candidatePartials?.[0];
      assert.equal(lane?.agentProgress?.remoteRunId,"existing-run-7");assert.equal(lane?.agentProgress?.status,"waiting-for-approval");
      throw Error("secret internal server diagnostic");
    }};
  let bench=new Bench(file,adapters,withoutPower);closeAfterTest(()=>bench.db.close());t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  const datasetId=bench.importRows("reference","One case",[{case_id:"C",prompt:"Review this case",reference:"HOLD",dataset_version:"1",split:"development"}]);
  const id=bench.start({mode:"dataset",datasetScorer:"exact-reference",datasetId,candidateIds:[profiles[0].id]});await present(bench.active).done;
  const broken=bench.detail(id).results[0];assert.equal(broken.agent?.remoteRunId,"existing-run-7");
  assert.deepEqual(operationCounts("agent.infer"),{...inference,failed:inference.failed+1});
  assert.equal(broken.dispatchState,"interrupted");assert.equal(broken.score,null);assert.equal(broken.output,null);
  assert.match(present(broken.error),/host run before starting/);
  assert.ok(!JSON.stringify(bench.exportRun(id)).includes("secret internal"));
  // Restore the last pre-terminal SQLite checkpoint, as if the process stopped
  // after admission and before its next status write.
  bench.db.prepare("UPDATE runs SET status='running' WHERE id=?").run(id);
  bench.db.prepare("UPDATE results SET record=json_set(record,'$.dispatchState','pending') WHERE run=?").run(id);
  bench.db.close();bench=new Bench(file,adapters,withoutPower);
  assert.equal(bench.detail(id).status,"interrupted");
  assert.deepEqual(bench.detail(id).report?.inferenceDiagnostics,[{candidateId:profiles[0].id,assignedCases:1,
    confirmedAnswers:0,agentTraces:{admittedCases:1,completeCases:0}}]);
  const restored=bench.detail(id).results[0];assert.equal(restored.agent?.remoteRunId,"existing-run-7");
  assert.equal(restored.dispatchState,"interrupted");assert.match(present(restored.error),/Check the saved host run/);
  assert.equal(calls,1);
});

test("a failed deployment keeps its completed lookup score independently from its missing answer",async t=>{
  const {directory:dir,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-failed-agent-action-");
  const file=join(dir,"run.db");let submissions=0;
  const adapters:RuntimeAdapters={discover:async()=>[],invoke:async()=>assert.fail("The action rule needs no model"),
    invokeAgent:async(_profile,_input,options)=>{
      submissions++;
      options.onReceipt({provider:"hermes",sessionKey:options.sessionKey,remoteRunId:"failed-after-lookup",status:"failed",traceCoverage:"complete",
        actions:[{seq:1,tool:"lookup_packet",phase:"started"},{seq:2,tool:"lookup_packet",phase:"completed"}]});
      throw Error("private upstream finalization error");
    }};
  let bench=new Bench(file,adapters,withoutPower);closeAfterTest(()=>bench.db.close());
  t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  const datasetId=bench.importRows("reference","Agent actions",[{case_id:"RC-17",prompt:"Review the packet",reference:"HOLD",dataset_version:"1",split:"development"}],
    {industry:"Manufacturing",family:"Commissioning",category:"Records",tags:[],source:"Synthetic",changeNote:"",parentId:null});
  const lookup=bench.graders.save({...toolRule,criteria:"lookup_packet"},[]);
  const lookupAndClose=bench.graders.save({...toolRule,name:"Read and close",criteria:"lookup_packet\nclose_packet"},[]);
  const answer=bench.graders.save(responseRule,[]);
  const id=bench.start({mode:"dataset",datasetScorer:"selected-graders",datasetId,graderIds:[lookup,lookupAndClose,answer],candidateIds:[profiles[0].id]});
  await present(bench.active).done;
  bench.db.close();bench=new Bench(file,adapters,withoutPower);
  const run=bench.detail(id);assert.equal(run.status,"failed");assert.equal(submissions,1);
  assert.equal(run.results[0].output,null);assert.equal(run.results[0].score,null);
  assert.equal(run.results[0].agent?.actions.at(-1)?.phase,"completed");
  assert.deepEqual(run.report?.inferenceDiagnostics,[{candidateId:profiles[0].id,assignedCases:1,confirmedAnswers:0,
    agentTraces:{admittedCases:1,completeCases:1,toolClosures:{observed:1,successful:1}}}]);
  assert.equal(run.assessments.find(row=>row.graderId===lookup)?.value,1);
  assert.equal(run.report?.metrics.find(metric=>metric.id===lookup)?.caseScores[0].values[0].score,1);
  assert.equal(run.assessments.find(row=>row.graderId===lookupAndClose)?.value,null);
  assert.ok(!run.assessments.some(row=>row.graderId===answer || row.graderId==="dash/completion/v1"));
});

test("stopping a case waiting for human input keeps the last Hermes receipt and never advances the dataset",async t=>{
  let waiting!:()=>void;
  const admitted=new Promise<void>(resolve=>{waiting=resolve;});
  let submissions=0;
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("unexpected model"),
    invokeAgent:async(_profile,_input,options)=>{
      submissions++;
      options.onReceipt({provider:"hermes",sessionKey:options.sessionKey,remoteRunId:"human-input-4",status:"waiting-for-input",traceCoverage:"partial",actions:[]});
      waiting();
      return new Promise<never>((_,reject)=>options.signal.addEventListener("abort",()=>reject(options.signal.reason),{once:true}));
    }},withoutPower);
  t.after(()=>bench.db.close());
  t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  const datasetId=bench.importRows("reference","Clarification",["first","second"].map(case_id=>({case_id,prompt:"Review the packet",reference:"HOLD",dataset_version:"1",split:"development" as const})));
  const inference=operationCounts("agent.infer");
  const id=bench.start({mode:"dataset",datasetScorer:"exact-reference",datasetId,candidateIds:[profiles[0].id]});
  const job=present(bench.active);
  await admitted;
  assert.equal(operationCounts("agent.infer").active,inference.active+1);
  assert.equal(operationCounts("run.execute").active,1);
  assert.equal(bench.detail(id).candidatePartials?.[0]?.agentProgress?.status,"waiting-for-input");
  bench.stop(id);await job.done;
  const run=bench.detail(id);
  assert.equal(run.status,"canceled");assert.equal(submissions,1);
  assert.deepEqual(operationCounts("agent.infer"),{...inference,canceled:inference.canceled+1});
  const row=run.results[0];assert.equal(row.dispatchState,"canceled");assert.equal(row.output,null);assert.equal(row.score,null);
  assert.equal(row.agent?.remoteRunId,"human-input-4");assert.equal(row.agent.status,"waiting-for-input");
});

test("a serving identity reported by either candidate disqualifies that judge across lanes and saved review, including a model used only on an earlier Pi turn",async t=>{
  const compared=[{...profiles[0],provider:"pi" as const,id:"pi/reader"},profiles[1]];
  const judge={id:"lmstudio/local-review",kind:"model" as const,provider:"lmstudio" as const,model:"local-review",nativeKey:"Qwen/Qwen3-8B-GGUF",loaded:true};
  const {directory:dir,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-agent-judge-");
  const file=join(dir,"runs.db");let slow="",judgeCalls=0;
  let allowSlow!:()=>void;
  let otherFinished:Promise<void>;
  const finishOrders:string[]=[];
  const adapters:RuntimeAdapters={discover:async()=>[inventory([judge])],invoke:async()=>{judgeCalls++;return reply('{"score":1,"reason":"Matched"}');},
    invokeAgent:async (candidate,_task,options)=>{
      if(candidate.id===slow)await otherFinished;
      const agent:AgentRunReceipt={provider:candidate.provider,sessionKey:options.sessionKey,remoteRunId:"qa-"+options.sessionKey,status:"completed",traceCoverage:"complete",actions:[],
        ...(candidate.id===compared[0].id && (slow===candidate.id
          ? {runtime:{provider:"remote",model:"mlx-community/Qwen3-8B-4bit"}}
          : {runtime:{provider:"local",model:"different-final"},turns:[{turn:1,runtime:{provider:"remote",model:"mlx-community/Qwen3-8B-4bit"}}]}))};
      options.onReceipt(agent);finishOrders.push(candidate.id);
      if(candidate.id!==slow)allowSlow();
      return {...reply("HOLD",{},"completed"),agent};
    }};
  let bench=new Bench(file,adapters,withoutPower);closeAfterTest(()=>bench.db.close());await bench.refresh();
  setCaseConcurrency(bench.db,{mode:"manual",limit:2});
  t.mock.method(bench.agentEndpoints,"list",()=>compared);
  const datasetId=bench.importRows("reference","Independence",[{case_id:"A",prompt:"Review",reference:"HOLD",dataset_version:"1",split:"development"}],
    {industry:"Manufacturing",family:"Commissioning",category:"Records",tags:[],source:"Synthetic",changeNote:"",parentId:null});
  const rubric=bench.graders.save({...responseRule,type:"judge",judgeId:judge.id},[judge]);
  const rule=bench.graders.save(responseRule,[]);
  const ids:string[]=[];
  for(const candidate of compared){
    slow=candidate.id;otherFinished=new Promise<void>(resolve=>{allowSlow=resolve;});
    const id=bench.start({mode:"dataset",datasetId,candidateIds:compared.map(p=>p.id),graderIds:[rule,rubric]});
    await present(bench.active).done;ids.push(id);
  }
  assert.deepEqual(finishOrders,[compared[1].id,compared[0].id,compared[0].id,compared[1].id]);assert.equal(judgeCalls,0);
  bench.db.close();bench=new Bench(file,adapters,withoutPower);await bench.refresh();
  for(const id of ids){
    const run=bench.detail(id);assert.equal(run.status,"completed");
    const unavailable=run.assessments.filter(g=>g.graderId===rubric);assert.equal(unavailable.length,2);
    assert.ok(unavailable.every(g=>g.judgeConflict && g.value===null && g.pass===null));
    assert.ok(run.conflictingReviewGraderIds?.includes(rubric));
    assert.ok(run.assessments.filter(g=>g.graderId===rule).every(g=>g.value===1));
    await assert.rejects(bench.reviewSavedCase({run:id,caseId:"A",grader:rubric}),/independent judge/);
  }
  assert.equal(judgeCalls,0);
});

test("a credential withheld after confirmed host completion carries rotation guidance into the saved result and export",async t=>{
  const key="secret-fixture-profile-key";
  const adapters:RuntimeAdapters={discover:async()=>[],invoke:async()=>assert.fail("unexpected model"),
    invokeAgent:async(_profile,_input,options)=>{
      options.onReceipt({provider:"hermes",sessionKey:options.sessionKey,remoteRunId:"completed-withheld",status:"completed",traceCoverage:"complete",actions:[]});
      const error=new AgentCredentialExposure();
      error.message+=" "+key;
      throw error;
    }};
  const bench=new Bench(":memory:",adapters,withoutPower);t.after(()=>bench.db.close());
  t.mock.method(bench.agentEndpoints,"list",()=>profiles);bench.agentEndpoints.keys.set(profiles[0].id,key);
  const datasetId=bench.importRows("reference","Credential safeguard",[{case_id:"A",prompt:"Review the packet",reference:"HOLD",dataset_version:"1",split:"development"}]);
  const id=bench.start({mode:"dataset",datasetId,datasetScorer:"exact-reference",candidateIds:[profiles[0].id]});
  await present(bench.active).done;
  const run=bench.detail(id), exported=bench.exportRun(id);
  assert.equal(run.status,"failed");assert.equal(run.results[0].dispatchState,undefined);assert.equal(run.results[0].agent?.status,"completed");
  assert.equal(run.results[0].output,null);assert.equal(run.results[0].score,null);assert.match(present(run.results[0].error),/Rotate the credential in Hermes/);
  assert.match(JSON.stringify(exported),/Rotate the credential in Hermes/);
  assert.ok(!JSON.stringify(run).includes(key));assert.ok(!JSON.stringify(exported).includes(key));
});

test("an alternate Pi adapter cannot checkpoint private channel text as a final answer",async t=>{
  const pi:AgentCandidate={...profiles[0],provider:"pi",id:"pi/withheld"},secret="SYNTHETIC_PRIVATE_CHANNEL";
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("unexpected model"),invokeAgent:async(_c,_input,options)=>{
    const agent:AgentRunReceipt={provider:"pi",sessionKey:options.sessionKey,remoteRunId:"withheld",status:"completed",traceCoverage:"complete",actions:[]};
    options.onReceipt(agent);
    return {...reply("<|channel>thought "+secret+"<channel|> HOLD",{},"completed"),agent};
  }},withoutPower);
  t.after(()=>bench.db.close());t.mock.method(bench.agentEndpoints,"list",()=>[pi]);
  const datasetId=bench.importRows("reference","Private marker safeguard",[{case_id:"A",prompt:"Review the packet",reference:"HOLD",dataset_version:"1",split:"development"}]);
  const id=bench.start({mode:"dataset",datasetId,datasetScorer:"exact-reference",candidateIds:[pi.id]});await present(bench.active).done;
  const row=bench.detail(id).results[0];assert.equal(row.output,null);assert.equal(row.score,null);
  assert.match(row.error ?? "",/private reasoning markers/);
  assert.ok(!JSON.stringify(bench.db.prepare("SELECT record FROM results WHERE run=?").all(id)).includes(secret));
  assert.ok(!JSON.stringify(bench.exportRun(id)).includes(secret));
});

test("quit aborts an in-flight deployment check and prevents reviewed or direct launches after shutdown",async t=>{
  let probing!:()=>void;
  const startedProbe=new Promise<void>(resolve=>{probing=resolve;});
  let submissions=0;
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("unexpected model"),
    checkAgent:async(_agent,_key,signal)=>{
      probing();
      await new Promise<void>(resolve=>signal.addEventListener("abort",()=>resolve(),{once:true}));
      // The gateway may deliver a successful late result. The dispatch boundary must still close.
    },
    invokeAgent:async()=>{submissions++;assert.fail("The application already began shutdown");}},withoutPower);
  t.after(()=>bench.db.close());t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  const datasetId=bench.importRows("reference","Quit gate",[{case_id:"A",prompt:"Review",reference:"HOLD",dataset_version:"1",split:"development"}]);
  const setup={mode:"dataset" as const,datasetScorer:"exact-reference" as const,datasetId,candidateIds:[profiles[0].id]};
  const starting=bench.startReviewed(setup,async()=>assert.fail("unexpected grader"));
  await startedProbe;assert.equal(bench.beginShutdown(),undefined);assert.equal(bench.beginShutdown(),undefined);
  await assert.rejects(starting,/DASH is closing/);
  assert.throws(()=>bench.start(setup),/DASH is closing/);
  assert.equal(submissions,0);assert.equal(bench.list().runs.length,0);
});

test("shared launch checks the whole roster before either deployment receives a case",async t=>{
  const probes:string[]=[];let calls=0;
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("unexpected model"),
    checkAgent:async profile=>{probes.push(profile.id);if(profile.id===profiles[1].id)throw Error("private upstream diagnostic");},
    invokeAgent:async()=>{calls++;assert.fail("The second deployment failed readiness");}},withoutPower);
  t.after(()=>bench.db.close());t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  const datasetId=bench.importRows("reference","Roster preflight",[{case_id:"check",prompt:"Check packet",reference:"HOLD",dataset_version:"1",split:"development"}]);
  const setup={mode:"dataset" as const,datasetScorer:"exact-reference" as const,datasetId,candidateIds:profiles.map(p=>p.id)};
  await assert.rejects(bench.startReviewed(setup,async()=>assert.fail("No judge requested")), /archived could not be verified.*No candidate requests were sent/);
  assert.deepEqual(probes,setup.candidateIds);assert.equal(bench.list().runs.length,0);
  const id=bench.start(setup);await present(bench.active).done;
  const run=bench.detail(id);assert.equal(run.status,"failed");assert.equal(run.results.length,0);assert.equal(calls,0);
  assert.ok(!JSON.stringify(run).includes("private upstream diagnostic"));
});

test("workbench intent fences candidate and judge dispatch, survives history and permits an intentional saved mixed repeat",async t=>{
  const model={id:"lmstudio/test-model",kind:"model" as const,provider:"lmstudio" as const,model:"test-model",loaded:true};
  let submits=0,probes=0;
  const bench=new Bench(":memory:",{discover:async()=>[inventory([model])],invoke:async()=>{submits++;return reply("HOLD",{},"stop");},
    checkAgent:async()=>{probes++;},invokeAgent:async(_candidate,_input,options)=>{
      submits++;
      return {...reply("HOLD",{},"stop"),agent:{provider:"hermes",sessionKey:options.sessionKey,remoteRunId:"run-"+options.sessionKey,
        status:"completed",traceCoverage:"unavailable",actions:[]}};
    }},withoutPower);t.after(()=>bench.db.close());
  await bench.refresh();
  const approved=decodeApprovedPrompt({id:randomUUID(),familyId:randomUUID(),version:1,title:"Packet decision",mode:"quick",
    domain:"Manufacturing",prompt:"Inspect RC-17.",objective:"Decide whether to hold RC-17.",metrics:[],requirements:[]});
  t.mock.method(bench.workflow,"get",()=>approved);
  t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  for(const p of profiles)bench.agentEndpoints.keys.set(p.id,"test-only");
  const base={mode:"quick" as const,approvedPromptId:approved.id,candidateIds:[profiles[0].id]};
  const mixed=[profiles[0].id,model.id];
  const judgeCheck=async()=>assert.fail("An incompatible lineup must not reach judge review");
  await assert.rejects(bench.startReviewed({...base,candidateScope:"models"},judgeCheck),/different workflow/);
  await assert.rejects(bench.startReviewed({...base,candidateIds:mixed,candidateScope:"agents"},judgeCheck),/accepts deployed agents/);
  await assert.rejects(bench.startReviewed({...base,candidateIds:mixed,candidateScope:"legacy-mixed"},judgeCheck),/only repeat/);
  await assert.rejects(bench.startReviewed(base,judgeCheck),/Open Agent EvalBench/);
  const datasetId=bench.importRows("reference","Inspection",[{case_id:"one",prompt:"Review RC-17.",reference:"HOLD",dataset_version:"1",split:"development"}]);
  await assert.rejects(bench.startReviewed({mode:"dataset",datasetId,candidateIds:[model.id],candidateScope:"agents"},judgeCheck),/accepts deployed agents/);
  assert.equal(probes,0);assert.equal(submits,0);assert.equal(bench.list().runs.length,0);
  const trajectory=bench.graders.save(toolRule,[]);
  assert.ok(bench.quickGraderOptions(approved.id,"agents").available.some(g=>g.id===trajectory));
  assert.ok(!bench.quickGraderOptions(approved.id,"models").available.some(g=>g.id===trajectory));
  const run=bench.start({...base,candidateScope:"agents",inspectionOnly:true});
  await present(bench.active).done;
  assert.equal(bench.detail(run).manifest.candidateScope,"agents");assert.equal(bench.list().runs[0].candidateScope,"agents");
  // Simulate the exact stored layout of a pre-scope, mixed-lane Quick compare.
  bench.db.prepare("UPDATE runs SET manifest=json_insert(json_remove(manifest,'$.candidateScope'),'$.candidates[#]',json(?)) WHERE id=?").run(JSON.stringify(model),run);
  const archived=bench.db.prepare("SELECT manifest FROM runs WHERE id=?").get(run)?.manifest;
  assert.equal(bench.list().runs[0].candidateScope,"legacy-mixed");
  assert.equal(bench.detail(run).manifest.candidateScope,"legacy-mixed");
  const repeat={...base,candidateIds:mixed,repeatOf:run,repeatRequestId:randomUUID()};
  const child=bench.start(repeat);await present(bench.active).done;
  assert.equal(bench.detail(child).manifest.candidateScope,"legacy-mixed");
  assert.equal(bench.start({...repeat,candidateScope:"legacy-mixed"}),child);
  assert.throws(()=>bench.start({...repeat,candidateScope:"models"}),/different setup/);
  assert.equal(bench.db.prepare("SELECT manifest FROM runs WHERE id=?").get(run)?.manifest,archived);
  assert.equal(submits,3);
});

test("draft catalogues distinguish empty agent setups and preserve pre-workbench mixed drafts on reopen",async t=>{
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail()},withoutPower);t.after(()=>bench.db.close());
  const drafts=new WorkbenchDrafts(bench.db,bench.workflow);
  const initial:WorkbenchDraftBody={mode:"quick",candidateScope:"agents",datasetId:"",approvedId:null,preparedId:null,parentId:null,sourceRunId:null,
    objective:"Review a packet",metrics:"",domain:"Manufacturing",chosenMetrics:null,criteria:"",inputCap:"",outputCap:"",structuredOutput:false,variant:false,
    reviewPrompt:"",reviewMetrics:"",reviewSchema:"",reviewInput:"",lanes:[null,null],graderIds:[],measures:[],designed:false,inspectionOnly:false,
    scorer:null,caseJudgeId:"",weights:null};
  const id=randomUUID();drafts.save({id,revision:0,body:initial});
  assert.equal(drafts.open(id).body.candidateScope,"agents");
  const previous=randomUUID(),briefing={...initial,objective:"Review a packet",clarification:{kind:"needs-detail",missing:"decision",
    question:"What is the outcome?",answers:[{missing:"public-record",answer:"The register lists the signed inventory."}],
    reply:"local unfinished reply"}};
  drafts.save({id:previous,revision:0,body:briefing});
  const loaded=drafts.open(previous).body;
  assert.equal(loaded.objective,"Review a packet\n\nRecord: The register lists the signed inventory.");
  assert.equal(loaded.clarification?.reply,"local unfinished reply");assert.equal(loaded.clarification?.answers,undefined);
  assert.equal(drafts.open(previous).body.objective,loaded.objective);
  drafts.save({id:previous,revision:1,body:loaded});
  assert.equal(drafts.open(previous).body.objective,loaded.objective);

  assert.equal(drafts.list()[0].candidateScope,"agents");
  const mixed=[profiles[0].id,"lmstudio/test-model"];
  assert.throws(()=>drafts.save({id:randomUUID(),revision:0,body:{...initial,lanes:mixed,candidateScope:"legacy-mixed"}}),/resumed from its saved draft/);
  const vintage={...initial,lanes:mixed};delete vintage.candidateScope;
  bench.db.prepare("UPDATE workbench_drafts SET body=? WHERE id=?").run(JSON.stringify(vintage),id);
  assert.equal(drafts.list().find(row=>row.id===id)?.candidateScope,"legacy-mixed");
  const restored=drafts.open(id);assert.equal(restored.body.candidateScope,"legacy-mixed");
  const updated=drafts.save({id,revision:restored.info.revision,body:restored.body});
  assert.equal(updated.candidateScope,"legacy-mixed");
  assert.equal(drafts.open(id).info.candidateScope,"legacy-mixed");
});

for(const limit of [1,4]){
  test("two reviewed agent dataset runs share "+(limit===1?"one manual slot":"four automatic slots")+", reopen independently and cancel by run ID",{timeout:20000},async t=>{
    const {directory,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-overlapping-agent-runs-");
    const file=join(directory,"workspace.sqlite");
    const gates=Array.from({length:2},()=>{
      let open!:()=>void;
      return {promise:new Promise<void>(resolve=>{open=resolve;}),open:()=>open()};
    });
    let peak=0,active=0,ready!:()=>void;
    const firstDispatches=new Promise<void>(resolve=>{ready=resolve;});
    const sessions=new Set<string>(), submissions:[number,string][]=[];
    const bench=new Bench(file,{discover:async()=>[],invoke:async()=>assert.fail("No model lane"),
      invokeAgent:async(candidate,input,options)=>{
        const group=input.includes("batch-A")?0:1;
        submissions.push([group,candidate.id]);
        assert.ok(!sessions.has(options.sessionKey));sessions.add(options.sessionKey);
        peak=Math.max(peak,++active);
        const agent:AgentRunReceipt={provider:"hermes",remoteRunId:"test-"+options.sessionKey,sessionKey:options.sessionKey,
          status:"running",actions:[],traceCoverage:"partial"};
        options.onReceipt(agent);
        if(submissions.length===limit)ready();
        try{await gates[group].promise;return {...reply("HOLD",{},"completed"),agent:{...agent,status:"completed"}};}
        finally{active--;}
      }},withoutPower);
    closeAfterTest(()=>bench.db.close());
    t.mock.method(bench.agentEndpoints,"list",()=>profiles);
    const service=createWorkspaceService(bench,{profileDirectory:directory,backgroundProcessing:false},()=>{});
    const requests=["batch-A","batch-B"].map(batch=>({
      mode:"dataset" as const,candidateScope:"agents" as const,datasetScorer:"exact-reference" as const,graderIds:[],animation:false,
      datasetId:bench.importRows("reference",batch,[0,1].map(i=>({case_id:"case-"+i,prompt:batch+" case "+i,
        reference:"HOLD",dataset_version:"1",split:"development"}))),candidateIds:profiles.map(p=>p.id),
    }));
    try{
      await service.invoke("setCaseConcurrency",limit===1?{mode:"manual",limit}:{mode:"auto"});
      const ids=await Promise.all(requests.map(request=>service.invoke("start",request)));
      assert.equal(new Set(ids).size,2);
      await Promise.race([firstDispatches,...ids.map(id=>service.waitForRun(id).then(()=>assert.fail("The batch ended before observed overlap")))]);
      assert.equal(peak,limit);
      if(limit===4)assert.deepEqual(submissions.map(([g,c])=>g+" "+c).sort(),requests.flatMap((q,i)=>q.candidateIds.map(c=>i+" "+c)).sort());
      const first=submissions[0][0],second=1-first;
      const details=await Promise.all(ids.map(id=>service.invoke("detail",id)));
      assert.ok(details.every(detail=>detail.status==="running"));
      assert.equal(details[first].candidatePartials?.length,limit===4?2:1);
      assert.equal(details[second].candidatePartials?.length,limit===4?2:0);
      let drained=false;
      const stopped=service.waitForRun(ids[first]).then(()=>{drained=true;});
      await service.invoke("stop",ids[first]);
      await new Promise<void>(resolve=>setImmediate(resolve));
      assert.equal(drained,false);
      gates[first].open();await stopped;
      assert.equal((await service.invoke("detail",ids[first])).status,"canceled");
      assert.equal((await service.invoke("detail",ids[second])).status,"running");
      gates[second].open();await service.waitForRun(ids[second]);
      assert.equal((await service.invoke("detail",ids[second])).status,"completed");
      assert.equal(submissions.filter(([group])=>group===second).length,4);
      assert.equal(submissions.filter(([group])=>group===first).length,limit===4?2:1);
      assert.equal(peak,limit);
    }finally{for(const gate of gates)gate.open();await service.close();}
  });
}

test("direct and reviewed agent admission reject missing last-page evidence before any provider request",async t=>{
  const {directory,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-paged-evidence-");
  let providerCalls=0;
  const bench=new Bench(join(directory,"runs.db"),{discover:async()=>[],invoke:async()=>assert.fail(),
    checkAgent:async()=>{providerCalls++;},invokeAgent:async()=>{providerCalls++;return assert.fail();}},withoutPower);
  closeAfterTest(()=>bench.db.close());
  t.mock.method(bench.agentEndpoints,"list",()=>profiles);
  for(const agent of profiles)bench.agentEndpoints.keys.set(agent.id,"test-only");
  async function* source(){
    for(let i=0;i<502;i++)yield Buffer.from(JSON.stringify({case_id:"case-"+i,prompt:"Review",
      dataset_version:"1",split:"development",...(i<501 && {reference:"HOLD"})})+"\n");
  }
  const staged=await stageDatasetStream(bench.db,referencePack,"Last case unlabeled",source(),new AbortController().signal);
  const datasetId=staged.commit(bench.catalog,{industry:"Manufacturing",family:"Packets",category:"Testing",tags:[],
    source:"Synthetic",changeNote:"",parentId:null});
  const request={mode:"dataset" as const,candidateScope:"agents" as const,datasetId,datasetScorer:"exact-reference" as const,
    candidateIds:profiles.map(agent=>agent.id)};
  assert.throws(()=>bench.start(request),/reference on every case/);
  await assert.rejects(bench.startReviewed(request,async()=>true),/reference on every case/);
  const options=await bench.reviewDatasetGraderOptions(datasetId);
  assert.equal(options.expectedAnswerCount,501);
  assert.deepEqual(options.missingEvidenceCases.reference,["case-501"]);
  assert.equal(providerCalls,0);
});
