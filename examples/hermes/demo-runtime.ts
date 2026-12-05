import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

const requiredFiles = [
  "dist/desktop.cjs", "dist/ui/index.html", "dist/lib/bench.cjs",
  "dist/lib/agent-endpoints.cjs", "dist/lib/hermes-provider.cjs", "node_modules/electron/path.txt",
];
const macLaunchers = process.platform === "darwin"
  ? [join(homedir(), "Applications"), "/Applications"].map(apps => join(apps, "DASH.app/Contents/Resources/dash-project.txt"))
  : [];

interface DemoRuntimeOptions {
  versions?: boolean;
  pi?: boolean;
  configured?: string;
  launchers?: readonly string[];
}

async function supportsAgentDemo(directory: string, versions: boolean, pi: boolean): Promise<boolean> {
  const required = versions ? [...requiredFiles, "dist/lib/agent-versions.cjs", "dist/ui/agent-workbench.js"] : [...requiredFiles];
  if (pi) required.push("dist/lib/agent-providers.cjs");
  const files = await Promise.all(required.map(file => stat(join(directory, file)).then(info => info.isFile(), () => false)));
  return files.every(Boolean);
}

export async function findDemoRuntime(source: string, options: DemoRuntimeOptions = {}): Promise<string> {
  const { configured = process.env.DASH_DESKTOP_DIR, launchers = macLaunchers, versions = false, pi = false } = options;
  const first = resolve(configured || source);
  if (await supportsAgentDemo(first, versions, pi)) return first;
  if (!configured) {
    for (const marker of launchers) {
      const target = (await readFile(marker, "utf8").catch(() => "")).trim();
      if (isAbsolute(target) && await supportsAgentDemo(target, versions, pi)) return resolve(target);
    }
  }
  if (pi) throw Error("Build the Pi-enabled DASH desktop in this checkout before opening the Pi commissioning workspace.");
  if (versions) throw Error("This example needs a DASH desktop with Agent EvalBench. Build the current checkout or set DASH_DESKTOP_DIR to an installed desktop that supports agent versions.");
  throw Error("This example needs a built DASH desktop with Hermes agent support and Electron. Build the current checkout or set DASH_DESKTOP_DIR to a compatible installed desktop directory.");
}
