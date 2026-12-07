import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

export const localAgentSamples = {
  pi: { provider: "pi", port: 18654, project: "dash-pi-agent", service: "owner", file: "pi/compose.yaml" },
  finance: { provider: "pi", port: 18655, project: "dash-pi-agent", service: "finance", file: "pi/compose.yaml" },
  hermes: { provider: "hermes", port: 18652, project: "dash-packet-versions", service: "owner", file: "hermes/versions.compose.yaml" },
  single: { provider: "hermes", port: 18651, project: "dash-packet-agent", service: "agent", file: "hermes/compose.yaml" },
} as const;

export type LocalAgentSample = (typeof localAgentSamples)[keyof typeof localAgentSamples];
export const sampleAddress = (sample: LocalAgentSample) => "http://127.0.0.1:" + sample.port + "/v1";
const run = promisify(execFile);
type DockerCommand = (args: readonly string[], signal: AbortSignal) => Promise<string>;

async function dockerBinary(): Promise<string> {
  // Finder's environment often omits the Docker Desktop CLI from PATH.
  const candidates = process.platform === "win32"
    ? [join(process.env.ProgramFiles ?? "C:\\Program Files", "Docker", "Docker", "resources", "bin", "docker.exe")]
    : ["/usr/bin/docker", "/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker"];
  for (const binary of candidates) {
    try { await access(binary, constants.X_OK); return binary; }
    catch { /* Try the next standard Docker installation. */ }
  }
  throw Error("Install the Docker CLI on this device, or enter the agent owner's endpoint and key.");
}

const inspectIdentity = [
  "{{.Id}}", "{{.State.Status}}", "{{.State.Health.Status}}",
  '{{index .Config.Labels "com.docker.compose.project"}}',
  '{{index .Config.Labels "com.docker.compose.service"}}',
  '{{range (index .NetworkSettings.Ports "8642/tcp")}}{{.HostIp}}:{{.HostPort}} {{end}}',
].join(" ");

/** Used by both the desktop and standalone demo. Callers must use the matching fixed sample address. */
export async function readSampleProfileKey(sample: LocalAgentSample, docker?: DockerCommand, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const signal = AbortSignal.timeout(15_000);
  if (!docker) {
    const binary = await dockerBinary();
    // Resolve the user's selected context once. All daemon calls supply the verified local socket explicitly.
    const pinnedEnv = { ...env };
    for (const name of ["DOCKER_CONTEXT", "DOCKER_HOST", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete pinnedEnv[name];
    docker = async (args, deadline) => {
      const result = await run(binary, args, {
        env: args[0] === "--host" ? pinnedEnv : env, signal: deadline, timeout: 10_000, killSignal: "SIGKILL",
        maxBuffer: 8192, encoding: "utf8", windowsHide: true,
      });
      return result.stdout.trim();
    };
  }
  // Discard subprocess text, including stderr, at this boundary. The final call reads a credential.
  const checked = async (args: string[], recovery: string) => {
    try { signal.throwIfAborted(); return await docker(args, signal); }
    catch { throw Error(recovery); }
  };
  const localDocker = "Open Docker on this device and select a local Docker context, then try again.";
  const socket = (!env.DOCKER_CONTEXT && env.DOCKER_HOST)
    || await checked(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], localDocker);
  const isLocal = process.platform === "win32"
    ? /^npipe:\/\/\/\/\.\/pipe\/[a-zA-Z0-9_.-]+$/.test(socket)
    : /^unix:\/\/\/[^/\u0000-\u001f\u007f][^\u0000-\u001f\u007f]*$/.test(socket);
  if (!isLocal) throw Error(localDocker);
  const onDaemon = ["--host", socket];
  const id = await checked([...onDaemon, "ps", "--no-trunc", "--format", "{{.ID}}",
    "--filter", "label=com.docker.compose.project=" + sample.project, "--filter", "label=com.docker.compose.service=" + sample.service], localDocker);
  const recovery = "Start the bundled agent from the DASH repository with docker compose -f examples/" + sample.file + " up -d --build --wait " + sample.service + ", then try again.";
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error(recovery);
  const identity = await checked([...onDaemon, "inspect", "--format", inspectIdentity, id], recovery);
  if (identity !== [id, "running", "healthy", sample.project, sample.service, "127.0.0.1:" + sample.port].join(" ")) {
    throw Error("Check that the bundled agent is healthy and published only on 127.0.0.1:" + sample.port + ", then try again.");
  }
  const keyFailure = "The sample's key is unavailable. Check the owner's credential volume and restart the bundled agent.";
  const key = await checked([...onDaemon, "exec", id, "cat", "/var/lib/packet-agent/profile-key"], keyFailure);
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw Error(keyFailure);
  return key;
}
