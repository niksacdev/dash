import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {PlatformTraces,occupationalOutput} from "../lib/platform-traces.cjs";
import {PlanningRoute} from "../lib/planner-routing.cjs";
import {consultDomainExpert} from "../lib/expert-lookup.cjs";
import {gdpvalRowUrl,gdpvalRevision} from "../lib/gdpval-source.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,reply} from "./runtime-fixtures.cjs";

const agent={id:"industrial-engineer",version:"3",hash:"a".repeat(64),occupation:"Industrial Engineers"};
const local:LocalCandidate={id:"lmstudio/lfm3-test",model:"lfm3-test",provider:"lmstudio",kind:"model",revision:"model-r3",loaded:true,contextTokens:4096};
const query="CNC cell monitoring";
const hit={taskId:"40a99a31-42d6-4f23-b3ec-8f591afe25b6",revision:gdpvalRevision,sourceUrl:gdpvalRowUrl(101),occupation:"Industrial Engineers",
  sector:"Manufacturing",retrievedFrom:"remote" as const,excerpt:"You are an Industrial Engineer tasked with identifying a solution to enhance safety, automation, and visibility across a robotic Computer Numerical Control (CNC) work cell."};
const schema={type:"object",properties:{metrics:{type:"array"},requirements:{type:"array"}},required:["metrics","requirements"],additionalProperties:false};

test("the actual expert route records model → verified GDPval tool → final expert, with private data confined to explicit local reads",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"dash-platform-trace-")),file=join(dir,"workspace.db");
  const db=new DatabaseSync(file),traces=new PlatformTraces(db),requestId=randomUUID(),signal=new AbortController().signal;
  let calls=0;
  const suppliedText="Confidential operator brief K-197: decide whether the industrial unit needs lifecycle inspection.";
  const passage="Local provider channel: compare the supplied monitoring criteria.";
  const route=new PlanningRoute({discover:async()=>[inventory([local])],invoke:async(model,msg,options)=>{
    assert.equal(model.id,local.id);
    assert.ok(!JSON.stringify(msg).includes(passage));
    options.onPlatformReasoning?.(1,calls===0?passage:"password=SECRET_DO_NOT_STORE");
    return reply(JSON.stringify(++calls===1?{gdpvalSearch:query,metrics:[],requirements:[]}:
      {metrics:["Monitoring evidence coverage"],requirements:["Identify missing readings."],secret:"FORBIDDEN_UNDECLARED_FIELD",prompt:suppliedText}),
      {input_tokens:90,output_tokens:12});
  }},local,{platformTraces:traces},signal,()=>{},requestId);
  const result=await consultDomainExpert({stage:"Manufacturing expert",route,actor:agent,domain:"Manufacturing",activeObjective:suppliedText,
    signal,excludeTaskIds:[],instructions:"Extract measurable criteria.",toolInstructions:"Only request relevant public background.",
    search:async request=>{assert.equal(request.objective,query);return [hit];},schema,payload:{objective:suppliedText},
    validate:obj=>{assert.ok(Array.isArray(obj.metrics));return obj.metrics;}});
  assert.deepEqual(result.findings,["Monitoring evidence coverage"]);assert.equal(calls,2);
  const history=traces.detail(requestId);assert.ok(history);
  assert.deepEqual(history.steps.map(s=>[s.kind,s.status,s.actor?.id]),[["model","succeeded",agent.id],["tool","succeeded",agent.id],["model","succeeded",agent.id]]);
  const [first,lookup,last]=history.steps;
  assert.equal(first.inputTokens,90);assert.equal(last.outputTokens,12);assert.equal(last.revision,local.revision);
  assert.equal(first.reasoning,"available");assert.equal(last.reasoning,"not-recorded");
  assert.deepEqual(lookup.lookup?.sources.map(x=>x.taskId),[hit.taskId]);assert.equal(lookup.lookup?.status,"found");
  assert.deepEqual(traces.readReasoning(requestId,first.id),{text:passage,truncated:false});
  assert.equal(traces.readReasoning(randomUUID(),first.id),null);
  assert.equal(traces.readReasoning(requestId,last.id),null);
  const tool=traces.readExchange(requestId,lookup.id);
  assert.equal(tool?.input,query);assert.equal(JSON.parse(tool?.output??"[]")[0].excerpt,hit.excerpt);
  assert.equal(traces.readExchange(requestId,first.id)?.input,null);
  const output=JSON.parse(traces.readExchange(requestId,last.id)?.output??"{}");
  assert.deepEqual(output,{metrics:["Monitoring evidence coverage"],requirements:["Identify missing readings."]});
  assert.doesNotMatch(JSON.stringify(history),/Confidential operator|Local provider channel|SECRET_DO_NOT_STORE|coverage|CNC cell monitoring/i);
  assert.doesNotMatch(JSON.stringify(result),/Local provider channel|SECRET_DO_NOT_STORE|CNC cell monitoring/);
  db.close();
  const reopened=new DatabaseSync(file);t.after(async()=>{reopened.close();await rm(dir,{recursive:true,force:true});});
  const replay=new PlatformTraces(reopened);
  assert.deepEqual(replay.readReasoning(requestId,first.id),{text:passage,truncated:false});
  assert.deepEqual(replay.readExchange(requestId,last.id)?.output,JSON.stringify(output,null,2));
  assert.doesNotMatch(JSON.stringify(reopened.prepare("SELECT * FROM platform_trace_exchanges").all()),/Confidential operator|FORBIDDEN_UNDECLARED_FIELD|SECRET_DO_NOT_STORE/);
});

