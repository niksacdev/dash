import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {cpSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {linkTestFile} from "../../packages/service/dist/test/filesystem-links.cjs";

test("fresh and updated desktop builds only contain the released renderer and current host modules",async t=>{
  const {publishAssets}=await import("../dist/scripts/assets.mjs");
  const parent=mkdtempSync(join(tmpdir(),"dash-build-assets-")),project=join(parent,"dash-desktop"),checkout=join(__dirname,"..");
  t.after(()=>rmSync(parent,{recursive:true,force:true}));
  for(const source of ["ui","package.json"]){
    const target=join(project,source);
    mkdirSync(dirname(target),{recursive:true});
    cpSync(join(checkout,source),target,{recursive:true});
  }
  for(const name of ["LICENSE","NOTICE"])cpSync(join(checkout,"..",name),join(parent,name));
  function put(relative:string,content:string){
    const path=join(project,relative);
    mkdirSync(dirname(path),{recursive:true});writeFileSync(path,content);
  }
  const privatePaths=["ui/.env","ui/operator.sqlite","ui/assets/personal-photo.png"];
  for(const file of privatePaths)put(file,"synthetic-private-marker");
  const compiled=["desktop.cjs","desktop.cjs.map","ui/app.js","ui/app.js.map"];
  put("desktop.cts","");for(const file of compiled)put("dist/"+file,"compiled fixture");
  put("dist/operator-backups/note.txt","operator-managed folder");
  publishAssets(project);
  const script=readFileSync(join(project,"dist/ui/performance-summary.js"),"utf8");
  const candidates=[{id:"local",model:"model",provider:"runtime"}];
  const records=[{candidate:"local",latency:20,startEvidence:"runtime-load",pass:true}];
  // The browser runs classic scripts in the sandbox. The same source feeds saved history in Node.
  const browserJson=runInNewContext(script+"\nJSON.stringify(candidateMetrics(candidates, records))",{candidates,records});
  const history: {candidateMetrics(ids: typeof candidates, rows: typeof records): unknown}=require("@dash/service/performance-script");
  assert.deepEqual(JSON.parse(browserJson),history.candidateMetrics(candidates,records));
  for(const path of privatePaths)assert.equal(existsSync(join(project,"dist",path)),false,path);
  for(const path of ["ui/index.html","ui/style.css","ui/grader-designer.css","ui/assets/dash-icon.png","ui/assets/model-logos/LICENSE.txt","NOTICE",...compiled])
    assert.ok(existsSync(join(project,"dist",path)),path);
  const stale=["ui/removed.js","ui/removed.js.map","ui/removed.css","ui/assets/retired.jpg","lib/removed.cjs","lib/removed.cjs.map","agents/manifest.json",
    "agents/archived.md","packs/retired/cases.jsonl","test/old-smoke.cjs","lib/opik_judge.py","examples/automotive-panel/private.png",...privatePaths];
  for(const path of stale)put("dist/"+path,"stale output");
  linkTestFile(join(project,"ui/.env"),join(project,"dist/ui/assets/link-to-private"));
  publishAssets(project);
  for(const path of [...stale,"ui/assets/link-to-private"])assert.equal(existsSync(join(project,"dist",path)),false,path);
  for(const path of compiled)assert.ok(existsSync(join(project,"dist",path)),path);
  assert.equal(readFileSync(join(project,"dist/operator-backups/note.txt"),"utf8"),"operator-managed folder");
  assert.equal(readFileSync(join(project,"ui/.env"),"utf8"),"synthetic-private-marker");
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
  const workspace=mkdtempSync(join(tmpdir(),"dash-npm-output-check-")),checkout=join(__dirname,"../..");
  const project=join(workspace,"packages/service"),desktop=join(workspace,"dash-desktop");
  t.after(()=>rmSync(workspace,{recursive:true,force:true}));
  mkdirSync(join(project,"scripts"),{recursive:true});
  mkdirSync(desktop);
  cpSync(join(checkout,"packages/service/package.json"),join(project,"package.json"));
  cpSync(join(checkout,"packages/service/scripts/check-build-output.mts"),join(project,"scripts/check-build-output.mts"));
  cpSync(join(checkout,"dash-desktop/package.json"),join(desktop,"package.json"));
  const reserved=join(project,"reserved-directory");
  mkdirSync(reserved);writeFileSync(join(reserved,"public-note"),"preserved");
  const dist=join(project,"dist");
  function rejects(script:string,relative:string,cwd=project){
    // All package commands and paths are fixed; a shell is required for npm.cmd on Windows.
    const build=spawnSync(process.platform==="win32"?"npm.cmd":"npm",["run",script],{
      cwd,encoding:"utf8",timeout:30000,shell:process.platform==="win32",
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
  symlinkSync(realpathSync(reserved),join(desktop,"dist"),"junction");
  rejects("build:host","dist",desktop);
});
