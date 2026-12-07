import assert from "node:assert/strict";
import { test } from "node:test";
import { connectLocalPiSample } from "../lib/local-agent-sample.cjs";
import { localAgentSamples, readSampleProfileKey } from "../lib/sample-owner-key.mjs";

const sample = localAgentSamples.pi;
const id = "a".repeat(64);
const key = "s".repeat(43);
const socket = process.platform === "win32" ? "npipe:////./pipe/docker_engine" : "unix:///tmp/test-dash-docker.sock";
const healthy = [id, "running", "healthy", sample.project, sample.service, "127.0.0.1:18654"].join(" ");

function simulatedDocker(responses: (string | Error)[]) {
  const calls: (readonly string[])[] = [];
  const signals: AbortSignal[] = [];
  async function run(args: readonly string[], signal: AbortSignal) {
    calls.push(args);
    signals.push(signal);
    const next = responses.shift();
    if (next === undefined) throw Error("Unexpected extra docker call");
    if (next instanceof Error) throw next;
    return next;
  }
  return { run, calls, signals };
}

test("sample discovery pins the same local daemon, container and absolute key file before returning the owner's key", async () => {
  const docker = simulatedDocker([socket, id, healthy, key]);
  assert.equal(await readSampleProfileKey(sample, docker.run, { DOCKER_CONTEXT: "my-local", DOCKER_HOST: "ssh://ignored" }), key);
  assert.deepEqual(docker.calls[0], ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]);
  for (const args of docker.calls.slice(1)) assert.deepEqual(args.slice(0, 2), ["--host", socket]);
  assert.ok(docker.calls[1]?.includes("label=com.docker.compose.project=dash-pi-agent"));
  assert.ok(docker.calls[1]?.includes("label=com.docker.compose.service=owner"));
  assert.equal(docker.calls[2]?.at(-1), id);
  assert.deepEqual(docker.calls[3], ["--host", socket, "exec", id, "cat", "/var/lib/packet-agent/profile-key"]);
  assert.equal(new Set(docker.signals).size, 1);
  assert.equal(docker.calls.length, 4);
});

test("a remote daemon, ambiguous containers, unhealthy or rebound owner never trigger a key read", async () => {
  for (const remote of ["ssh://owner@host", "tcp://192.0.2.1:2376", "unix://host/path", "npipe:////server/pipe/docker_engine"]) {
    const docker = simulatedDocker([]);
    await assert.rejects(readSampleProfileKey(sample, docker.run, { DOCKER_HOST: remote }), /local Docker context/);
    assert.deepEqual(docker.calls, []);
  }
  const remoteContext = simulatedDocker(["ssh://remote"]);
  await assert.rejects(readSampleProfileKey(sample, remoteContext.run, {}), /local Docker context/);
  assert.equal(remoteContext.calls.length, 1);
  for (const [result, condition] of [
    [[""], /Start the bundled agent/],
    [[id + "\n" + id], /Start the bundled agent/],
    [[id, healthy.replace(id, "b".repeat(64))], /healthy and published/],
    [[id, healthy.replace("dash-pi-agent", "another-project")], /healthy and published/],
    [[id, healthy.replace(" owner ", " agent ")], /healthy and published/],
    [[id, healthy.replace("healthy", "unhealthy")], /healthy and published/],
    [[id, healthy.replace("18654", "18652")], /healthy and published/],
    [[id, healthy.replace("127.0.0.1", "0.0.0.0")], /healthy and published/],
    [[id, healthy + " [::]:18654"], /healthy and published/],
  ] as const) {
    const docker = simulatedDocker([...result]);
    await assert.rejects(readSampleProfileKey(sample, docker.run, { DOCKER_HOST: socket }), condition);
    assert.equal(docker.calls.some(args => args.includes("exec")), false);
  }
});

test("missing or malformed key returns actionable recovery without exposing subprocess output", async () => {
  for (const result of [new Error("private test subprocess stderr: " + key), "unexpected secret " + key]) {
    const docker = simulatedDocker([id, healthy, result]);
    await assert.rejects(readSampleProfileKey(sample, docker.run, { DOCKER_HOST: socket }), {
      message: "The sample's key is unavailable. Check the owner's credential volume and restart the bundled agent.",
    });
  }
});

test("the local action uses the verified Pi root, shares ordinary discovery, blocks overlapping clicks and can reconnect", async () => {
  let seen: unknown;
  let attempt = 0;
  const endpoints = { connect: async (request: unknown) => { seen = request; attempt++; return "pi/" + id; } };
  let finish: (value: string) => void = () => {};
  const pending = new Promise<string>(resolve => { finish = resolve; });
  const first = connectLocalPiSample(endpoints, async owner => { assert.deepEqual(owner, sample); return pending; });
  await assert.rejects(connectLocalPiSample(endpoints), /already connecting/);
  finish(key);
  assert.equal(await first, "pi/" + id);
  assert.equal(attempt, 1);
  assert.deepEqual(seen, { provider: "pi", baseUrl: "http://127.0.0.1:18654/v1", key });
  await assert.rejects(connectLocalPiSample(endpoints, async () => { throw Error("Owner stopped"); }), /Owner stopped/);
  assert.equal(attempt, 1);
  assert.equal(await connectLocalPiSample(endpoints, async () => key), "pi/" + id);
  assert.equal(attempt, 2);
});

test("finance discovery reads only the financial owner key and sends it to the fixed loopback endpoint",async()=>{
  const finance=localAgentSamples.finance;
  const commands=simulatedDocker([id,[id,"running","healthy",finance.project,finance.service,"127.0.0.1:18655"].join(" "),key]);
  let request:unknown;
  await connectLocalPiSample({connect:async(input:unknown)=>{request=input;return "pi/"+id;}},
    sample=>readSampleProfileKey(sample,commands.run,{DOCKER_HOST:socket}),finance);
  assert.ok(commands.calls[0].includes("label=com.docker.compose.service=finance"));
  assert.deepEqual(request,{provider:"pi",baseUrl:"http://127.0.0.1:18655/v1",key});
  const wrong=simulatedDocker([id,healthy]);
  await assert.rejects(readSampleProfileKey(finance,wrong.run,{DOCKER_HOST:socket}),/18655/);
  assert.equal(wrong.calls.length,2);
});
