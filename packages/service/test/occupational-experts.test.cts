import {operatorRunDetail} from "../lib/export-diagnostics.cjs";
import {gdpvalKnowledgePins} from "../lib/gdpval-knowledge-catalog.cjs";
import {gdpvalRevision,gdpvalRowUrl} from "../lib/gdpval-source.cjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import {Bench} from "../lib/bench.cjs";
import {confirmGraderPlan,designGraderPlan} from "../lib/grader-designer.cjs";
import {listOccupationalExperts,occupationalExpertInstructions,selectOccupationalExpert} from "../lib/occupational-experts.cjs";
import {gdpvalJudgeSpec} from "../lib/evaluation-cases.cjs";
import {expertInstructionsFor,type DomainRole} from "../lib/domain-profiles.cjs";
import type {ExpertSearch} from "../lib/expert-lookup.cjs";
import type {Domain} from "../agents/registry.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply} from "./runtime-fixtures.cjs";

test("occupation routing respects industry, source identity, explicit selection and ambiguous tasks",()=>{
  const cases:[Domain,string,string|undefined][]=[
    ["Manufacturing","Reduce assembly line bottlenecks by comparing workstation cycle times.","industrial-engineering-expert"],
    ["Manufacturing","Compare supplier quotations for an electronic component and prepare the purchasing decision.","manufacturing-purchasing-expert"],
    ["Financial Services","Compare an American option pricing model with a volatility-based method.","investment-analysis-expert"],
    ["Financial Services","Review the general ledger journal entries against the period close audit evidence.","accounting-audit-expert"],
    ["Manufacturing","Review this item for the team.",undefined],
    ["Manufacturing","Check the production line cycle time and compare supplier quotations.",undefined],
    ["Manufacturing","Reconcile the general ledger and document the accounting audit.",undefined],
  ];
  for(const [domain,objective,id] of cases)assert.equal(selectOccupationalExpert({domain,objective})?.id,id,objective);
  const request={domain:"Manufacturing" as const,objective:"Assess procurement and choose a supplier."};
  const fromSource=present(selectOccupationalExpert({...request,verifiedOccupation:"Industrial Engineers"}));
  assert.equal(fromSource.source,"source");assert.equal(fromSource.id,"industrial-engineering-expert");
  assert.equal(selectOccupationalExpert({...request,requestedOccupation:"Industrial Engineers"})?.source,"operator");
  assert.throws(()=>selectOccupationalExpert({...request,verifiedOccupation:"Industrial Engineers",requestedOccupation:"Buyers and Purchasing Agents"}),/source/);
  assert.throws(()=>selectOccupationalExpert({...request,requestedOccupation:"Accountants and Auditors"}),/industry/);
  assert.equal(selectOccupationalExpert({...request,verifiedOccupation:"New professional occupation"}),undefined);
  assert.equal(listOccupationalExperts().length,4);
  assert.match(occupationalExpertInstructions(fromSource),/handoffs/);
  assert.throws(()=>occupationalExpertInstructions({...fromSource,hash:"a".repeat(64)}),/release/);
});

test("large approved occupational libraries pin the relevant lessons without altering the custom prompt",()=>{
  const occupation="Industrial Engineers",base="Complete the operator’s task using its evidence.";
  const lessons=Array.from({length:12},(_,index)=>({id:index.toString(16).padStart(64,"0"),occupation,
    principle:(index===8?"Examine conveyor bottlenecks before reallocating capacity.":"Document inventory checks before closing a stock count.").repeat(9),
    appliesWhen:"The person needs the listed professional review.",evidence:"Identify the evidence in the submitted work."}));
  const role:DomainRole={domain:"Manufacturing",role:"expert",version:3,hash:"b".repeat(64),sources:[],instructions:base,knowledge:lessons};
  const route=present(selectOccupationalExpert({domain:role.domain,requestedOccupation:occupation,objective:"Find conveyor bottlenecks and recover capacity.",role}));
  assert.deepEqual(route.knowledge?.appliedLessonIds,[lessons[8].id]);
  const applied=expertInstructionsFor(role,occupation,route.knowledge?.appliedLessonIds);
  assert.ok(applied.startsWith(base));assert.ok(applied.includes("conveyor"));assert.ok(!applied.includes("stock count"));
  const other=present(selectOccupationalExpert({domain:role.domain,requestedOccupation:occupation,objective:"Explain X.",role}));
  assert.equal(expertInstructionsFor(role,occupation,other.knowledge?.appliedLessonIds),base);
  assert.equal(route.knowledge?.revision,other.knowledge?.revision);
});

