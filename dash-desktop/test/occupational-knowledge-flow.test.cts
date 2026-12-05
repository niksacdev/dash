import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test,type TestContext} from "node:test";
import {Bench} from "../lib/bench.cjs";
import {confirmGraderPlan,designGraderPlan} from "../lib/grader-designer.cjs";
import search=require("../lib/gdpval-knowledge-search.cjs");
import {z} from "zod";
import {loadGdpvalExample} from "../lib/gdpval-example.cjs";
import {gdpvalRevision,gdpvalSourceUrl,gdpvalTaskPins,type GdpvalCollectionId,type GdpvalTask} from "../lib/gdpval-source.cjs";
import type {ChatTurn,LocalCandidate,RuntimeAdapters} from "../lib/runtime-types.cjs";
import {auditReply} from "./audit-fixture.cjs";
import {opikJudgeRequest} from "./opik-judge-fixture.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

// Synthetic requests and rubric prose enter through the same verified-source reader
// seam as the catalogue tests. These doubles check attribution and propagation.
const cases={
  manufacturing:{
    task:"Describe how a depot handles a parcel whose routing label cannot be scanned.",
    criterion:"The workflow identifies the exception handoff and the role receiving it.",
    anchor:"exception handoff",
    principle:"Make exception ownership explicit when reviewing a process description.",
    appliesWhen:"The requested deliverable describes a process involving routing exceptions.",
    evidence:"Check whether the written process identifies who receives each exception.",
    approved:"Trace each exception to a receiving role when reviewing an operational flow.",
  },
  automotive:{
    task:"Revise the procurement checklist for a supplier changing an electronics assembly.",
    criterion:"The procedure identifies the supplier change record before authorizing an alternative assembly.",
    anchor:"supplier change record",
    principle:"Separate supplier notification from written authorization for a component change.",
    appliesWhen:"The requested purchasing procedure covers changes to supplied components.",
    evidence:"Look for distinct records of supplier notification and approval in the written procedure.",
    approved:"Distinguish a supplier notice from evidence of authorization to substitute a component.",
  },
  "financial-services":{
    task:"Recommend a method for pricing an American option and identify a limitation of the method.",
    criterion:"The analyst explains the early exercise assumption and its impact on method choice.",
    anchor:"early exercise assumption",
    principle:"Connect a pricing method to the exercise feature that affects its suitability.",
    appliesWhen:"The requested analysis compares methods for a contract permitting early exercise.",
    evidence:"Look for an explicit link from the exercise feature to the choice of valuation method.",
    approved:"Identify the contract feature that makes a valuation method suitable before endorsing it.",
  },
} satisfies Record<GdpvalCollectionId,{task:string;criterion:string;anchor:string;principle:string;appliesWhen:string;evidence:string;approved:string}>;

function sourceTask(taskId:string):GdpvalTask {
  const pin=present(gdpvalTaskPins.find(task=>task.taskId===taskId));
  const example=cases[pin.collectionId];
  return {...pin,prompt:example.task,referenceFiles:[],deliverableFiles:["synthetic/report.pdf"],
    rubric:pin.rubricItemIds.map((id,index)=>({id,weight:1,criterion:index?("The written deliverable identifies the basis for professional judgment in section "+index+"."):example.criterion})),
    revision:gdpvalRevision,sourceUrl:gdpvalSourceUrl};
}

const local=(model:string):LocalCandidate=>({id:"lmstudio/"+model,kind:"model",model,provider:"lmstudio",loaded:true,revision:model+"-test",contextTokens:32768});
const author=local("local-occupation-author"),planner=local("lfm3-test"),candidate=local("case-candidate"),judge=local("independent-score");
const specialist=local("purchasing-specialist");
interface Call {id:string;turns:ChatTurn[];fields:string[]}

