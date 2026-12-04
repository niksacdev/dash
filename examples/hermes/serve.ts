// Starts an optional external Hermes fixture. No application dependencies.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, copyFile, cp, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

if (process.platform !== "darwin" && process.platform !== "linux") {
  throw new Error("This fixture launcher requires a macOS or Linux host for its private POSIX profile permissions.");
}
const [revision, portText, model, interpreter, checkout] = process.argv.slice(2);
if ((revision !== "v1" && revision !== "v2") || !portText || !/^\d{1,5}$/.test(portText) ||
    Number(portText) < 1024 || Number(portText) > 65535 || !model || !interpreter || !checkout) {
  throw new Error("Usage: node serve.ts <v1|v2> <loopback-port> <resident-LM-Studio-model> <Hermes-python> <Hermes-checkout>");
}

const lmBase = "http://127.0.0.1:1234";
const catalog = await fetch(lmBase + "/api/v1/models", { redirect: "error", signal: AbortSignal.timeout(5000) });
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
const identity = "packet-review-" + revision;
const origin = "http://127.0.0.1:" + portText;
const privateRoot = await mkdtemp(join(tmpdir(), "dash-packet-" + revision + "-"));
const profile = join(privateRoot, "profile");
const key = randomBytes(32).toString("base64url");

async function confirmToolScope(running: () => boolean, pid: number | undefined) {
  const deadline = Date.now() + 60_000;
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
      const response = await fetch(origin + "/v1/toolsets", { headers: { Authorization: "Bearer " + key },
        redirect: "error", signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error("Hermes tool discovery returned HTTP " + response.status);
      const toolsets: unknown = await response.json();
      const enabled = record(toolsets) && Array.isArray(toolsets.data)
        ? toolsets.data.filter((row: unknown) => record(row) && row.enabled === true) : [];
      const [group] = enabled;
      if (enabled.length !== 1 || !record(group) || group.name !== "packet_register" ||
          !Array.isArray(group.tools) || group.tools.length !== 1 || group.tools[0] !== "lookup_packet") {
        throw new Error("The external gateway must expose only the synthetic packet lookup.");
      }
      return;
    }
    await delay(250);
  }
  throw new Error("Hermes did not start. Check the port and the gateway output.");
}

try {
  await chmod(privateRoot, 0o700);
  const working = join(privateRoot, "work");
  const scratch = join(privateRoot, "tmp");
  const osHome = join(privateRoot, "home");
  for (const dir of [profile, working, scratch, osHome, join(profile, "plugins")]) await mkdir(dir, { mode: 0o700 });
  const keyFile = join(privateRoot, "profile-key");
  await writeFile(keyFile, key, { mode: 0o600, flag: "wx" });
  await cp(join(fixture, "packet-register"), join(profile, "plugins", "packet-register"), {
    recursive: true, filter: path => !path.includes("__pycache__"),
  });
  await copyFile(join(fixture, identity + ".md"), join(profile, "SOUL.md"));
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
    gateway: { api_server: { max_concurrent_runs: 2 } },
  };
  await writeFile(join(profile, "config.yaml"), JSON.stringify(config, null, 2), { mode: 0o600 });
  const environment = {
    PATH: [dirname(python), "/usr/bin", "/bin"].join(delimiter),
    TMPDIR: scratch, HOME: osHome, HERMES_HOME: profile, PYTHONPATH: source,
    PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1", LANG: "en_US.UTF-8",
    API_SERVER_ENABLED: "true", API_SERVER_HOST: "127.0.0.1", API_SERVER_PORT: portText,
    API_SERVER_MODEL_NAME: identity, API_SERVER_KEY: key,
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
  try {
    await confirmToolScope(() => !stopped, gateway.pid);
    console.log(`Ready: ${identity} at ${origin}/v1. Private profile key file: ${keyFile}`);
    process.exitCode = await closed;
  } catch (error) {
    stop();
    await closed;
    throw error;
  } finally {
    clearTimeout(forceStop);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
} finally {
  // Remove only this invocation's private temporary directory once the gateway has exited.
  await rm(privateRoot, { recursive: true, force: true });
}