test("jury instructions follow the reviewed occupational choice into the independent G-Eval call",async t=>{
  const planner:LocalCandidate={kind:"model",id:"ollama/lfm3-designer",model:"lfm3-designer",provider:"ollama",loaded:true};
  const judge:LocalCandidate={kind:"model",id:"ollama/independent",model:"independent",provider:"ollama",loaded:true,revision:"qa2"};
  const specialized:LocalCandidate={kind:"model",id:"ollama/purchasing",model:"purchasing",provider:"ollama",loaded:true,revision:"buyer-test"};
  const servers=[inventory([planner,specialized,judge])];
  const privateQuery="supplier unit comparison api_key=sk-test-PRIVATE-lookup-471";
  const intros:string[]=[],designs:string[]=[];
  const bench=new Bench(":memory:",{discover:async()=>servers,invoke:async(candidate,messages,options)=>{
    if(options.planning){
      assert.equal(candidate.id,specialized.id);
      const wire=present(messages.at(-1)).content;
      designs.push(wire);
      if(messages.some(message=>message.content.includes("gdpvalSearch")) && !wire.includes('"gdpvalLookup"'))
        return reply(JSON.stringify({M1:null,gdpvalSearch:privateQuery}));
      return reply(JSON.stringify({M1:{choice:"NEW:judge",name:"Offer comparability",threshold:.8,criteria:"Compare the submitted supplier quotations on the same unit basis.",
        taskIntroduction:"Evaluate the submitted sourcing handoff.",reason:"The proposed comparison can be checked in the answer.",
        anchors:{full:"States the unit basis of both offers.",partial:"States the unit basis of only one offer.",zero:"Omits both unit bases.",evidence:"response"}}}));
    }
    if(candidate.id===planner.id)return reply("Only the first offer states a unit price.");
    assert.equal(candidate.id,judge.id);
    if(!options.structured)intros.push(present(messages.at(-1)).content);
    return reply(options.structured?'{"score":5,"reason":"Only one unit basis is stated."}':"Inspect whether the answer compares both offers.");
  }});
  t.after(()=>bench.db.close());bench.servers=servers;
  const request={domainId:"Manufacturing",objective:"Compare the supplier quotations for a component and report the unit basis of the offers.",metrics:"Offer comparison quality"};
  const profiles=bench.workflow.occupationalProfiles;
  const buyer=profiles.get("manufacturing-purchasing-expert");
  const instructions=buyer.instructions+" Include the unit basis in every offer comparison.";
  const searchCalls:Parameters<ExpertSearch>[0][]=[];
  const search:ExpertSearch=async options=>{searchCalls.push(options);return []};
  Object.defineProperty(bench.workflow,"expertSearch",{value:search});
  profiles.save({id:buyer.id,expectedVersion:buyer.version,instructions,modelId:specialized.id,allowGdpvalSearch:true},[specialized]);
  const first=await designGraderPlan(bench,request);
  assert.equal(first.expertLookup?.status,"no-match");
  assert.equal(searchCalls.length,1);
  assert.equal(searchCalls[0].objective,privateQuery);
  assert.equal(searchCalls[0].activeObjective,request.objective);
  profiles.save({id:buyer.id,expectedVersion:buyer.version+1,instructions:instructions+" Revised.",modelId:specialized.id,allowGdpvalSearch:false},[specialized]);
  const second=await designGraderPlan(bench,request);
  assert.equal(second.expertLookup,undefined);assert.equal(searchCalls.length,1);
  const plans=[first,second];
  for(const [index,plan] of plans.entries()){
    const enabled=index===0;
    const lens=present(plan.occupationalLens);
    assert.equal(lens.expert.id,"manufacturing-purchasing-expert");
    assert.equal(lens.expert.modelId,specialized.id);assert.equal(lens.expert.version,buyer.version+index+1);
    assert.equal(occupationalExpertInstructions(lens.expert,undefined,profiles),index===0?instructions:instructions+" Revised.");
    assert.ok(designs.at(-1)?.includes("Compare offers on a common basis"));
    const check=present(plan.checks[0]);
    const approval={draftId:plan.draftId,choices:[{index:0,action:check.source?"derive":"create",definition:{type:"opik",name:enabled?"Specialist comparison":"Standard comparison",category:check.category,
      criteria:check.criteria,taskIntroduction:check.taskIntroduction,threshold:check.threshold,judgeId:judge.id,useOccupationalJudge:enabled}}]};
    const [id]=confirmGraderPlan(bench,approval);
    const spec=bench.graders.get(id);
    assert.ok(spec.type==="opik");assert.equal(spec.judge.id,judge.id);
    assert.equal(spec.occupationalJudge?.expert.id,enabled?lens.expert.id:undefined);
    assert.equal(spec.producer?.occupationalExpert?.id,lens.expert.id);
    assert.equal(spec.producer?.expertLookup?.status,enabled?"no-match":undefined);
    const score=await bench.graders.assess(spec,{input:"Purchase a component from these two offers.",output:"Only the first offer gives a unit price.",reference:null},bench.adapters,AbortSignal.timeout(8000));
    assert.equal(score.value,.5);assert.equal(score.pass,false);
    assert.equal(present(intros.at(-1)).includes("Compare offers on a common basis"),enabled);
    assert.equal(present(intros.at(-1)).includes("Include the unit basis in every offer comparison."),enabled);
    assert.equal(present(intros.at(-1)).includes("Revised."),false);
    if(enabled){
      assert.ok(!JSON.stringify(plan).includes(privateQuery));
      assert.ok(!JSON.stringify(spec).includes(privateQuery));
      const operatorPrompt="Compare the unit prices. Customer query: SKU-42.";
      const datasetId=bench.import("reference","Buyer case",JSON.stringify({case_id:"bid",dataset_version:"1",split:"development",prompt:operatorPrompt,reference:"Only the first offer states a unit price."}),
        {industry:"Manufacturing",family:"Sourcing",category:"Unit pricing"});
      const runId=bench.start({mode:"dataset",datasetId,candidateIds:[planner.id],graderIds:[id],datasetScorer:"exact-reference"});
      await present(bench.active).done;
      const verifyPublic=()=>{
        const detail=operatorRunDetail(bench.detail(runId)),download=bench.exportRun(runId),sync=bench.opikRun(runId,"http://127.0.0.1:5173");
        for(const surface of [detail,download,sync]){
          assert.ok(surface.report);assert.ok(surface.manifest.graders.some(grader=>grader.id===id));
          assert.ok(!JSON.stringify(surface).includes(privateQuery));
        }
        assert.equal(download.cases[0].prompt,operatorPrompt);
        return download.manifest;
      };
      verifyPublic();
      // Reopen a previously shipped manifest whose analyst and designer receipts included the raw model query.
      const manifest=bench.detail(runId).manifest;
      const source=gdpvalKnowledgePins[0];
      const citation={taskId:source.id,revision:gdpvalRevision,sourceUrl:gdpvalRowUrl(source.row),occupation:source.occupation,sector:source.sector,retrievedFrom:"cache"};
      const receipt={query:privateQuery,status:"found",sources:[citation]};
      const historical={...manifest,graders:manifest.graders.map(grader=>grader.id===id ? {...grader,producer:{...grader.producer,expertLookup:receipt}} : grader),
        approvedPrompt:{id:"legacy-buyer",familyId:"buyer-family",version:1,mode:"dataset",domain:"Manufacturing",
          objective:operatorPrompt,prompt:operatorPrompt,metrics:[],requirements:[],expertLookup:receipt}};
      bench.db.prepare("UPDATE runs SET manifest=? WHERE id=?").run(JSON.stringify(historical),runId);
      const replayed=verifyPublic();
      assert.deepEqual(replayed.graders.find(grader=>grader.id===id)?.producer?.expertLookup,{status:"found",sources:[citation]});
      assert.deepEqual(replayed.approvedPrompt?.expertLookup,{status:"found",sources:[citation]});
      assert.equal(replayed.approvedPrompt?.prompt,operatorPrompt);
    }
  }
  const sourceGrade=gdpvalJudgeSpec(judge);
  assert.ok(sourceGrade.type==="opik");assert.equal(sourceGrade.occupationalJudge,undefined);
  assert.ok(!sourceGrade.taskIntroduction?.includes("Compare offers"));
});