async function fixture(t:TestContext){
  const directory=await mkdtemp(join(tmpdir(),"dash-knowledge-flow-"));
  const file=join(directory,"history.sqlite");
  const calls:Call[]=[];
  let invalid:"foreign-citation"|"abstain"|null=null;
  const adapters:RuntimeAdapters={
    discover:async()=>[inventory([author,planner,candidate,judge,specialist])],
    invoke:async(model,turns,options)=>{
      const contract=z.object({properties:z.record(z.string(),z.unknown())}).safeParse(options.structured);
      const fields=contract.success?Object.keys(contract.data.properties):[];
      calls.push({id:model.id,turns:structuredClone(turns),fields});
      if(model.id===author.id){
        const payload:unknown=JSON.parse(present(turns.at(-1)).content);
        const criterion=z.object({item:z.number().int(),criterion:z.string()});
        const focus=z.object({occupation:z.string(),sector:z.string(),professionalRequest:z.string(),criteria:z.array(criterion)}).strict().safeParse(payload);
        if(focus.success){
          const example=present(Object.values(cases).find(c=>c.task===focus.data.professionalRequest));
          const selected=present(focus.data.criteria.find(row=>row.criterion===example.criterion));
          return reply(JSON.stringify({items:invalid==="abstain"?[]:[selected.item]}));
        }
        const selected=z.object({occupation:z.string(),sector:z.string(),selectedCriteria:z.array(criterion).length(1)}).strict().parse(payload);
        const example=present(Object.values(cases).find(c=>c.criterion===selected.selectedCriteria[0].criterion));
        return reply(JSON.stringify({observations:[{principle:example.principle,
          appliesWhen:example.appliesWhen,evidence:example.evidence,citations:[{item:1,anchor:invalid?"unstated private detail":example.anchor}]}]}));
      }
      if(model.id===candidate.id)return reply("The handoff identifies the responsible reviewer.");
      if(model.id===judge.id){
        const grading=opikJudgeRequest(turns);
        if(grading?.stage==="geval-steps")return reply("Check whether the response supplies the requested evidence.");
        assert.equal(grading?.stage,"geval-score");
        return reply(JSON.stringify({score:0,reason:"The written answer omits the required support."}));
      }
      assert.ok(model.id===planner.id || model.id===specialist.id);
      if(fields.includes("M1"))return reply(JSON.stringify({M1:{choice:"NEW:judge",name:"Offer comparability",threshold:.8,
        criteria:"Compare the submitted supplier quotations on the same unit basis.",taskIntroduction:"Evaluate the sourcing handoff.",
        reason:"Look for the stated basis of each offer.",anchors:{full:"States both unit bases.",partial:"States one unit basis.",
          zero:"Omits both unit bases.",evidence:"response"}}}));
      if(model.id===specialist.id && fields.includes("gdpvalSearch"))
        return reply(JSON.stringify({metrics:[],requirements:[],gdpvalSearch:"supplier substitution authorization"}));
      if(fields.includes("audit"))return reply(JSON.stringify(auditReply(turns)));
      assert.ok(fields.includes("requirements"),"The independent test expects the expert metrics or auditor operation.");
      return reply(JSON.stringify({metrics:["Source citations per answer"],requirements:["Each cited claim identifies a supporting case record."]}));
    }
  };
  let bench=new Bench(file,adapters,withoutPower);
  await bench.refresh();
  t.after(async()=>{bench.db.close();await rm(directory,{recursive:true,force:true});});
  return {directory,calls,get bench(){return bench;},setInvalid(value:typeof invalid){invalid=value;},
    async reopen(){bench.db.close();bench=new Bench(file,adapters,withoutPower);await bench.refresh();}};
}

function sourceRequest(collectionId:GdpvalCollectionId) {
  const pin=present(gdpvalTaskPins.find(p=>p.collectionId===collectionId));
  return {collectionId,taskId:pin.taskId,modelId:author.id};
}

function industry(collectionId:GdpvalCollectionId){return collectionId==="financial-services"?"Financial Services":"Manufacturing";}
function expertVersion(bench:Bench,collectionId:GdpvalCollectionId){
  return present(bench.workflow.roles().find(role=>role.role==="expert" && role.domain===industry(collectionId))).version;
}

