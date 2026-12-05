// Starts an optional external Hermes fixture. No application dependencies.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, copyFile, cp, link, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { packetToolsReady } from "./tool-scope.ts";
import { PacketEvidenceStore } from "./packet-evidence.ts";
import { ownerServer, type ServedRelease } from "./owner.ts";
import { packetRevisions, releaseDigest, releaseNote } from "./release.ts";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

if (process.platform !== "darwin" && process.platform !== "linux") {
  throw new Error("This fixture launcher requires a macOS or Linux host for its private POSIX profile permissions.");
}
const [revision, portText, model, interpreter, checkout, mode, ...extra] = process.argv.slice(2);
const container = mode === "--container";
const versionHost = revision === "versions" && container;
if ((!versionHost && revision !== "v1" && revision !== "v2") || !portText || !/^\d{1,5}$/.test(portText) ||
    Number(portText) < 1024 || Number(portText) > 65535 || !model || !interpreter || !checkout ||
    (mode !== undefined && !container) || extra.length > 0) {
  throw new Error("Usage: node serve.ts <v1|v2|versions> <loopback-port> <resident-LM-Studio-model> <Hermes-python> <Hermes-checkout> [--container]");
}

const lmBase = container ? "http://host.docker.internal:1234" : "http://127.0.0.1:1234";
const catalog = await fetch(lmBase + "/api/v1/models", { redirect: "error", signal: AbortSignal.timeout(5000) })
  .catch(() => { throw new Error("Cannot reach LM Studio at " + lmBase + ". Start its local server and retry."); });
if (!catalog.ok) throw new Error("LM Studio model discovery returned HTTP " + catalog.status);
const inventory: unknown = await catalog.json();
if (!record(inventory) || !Array.isArray(inventory.models) || !inventory.models.some((entry: unknown) =>
  record(entry) && entry.key === model && Array.isArray(entry.loaded_instances) && entry.loaded_instances.length > 0)) {
  throw new Error("Load the requested model in LM Studio before starting the fixture.");
}

const source = await realpath(checkout);
// Hermes can read the checkout's .env as well as the profile's.
try {
  await lstat(join(source, ".env"));
  throw new Error("Use a clean Hermes checkout without a project .env file.");
} catch (error) {
  if (!(record(error) && error.code === "ENOENT")) throw error;
}
const python = resolve(interpreter); // Preserve virtual environment interpreter symlinks.
const fixture = dirname(fileURLToPath(import.meta.url));
const identity = versionHost ? "commissioning-owner" : "packet-review-" + revision;
const nativePort = versionHost ? "8643" : portText;
const origin = "http://127.0.0.1:" + nativePort;
const privateRoot = await mkdtemp(join(tmpdir(), "dash-packet-" + revision + "-"));
const profile = join(privateRoot, "profile");
const keyFile = join(container ? "/var/lib/packet-agent" : privateRoot, "profile-key");

