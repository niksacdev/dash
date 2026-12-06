import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {hash} from "../lib/content-hash.cjs";
import {openWorkspace} from "../lib/workspace-service.cjs";
import {present} from "./runtime-fixtures.cjs";

const sample=(n:number)=>({case_id:"sample-"+n,dataset_version:"7",split:"development",prompt:"Where is the Köln intake summary "+n+"?",reference:"Register"});
const rows=Array.from({length:511},(_,n)=>sample(n));
const encode=(records:readonly unknown[])=>Buffer.from(records.map(record=>JSON.stringify(record)).join("\r\n"));
const meta={industry:"Manufacturing",family:"Intake register",category:"Review",source:"Fixture",tags:[],changeNote:"",parentId:null};
test("selected JSONL streams atomically with case order, counts, snapshot digest, retries and offline pagination",async t=>{
  const directory=await mkdtemp(join(tmpdir(),"dash-file-dataset-"));
  let bytes=encode(rows);
  const options={profileDirectory:directory,backgroundProcessing:false,host:{chooseDatasetFile:async()=>({name:"intake.jsonl",async *stream(){
    for(let pos=0;pos<bytes.length;pos+=71)yield bytes.subarray(pos,pos+71);
  }})}};
  let service=openWorkspace(options);
  t.after(async()=>{await service.close();await rm(directory,{recursive:true,force:true});});
  const initial=(await service.invoke("list")).datasets.length;
  const imported=present(await service.invoke("import","reference"));
  assert.equal(imported.count,rows.length);
  assert.equal((await service.invoke("list")).datasets.length,initial);
  await assert.rejects(service.invoke("commitImport",imported.token,{...meta,family:""}),/family/);
  const id=await service.invoke("commitImport",imported.token,meta);
  assert.equal(id,"reference-"+hash(rows));
  const listed=present((await service.invoke("list")).datasets.find(dataset=>dataset.id===id));
  assert.equal(listed.count,rows.length);
  assert.equal(listed.casesWithoutReference,0);
  const page=await service.invoke("datasetPage",id,499,20);
  assert.deepEqual(page.rows,rows.slice(499));assert.equal(page.count,rows.length);
  assert.deepEqual(await service.invoke("datasetCase",id,rows[510].case_id),rows[510]);
  assert.equal(await service.invoke("datasetCase",id,"missing"),null);
  await assert.rejects(service.invoke("dataset",id),/pages/);
  await assert.rejects(service.invoke("import","reference",{name:"inline.jsonl",text:bytes.toString()}),/200 cases/);
  bytes=encode([...rows,rows[0]]);
  await assert.rejects(service.invoke("import","reference"),/Line 512: .*duplicate case ID/);
  bytes=encode([rows[0],{...rows[1],split:"holdout"}]);
  await assert.rejects(service.invoke("import","reference"),/Line 2: Mixed/);
  for(const kind of ["gdpval-content-v1","dash-gdpval-variation-v1"]){
    bytes=encode([{...rows[0],source_locator:{kind}}]);
    await assert.rejects(service.invoke("import","reference"),/GDPval/);
  }
  bytes=Buffer.from('{"case_id":"PRIVATE_FILE_CONTENT",skip');
  await assert.rejects(service.invoke("import","reference"),error=>{
    assert.ok(error instanceof Error);assert.match(error.message,/Line 1: Invalid JSON/);
    assert.doesNotMatch(error.message,/PRIVATE_FILE_CONTENT/);return true;
  });
  assert.equal((await service.invoke("list")).datasets.length,initial+1);
  await service.close();
  service=openWorkspace(options);
  assert.deepEqual(await service.invoke("datasetPage",id,499,20),page);
  bytes=encode(rows);
  const discarded=present(await service.invoke("import","reference"));
  await service.invoke("cancelDatasetImport",discarded.token);
  await assert.rejects(service.invoke("commitImport",discarded.token,meta),/Choose your dataset file again/);
  const again=present(await service.invoke("import","reference"));
  assert.equal(await service.invoke("commitImport",again.token,meta),id);
});
