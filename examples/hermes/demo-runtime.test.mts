import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { findDemoRuntime } from "./demo-runtime.ts";

test("a pre-agent checkout falls back to a compatible installed desktop", async t => {
  const temp = await mkdtemp(join(tmpdir(), "dash-demo-runtime-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const source = join(temp, "checkout"), installed = join(temp, "installed"), marker = join(temp, "dash-project.txt");
  const common = ["dist/desktop.cjs", "dist/ui/index.html", "dist/lib/bench.cjs", "node_modules/electron/path.txt"];
  const adapters = ["dist/lib/agent-endpoints.cjs", "dist/lib/hermes-provider.cjs"];
  async function addFiles(root: string, files: string[]) {
    for (const file of files) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await writeFile(join(root, file), "");
    }
  }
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
