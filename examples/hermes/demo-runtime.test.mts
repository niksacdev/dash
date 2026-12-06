import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { findDemoRuntime } from "./demo-runtime.ts";

async function addFiles(root: string, files: string[]) {
  for (const file of files) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), "");
  }
}

test("a pre-agent checkout falls back to a compatible installed desktop", async t => {
  const temp = await mkdtemp(join(tmpdir(), "dash-demo-runtime-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const source = join(temp, "checkout"), installed = join(temp, "installed"), marker = join(temp, "dash-project.txt");
  const common = ["dist/desktop.cjs", "dist/ui/index.html", "dist/lib/bench.cjs", "node_modules/electron/path.txt"];
  const adapters = ["dist/lib/agent-endpoints.cjs", "dist/lib/hermes-provider.cjs", "dist/lib/workspace-service.cjs"];
  await addFiles(source, common);
  await addFiles(installed, common);
  await writeFile(marker, installed + "\n");
  const recovery = /needs a built DASH desktop with Hermes agent support.*DASH_DESKTOP_DIR/;
  await assert.rejects(findDemoRuntime(source, { configured: "", launchers: [marker] }), recovery);
  await addFiles(installed, adapters);
  assert.equal(await findDemoRuntime(source, { configured: "", launchers: [marker] }), installed);
  await assert.rejects(findDemoRuntime(source, { configured: source, launchers: [marker] }), recovery);
  await addFiles(source, adapters);
  assert.equal(await findDemoRuntime(source, { configured: "", launchers: [marker] }), source);
  await addFiles(source,["dist/lib/bootstrap-catalog.cjs"]);
  const best={configured:"",launchers:[marker]};
  assert.equal(await findDemoRuntime(source,best),installed);
  await assert.rejects(findDemoRuntime(source,{configured:source,launchers:[marker]}),recovery);
  const catalog=join(source,"dist/bootstrap/dash-bootstrap.sqlite");
  await addFiles(source,["dist/bootstrap/dash-bootstrap.sqlite"]);
  await writeFile(catalog,"damaged file");
  assert.equal(await findDemoRuntime(source,best),installed);
  await rm(catalog);
  const db=new DatabaseSync(catalog);
  try{
    db.exec("CREATE TABLE unrelated(id INTEGER)");
    assert.equal(await findDemoRuntime(source,best),installed);
    db.exec("PRAGMA application_id=0x44415348");
    assert.equal(await findDemoRuntime(source,best),source);
  }finally{db.close();}

  const options = { configured: "", launchers: [marker], versions: true };
  await assert.rejects(findDemoRuntime(source, options), /Agent EvalBench.*DASH_DESKTOP_DIR/);
  await addFiles(installed, ["dist/lib/agent-versions.cjs"]);
  await assert.rejects(findDemoRuntime(source, options), /Agent EvalBench/);
  await addFiles(installed, ["dist/ui/agent-workbench.js"]);
  assert.equal(await findDemoRuntime(source, options), installed);
  await assert.rejects(findDemoRuntime(source, { ...options, pi: true }), /Pi-enabled/);
  await addFiles(installed, ["dist/lib/agent-providers.cjs"]);
  assert.equal(await findDemoRuntime(source, { ...options, pi: true }), installed);
  await assert.rejects(findDemoRuntime(source, { ...options, configured: source }), /Agent EvalBench/);
});

test("a workspace desktop resolves the installed service and Electron from its parent modules", async t => {
  const temp = await mkdtemp(join(tmpdir(), "dash-hoisted-demo-"));
  t.after(() => rm(temp, {recursive:true, force:true}));
  const desktop = join(temp, "dash-desktop"), service = join(temp, "node_modules/@dash/service");
  await addFiles(desktop, ["dist/desktop.cjs", "dist/ui/index.html", "dist/ui/agent-workbench.js"]);
  await addFiles(temp, ["node_modules/electron/package.json", "node_modules/electron/path.txt"]);
  await writeFile(join(temp, "node_modules/electron/package.json"), JSON.stringify({name:"electron"}));
  await addFiles(service, ["dist/lib/workspace-service.cjs", "dist/lib/agent-endpoints.cjs",
    "dist/lib/hermes-provider.cjs", "dist/lib/agent-versions.cjs", "dist/lib/agent-providers.cjs",
    "dist/lib/bootstrap-catalog.cjs", "dist/bootstrap/dash-bootstrap.sqlite"]);
  await writeFile(join(service,"package.json"),JSON.stringify({name:"@dash/service",exports:"./dist/lib/workspace-service.cjs"}));
  const options = {configured:desktop, launchers:[], versions:true, pi:true};
  await assert.rejects(findDemoRuntime(desktop, options), /Pi-enabled/);
  const db = new DatabaseSync(join(service,"dist/bootstrap/dash-bootstrap.sqlite"));
  try {db.exec("PRAGMA application_id=0x44415348");} finally {db.close();}
  assert.equal(await findDemoRuntime(desktop,options),desktop);
  await rm(join(service,"dist/lib/agent-providers.cjs"));
  await assert.rejects(findDemoRuntime(desktop,options),/Pi-enabled/);
});
