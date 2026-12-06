import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {test} from "node:test";
import {gdpvalKnowledgePins} from "../lib/gdpval-knowledge-catalog.cjs";
import {loadGdpvalExcerpt} from "../lib/gdpval-knowledge-search.cjs";
import {verifiedRows} from "./gdpval-search-fixture.cjs";

test("service publication verifies the released inspection media, removes obsolete modules and preserves cached evidence",async t=>{
  const root=mkdtempSync(join(tmpdir(),"dash-service-assets-")),project=join(root,"packages/service");
  const source=join(__dirname,"../.."),dist=join(project,"dist"),panel="examples/automotive-panel";
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  function copy(file:string){
    mkdirSync(dirname(join(project,file)),{recursive:true});
    cpSync(join(source,file),join(project,file),{recursive:true});
  }
  for(const file of ["dist/scripts/assets.mjs",panel,"lib/opik_judge.py"])copy(file);
  for(const notice of ["LICENSE","NOTICE"])cpSync(join(source,"../..",notice),join(root,notice));
  for(const dir of ["lib","agents","contracts"])mkdirSync(join(dist,dir),{recursive:true});
  mkdirSync(join(dist,panel),{recursive:true});
  writeFileSync(join(dist,panel,"private.png"),"unreleased");writeFileSync(join(project,panel,"private.png"),"unreleased");
  writeFileSync(join(dist,"lib","obsolete.cjs"),"unused");
  writeFileSync(join(dist,"lib","current.cjs"),"compiled");writeFileSync(join(project,"lib","current.cts"),"source");
  const pin=gdpvalKnowledgePins.find(item=>item.row===87);
  assert.ok(pin);
  const cache=join(dist,"bootstrap/gdpval-source"),requests:number[]=[];
  const result=await loadGdpvalExcerpt(pin,cache,{fetch:verifiedRows(requests)});
  assert.deepEqual(requests,[87]);
  const publish=()=>spawnSync(process.execPath,[join(dist,"scripts/assets.mjs")],{cwd:project,encoding:"utf8"});
  assert.equal(publish().status,0);
  for(const file of ["lib/current.cjs","lib/opik_judge.py","NOTICE",panel+"/panel-02.webm",panel+"/sample-frames/panel-02-1500ms.png"])
    assert.ok(existsSync(join(dist,file)),file);
  assert.equal(existsSync(join(dist,"lib/obsolete.cjs")),false);
  assert.equal(existsSync(join(dist,panel,"private.png")),false);
  const offline=await loadGdpvalExcerpt(pin,cache,{offline:true,fetch:async()=>assert.fail("A build discarded prefetched GDPval context")});
  assert.deepEqual(offline,{...result,retrievedFrom:"cache"});
  const media=join(project,panel,"panel-02.webm");
  writeFileSync(media,"changed after the checksum manifest was frozen");
  assert.match(publish().stderr,/changed automotive release asset/);
  assert.notDeepEqual(readFileSync(join(dist,panel,"panel-02.webm")),readFileSync(media));
});