async function expertWire(bench:Bench,calls:Call[],request:{domain:string;datasetId?:string;objective:string;expertOccupation?:string}){
  const from=calls.length;
  const suggestion=await bench.designPrompt({...request,mode:request.datasetId?"dataset":"quick"},undefined,"suggest");
  const expert=calls.slice(from).filter(c=>c.fields.includes("requirements"));
  assert.ok(expert.length===1 || expert.length===2 && expert[0].fields.includes("gdpvalSearch"));
  const final=present(expert.at(-1));
  return {instructions:present(final.turns[0]).content,suggestion,modelId:final.id,toolOffered:expert[0].fields.includes("gdpvalSearch")};
}

async function runCandidate(bench:Bench,calls:Call[],datasetId:string){
  const from=calls.length;
  const id=await bench.startReviewed({mode:"dataset",datasetId,candidateIds:[candidate.id],caseJudgeId:judge.id,scorecard:[{key:"@case",weight:100,mandatory:false}]},async()=>false);
  if(bench.active)await bench.active.done;
  const detail=bench.detail(id);
  assert.equal(detail.status,"completed");
  const dispatched=calls.slice(from).filter(c=>c.id===candidate.id);
  assert.equal(dispatched.length,1);
  assert.deepEqual(detail.results[0]?.dispatchedMessages,dispatched[0].turns);
  return dispatched[0].turns;
}