test("trace lifetimes bound retained requests, steps and passages, and restart marks interrupted attempts",t=>{
  let now=Date.now();const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const traces=new PlatformTraces(db,()=>now);
  const begin=(requestId:string)=>{const id=randomUUID();traces.begin({requestId,id,stage:"Operator routing",startedAt:now,inputSummary:"One public case"});return id;};
  const old="old",first=begin(old);
  traces.reasoning(old,first,1,"A".repeat(9990));
  assert.deepEqual(traces.readReasoning(old,first),{text:"A".repeat(8192),truncated:true});
  const opened=new PlatformTraces(db,()=>now);
  assert.equal(opened.detail(old)?.steps[0].status,"interrupted");
  for(let n=0;n<98;n++)begin(old);
  assert.equal(traces.detail(old)?.steps.length,96);
  for(let n=0;n<101;n++){now++;begin("request-"+n);}
  assert.equal(traces.list().length,100);assert.equal(traces.detail(old),null);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM platform_trace_passages").get()?.n,0);
  now+=8*24*3600_000;
  assert.deepEqual(traces.list(),[]);
});

test("failure, cancellation, absent reasoning, missing model and trace storage failure remain distinct without extra inference",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const traces=new PlatformTraces(db),controller=new AbortController(),id=randomUUID();
  let dispatched=0;
  const route=new PlanningRoute({discover:async()=>[],invoke:async()=>{
    dispatched++;controller.abort();throw Error("PRIVATE_PROVIDER_FAILURE");
  }},local,{platformTraces:traces},controller.signal,()=>{},id);
  await assert.rejects(route.ask("Manufacturing expert","Inspect",{},schema,80,v=>v));
  const step=traces.detail(id)?.steps[0];assert.equal(step?.status,"canceled");assert.equal(step?.reasoning,"not-recorded");
  assert.doesNotMatch(JSON.stringify(step),/PRIVATE_PROVIDER_FAILURE/);assert.equal(dispatched,1);
  const missingId=randomUUID(),missing=new PlanningRoute({discover:async()=>[],invoke:async()=>assert.fail("offline dispatch")},undefined,{platformTraces:traces},AbortSignal.timeout(4000),()=>{},missingId);
  await assert.rejects(missing.ask("Manufacturing expert","Inspect",{},schema,80,v=>v));
  const failed=traces.detail(missingId)?.steps[0];assert.equal(failed?.status,"failed");assert.match(failed?.outputSummary??"",/no inference dispatched/);
  db.exec("DROP TABLE platform_trace_steps");
  const healthy=new PlanningRoute({discover:async()=>[],invoke:async()=>{dispatched++;return reply('{"ok":true}');}},local,{platformTraces:traces},AbortSignal.timeout(4000),()=>{},randomUUID());
  assert.equal(await healthy.ask("Business expert","Inspect",{},schema,80,v=>v.ok),true);
  assert.equal(dispatched,2);
});

