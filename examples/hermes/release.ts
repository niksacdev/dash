import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export interface PacketRelease {
  label: string;
  model: string;
  digest: string;
  description?: string;
}

// Notes are catalogue metadata. Only the instruction file is copied into Hermes' SOUL.md.
export async function releaseNote(fixture: string, label: string): Promise<string | undefined> {
  let note: string;
  try {
    note = (await readFile(join(fixture, "packet-review-" + label + ".note.md"), "utf8")).trim();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  if (!note || note.length > 640 || /[\u0000-\u001f\u007f]/.test(note))
    throw Error("Write one line of 1–640 characters for the " + label + " catalogue note.");
  return note;
}

export async function packetRevisions(fixture: string): Promise<string[]> {
  const numbers = (await readdir(fixture)).flatMap(name => {
    const match = /^packet-review-v([1-9][0-9]{0,5})\.md$/.exec(name);
    return match ? [Number(match[1])] : [];
  });
  if (numbers.length === 0 || numbers.length > 32) throw Error("Publish between one and 32 packet reviewer revisions.");
  return numbers.sort((a,b) => b-a).map(n => "v" + n);
}

// Each part has a name and fixed-size content hash. Credentials, PID, bind port
// and temporary profile location have no bearing on which behavior was deployed.
async function toolFiles(fixture: string, directory: string): Promise<string[]> {
  const names: string[] = [];
  for (const entry of await readdir(join(fixture, directory), { withFileTypes: true })) {
    const path = directory + "/" + entry.name;
    if (entry.isDirectory()) names.push(...await toolFiles(fixture, path));
    else if (entry.isFile()) names.push(path);
    else throw Error("Package regular tool files in the owner release.");
  }
  return names.sort();
}

export async function releaseDigest(fixture: string, label: string, config: object, harnessCommit: string): Promise<string> {
  const sourceFiles = ["Dockerfile", "serve.ts", "tool-scope.ts", "owner.ts", "packet-evidence.ts", "release.ts",
    "packet-review-" + label + ".md", ...await toolFiles(fixture, "packet-register")];
  const files = await Promise.all(sourceFiles.map(async name => [
    name, createHash("sha256").update(await readFile(join(fixture, name))).digest("hex"),
  ]));
  return createHash("sha256").update(JSON.stringify(["dash-packet-release-v1", label, harnessCommit, config, files])).digest("hex");
}