const read=async(taskId:string)=>sourceTask(taskId);
test("reviewed GDPval expertise stays with its occupation and survives reopening without changing the public candidate prompt",async t=>{
  const h=await fixture(t);
  const selected=["manufacturing","automotive","financial-services"] as const;
  const samples=[];
  for(const collection of selected){
    const input=sourceRequest(collection);
    const setup=await loadGdpvalExample(h.bench,{mode:"dataset",collectionId:collection},h.directory,read);
    const originalQuick=await loadGdpvalExample(h.bench,{mode:"quick",collectionId:collection,taskId:input.taskId},h.directory,read);
    assert.ok(originalQuick.mode==="quick");
    assert.equal(originalQuick.approved.occupationalExpert?.source,"source");
    assert.equal(originalQuick.approved.occupationalExpert?.occupation,sourceTask(input.taskId).occupation);
    assert.equal(originalQuick.approved.occupationalExpert?.knowledge,undefined);
    const roleVersion=expertVersion(h.bench,collection);
    const proposal=present((await h.bench.extractExpertKnowledge(input,h.directory,read))[0]);
    assert.equal(proposal.status,"proposed");
    assert.equal(proposal.principle,cases[collection].principle);
    assert.deepEqual(proposal.itemIds,[sourceTask(input.taskId).rubric[0].id]);
    assert.equal(proposal.model.id,author.id);
    assert.equal(proposal.model.revision,author.revision);
    assert.equal(proposal.revision,gdpvalRevision);
    assert.equal(proposal.datasetId,setup.datasetId);
    assert.equal(proposal.sourceHash,sourceTask(input.taskId).sha256);
    assert.equal(proposal.sourceUrl,gdpvalSourceUrl);
    assert.ok(proposal.extractor.version>0 && /^[a-f0-9]{64}$/.test(proposal.extractor.hash));
    assert.equal(proposal.roleVersion,null);
    const planningRequest={datasetId:setup.datasetId,domain:industry(collection),objective:"Evaluate the written decision against the available source."};
    const before=await expertWire(h.bench,h.calls,planningRequest);
    assert.ok(!before.instructions.includes(proposal.principle),"A local author's proposal must await operator review.");
    samples.push({collection,input,datasetId:setup.datasetId,proposal,roleVersion,before,planningRequest,originalQuick:originalQuick.approved,
      originalCandidate:await runCandidate(h.bench,h.calls,setup.datasetId)});
  }
  for(const sample of samples){
    const {collection,proposal}=sample;
    const expectedVersion=expertVersion(h.bench,collection);
    const review={id:proposal.id,decision:"adopt",expectedVersion,principle:cases[collection].approved,
      appliesWhen:proposal.appliesWhen,evidence:proposal.evidence};
    if(collection==="automotive"){
      assert.ok(expectedVersion>sample.roleVersion,"The other Manufacturing occupation adopted a role revision first.");
      assert.throws(()=>h.bench.reviewExpertKnowledge({...review,expectedVersion:sample.roleVersion}));
      assert.equal(h.bench.workflow.knowledge.list(industry(collection)).find(row=>row.id===proposal.id)?.status,"proposed");
    }
    h.bench.reviewExpertKnowledge(review);
    const adopted=present(h.bench.workflow.knowledge.list(industry(collection)).find(row=>row.id===proposal.id));
    assert.equal(adopted.status,"adopted");
    assert.equal(adopted.roleVersion,expectedVersion+1);
    assert.equal(adopted.original.principle,proposal.principle);
    assert.equal(adopted.principle,review.principle);
    assert.equal(adopted.occupation,sourceTask(sample.input.taskId).occupation);
    assert.equal(adopted.extractor.hash,proposal.extractor.hash);
    h.bench.reviewExpertKnowledge(review);
    assert.equal(expertVersion(h.bench,collection),expectedVersion+1,"An identically retried approval cannot publish another expert revision.");
  }
  await h.reopen();
  for(const sample of samples){
    const {collection}=sample;
    const callsBeforeHistory=h.calls.length;
    const historical=h.bench.workflow.get(sample.originalQuick.id);
    assert.deepEqual(historical.occupationalExpert,sample.originalQuick.occupationalExpert);
    assert.equal(historical.prompt,sample.originalQuick.prompt);
    assert.equal(h.calls.length,callsBeforeHistory,"Reopening a published approval never replays its candidate or rebinds it to new knowledge.");
    const after=await expertWire(h.bench,h.calls,sample.planningRequest);
    assert.equal(after.suggestion.occupationalExpert?.source,"source");
    assert.deepEqual(after.suggestion.occupationalExpert?.knowledge?.lessonIds,[sample.proposal.id]);
    assert.ok(after.suggestion.expertVersion>sample.before.suggestion.expertVersion);
    for(const other of selected){
      assert.equal(after.instructions.includes(cases[other].approved),other===collection,
        collection+" planning must apply exactly its reviewed occupation guidance");
      assert.ok(!after.instructions.includes(cases[other].principle),"Unedited model drafts cannot become active instructions.");
    }
    assert.deepEqual(await runCandidate(h.bench,h.calls,sample.datasetId),sample.originalCandidate);
    assert.equal(sample.originalCandidate.length,1);
    assert.equal(sample.originalCandidate[0].role,"user");
    assert.ok(sample.originalCandidate[0].content.includes(cases[collection].task));
    assert.ok(!sample.originalCandidate[0].content.includes(cases[collection].criterion));
  }
  const unseen=await expertWire(h.bench,h.calls,{domain:"Manufacturing",
    objective:"A battery pack buyer received a supplier quotation after a connector substitution. Which approval belongs in the purchase order before release?"});
  assert.equal(unseen.suggestion.occupationalExpert?.source,"task");
  assert.deepEqual(unseen.suggestion.occupationalExpert?.knowledge?.lessonIds,[present(samples.find(s=>s.collection==="automotive")).proposal.id]);
  assert.ok(unseen.instructions.includes(cases.automotive.approved));
  assert.ok(!unseen.instructions.includes(cases.manufacturing.approved));
  const explicit=await expertWire(h.bench,h.calls,{domain:"Manufacturing",expertOccupation:"Industrial Engineers",
    objective:"Prepare a handover for the work that cannot be completed today. Tell the next shift which evidence to request."});
  assert.equal(explicit.suggestion.occupationalExpert?.source,"operator");
  assert.ok(explicit.instructions.includes(cases.manufacturing.approved));
  assert.ok(!explicit.instructions.includes(cases.automotive.approved));
  const customObjective="A beverage plant needs to reconcile returnable pallet counts at its receiving dock. Explain how staff should report an unmatched delivery.";
  const ordinary=h.bench.import("reference","Manufacturing · Industrial engineer",JSON.stringify({
    case_id:"unrelated-dock",dataset_version:"v1",split:"development",prompt:customObjective,reference:"Report the unmatched delivery."
  }),{industry:"Manufacturing",family:"Industrial Engineers",category:"Published task collection"});
  const unrelated=await expertWire(h.bench,h.calls,{datasetId:ordinary,domain:"Manufacturing",objective:customObjective});
  assert.equal(unrelated.suggestion.occupationalExpert,undefined);
  for(const c of selected)assert.ok(!unrelated.instructions.includes(cases[c].approved),"Matching catalogue labels alone cannot assert a verified occupation.");
  const defaultExpert=present(h.bench.workflow.roles().find(role=>role.domain==="Manufacturing" && role.role==="expert"));
  assert.ok(unrelated.instructions.includes(defaultExpert.instructions),"The unrelated task still uses the configured Manufacturing expert.");
});

