import { readFile, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";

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
  const localRequire=createRequire(join(directory,"package.json"));
  // Finder launchers may point at a desktop built before the npm workspace split.
  let service=join(directory,"dist"),electron=join(directory,"node_modules/electron/path.txt");
  try { service=dirname(dirname(localRequire.resolve("@dash/service"))); } catch { /* Legacy compiled layout. */ }
  try { electron=join(dirname(localRequire.resolve("electron/package.json")),"path.txt"); } catch { /* Legacy local install. */ }
  const required=[join(directory,"dist/desktop.cjs"),join(directory,"dist/ui/index.html"),electron,
    ...["workspace-service","agent-endpoints","hermes-provider"].map(name=>join(service,"lib",name+".cjs"))];
  if(versions)required.push(join(service,"lib/agent-versions.cjs"),join(directory,"dist/ui/agent-workbench.js"));
  if(pi)required.push(join(service,"lib/agent-providers.cjs"));
  const isFile=(file:string)=>stat(file).then(info=>info.isFile(),()=>false);
  if(!(await Promise.all(required.map(isFile))).every(Boolean))return false;
  if(!await isFile(join(service,"lib/bootstrap-catalog.cjs")))return true;
  const catalog=join(service,"bootstrap/dash-bootstrap.sqlite");
  if(!await isFile(catalog))return false;
  let db:DatabaseSync|undefined;
  try{
    db=new DatabaseSync(catalog,{readOnly:true});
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
