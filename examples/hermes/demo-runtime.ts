import { readFile, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

const requiredFiles = [
  "dist/desktop.cjs", "dist/ui/index.html", "dist/lib/workspace-service.cjs",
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
  const isFile=(file:string)=>stat(join(directory,file)).then(info=>info.isFile(),()=>false);
  const files = await Promise.all(required.map(isFile));
  if(!files.every(Boolean))return false;
  // Older compatible desktops load their versioned agents from files. Catalogue-era
  // desktops must have a readable DASH database before being preferred to a working install.
  if(!await isFile("dist/lib/bootstrap-catalog.cjs"))return true;
  const catalog="dist/bootstrap/dash-bootstrap.sqlite";
  if(!await isFile(catalog))return false;
  let db:DatabaseSync|undefined;
  try{
    db=new DatabaseSync(join(directory,catalog),{readOnly:true});
    return db.prepare("PRAGMA application_id").get()?.application_id===0x44415348; // DASH file signature
  }catch{return false;}finally{db?.close();}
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