test("unsupported model claims, abstentions, and dismissed occupational hypotheses leave the active role untouched",async t=>{
  const h=await fixture(t);
  const input=sourceRequest("automotive"),version=expertVersion(h.bench,"automotive");
  h.setInvalid("foreign-citation");
  await assert.rejects(h.bench.extractExpertKnowledge(input,h.directory,read));
  assert.deepEqual(h.bench.workflow.knowledge.list("Manufacturing"),[]);
  h.setInvalid("abstain");
  const abstained=await h.bench.extractExpertKnowledge(input,h.directory,read);
  assert.deepEqual(abstained,[]);
  h.setInvalid(null);
  const authorCalls=h.calls.filter(call=>call.id===author.id).length;
  assert.deepEqual(await h.bench.extractExpertKnowledge(input,h.directory,read),[]);
  assert.equal(h.calls.filter(call=>call.id===author.id).length,authorCalls,"A previously observed abstention is idempotent.");
  const missing=sourceRequest("financial-services");
  await assert.rejects(h.bench.extractExpertKnowledge(missing,h.directory,async id=>({...sourceTask(id),rubric:[]})));
  assert.equal(h.calls.filter(call=>call.id===author.id).length,authorCalls,"Missing source material cannot launch inference.");
  const p=present((await h.bench.extractExpertKnowledge(sourceRequest("manufacturing"),h.directory,read))[0]);
  h.bench.reviewExpertKnowledge({id:p.id,decision:"dismiss",expectedVersion:version});
  await h.reopen();
  assert.equal(expertVersion(h.bench,"automotive"),version);
  const rows=h.bench.workflow.knowledge.list("Manufacturing");
  assert.equal(rows.length,1);
  assert.equal(rows[0].status,"dismissed");
  assert.equal(rows[0].roleVersion,null);
});

