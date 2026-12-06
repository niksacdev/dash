import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {cpSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {readBundledAgentRegistry,readBundledPacks,readBootstrapData} from "../lib/bootstrap-catalog.cjs";
import {bootstrapDataKeys,bootstrapPackIds} from "../lib/bootstrap-contract.cjs";
import {readAgentSources} from "../agents/definitions.cjs";
import {decodePack} from "../lib/dataset-input.cjs";
import {RoleStore} from "../lib/domain-profiles.cjs";

test("the public bootstrap is reproducible offline and does not publish or replace a local profile",async t=>{
  const {buildBootstrapCatalog}=await import("../scripts/bootstrap.mjs");
  const checkout=join(__dirname,"../.."),root=mkdtempSync(join(tmpdir(),"dash-public-bootstrap-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  for (const part of ["agents","packs","bootstrap/sources"]) cpSync(join(checkout,part),join(root,part),{recursive:true});
  // Deliberately place private files near the public inputs to exercise the publication allowlist.
  const privateText="synthetic-private-profile-canary";
  writeFileSync(join(root,".env"),privateText);
  writeFileSync(join(root,"bootstrap/sources","operator-export.json"),JSON.stringify({privateText}));
  mkdirSync(join(root,"packs","local-run"));
  writeFileSync(join(root,"agents/prompts","local-edit.md"),privateText);

  const dbPath=buildBootstrapCatalog(root);
  const original=readFileSync(dbPath);
  const {records,registry}=readAgentSources(join(root,"agents"));
  const stored=readBundledAgentRegistry(dbPath);
  for (const {definition} of records) assert.deepEqual(stored.get(definition.id),registry.get(definition.id));
  assert.deepEqual(stored.domainAgents(),registry.domainAgents());

  const bundles=readBundledPacks(dbPath);
  for (const [i,id] of bootstrapPackIds.entries()) {
    const read=(name:string)=>readFileSync(join(root,"packs",id,name),"utf8");
    const config=read("pack.json");
    const cases=read(JSON.parse(config).casesFile ?? "cases.jsonl");
    assert.deepEqual(bundles[i],decodePack({id,config,cases,replay:read("replay.json")}));
  }
  for (const key of bootstrapDataKeys) {
    assert.deepEqual(readBootstrapData(key,dbPath),JSON.parse(readFileSync(join(root,"bootstrap/sources",key+".json"),"utf8")));
  }

  const profile=join(root,"workspace.sqlite");
  const db=new DatabaseSync(profile);
  try {
    const roles=new RoleStore(db,stored);
    const role=roles.roles()[0];
    roles.save({...role,expectedVersion:role.version,instructions:privateText});
  } finally {db.close();}
  const before=readFileSync(profile);
  assert.throws(()=>buildBootstrapCatalog(root,profile),/EEXIST/);
  assert.equal(buildBootstrapCatalog(root),dbPath);
  assert.deepEqual(readFileSync(profile),before);
  assert.deepEqual(readFileSync(dbPath),original);
  assert.equal(original.includes(Buffer.from(privateText)),false);
  const published=join(root,"download.sqlite");
  buildBootstrapCatalog(root,published);
  assert.deepEqual(readFileSync(published),original);

  const knowledgeFile=join(root,"bootstrap/sources/gdpval-knowledge.json");
  const knowledge=readFileSync(knowledgeFile,"utf8");
  writeFileSync(knowledgeFile,JSON.stringify({...JSON.parse(knowledge),revision:"0".repeat(40)}));
  assert.throws(()=>buildBootstrapCatalog(root),/share the launch revision/);
  writeFileSync(knowledgeFile,knowledge);
  writeFileSync(join(root,"packs","support","pack.json"),"{");
  assert.throws(()=>buildBootstrapCatalog(root));
  assert.deepEqual(readFileSync(dbPath),original);
  assert.deepEqual(readdirSync(join(root,"dist/bootstrap")),["dash-bootstrap.sqlite"]);
});

test("bundled catalog faults identify the repair and do not create a new empty database",async t=>{
  const {buildBootstrapCatalog}=await import("../scripts/bootstrap.mjs");
  const dir=mkdtempSync(join(tmpdir(),"dash-catalog-corrupt-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"catalog.sqlite");
  const repair=/npm run bootstrap --workspace @dash\/service/;
  assert.throws(()=>readBundledAgentRegistry(file),repair);
  assert.deepEqual(readdirSync(dir),[]);
  buildBootstrapCatalog(join(__dirname,"../.."),file);
  const db=new DatabaseSync(file);
  try {
    db.exec("UPDATE agents SET instructions='modified' WHERE id='workflow-expert'; UPDATE domain_packs SET replay_json='{}' WHERE id='support'; UPDATE catalog_data SET payload_json='[]' WHERE key='domain-starters'");
  } finally {db.close();}
  assert.throws(()=>readBundledAgentRegistry(file),repair);
  assert.throws(()=>readBundledPacks(file),repair);
  assert.throws(()=>readBootstrapData("domain-starters",file),repair);
});
