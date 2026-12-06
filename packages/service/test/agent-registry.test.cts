import {temporaryDatabaseDirectory} from "./temporary-database-fixture.cjs";
import {auditReply} from "./audit-fixture.cjs";
import { test, type TestContext } from "node:test";
import assert = require("node:assert/strict");
import { DatabaseSync } from "node:sqlite";
import * as fs from "node:fs";
import * as path from "node:path";

import {z} from "zod";
import {listOccupationalExperts} from "../lib/occupational-experts.cjs";
import {gdpvalKnowledgePins} from "../lib/gdpval-knowledge-catalog.cjs";
import {gdpvalRowUrl,gdpvalTaskPins} from "../lib/gdpval-source.cjs";
import {OccupationalProfiles} from "../lib/occupational-profiles.cjs";
import {RoleStore,transaction,expertInstructionsFor,occupationalKnowledgePin} from "../lib/domain-profiles.cjs";
import {PlannerSettings} from "../lib/planner-settings.cjs";
import type {PlannerAdapters} from "../lib/planner-routing.cjs";

import {inventory as runtimeInventory,reply as inferenceReply} from "./runtime-fixtures.cjs";
const runtime=runtimeInventory([]);

test("local planning requires an explicit saved opt-in before using available OpenAI credentials",t=>{

  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const endpoint={id:"hosted-model",model:"configured-test",endpoint:"https://api.openai.com/v1"};
  const endpoints={list:()=>[endpoint],keys:new Map([[endpoint.id,"FAKE_ENDPOINT_KEY"]])};
  const env={OPENAI_API_KEY:"FAKE_ENV_KEY"};
  const settings=new PlannerSettings(db,endpoints,env);
  assert.deepEqual(settings.status(),{enabled:false,hasKey:true,model:"configured-test"});
  assert.equal(settings.fallback(),null);
  assert.equal(new PlannerSettings(db,endpoints,{}).fallback(),null);
  settings.save({model:"configured-test",enabled:true});
  assert.deepEqual(new PlannerSettings(db,endpoints,env).fallback(),{model:"configured-test",apiKey:"FAKE_ENV_KEY"});
  settings.save({model:"configured-test",enabled:false});
  assert.equal(new PlannerSettings(db,endpoints,env).fallback(),null);
});

test("the local scope reviewer survives restart and older preference writes, and clearing it restores ordinary planning",t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  db.exec("CREATE TABLE planner_fallback(singleton INTEGER PRIMARY KEY,enabled INTEGER NOT NULL,model TEXT NOT NULL)");
  db.prepare("INSERT INTO planner_fallback VALUES(1,0,'stored-model')").run();
  const endpoints={list:()=>[],keys:new Map<string,string>()},load=()=>new PlannerSettings(db,endpoints,{});
  assert.equal(load().status().scopeReviewer,undefined);
  const id="lmstudio/my org/reviewer:2";
  load().save({model:"test",enabled:false,scopeReviewer:id});assert.equal(load().status().scopeReviewer,id);
  load().save({model:"other",enabled:false});assert.equal(load().scopeReviewer(),id);
  assert.throws(()=>load().save({model:"other",enabled:false,scopeReviewer:"https://example.invalid/external"}),/local reviewer/i);
  load().save({model:"other",enabled:false,scopeReviewer:""});assert.equal(load().scopeReviewer(),undefined);
  db.prepare("UPDATE planner_fallback SET scope_reviewer=?").run("PRIVATE_CORRUPT_VALUE");
  assert.throws(()=>load().scopeReviewer(),/^Error: Choose a model from the local reviewer list\.$/);
});

import { bundledAgents,readAgentRegistry } from "../agents/registry.cjs";
import { OutcomeWorkflow } from "../lib/outcome-workflow.cjs";

