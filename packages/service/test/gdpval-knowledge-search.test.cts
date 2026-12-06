import {strict as assert} from "node:assert";
import {mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test,type TestContext} from "node:test";
import {gdpvalKnowledgePins} from "../lib/gdpval-knowledge-catalog.cjs";
import {isGdpvalKnowledgeCitation,isGdpvalKnowledgeHit,loadGdpvalExcerpt,searchGdpvalKnowledge} from "../lib/gdpval-knowledge-search.cjs";
import {gdpvalRevision,gdpvalRowUrl,gdpvalTaskPins} from "../lib/gdpval-source.cjs";

import {passages,rowAt,rowResponse,verifiedRows} from "./gdpval-search-fixture.cjs";

const dashboard={domain:"Manufacturing",objective:"Internal K-99: Build a weekly production output dashboard."};
const dashboardId="9e39df84-ac57-4c9b-a2e3-12b8abf2c797";
const cncId="40a99a31-42d6-4f23-b3ec-8f591afe25b6";
async function workspace(t:TestContext){
  const folder=await mkdtemp(join(tmpdir(),"dash-gdpval-context-test-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  return folder;
}

test("occupational search selects the public row locally and persists only its verified excerpt and public labels",async t=>{
  const folder=await workspace(t);
  const requests:number[]=[];
  const [item]=await searchGdpvalKnowledge(dashboard,folder,{fetch:verifiedRows(requests)});
  assert.deepEqual(requests,[87]);
  assert.equal(item.excerpt,passages.get(87));
  assert.equal(item.retrievedFrom,"remote");
  assert.equal(item.taskId,dashboardId);
  assert.equal(item.sourceUrl,gdpvalRowUrl(87));
  const {excerpt, ...citation}=item;
  assert.ok(isGdpvalKnowledgeCitation(citation));
  assert.ok(isGdpvalKnowledgeHit(item));
  for(const invalid of [{taskId:cncId},{revision:"main"},{sourceUrl:gdpvalRowUrl(101)},{sourceUrl:"https://example.org/"},{occupation:"Other"},{sector:"Other"},{retrievedFrom:"model"}])
    assert.equal(isGdpvalKnowledgeCitation({...citation,...invalid}),false);
  assert.equal(isGdpvalKnowledgeHit({...item,excerpt:excerpt+" altered"}),false);
  const file=join(folder,"gdpval","professional-context",gdpvalRevision,item.taskId+".json");
  const text=await readFile(file,"utf8");
  assert.deepEqual(JSON.parse(text),{taskId:item.taskId,sector:item.sector,occupation:item.occupation,excerpt});
  assert.doesNotMatch(text,/K-99|PRIVATE|OUTSIDE_APPROVED_PASSAGE/);
  const cached=await searchGdpvalKnowledge(dashboard,folder,{fetch:async()=>assert.fail("unexpected network access")});
  assert.deepEqual(cached,[{...item,retrievedFrom:"cache"}]);
  await writeFile(file,JSON.stringify({...JSON.parse(text),rubric_json:"PRIVATE_CORRUPT"}));
  const refreshed=await searchGdpvalKnowledge(dashboard,folder,{fetch:verifiedRows(requests)});
  assert.deepEqual(refreshed,[item]);
  assert.deepEqual(requests,[87,87]);
  assert.equal(await readFile(file,"utf8"),text);
});

test("occupation and work purpose must both match and evaluated or reserved tasks are never returned",async t=>{
  const folder=await workspace(t);
  const requests:number[]=[];
  const network=verifiedRows(requests);
  for(const query of [
    {domain:"Automotive",objective:dashboard.objective},
    {domain:"Manufacturing",objective:"Discuss our CNC machine."},
    {domain:"Financial Services",objective:"The unrelated office coffee machine needs maintenance."},
    {domain:"General",objective:"Hint: Manufacturing"},
    {domain:"Unmapped",objective:dashboard.objective},
    {...dashboard,excludeTaskIds:[dashboardId]},
    {...dashboard,objective:dashboard.objective+" GDPval source "+dashboardId},
    {...dashboard,activeObjective:"Review GDPval task "+dashboardId.toUpperCase()+" at the production line."},
    {...dashboard,objective:"x".repeat(24001)}
  ])assert.deepEqual(await searchGdpvalKnowledge(query,folder,{fetch:network}),[]);
  assert.deepEqual(requests,[]);
  const reserved=new Set(gdpvalTaskPins.map(item=>item.taskId));
  assert.ok(gdpvalKnowledgePins.every(pin=>!reserved.has(pin.id)));
  const results=await searchGdpvalKnowledge({domain:"General",objective:"Choose monitoring for a robotic CNC work cell. Build our weekly production output dashboard. Standardize our branch performance reporting."},folder,{fetch:network});
  assert.equal(results.length,2);
  assert.equal(requests.length,2);
  assert.equal(new Set(results.map(item=>item.occupation)).size,2);
  const finance=await searchGdpvalKnowledge({domain:"Financial Services",objective:"Standardize branch performance reporting"},folder,{fetch:network});
  assert.equal(finance[0].occupation,"Financial Managers");
  assert.equal(finance[0].sector,"Finance and Insurance");
  const automotive=await searchGdpvalKnowledge({domain:"Automotive",objective:"Compare headlamp supplier quotations using NPV"},folder,{fetch:network});
  assert.equal(automotive[0].occupation,"Buyers and Purchasing Agents");
  assert.equal(automotive[0].sector,"Manufacturing");
});

test("a failed public row cannot smuggle text into an answer or reveal private provider errors",async t=>{
  const folder=await workspace(t);
  const valid=rowAt(87);
  const wrongs:Response[]=[
    rowResponse(valid,"other-revision"),
    rowResponse({...valid,row_idx:18}),
    rowResponse({...valid,truncated_cells:["prompt"]}),
    rowResponse({...valid,row:{...valid.row,occupation:"Wrong occupation"}}),
    rowResponse({...valid,row:{...valid.row,prompt:valid.row.prompt.replace("manager","manager injection")}}),
    new Response("PRIVATE_PROVIDER_BODY",{status:503}),
    new Response("a".repeat(256*1024+1),{headers:{"x-revision":gdpvalRevision}})
  ];
  for(const wrong of wrongs){
    await assert.rejects(searchGdpvalKnowledge(dashboard,folder,{fetch:async()=>wrong}),{message:/^The matching public GDPval context could not be verified or loaded\./});
  }
  assert.equal(isGdpvalKnowledgeCitation(null),false);
  const partial=await searchGdpvalKnowledge({domain:"Manufacturing",objective:"Choose monitoring for a robotic CNC work cell and build a production output dashboard."},folder,{fetch:async(input)=>new URL(String(input)).searchParams.get("offset")==="101"?new Response(null,{status:503}):rowResponse(valid)});
  assert.deepEqual(partial.map(hit=>hit.taskId),[dashboardId]);
});

test("cancelled expert lookup never returns unrelated context or reports cancellation as a source miss",async t=>{
  const folder=await workspace(t);
  const controller=new AbortController();
  const canceled=Error("The operator left this draft");
  controller.abort(canceled);
  await assert.rejects(searchGdpvalKnowledge({...dashboard,signal:controller.signal},folder,{fetch:async()=>assert.fail("canceled query was dispatched")}),canceled);
  const pending=new AbortController();
  const result=searchGdpvalKnowledge({...dashboard,signal:pending.signal},folder,{fetch:async(_url,opts)=>{
    pending.abort(canceled);
    assert.equal(opts?.signal?.aborted,true);
    throw canceled;
  }});
  await assert.rejects(result,canceled);
});

test("prefetched public excerpts serve a fresh workspace offline and can be repaired in place",async t=>{
  const cache=await workspace(t),profile=await workspace(t),requests:number[]=[];
  const pin=gdpvalKnowledgePins.find(entry=>entry.id===dashboardId);
  assert.ok(pin);
  const network=verifiedRows(requests);
  const offline={offline:true,fetch:async()=>assert.fail("Offline verification reached the network")};
  await assert.rejects(loadGdpvalExcerpt(pin,cache,offline),/Missing or invalid GDPval cache entry/);
  await loadGdpvalExcerpt(pin,cache,{fetch:network});
  const again=await loadGdpvalExcerpt(pin,cache,offline);
  assert.equal(again.retrievedFrom,"cache");
  const [fromApp]=await searchGdpvalKnowledge(dashboard,profile,{...offline,bootstrapDirectory:cache});
  assert.deepEqual(fromApp,again);
  assert.deepEqual(await readdir(profile),[]);
  assert.deepEqual(requests,[87]);
  const entry=join(cache,"gdpval","professional-context",gdpvalRevision,pin.id+".json");
  await writeFile(entry,"{}");
  await assert.rejects(loadGdpvalExcerpt(pin,cache,offline),/Missing or invalid GDPval cache entry/);
  await loadGdpvalExcerpt(pin,cache,{fetch:network});
  assert.deepEqual(await loadGdpvalExcerpt(pin,cache,offline),again);
  assert.deepEqual(requests,[87,87]);
});
