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

async function supportsAgentDemo(directory: string): Promise<boolean> {
  const files = await Promise.all(requiredFiles.map(file => stat(join(directory, file)).then(info => info.isFile(), () => false)));
  return files.every(Boolean);
}

export async function findDemoRuntime(source: string, configured = process.env.DASH_DESKTOP_DIR, launchers = macLaunchers): Promise<string> {
  const first = resolve(configured || source);
  if (await supportsAgentDemo(first)) return first;
  if (!configured) {
    for (const marker of launchers) {
      const target = (await readFile(marker, "utf8").catch(() => "")).trim();
      if (isAbsolute(target) && await supportsAgentDemo(target)) return resolve(target);
    }
  }
  throw Error("This example needs a built DASH desktop with Hermes agent support and Electron. Build the current checkout or set DASH_DESKTOP_DIR to a compatible installed desktop directory.");
}
