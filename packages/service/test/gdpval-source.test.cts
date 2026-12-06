import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,mkdtemp,readFile,rm,unlink,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {gdpvalCollections,gdpvalRevision,gdpvalTaskPins,readGdpvalCache,readGdpvalRow,findGdpvalCache,loadGdpvalTask,verifyGdpvalRow,type GdpvalTaskPin} from "../lib/gdpval-source.cjs";

import {linkTestFile} from "./filesystem-links.cjs";

const publishedId="a2c8ff86-ed50-48f2-a002-50f56dbcfd89";
const omittedId="6a0aafb0-ff8b-498a-8c5c-9ebd623bb536";
function synthetic(){
  const taskId="335cb3c3-5821-4b78-8bae-f4364336ac25";
  const rubric=JSON.stringify([{rubric_item_id:omittedId,author_type:"human",score:1,criterion:"Package as an example .docx file."},
    {rubric_item_id:publishedId,author_type:"human",score:3,criterion:"Explain the exception handoff."}]);
  const row={task_id:taskId,sector:"Manufacturing",occupation:"Example occupation",prompt:"Write a synthetic handoff.\nPreserve the spacing.",
    reference_files:[],deliverable_files:["sample.docx"],rubric_json:rubric};
  const sha256=createHash("sha256").update(JSON.stringify([taskId,row.sector,row.occupation,row.prompt,[],["sample.docx"],rubric])).digest("hex");
  const pin:GdpvalTaskPin={taskId,sector:row.sector,occupation:row.occupation,originalRubricCount:2,
    title:"Example title",collectionId:"manufacturing",sha256,rowIndex:1,rubricItemIds:[publishedId]};
  return {pin,row};
}

test("GDPval preserves the exact request, selected human criteria and original weights, including the full source count",()=>{
  const {pin,row}=synthetic();
  const task=verifyGdpvalRow(pin,row);
  assert.equal(task.prompt,row.prompt);
  assert.deepEqual(task.rubric,[{id:publishedId,criterion:"Explain the exception handoff.",weight:3}]);
  assert.deepEqual(task.publishedRubric,[{id:omittedId,criterion:"Package as an example .docx file.",points:1},
    {id:publishedId,criterion:"Explain the exception handoff.",points:3}]);
  assert.equal(task.originalRubricCount,2);
  assert.deepEqual(task.deliverableFiles,["sample.docx"]);
  assert.equal(task.revision,gdpvalRevision);
  assert.throws(()=>verifyGdpvalRow(pin,{...row,prompt:row.prompt+" "}),/does not match/);
  assert.throws(()=>verifyGdpvalRow(pin,{...row,rubric_json:row.rubric_json.replace("example .docx","unexpected .pdf")}),/does not match/);
  assert.throws(()=>verifyGdpvalRow(pin,{...row,reference_files:["external source.xlsx"]}),/does not match/);
  assert.throws(()=>verifyGdpvalRow({...pin,rubricItemIds:[pin.taskId]},row),/does not match/);
});

test("GDPval collections retain published sector, occupation and separate automotive persona identity",()=>{
  assert.equal(gdpvalTaskPins.length,5);
  assert.deepEqual(gdpvalCollections.map(collection=>collection.taskIds.length),[1,2,2]);
  assert.deepEqual(new Set(gdpvalCollections.flatMap(x=>x.taskIds)),new Set(gdpvalTaskPins.map(x=>x.taskId)));
  assert.equal(new Set(gdpvalTaskPins.map(x=>x.rowIndex)).size,5);
  for(const pin of gdpvalTaskPins){
    assert.match(pin.sha256,/^[a-f0-9]{64}$/);
    assert.equal(new Set(pin.rubricItemIds).size,pin.rubricItemIds.length);
    assert.ok(pin.rubricItemIds.length>0&&pin.rubricItemIds.length<pin.originalRubricCount);
  }
  assert.equal(gdpvalTaskPins.find(pin=>pin.collectionId==="automotive")?.sector,"Manufacturing");
  assert.equal(gdpvalTaskPins.find(pin=>pin.collectionId==="financial-services")?.occupation,"Financial and Investment Analysts");
});

test("GDPval only requests one known public row without credentials and rejects changed, truncated, or oversized sources",async t=>{
  const cache=await mkdtemp(join(tmpdir(),"dash-gdpval-test-"));
  t.after(()=>rm(cache,{recursive:true,force:true}));
  const pin=gdpvalTaskPins[0];
  let calls=0;
  const response=(revision:string,body:string):typeof fetch=>async(input,options)=>{
    calls++;
    const url=new URL(String(input));
    assert.equal(url.origin,"https://datasets-server.huggingface.co");
    assert.equal(url.pathname,"/rows");
    assert.deepEqual(Object.fromEntries(url.searchParams),{dataset:"openai/gdpval",config:"default",split:"train",
      revision:gdpvalRevision,offset:String(pin.rowIndex),length:"1"});
    assert.equal(options?.credentials,"omit");
    assert.equal(options?.redirect,"error");
    assert.equal(options?.headers,undefined);
    return new Response(body,{headers:{"x-revision":revision}});
  };
  await assert.rejects(loadGdpvalTask("../other-task",cache,{fetch:response("wrong","{}")}),/Choose a task/);
  assert.equal(calls,0);
  const row=synthetic().row;
  for(const [revision,body]of [
    ["other",JSON.stringify({rows:[{row_idx:pin.rowIndex,row,truncated_cells:[]}]})],
    [gdpvalRevision,JSON.stringify({rows:[{row_idx:pin.rowIndex,row,truncated_cells:["prompt"]}]})],
    [gdpvalRevision,JSON.stringify({rows:[{row_idx:pin.rowIndex+1,row,truncated_cells:[]}]})],
    [gdpvalRevision,JSON.stringify({rows:[{row_idx:pin.rowIndex,row,truncated_cells:[]}]})],
    [gdpvalRevision,"X".repeat(256*1024+1)]
  ]){
    await assert.rejects(loadGdpvalTask(pin.taskId,cache,{fetch:response(revision,body)}),/does not match/);
  }
  assert.equal(calls,5);
});