test("only explicitly declared, safe public fields may appear in the output preview",()=>{
  const shortBrief='Inspect internal division code K65 in bay 4';
  assert.equal(shortBrief.length,43);
  const preview=(metric:string|readonly string[],input:unknown)=>occupationalOutput(JSON.stringify({metrics:typeof metric==="string"?[metric]:metric}),"Manufacturing expert",schema,input);
  assert.equal(preview("Verify: "+shortBrief+".",{objective:shortBrief}),undefined);
  assert.equal(preview(shortBrief.toUpperCase(),{caseData:[{brief:shortBrief}]}),undefined);
  assert.equal(preview(["Inspect internal division code","K65 in bay 4"],{objective:shortBrief}),undefined);
  assert.equal(preview("Confirm K-95 before the handoff.",{ids:["K-95"]}),undefined);
  const quoted='Brief from "D7"\\n\\\\operations';
  assert.equal(preview("Source: "+JSON.stringify({brief:quoted}),{cases:[{brief:quoted}]}),undefined);
  assert.equal(preview("Verify the qualified evidence.",{objective:shortBrief})!==undefined,true);
  assert.equal(occupationalOutput(JSON.stringify({gdpvalSearch:"PRIVATE_SEARCH_TERM"}),"Manufacturing expert",{properties:{gdpvalSearch:{}}},{}),undefined);
  const privateBrief="A".repeat(100);
  assert.equal(occupationalOutput(JSON.stringify({metrics:[privateBrief]}),"Manufacturing expert",schema,{objective:privateBrief}),undefined);
  assert.equal(occupationalOutput('{"metrics":["password=secret"]}',"Manufacturing expert",schema,{}),undefined);
  assert.equal(occupationalOutput('{"metrics":["ok"]}',"Sample answer",schema,{}),undefined);
  assert.equal(occupationalOutput('{"prompt":"Extra field"}',"Manufacturing expert",schema,{}),undefined);
});

test("request history separates parallel stage outcomes from a successful retry of the same stage",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const traces=new PlatformTraces(db),id=randomUUID(),retryId=randomUUID();
  let releaseSlow!:()=>void;
  const pending=new Promise<void>(resolve=>{releaseSlow=resolve;});
  const scope=new PlanningRoute({discover:async()=>[],invoke:async(_model,turns)=>{
    if(turns[1].content.includes("slow")){
      await pending;
      throw Error("Private provider error.");
    }
    return reply('{"ok":true}');
  }},local,{platformTraces:traces},AbortSignal.timeout(4000),()=>{},id);
  const ask=(route:PlanningRoute,kind:string)=>route.ask("Same stage","Check", {kind},schema,80,v=>v.ok);
  const slow=ask(scope.fork(),"slow");
  const slowFailure=assert.rejects(slow);
  assert.equal(await ask(scope.fork(),"fast"),true);
  assert.equal(traces.detail(id)?.status,"running");
  releaseSlow();await slowFailure;
  const mixed=traces.detail(id);
  assert.deepEqual([mixed?.status,mixed?.failedSteps],["mixed",1]);
  assert.deepEqual(mixed?.steps.map(row=>row.status),["failed","succeeded"]);

  let attempts=0;
  const retried=new PlanningRoute({discover:async()=>[],invoke:async()=>reply(++attempts===1?"Invalid JSON":'{"ok":true}')},
    local,{platformTraces:traces},AbortSignal.timeout(4000),()=>{},retryId);
  assert.equal(await ask(retried,"retry"),true);assert.equal(attempts,2);
  const recovered=traces.detail(retryId);
  assert.deepEqual([recovered?.status,recovered?.failedSteps],["succeeded",1]);
  assert.deepEqual(recovered?.steps.map(row=>row.status),["failed","succeeded"]);
});

test("a lookup stores its argument only in the dedicated local exchange",t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const traces=new PlatformTraces(db);
  const keyword="PRIVATE_OPERATOR_SEARCH";
  const id=randomUUID(),receipt={status:"no-match" as const,sources:[]};
  traces.lookup(id,receipt,agent,undefined,[],keyword);
  const detail=traces.detail(id);assert.ok(detail);
  assert.equal(detail.steps[0].lookup?.status,"no-match");
  assert.equal(traces.readExchange(id,detail.steps[0].id)?.input,keyword);
  assert.doesNotMatch(JSON.stringify([detail,traces.list(),receipt]),/PRIVATE_OPERATOR_SEARCH/);
  const blocked=randomUUID();
  traces.lookup(blocked,receipt,agent,undefined,[],"api_key=PRIVATE_OPERATOR_SEARCH");
  const blockedDetail=traces.detail(blocked);assert.ok(blockedDetail);
  assert.equal(traces.readExchange(blocked,blockedDetail.steps[0].id)?.input,null);
});
