import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {test} from "node:test";
import {cpSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readBootstrapData} from "../lib/bootstrap-catalog.cjs";
import {gdpvalLaunchSchema,starterCatalogSchema,validateBootstrapSeed,validateGdpvalSources} from "../lib/bootstrap-seeds.cjs";
import {inspectionHandoffObjectiveV1,packStarterCatalog,quickStarterFor} from "../lib/domain-starters.cjs";
import {gdpvalKnowledgePins} from "../lib/gdpval-knowledge-catalog.cjs";
import {gdpvalRevision,gdpvalTaskPins} from "../lib/gdpval-source.cjs";
import {searchGdpvalKnowledge} from "../lib/gdpval-knowledge-search.cjs";

test("public starter projections preserve the exact source bytes used to recognize saved Quick tasks",()=>{
  const sha=(text:string)=>createHash("sha256").update(text).digest("hex");
  const starters=["earnings","manufacturing"].flatMap(id=>packStarterCatalog(id).quickExamples);
  assert.deepEqual(starters.map(s=>[s.id,sha(s.objective)]),[
    ["earnings","06434bda8019339b31cd5990581548fd76a8b35d3e3dc78f9febda874e6260fd"],
    ["manufacturing","da163063c60c0fe1f83d02bd2241ecb9811529ddfece4a07a7247c04a540b82d"],
    ["robotics-commissioning","3936a7871661c5b688f35cf1d9ea363d560c6bd5b74b94cffcc9ed151fa56327"]
  ]);
  assert.equal(sha(inspectionHandoffObjectiveV1),"313f57b49063326956a081ba2d21135d410fc0defd0d5ebccae20deecc70eea5");
  assert.equal(quickStarterFor(inspectionHandoffObjectiveV1)?.packId,"manufacturing");
});

test("a failed public inspection template rebuild preserves the working SQLite catalogue",async t=>{
  const {buildBootstrapCatalog}=await import("../scripts/bootstrap.mjs");
  const root=mkdtempSync(join(tmpdir(),"dash-inspection-template-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  for(const part of ["agents","packs","bootstrap/sources"])cpSync(join(__dirname,"../..",part),join(root,part),{recursive:true});
  const filename=join(root,"bootstrap/sources/domain-starters.json");
  const catalogPath=buildBootstrapCatalog(root),previousBytes=readFileSync(catalogPath);
  const source=starterCatalogSchema.parse(readBootstrapData("domain-starters",catalogPath));
  const inspection=source.starters.find(s=>s.id==="manufacturing");
  assert.ok(inspection);
  for(const change of [{evidence:["Measured {missing_mm} mm."]},{instruction:"Use {missing_mm}."},
      {handoffInstructionV1:"Legacy {missing_mm}."},{previousObjectives:["Legacy {recheck_complete}."]}]){
    const starters=source.starters.map(starter=>starter===inspection ? {...starter,...change} : starter);
    writeFileSync(filename,JSON.stringify({...source,starters}));
    assert.throws(()=>buildBootstrapCatalog(root),/Unknown or non-text inspection record field/);
    assert.deepEqual(readFileSync(catalogPath),previousBytes);
  }
});

test("bootstrap rejects mixed release or task identities, source prose, rubric text and extra private fields",()=>{
  const launch=gdpvalLaunchSchema.parse(readBootstrapData("gdpval-launch"));
  const [task]=launch.tasks;
  const knowledge={kind:"published",dataset:"openai/gdpval",revision:gdpvalRevision,pins:gdpvalKnowledgePins};
  const [pin]=knowledge.pins;
  for(const changed of [{row:task.rowIndex},{id:task.taskId}])
    assert.throws(()=>validateGdpvalSources(launch,{...knowledge,pins:[{...pin,...changed}]}),/exclude all evaluation tasks/);
  assert.throws(()=>validateGdpvalSources(launch,{...knowledge,revision:"a".repeat(40)}),/share the launch revision/);
  for(const extra of [{prompt:"full source"},{rubric_json:"private answer"},{reference_files:["private-file"]}])
    assert.throws(()=>validateBootstrapSeed("gdpval-knowledge",{...knowledge,pins:[{...pin,...extra}]}));
  assert.throws(()=>validateBootstrapSeed("gdpval-launch",{...launch,tasks:[{...task,rubricItemIds:[task.rubricItemIds[0],task.rubricItemIds[0]]}]}));
});

test("the accounting example identifies its upstream occupation and stays outside launch and its own retrieval",async()=>{
  const pin=gdpvalKnowledgePins.find(p=>p.row===0);
  assert.ok(pin);
  assert.equal(pin.id,"83d10b06-26d1-4636-a32c-23f92c57f30b");
  assert.equal(pin.occupation,"Accountants and Auditors");
  assert.equal(pin.sector,"Professional, Scientific, and Technical Services");
  assert.equal(pin.domain,"financial-services");
  assert.equal(gdpvalTaskPins.some(task=>task.taskId===pin.id),false);
  const query={domain:"Financial Services",objective:"Audit the risk metric sampling."};
  for(const exclusion of [{excludeTaskIds:[pin.id]},{activeObjective:"Source task "+pin.id.toUpperCase()}])
    assert.deepEqual(await searchGdpvalKnowledge({...query,...exclusion},"unused",{fetch:async()=>assert.fail("Self-search reached the network")}),[]);
});