test("GDPval treats oversized cache files and links as cache misses",async t=>{
  const cache=await mkdtemp(join(tmpdir(),"dash-gdpval-cache-"));
  t.after(()=>rm(cache,{recursive:true,force:true}));
  const pin=gdpvalTaskPins[0];
  const directory=join(cache,"gdpval",gdpvalRevision);
  const entry=join(directory,pin.taskId+".json");
  await mkdir(directory,{recursive:true});
  let calls=0;
  const offline:typeof fetch=async()=>{calls++;return new Response(null,{status:503});};
  await writeFile(entry,Buffer.alloc(256*1024+1));
  await assert.rejects(loadGdpvalTask(pin.taskId,cache,{fetch:offline}));
  assert.equal(calls,1);
  await unlink(entry);
  const target=join(cache,"other-file");
  const sample=synthetic(),contents=JSON.stringify(sample.row);
  await writeFile(target,contents);
  linkTestFile(target,entry);
  assert.equal(await readGdpvalCache(entry,row=>verifyGdpvalRow(sample.pin,row)),undefined);
  await assert.rejects(loadGdpvalTask(pin.taskId,cache,{fetch:offline}));
  assert.equal(calls,2);
  assert.equal(await readFile(target,"utf8"),contents);
});

test("portable task cache verifies pinned content on read and keeps profile data independent",async t=>{
  const root=await mkdtemp(join(tmpdir(),"dash-gdpval-portable-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {pin,row}=synthetic(),published=join(root,"public"),profile=join(root,"profile");
  const relative=join("gdpval",gdpvalRevision,pin.taskId+".json");
  const options={bootstrapDirectory:published,offline:true};
  const read=()=>findGdpvalCache(profile,relative,value=>verifyGdpvalRow(pin,value),options);
  await assert.rejects(read(),/Missing or invalid GDPval cache entry/);
  await mkdir(join(published,"gdpval",gdpvalRevision),{recursive:true});
  await writeFile(join(published,relative),JSON.stringify(row));
  assert.equal((await read())?.sha256,pin.sha256);
  await assert.rejects(readFile(join(profile,relative)),{code:"ENOENT"});
  await writeFile(join(published,relative),JSON.stringify({...row,prompt:"changed"}));
  await assert.rejects(read(),/Missing or invalid GDPval cache entry/);
  await mkdir(join(profile,"gdpval",gdpvalRevision),{recursive:true});
  await writeFile(join(profile,relative),JSON.stringify(row));
  assert.equal((await read())?.sha256,pin.sha256);
  await assert.rejects(loadGdpvalTask(gdpvalTaskPins[0].taskId,profile,{offline:true,
    fetch:async()=>assert.fail("Offline verification reached the network")}),/Missing or invalid GDPval cache entry/);
});


test("concurrent public reads share one GET and cancel independently",async()=>{
  let calls=0;
  const resolvers:((response:Response)=>void)[]=[];
  const signals:AbortSignal[]=[];
  const transport:typeof fetch=async(_input,options)=>{
    assert.ok(options?.signal);
    calls++;
    signals.push(options.signal);
    return new Promise<Response>((resolve,reject)=>{
      resolvers.push(resolve);
      options.signal?.addEventListener("abort",()=>reject(options.signal?.reason),{once:true});
    });
  };
  const row=(index:number)=>new Response(JSON.stringify({rows:[{row_idx:index,row:{},truncated_cells:[]}]}),
    {headers:{"x-revision":gdpvalRevision}});
  const canceled=new AbortController();
  const first=readGdpvalRow(1,transport,canceled.signal);
  const second=readGdpvalRow(1,transport);
  const other=readGdpvalRow(2,transport);
  await Promise.resolve();
  assert.equal(calls,2);
  canceled.abort(Error("Left draft"));
  await assert.rejects(first,/Left draft/);
  assert.equal(signals[0].aborted,false);
  resolvers[0](row(1));
  resolvers[1](row(2));
  assert.deepEqual((await Promise.all([second,other])).map(r=>r.row_idx),[1,2]);

  const last=new AbortController();
  const abandoned=readGdpvalRow(1,transport,last.signal);
  await Promise.resolve();
  last.abort(Error("Closed"));
  const retry=readGdpvalRow(1,transport);
  await assert.rejects(abandoned,/Closed/);
  assert.equal(signals[2].aborted,true);
  assert.equal(calls,4);
  resolvers[3](row(1));
  await retry;
});
