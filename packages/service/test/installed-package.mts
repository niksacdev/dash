import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
import {existsSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {dirname,join,relative,resolve,sep} from "node:path";
import {fileURLToPath} from "node:url";

const packageRoot=fileURLToPath(new URL("../",import.meta.url));
const repo=resolve(packageRoot,"../..");
const temp=realpathSync(mkdtempSync(join(tmpdir(),"dash-installed-service-")));
const consumer=join(temp,"consumer");
mkdirSync(consumer);
const npmCli=process.env.npm_execpath;
if(!npmCli)throw Error("Run the installed-package check using npm run verify:package.");
function run(args:string[],cwd:string,expected=0):string {
  const command=spawnSync(process.execPath,args,{cwd,env:{...process.env,NODE_PATH:""},encoding:"utf8",timeout:180_000,maxBuffer:8*1024*1024});
  assert.ifError(command.error);
  assert.equal(command.status,expected,command.stderr+"\n"+command.stdout);
  return command.stdout;
}
try {
  // A dirty build directory can contain a private file with the same stem as a public declaration.
  const dist=join(realpathSync(packageRoot),"dist");
  mkdirSync(dist,{recursive:true});
  assert.equal(realpathSync(dist),dist);
  const unlisted="desktop-host.synthetic-"+randomUUID()+".cts";
  const probe=join(dist,unlisted);
  writeFileSync(probe,"// Harmless packaging fixture.\n",{flag:"wx"});
  // Mirror a real module stem with a filename TypeScript never emits.
  const sibling=join(dist,"lib","bench.d.cjs");
  mkdirSync(dirname(sibling),{recursive:true});
  try {
    writeFileSync(sibling,"// Harmless non-emitted module.\n",{flag:"wx"});
    try {run([npmCli,"pack","--pack-destination",temp,"--silent"],packageRoot);}
    finally {rmSync(sibling,{force:true});}
  } finally {
    rmSync(probe,{force:true});
  }
  const packManifest=JSON.parse(readFileSync(join(packageRoot,"package.json"),"utf8"));
  const tarball=join(temp,"dash-service-"+packManifest.version+".tgz");
  writeFileSync(join(consumer,"package.json"),JSON.stringify({name:"dash-independent-consumer",private:true,type:"module"}));
  run([npmCli,"install","--no-audit","--no-fund","--omit=dev",tarball],consumer);
  const consumerRequire=createRequire(join(consumer,"consumer.cjs"));
  assert.throws(()=>consumerRequire.resolve("electron"),{code:"MODULE_NOT_FOUND"});
  assert.throws(()=>consumerRequire.resolve("@dash/service/lib/bench.cjs"),{code:"ERR_PACKAGE_PATH_NOT_EXPORTED"});
  const serviceEntry=consumerRequire.resolve("@dash/service");
  assert.ok(serviceEntry.startsWith(join(consumer,"node_modules","@dash","service","dist")),serviceEntry);
  for(const target of ["@dash/service/contracts","@dash/service/desktop","@dash/service/errors","@dash/service/performance-script"])consumerRequire.resolve(target);

  const installed=dirname(dirname(dirname(serviceEntry)));
  const content=readdirSync(installed,{recursive:true,withFileTypes:true})
    .filter(file=>file.isFile()).map(file=>relative(installed,join(file.parentPath,file.name)).split(sep).join("/"));
  assert.ok(!content.includes("dist/"+unlisted),"The service tarball included an unlisted desktop-host file.");
  assert.ok(!content.includes("dist/lib/bench.d.cjs"),"The service tarball included a module the compiler did not emit.");
  const built=/^dist\/(?:lib|agents|contracts)\/(?:[\w.-]+\/)*[\w.-]+(?:\.(?:cjs|mjs)|\.d\.(?:cts|mts))$/u;
  const allowed=new Set(["package.json","LICENSE","README.md","dist/LICENSE","dist/NOTICE","dist/desktop-host.cjs",
    "dist/desktop-host.d.cts","dist/shared/performance-summary.js","dist/shared/performance-summary.d.ts","dist/lib/opik_judge.py","dist/bootstrap/dash-bootstrap.sqlite","dist/scripts/evaluate.mjs"]);
  const media="dist/examples/automotive-panel/";
  const manifest=readFileSync(join(installed,media,"SHA256SUMS"),"utf8");
  allowed.add(media+"SHA256SUMS");
  for(const line of manifest.trimEnd().split(/\r?\n/u)){
    const match=/^([a-f0-9]{64})  (.+)$/u.exec(line);
    assert.ok(match);
    allowed.add(media+match[2]);
    assert.equal(createHash("sha256").update(readFileSync(join(installed,media,match[2]))).digest("hex"),match[1]);
  }
  for(const entry of content)assert.ok(built.test(entry)||allowed.has(entry),"Unexpected packaged file: "+entry);
  for(const entry of ["dist/lib/lmstudio-load-worker.cjs","dist/lib/operations-log.cjs","dist/contracts/index.d.cts",
    "dist/agents/registry.cjs","dist/bootstrap/dash-bootstrap.sqlite","dist/lib/opik_judge.py","dist/scripts/evaluate.mjs",
    "dist/LICENSE","dist/NOTICE",...Array.from(allowed).filter(name=>name.startsWith(media))])
    assert.ok(content.includes(entry),"Required package file is missing: "+entry);
  for(const entry of content.filter(file=>/\.(?:mjs|cjs|d\.[cm]ts)$/u.test(file))){
    const source=readFileSync(join(installed,entry),"utf8");
    assert.doesNotMatch(source,/from\s*["'](?:electron["']|[^"']*dash-desktop)|require\(["']electron["']|import\(["']electron["']/u,entry);
    for(const match of source.matchAll(/(?:from\s*|(?:import|require)\(\s*)["'](\.{1,2}\/[^"']+\.[cm]?js)["']/gu))
      assert.ok(existsSync(resolve(installed,dirname(entry),match[1])),entry+" -> "+match[1]);
  }
  const serviceManifest=JSON.parse(readFileSync(join(installed,"package.json"),"utf8"));
  assert.equal(serviceManifest.name,"@dash/service");
  // Release consumers should be able to type-check without suppressing errors in public declarations.
  run([npmCli,"install","--no-audit","--no-fund","--save-dev","typescript@"+packManifest.devDependencies.typescript,"@types/node@"+packManifest.devDependencies["@types/node"]],consumer);
  writeFileSync(join(consumer,"tsconfig.json"),JSON.stringify({compilerOptions:{
    target:"ES2022",module:"NodeNext",moduleResolution:"NodeNext",strict:true,skipLibCheck:false,types:["node"],outDir:"out",
  },include:["consumer.mts"]}));
  writeFileSync(join(consumer,"consumer.mts"),`import assert from "node:assert/strict";
import {openWorkspace, isWorkspaceOperation, workspaceOperations} from "@dash/service";
import type {WorkspaceCommands} from "@dash/service/contracts";
import {createDeviceSampler,maxDatasetFileBytes} from "@dash/service/desktop";
import {desktopFailure} from "@dash/service/errors";
assert.equal(typeof createDeviceSampler,"function");
assert.equal(maxDatasetFileBytes,2*1024**3);
assert.equal(typeof desktopFailure,"function");
const workspace=openWorkspace({profileDirectory:process.argv[2],backgroundProcessing:false});
try {
  assert.ok(workspaceOperations.includes("list") && isWorkspaceOperation("list"));
  const result:Awaited<ReturnType<WorkspaceCommands["list"]>>=await workspace.invoke("list");
  assert.ok(result.datasets.length>0);
} finally {await workspace.close();}
`);
  run([npmCli,"exec","--offline","--","tsc","-p","tsconfig.json"],consumer);
  const profile=join(temp,"profile");
  run([join(consumer,"out","consumer.mjs"),profile],consumer);
  const guide=readFileSync(join(repo,"docs/reader/src/ci.md"),"utf8");
  const sample=(text:string)=>text.match(/```json\r?\n([^]*?)\r?\n```/u);
  const example=sample(guide);
  assert.ok(example,"The published guide must contain an executable evaluation request.");
  const windowsExample=sample(guide.replace(/\r?\n/gu,"\r\n"));
  assert.ok(windowsExample);
  assert.deepEqual(JSON.parse(windowsExample[1]),JSON.parse(example[1]));
  assert.deepEqual(JSON.parse(example[1]).candidateIds,["fixture/replay-v1"],"The package check must use only the offline replay candidate.");
  writeFileSync(join(consumer,"request.json"),example[1]);
  const bin=[npmCli,"exec","--offline","--","dash-evaluate","--profile",profile];
  const first=run([...bin,"run","request.json"],consumer);
  const result=JSON.parse(first);
  assert.equal(result.fixture,true);
  assert.equal(result.gate,"passed");
  assert.deepEqual(result.businessGrades,{passed:1,failed:0,missing:0});
  assert.equal(result.receivedAnswers,1);
  const reopened=run([...bin,"report",result.runId],consumer);
  assert.deepEqual(JSON.parse(reopened),result);
  console.log("Installed package passed strict downstream compilation, standalone Node startup and CLI evaluation with offline report reopen.");
} finally {
  rmSync(temp,{recursive:true,force:true});
}
