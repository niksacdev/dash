import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {cpSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {test} from "node:test";
import {linkTestFile} from "./filesystem-links.cjs";
import {gdpvalKnowledgePins} from "../lib/gdpval-knowledge-catalog.cjs";
import {loadGdpvalExcerpt} from "../lib/gdpval-knowledge-search.cjs";
import {verifiedRows} from "./gdpval-search-fixture.cjs";

test("clean and updated distributions contain only released UI, inspection media and current compiled sources",async t=>{
  const {publishAssets}=await import("../scripts/assets.mjs");
  const parent=mkdtempSync(join(tmpdir(),"dash-build-assets-")),project=join(parent,"dash-desktop"),checkout=join(__dirname,"../..");
  t.after(()=>rmSync(parent,{recursive:true,force:true}));
  for(const source of ["ui","examples/automotive-panel","lib/opik_judge.py","package.json"]){
    const target=join(project,source);
    mkdirSync(dirname(target),{recursive:true});
    cpSync(join(checkout,source),target,{recursive:true});
  }
  for(const name of ["LICENSE","NOTICE"])cpSync(join(checkout,"..",name),join(parent,name));
  function put(relative:string,content:string){
    const path=join(project,relative);
    mkdirSync(dirname(path),{recursive:true});writeFileSync(path,content);
  }
  const privatePaths=["ui/.env","ui/operator.sqlite","ui/assets/personal-photo.png","examples/automotive-panel/unreleased.png"];
  for(const file of privatePaths)put(file,"synthetic-private-marker");
  const compiled=["lib/current.cjs","lib/current.cjs.map","ui/app.js","ui/app.js.map"];
  put("lib/current.cts","");for(const file of compiled)put("dist/"+file,"compiled fixture");
  put("dist/bootstrap/dash-bootstrap.sqlite","bootstrap fixture");
  const cache=join(project,"dist/bootstrap/gdpval-source");
  const pin=gdpvalKnowledgePins.find(item=>item.row===87);
  assert.ok(pin);
  const requests:number[]=[];
  const fetched=await loadGdpvalExcerpt(pin,cache,{fetch:verifiedRows(requests)});
  assert.deepEqual(requests,[87]);
  put("dist/operator-backups/note.txt","operator-managed folder");
  publishAssets(project);
  for(const path of privatePaths)assert.equal(existsSync(join(project,"dist",path)),false,path);
  for(const path of ["ui/index.html","ui/style.css","ui/grader-designer.css","ui/assets/dash-icon.png","ui/assets/model-logos/LICENSE.txt","lib/opik_judge.py","NOTICE",
    "examples/automotive-panel/SHA256SUMS","examples/automotive-panel/panel-02.webm","examples/automotive-panel/sample-frames/panel-02-1500ms.png",...compiled])
    assert.ok(existsSync(join(project,"dist",path)),path);
  const stale=["ui/removed.js","ui/removed.js.map","ui/removed.css","ui/assets/retired.jpg","lib/removed.cjs","lib/removed.cjs.map","agents/manifest.json",
    "agents/archived.md","packs/retired/cases.jsonl","test/old-smoke.cjs",...privatePaths];
  for(const path of stale)put("dist/"+path,"stale output");
  linkTestFile(join(project,"ui/.env"),join(project,"dist/ui/assets/link-to-private"));
  publishAssets(project);
  for(const path of [...stale,"ui/assets/link-to-private"])assert.equal(existsSync(join(project,"dist",path)),false,path);
  for(const path of compiled)assert.ok(existsSync(join(project,"dist",path)),path);
  assert.equal(readFileSync(join(project,"dist/bootstrap/dash-bootstrap.sqlite"),"utf8"),"bootstrap fixture");
  const offline=await loadGdpvalExcerpt(pin,cache,{offline:true,fetch:async()=>assert.fail("A build discarded prefetched GDPval context")});
  assert.deepEqual(offline,{...fetched,retrievedFrom:"cache"});
  assert.equal(readFileSync(join(project,"dist/operator-backups/note.txt"),"utf8"),"operator-managed folder");
  assert.equal(readFileSync(join(project,"ui/.env"),"utf8"),"synthetic-private-marker");
  const external=join(parent,"external");
  mkdirSync(external);writeFileSync(join(external,"sentinel"),"untouched");
  const publishedExamples=join(project,"dist/examples");
  rmSync(publishedExamples,{recursive:true});
  symlinkSync(realpathSync(external),publishedExamples,"junction");
  publishAssets(project);
  assert.deepEqual(readdirSync(external),["sentinel"]);
  assert.ok(existsSync(join(publishedExamples,"automotive-panel/SHA256SUMS")));
  const icon=join(project,"ui/assets/dash-icon.png");
  const iconAlias=join(project,"same-public-icon.png");
  linkSync(icon,iconAlias);
  assert.throws(()=>publishAssets(project),/regular public build input/);
  rmSync(iconAlias);
  rmSync(icon);linkTestFile(join(project,"ui/.env"),icon);
  assert.throws(()=>publishAssets(project),/regular public build input/);
  assert.notEqual(readFileSync(join(project,"dist/ui/assets/dash-icon.png"),"utf8"),"synthetic-private-marker");
});

test("the npm build checks existing output ownership before starting the compiler or public bootstrap",t=>{
  const project=mkdtempSync(join(tmpdir(),"dash-npm-output-check-")),checkout=join(__dirname,"../..");
  t.after(()=>rmSync(project,{recursive:true,force:true}));
  mkdirSync(join(project,"scripts"));
  cpSync(join(checkout,"package.json"),join(project,"package.json"));
  cpSync(join(checkout,"scripts/check-build-output.mts"),join(project,"scripts/check-build-output.mts"));
  const reserved=join(project,"reserved-directory");
  mkdirSync(reserved);writeFileSync(join(reserved,"public-note"),"preserved");
  const dist=join(project,"dist");
  function rejects(script:string,relative:string){
    // All package commands and paths are fixed; a shell is required for npm.cmd on Windows.
    const build=spawnSync(process.platform==="win32"?"npm.cmd":"npm",["run",script],{
      cwd:project,encoding:"utf8",timeout:30000,shell:process.platform==="win32",
    });
    assert.ifError(build.error);
    assert.notEqual(build.status,0);
    assert.ok(build.stderr.includes("Unsafe DASH build output at "+relative+"."),build.stderr);
    assert.deepEqual(readdirSync(reserved),["public-note"]);
    assert.equal(readFileSync(join(reserved,"public-note"),"utf8"),"preserved");
    assert.equal(existsSync(join(dist,"main.cjs")),false);
  }
  symlinkSync(realpathSync(reserved),dist,"junction");
  rejects("build","dist");
  rmSync(dist);mkdirSync(join(dist,"lib","nested"),{recursive:true});
  const generated=join(dist,"lib","nested","output.cjs");
  linkSync(join(reserved,"public-note"),generated);
  rejects("bootstrap","dist/lib/nested/output.cjs");
  rmSync(generated);
  symlinkSync(realpathSync(reserved),join(dist,"ui"),"junction");
  rejects("build:test","dist/ui");
  rmSync(join(dist,"ui"));
  mkdirSync(join(dist,"bootstrap"));
  symlinkSync(realpathSync(reserved),join(dist,"bootstrap","gdpval-source"),"junction");
  rejects("bootstrap:gdpval","dist/bootstrap/gdpval-source");
});