async function profileKey(): Promise<string> {
  // Publish the complete key atomically so a stop during first startup is recoverable.
  const temporary = join(dirname(keyFile), ".key-" + randomBytes(12).toString("hex"));
  try {
    await writeFile(temporary, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx" });
    try {
      await link(temporary, keyFile);
    } catch (error) {
      if (!(record(error) && error.code === "EEXIST")) throw error;
    }
    const stat = await lstat(keyFile);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
      throw new Error("The profile key must be a private file owned by the agent.");
    const saved = await readFile(keyFile, "utf8");
    if (!/^[A-Za-z0-9_-]{43}$/.test(saved)) throw new Error("The stored profile key is invalid.");
    return saved;
  } finally {
    await rm(temporary, { force: true });
  }
}

async function confirmToolScope(running: () => boolean, pid: number | undefined, key: string) {
  const deadline = Date.now() + (container ? 120_000 : 60_000);
  while (running() && Date.now() < deadline) {
    let state: unknown;
    try {
      state = JSON.parse(await readFile(join(profile, "gateway_state.json"), "utf8"));
    } catch (error) {
      if (!(error instanceof SyntaxError || (record(error) && error.code === "ENOENT"))) throw error;
    }
    // An occupied port must never receive our new profile key.
    const listener = record(state) && state.pid === pid && record(state.platforms) ? state.platforms.api_server : null;
    if (record(listener) && listener.state === "connected" && listener.listener_base === origin) {
      const remaining = Math.max(1, deadline - Date.now());
      if (await packetToolsReady(origin, key, Math.min(30_000, remaining))) return;
    }
    await delay(250);
  }
  throw new Error("Could not verify the Hermes listener and packet tool before startup ended. Check the port and gateway logs, then restart the sample.");
}

try {
  await chmod(privateRoot, 0o700);
  const working = join(privateRoot, "work");
  const scratch = join(privateRoot, "tmp");
  const osHome = join(privateRoot, "home");
  for (const dir of [profile, working, scratch, osHome, join(profile, "plugins")]) await mkdir(dir, { mode: 0o700 });
  const key = await profileKey();
  const config = {
    _config_version: 54,
    model: { provider: "lmstudio", default: model, base_url: lmBase + "/v1" },
    auth: { adopt_external_logins: false },
    curator: { enabled: false },
    tools: { tool_search: { enabled: "off" } },
    plugins: { enabled: ["packet-register"] },
    platform_toolsets: { api_server: ["packet_register"], cli: [] },
    memory: { memory_enabled: false, user_profile_enabled: false, nudge_interval: 0 },
    agent: { max_turns: 5 },
    gateway: { ...(versionHost && { multiplex_profiles: true }), api_server: { max_concurrent_runs: 2 } },
  };
  async function installProfile(target: string, label: string) {
    await mkdir(join(target, "plugins"), { recursive: true, mode: 0o700 });
    await cp(join(fixture, "packet-register"), join(target, "plugins", "packet-register"), {
      recursive: true, filter: path => !path.includes("__pycache__"),
    });
    await copyFile(join(fixture, "packet-review-" + label + ".md"), join(target, "SOUL.md"));
    await writeFile(join(target, "config.yaml"), JSON.stringify(config, null, 2), { mode: 0o600 });
  }
  const releases: ServedRelease[] = [];
  const nativeKey = versionHost ? randomBytes(32).toString("base64url") : key;
  async function writeNativeEnvironment(target: string, name: string, credential: string) {
    await writeFile(join(target, ".env"), [
      "API_SERVER_ENABLED=true", "API_SERVER_HOST=127.0.0.1", "API_SERVER_PORT=" + nativePort,
      "API_SERVER_MODEL_NAME=" + name, "API_SERVER_KEY=" + credential,
    ].join("\n") + "\n", { mode:0o600 });
  }
  if (versionHost) {
    const stamp: unknown = JSON.parse(await readFile(join(source, "install-stamp.json"), "utf8"));
    if (!record(stamp) || typeof stamp.commit !== "string" || !/^[a-f0-9]{40}$/.test(stamp.commit))
      throw Error("An owner catalogue requires a revision-stamped Hermes image.");
    const labels = await packetRevisions(fixture);
    await installProfile(profile, labels[0]);
    await writeNativeEnvironment(profile, identity, nativeKey);
    for (const label of labels) {
      const name = "packet-review-" + label;
      const target = join(profile, "profiles", name);
      await installProfile(target, label);
      const nativeKey = randomBytes(32).toString("base64url");
      await writeNativeEnvironment(target, name, nativeKey);
      const digest = await releaseDigest(fixture, label, config, stamp.commit);
      releases.push({ label, model:name, digest, nativeKey, description:await releaseNote(fixture,label) });
    }
  } else { await installProfile(profile, revision); }
  const evidencePath = join(privateRoot, "public-evidence.sqlite");
  const evidence = versionHost ? new PacketEvidenceStore(evidencePath) : undefined;
  const environment = {
    ...(evidence && {DASH_PACKET_EVIDENCE_DB:evidencePath}),
    PATH: [dirname(python), "/usr/bin", "/bin"].join(delimiter),
    TMPDIR: scratch, HOME: osHome, HERMES_HOME: profile, PYTHONPATH: source,
    PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1", LANG: "en_US.UTF-8",
    API_SERVER_ENABLED: "true", API_SERVER_HOST: container && !versionHost ? "0.0.0.0" : "127.0.0.1", API_SERVER_PORT: nativePort,
    API_SERVER_MODEL_NAME: identity, API_SERVER_KEY: nativeKey,
  };
  const gateway = spawn(python, ["-m", "hermes_cli.main", "gateway", "run"], {
    cwd: working, env: environment, stdio: ["ignore", "inherit", "inherit"],
  });
  let stopped = false;
  gateway.on("error", error => { console.error(error.message); });
  const closed = new Promise<number>(resolveExit => gateway.once("close", code => {
    stopped = true;
    resolveExit(code ?? 1);
  }));
  let forceStop: NodeJS.Timeout | undefined;
  const stop = () => {
    if (stopped || forceStop) return;
    gateway.kill("SIGTERM");
    forceStop = setTimeout(() => gateway.kill("SIGKILL"), 5000).unref();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const server = versionHost ? ownerServer(origin, key, releases, evidence) : undefined;
  server?.once("close", () => evidence?.close());
  try {
    await confirmToolScope(() => !stopped, gateway.pid, nativeKey);
    if (server) {
      for (const r of releases) {
        const route = origin + "/p/" + r.model;
        const inventory = await fetch(route + "/v1/models", { headers:{Authorization:"Bearer " + r.nativeKey},
          redirect:"error", signal:AbortSignal.timeout(30_000) });
        const result: unknown = await inventory.json();
        if (!inventory.ok || !record(result) || !Array.isArray(result.data) ||
            !result.data.some(row => record(row) && row.id === r.model && row.parent === null) ||
            !(await packetToolsReady(route, r.nativeKey, 60_000))) {
          throw Error("The owner could not verify the native identity and tool scope of " + r.model + ".");
        }
      }
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(Number(portText), "0.0.0.0", resolve);
      });
    }
    if (container) await writeFile("/tmp/packet-agent-ready", identity, { mode: 0o600 });
    const endpoint = container ? "the published Docker port" : origin + "/v1";
    console.log(`Ready: ${identity} at ${endpoint}. Private profile key file: ${keyFile}`);
    process.exitCode = await closed;
  } catch (error) {
    stop();
    await closed;
    throw error;
  } finally {
    server?.close();
    server?.closeAllConnections();
    clearTimeout(forceStop);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
} finally {
  // Remove only this invocation's private temporary directory once the gateway has exited.
  await rm(privateRoot, { recursive: true, force: true });
}