function setup(t:TestContext) {
  const {directory:folder,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-agent-upgrade-");
  const assets=path.join(folder,"agents");
  fs.cpSync(path.join(__dirname,"../../agents"),assets,{recursive:true,dereference:true});
  const manifestFile=path.join(assets,"manifest.json");
  const entry=z.object({id:z.string(),path:z.string(),version:z.number().int()}).passthrough();
  const manifest=z.object({schemaVersion:z.literal(1),agents:z.array(entry)}).parse(JSON.parse(fs.readFileSync(manifestFile,"utf8")));
  const db=new DatabaseSync(path.join(folder,"workbench.sqlite"));
  closeAfterTest(()=>db.close());
  const offline:PlannerAdapters={discover:async()=>[],invoke:async()=>assert.fail("No inference expected during an upgrade")};
  const work=()=>new OutcomeWorkflow(db,offline, {},readAgentRegistry(assets));
  return {db,work,manifest,manifestFile,assets};
}

test("updating bundled experts appends untouched defaults and preserves local role overrides and historical rows", t=>{
  const {db,work,manifest,manifestFile,assets}=setup(t);
  db.exec("CREATE TABLE outcome_agent_roles(domain TEXT, role TEXT, version INTEGER, spec TEXT, PRIMARY KEY(domain,role,version))");
  const old=bundledAgents.get("manufacturing-expert");
  assert.ok(old.domain && old.role && old.legacyHash);
  const historic=JSON.stringify({domain:old.domain,role:old.role,instructions:old.instructions,sources:old.sources,version:1,hash:old.legacyHash});
  db.prepare("INSERT INTO outcome_agent_roles VALUES(?,?,?,?)").run(old.domain,old.role,1,historic);
  const previous=work();
  const first=previous.roles().find(r=>r.domain==="Manufacturing" && r.role==="expert");
  assert.ok(first?.bundle);
  assert.equal(first.version,1);
  assert.equal(first.bundle.id,"manufacturing-expert");
  const local=previous.saveRole({domain:"Financial Services",role:"expert",expectedVersion:1,instructions:"Apply local accounting policy."});
  for (const id of ["financial-services-expert","manufacturing-expert"]) {
    const profile=manifest.agents.find(a=>a.id===id);
    assert.ok(profile);
    profile.version++;
    fs.appendFileSync(path.join(assets,profile.path),"Review the supplied exception.\n");
  }
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  const revised=work().roles();
  const upgraded=revised.find(r=>r.domain==="Manufacturing" && r.role==="expert");
  assert.ok(upgraded?.bundle);
  assert.equal(upgraded.version,2);
  assert.equal(upgraded.bundle.version,2);
  assert.notEqual(upgraded.bundle.hash,first.bundle.hash);
  assert.match(upgraded.instructions,/supplied exception/);
  assert.deepEqual(revised.find(r=>r.domain==="Financial Services" && r.role==="expert"),local);
  assert.equal(db.prepare("SELECT spec FROM outcome_agent_roles WHERE domain=? AND role=? AND version=1").get(old.domain,old.role)?.spec,historic);
  assert.deepEqual(work().roles(),revised);
  fs.appendFileSync(path.join(assets,old.path),"Unversioned revision.\n");
  assert.throws(work,/Increment the bundled version/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM outcome_agent_roles WHERE domain=? AND role=?").get(old.domain,old.role)?.count,2);
});

test("reviewed occupational knowledge retains its own identity across other occupations and bundled expert updates",t=>{
  const {db,manifest,assets,manifestFile}=setup(t);
  const roles=()=>new RoleStore(db,readAgentRegistry(assets));
  const store=roles();
  const expert=()=>store.roles().find(role=>role.domain==="Manufacturing" && role.role==="expert")!;
  const engineer={id:"e".repeat(64),occupation:"Industrial Engineers",principle:"Locate the bottleneck before choosing corrective action.",
    appliesWhen:"A manufacturing backlog needs investigation.",evidence:"Inspect queue length and available cycle times."};
  const buyer={id:"b".repeat(64),occupation:"Buyers and Purchasing Agents",principle:"Confirm quoted currency before comparing suppliers.",
    appliesWhen:"Supplier quotations use different currencies.",evidence:"Inspect the currency and rate date on both quotations."};
  const scoped=transaction(db,()=>store.adoptKnowledge("Manufacturing",expert().version,engineer));
  const engineerPin=occupationalKnowledgePin(scoped,engineer.occupation);
  assert.throws(()=>transaction(db,()=>{store.adoptKnowledge("Manufacturing",scoped.version,buyer);throw Error("Injected receipt failure");}),/Injected/);
  assert.equal(expert().version,scoped.version);
  const both=transaction(db,()=>store.adoptKnowledge("Manufacturing",scoped.version,buyer));
  assert.deepEqual(occupationalKnowledgePin(both,engineer.occupation),engineerPin);
  assert.notEqual(occupationalKnowledgePin(both,buyer.occupation).revision,occupationalKnowledgePin(scoped,buyer.occupation).revision);
  assert.equal(expertInstructionsFor(both),both.instructions);
  assert.ok(!expertInstructionsFor(both,engineer.occupation).includes(buyer.principle));
  const profile=manifest.agents.find(a=>a.id==="manufacturing-expert");assert.ok(profile);
  profile.version++;fs.appendFileSync(path.join(assets,profile.path),"\nRevised base expertise for the upgrade test.\n");
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  const updated=roles().roles().find(role=>role.domain==="Manufacturing" && role.role==="expert")!;
  assert.ok(updated.instructions.includes("Revised base expertise"));assert.equal(updated.version,both.version+1);
  assert.deepEqual(occupationalKnowledgePin(updated,engineer.occupation),engineerPin);
  assert.ok(expertInstructionsFor(updated,engineer.occupation).includes(engineer.principle));
});

test("specialist edits, local model and retrieval policy version independently and verified history survives source upgrades",t=>{
  const {db,assets,manifest,manifestFile}=setup(t);
  const currentManifest=fs.readFileSync(manifestFile,"utf8");
  // Recreate the shipped first release using its original Markdown and metadata.
  for(const id of ["manufacturing-purchasing-expert","industrial-engineering-expert"]){
    const entry=manifest.agents.find(agent=>agent.id===id);
    assert.ok(entry);
    entry.version=1;
    entry.path="prompts/"+id+"-v1.md";
    delete entry.guidance;
    delete entry.sources;
  }
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  const open=()=>new OccupationalProfiles(db,readAgentRegistry(assets));
  const store=open(),buyer=store.get("manufacturing-purchasing-expert"),engineer=store.get("industrial-engineering-expert");
  assert.equal(buyer.origin,"bundle");assert.equal(buyer.hash,buyer.bundle.hash);
  assert.equal(store.pinned(buyer).instructions,buyer.instructions);
  const model={id:"lmstudio/local-test",model:"local-test",kind:"model" as const,provider:"lmstudio" as const,loaded:true};
  const edits={id:buyer.id,expectedVersion:buyer.version,instructions:"Check the applicable supplier contract before comparing quotes.",
    allowGdpvalSearch:false,modelId:model.id};
  assert.throws(()=>store.save(edits,[]),/known local/);
  const updated=store.save(edits,[model]);
  assert.equal(updated.version,buyer.version+1);assert.equal(updated.modelId,model.id);assert.equal(updated.allowGdpvalSearch,false);
  assert.notEqual(updated.hash,buyer.hash);assert.deepEqual(store.get(engineer.id),engineer);
  assert.throws(()=>store.save({...edits,instructions:"Stale edit"},[model]),/changed/);
  assert.equal(store.save({...edits,expectedVersion:updated.version},[]).version,updated.version);
  assert.deepEqual(store.history(buyer.id).map(row=>row.version),[updated.version,buyer.version]);
  fs.writeFileSync(manifestFile,currentManifest);
  const reopened=open();
  assert.deepEqual(reopened.get(buyer.id),updated);assert.deepEqual(reopened.pinned(buyer),buyer);
  assert.equal(reopened.get(engineer.id).bundle.hash,bundledAgents.get(engineer.id).hash);
  assert.equal(reopened.get(engineer.id).knowledge,undefined);
  assert.notEqual(reopened.get(engineer.id).path,engineer.path);
  assert.deepEqual(reopened.pinned(engineer),engineer);
  assert.throws(()=>reopened.pinned({...updated,hash:engineer.hash}),/does not match/);
  db.prepare("UPDATE occupational_profiles SET spec=json_set(spec,'$.modelId',NULL) WHERE id=? AND version=?").run(buyer.id,updated.version);
  assert.throws(()=>reopened.get(buyer.id),/could not be verified/);
});

test("reviewing a lesson against a stale specialist rolls back the domain write and retains its local configuration",t=>{
  const {db,assets}=setup(t);
  const registry=readAgentRegistry(assets),domainRoles=new RoleStore(db,registry),profiles=new OccupationalProfiles(db,registry);
  const base=domainRoles.roles().find(role=>role.domain==="Manufacturing" && role.role==="expert");assert.ok(base);
  const buyer=profiles.get("manufacturing-purchasing-expert"),engineer=profiles.get("industrial-engineering-expert");
  const custom=profiles.save({id:buyer.id,expectedVersion:buyer.version,instructions:"Read the award's signed amendment before comparing supplier module quotes.",modelId:null,allowGdpvalSearch:false},[]);
  const lesson={id:"c".repeat(64),occupation:buyer.occupation,principle:"Trace a pricing change to the affected modules.",
    appliesWhen:"After a supplier award changes the contracted design.",evidence:"Inspect the amended quotation and the module breakdown."};
  const approve=(expected:number)=>transaction(db,()=>{
    const role=domainRoles.adoptKnowledge(base.domain,base.version,lesson);
    return profiles.adopt(role,buyer.occupation,expected);
  });
  assert.throws(()=>approve(buyer.version),/occupational expert changed/);
  assert.deepEqual(domainRoles.roles().find(role=>role.domain===base.domain && role.role===base.role),base);
  assert.deepEqual(profiles.get(buyer.id),custom);
  const updated=approve(custom.version);
  assert.deepEqual(updated.knowledge?.lessonIds,[lesson.id]);
  assert.equal(updated.instructions,custom.instructions);assert.equal(updated.allowGdpvalSearch,false);
  assert.deepEqual(profiles.history(buyer.id).map(p=>p.version),[updated.version,custom.version,buyer.version]);
  assert.deepEqual(profiles.get(engineer.id),engineer);
});

test("the manifest rejects duplicate or external prompt files before a role can be dispatched", t=>{
  const {manifest,manifestFile,assets}=setup(t);
  const original=manifest.agents[0];
  manifest.agents.push(original);
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  assert.throws(()=>readAgentRegistry(assets),/duplicate agent/);
  manifest.agents.pop();
  original.path="../secrets";
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  assert.throws(()=>readAgentRegistry(assets),/Markdown path/);
});

test("each shipped specialist cites a pinned development task in its own occupation",()=>{
  const evaluationIds=new Set(gdpvalTaskPins.map(pin=>pin.taskId));
  for(const specialist of listOccupationalExperts()){
    const agent=bundledAgents.get(specialist.id);
    assert.ok(agent.sources.length,specialist.id);
    for(const source of agent.sources){
      const pin=gdpvalKnowledgePins.find(row=>gdpvalRowUrl(row.row)===source.url);
      assert.ok(pin,specialist.id+" needs a registered development row");
      assert.equal(pin.occupation,specialist.occupation);
      assert.ok(!evaluationIds.has(pin.id));
      assert.match(source.title,/human criteria [1-9]/);
    }
  }
});

test("changing shared grading guidance revises only its consumers and rejects an external guide",t=>{
  const {assets,manifest,manifestFile}=setup(t);
  const registry=readAgentRegistry(assets);
  const file="prompts/grading-evidence-v3.md";
  const consumers=manifest.agents.filter(entry=>entry.guidance===file);
  assert.deepEqual(consumers.map(a=>a.id).sort(),["grader-designer","workflow-expert","workflow-metric-auditor"]);
  fs.appendFileSync(path.join(assets,file),"\nSynthetic revision to the shared evidence policy.\n");
  const updated=readAgentRegistry(assets);
  for(const entry of manifest.agents){
    const before=registry.get(entry.id),after=updated.get(entry.id);
    if(entry.guidance===file){
      assert.notEqual(before.hash,after.hash);
      assert.ok(after.instructions.endsWith("Synthetic revision to the shared evidence policy."));
    }else assert.equal(before.hash,after.hash);
  }
  consumers[0].guidance="../outside.md";
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  assert.throws(()=>readAgentRegistry(assets),/Markdown path/);
});

test("the dispatched domain prompt and approved plan pin the deployed Markdown version",async t=>{
  const {db,manifest,manifestFile,assets}=setup(t);
  const calls:string[]=[];
  const adapters:PlannerAdapters={
    discover:async()=>[{...runtime,models:[{kind:"model",id:"lfm3-test",provider:"lmstudio",model:"lfm3-test",loaded:true}]}],
    async invoke(model,messages,{structured}) {
      calls.push(messages[0].content);
      const fields=z.object({properties:z.record(z.string(),z.unknown())}).parse(structured);
      if(fields.properties.audit) return inferenceReply(JSON.stringify(auditReply(messages)));
      const reply=fields.properties.requirements
        ? {title:"Inspected revision",metrics:["Correct drawing revisions per cited revision"],requirements:["Cite the drawing revision."]}
        : {prompt:"Cite the supplied drawing revision."};
      return inferenceReply(JSON.stringify(reply));
    },
  };
  const request={mode:"quick",domain:"Manufacturing",objective:"Inspect the sample and cite the drawing revision."};
  const open=()=>new OutcomeWorkflow(db,adapters,{},readAgentRegistry(assets));
  const initial=open(), first=await initial.design(request);
  const saved=initial.approve({draftId:first.draftId,prompt:first.prompt});
  const release=manifest.agents.find(a=>a.id==="manufacturing-expert");
  assert.ok(release);
  const next=fs.readFileSync(path.join(assets,release.path),"utf8").replace(/\r\n/g,"\n")+"Record the supplied evidence locator.\n";
  fs.writeFileSync(path.join(assets,release.path),next.replace(/\n/g,"\r\n"));
  release.version=2;
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  const after=open(), draft=await after.design(request);
  assert.ok(calls[3].includes(next.trim()));
  assert.equal(draft.agents?.find(r=>r.role==="expert")?.bundle?.version,2);
  assert.deepEqual(draft.workflowAgents?.map(a=>a.id),["workflow-expert","workflow-expert-assignment","workflow-metric-auditor","quick-prompt-optimizer","quick-prompt-assignment"]);
  assert.deepEqual(after.get(saved.id),saved);
  assert.equal(saved.agents?.find(r=>r.role==="expert")?.bundle?.version,1);
});