test("operator changes to one occupational expert preserve the other expert, old approvals and the independent judge's saved lens",async t=>{
  const h=await fixture(t);
  const store=h.bench.workflow.occupationalProfiles;
  const engineer=store.get("industrial-engineering-expert");
  const buyer=store.get("manufacturing-purchasing-expert");
  const objective="We received two supplier quotations for a connector substitution. Compare the unit basis and approval required for a purchase order.";
  const original=await loadGdpvalExample(h.bench,{mode:"quick",collectionId:"automotive",taskId:sourceRequest("automotive").taskId},h.directory,read);
  assert.ok(original.mode==="quick");
  const plan=await designGraderPlan(h.bench,{domainId:"Manufacturing",objective,metrics:"Offer comparison quality"});
  const check=present(plan.checks[0]),lens=present(plan.occupationalLens);
  const [graderId]=confirmGraderPlan(h.bench,{draftId:plan.draftId,choices:[{index:0,action:check.source?"derive":"create",definition:{
    type:"opik",name:"Legacy sourcing perspective",category:check.category,criteria:check.criteria,taskIntroduction:check.taskIntroduction,
    threshold:check.threshold,judgeId:judge.id,useOccupationalJudge:true}}]});
  const firstTerms="Preserve shift ownership when recording exceptions in the coating line.";
  const secondTerms="Request a documented substitution approval before comparing supplier terms.";
  const engineerChange={id:engineer.id,expectedVersion:engineer.version,instructions:firstTerms,modelId:null,allowGdpvalSearch:false};
  const buyerChange={id:buyer.id,expectedVersion:buyer.version,instructions:secondTerms,modelId:specialist.id,allowGdpvalSearch:true};
  const revisedEngineer=await h.bench.saveOccupationalProfile(engineerChange);
  assert.deepEqual(store.get(buyer.id),buyer);
  const revisedBuyer=await h.bench.saveOccupationalProfile(buyerChange);
  assert.deepEqual(store.get(engineer.id),revisedEngineer);
  assert.equal(revisedBuyer.version,buyer.version+1);
  assert.equal(revisedEngineer.version,engineer.version+1);
  assert.throws(()=>h.bench.saveOccupationalProfile({...buyerChange,instructions:"A late edit from an obsolete settings screen."}));
  assert.throws(()=>h.bench.saveOccupationalProfile({...engineerChange,expectedVersion:revisedEngineer.version,modelId:"openai/unknown"}));
  await h.reopen();
  assert.deepEqual(h.bench.workflow.occupationalProfiles.history(engineer.id).map(p=>p.version),[revisedEngineer.version,engineer.version]);
  assert.deepEqual(h.bench.workflow.occupationalProfiles.history(buyer.id).map(p=>p.version),[revisedBuyer.version,buyer.version]);
  assert.deepEqual(h.bench.workflow.get(original.approved.id).occupationalExpert,original.approved.occupationalExpert);
  const queries:string[]=[];
  t.mock.method(search,"searchGdpvalKnowledge",async(options:Parameters<typeof search.searchGdpvalKnowledge>[0])=>{
    queries.push(options.objective);return [];
  });
  const purchasing=await expertWire(h.bench,h.calls,{domain:"Manufacturing",objective});
  assert.equal(purchasing.modelId,specialist.id);
  assert.equal(purchasing.suggestion.occupationalExpert?.version,revisedBuyer.version);
  assert.equal(purchasing.suggestion.expertLookup?.status,"no-match");
  assert.ok(purchasing.instructions.includes(secondTerms));
  assert.ok(!purchasing.instructions.includes(firstTerms));
  const engineering=await expertWire(h.bench,h.calls,{domain:"Manufacturing",
    objective:"We moved an assembly line and now see a bottleneck after coating. Compare cycle times and identify the next investigation."});
  assert.equal(engineering.modelId,planner.id);
  assert.equal(engineering.toolOffered,false);
  assert.deepEqual(queries,["supplier substitution authorization"]);
  assert.ok(engineering.instructions.includes(firstTerms));
  assert.ok(!engineering.instructions.includes(secondTerms));
  const spec=h.bench.graders.get(graderId);
  assert.ok(spec.type==="opik");
  assert.deepEqual(spec.occupationalJudge,lens);
  assert.ok(!lens.instructions.includes(secondTerms));
  const offset=h.calls.length;
  await h.bench.graders.assess(spec,{input:objective,output:"Only one quotation gives the unit basis.",reference:null},h.bench.adapters,AbortSignal.timeout(8000));
  const scores=h.calls.slice(offset);
  assert.ok(scores.length>0 && scores.every(r=>r.id===judge.id));
  const messages=scores.flatMap(r=>r.turns.map(turn=>turn.content)).join("\n");
  assert.ok(messages.includes(lens.instructions));
  assert.ok(!messages.includes(secondTerms));
});
