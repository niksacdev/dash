import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import pg from "pg";
import { readFile, writeFile } from "node:fs/promises";
import { PgBoss } from "pg-boss";

interface CaseJob {
  run: string;
  caseNo: number;
  candidate: number;
  mode: string;
}
interface WindowStats {
  calls: number;
  peak: number;
  first: number | null;
  last: number | null;
  pids: Set<number>;
  children: Map<string, number>;
}

assert.equal(process.env.PGHOST, "127.0.0.1");
assert.equal(process.env.PGUSER, "proof");
assert.equal(process.env.PGDATABASE, "postgres");
async function bossInstance() {
  const instance = new PgBoss({
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    host: "127.0.0.1",
    port: Number(process.env.PGPORT),
    database: "postgres",
    max: 5,
    superviseIntervalSeconds: 1,
    maintenanceIntervalSeconds: 1,
    monitorIntervalSeconds: 1,
    flowIntervalSeconds: 1,
    schedule: false,
    application_name: "dash-queue-proof",
  });
  instance.on("error", (e) => console.error("queue:", e.message));
  await instance.start();
  return instance;
}

async function work() {
  const boss = await bossInstance();
  const pool = new pg.Pool({ max: 2 });
  const port = Number(process.env.DASH_PROBE_PROVIDER_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
  const endpoint = "http://127.0.0.1:" + port;
  const jobOptions = { batchSize: 1, localConcurrency: 1, pollingIntervalSeconds: 0.5, includeMetadata: true };
  await boss.work<CaseJob>("cases", jobOptions, async ([job]) => {
    const { run, caseNo, candidate, mode } = job.data;
    const args = [run, caseNo, candidate];
    const hit = (
      await pool.query(
        "update children set deliveries=deliveries+1 where run=$1 and caseno=$2 and candidate=$3 returning state, deliveries",
        args,
      )
    ).rows[0];
    if (hit.state === "finished" || hit.state === "uncertain") return;
    if (hit.deliveries === 1 && mode === "crash-before") process.kill(process.pid, "SIGKILL");
    const claimed = await pool.query(
      "update children set state='intended' where run=$1 and caseno=$2 and candidate=$3 and state='ready' returning caseno",
      args,
    );
    if (!claimed.rowCount) {
      await pool.query(
        "update children set state='uncertain' where run=$1 and caseno=$2 and candidate=$3 and state='intended'",
        args,
      );
      return;
    }
    const result = await fetch(endpoint, {
      method: "POST",
      body: JSON.stringify({ run, caseNo, candidate, worker: process.pid }),
    });
    if (!result.ok) throw Error("Synthetic provider failed");
    const answer = (await result.json()).answer;
    if (hit.deliveries === 1 && mode === "crash-after") process.kill(process.pid, "SIGKILL");
    await pool.query(
      "update children set state='finished',answer=$4 where run=$1 and caseno=$2 and candidate=$3",
      [...args, answer],
    );
  });
  await boss.work<{ run: string }>("reports", jobOptions, async ([job]) => {
    const states = (
      await pool.query("select state,count(*)::int as n from children where run=$1 group by state", [job.data.run])
    ).rows;
    if (states.some((row) => !["finished", "uncertain"].includes(row.state))) throw Error("Premature fan-in");
    await pool.query("update runs set summary=$2 where id=$1", [job.data.run, JSON.stringify(states)]);
  });
  process.send?.("ready");
  process.on("message", async (m) => {
    if (m === "stop") {
      await boss.stop();
      await pool.end();
      process.exit(0);
    }
  });
  process.on("disconnect", () => process.exit(1));
}

async function verifyWorkers() {
  const pool = new pg.Pool({ max: 3 });
  const workers = new Set<ChildProcess>();
  const boss = await bossInstance();
  let live = 0;
  const effects = new Map<string, WindowStats>();
  const service = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const request = JSON.parse(raw);
    const stats = effects.get(request.run);
    if (!stats) {
      res.writeHead(404).end();
      return;
    }
    stats.first ??= performance.now();
    stats.peak = Math.max(stats.peak, ++live);
    stats.calls++;
    stats.pids.add(request.worker);
    stats.children.set(
      request.caseNo + ":" + request.candidate,
      (stats.children.get(request.caseNo + ":" + request.candidate) ?? 0) + 1,
    );
    await delay(250);
    live--;
    stats.last = performance.now();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ answer: "PASS" }));
  });
  async function spawn() {
    const address = service.address();
    assert.ok(address && typeof address === "object");
    const w = fork(new URL(import.meta.url), ["worker"], {
      env: { ...process.env, DASH_PROBE_PROVIDER_PORT: String(address.port) },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    workers.add(w);
    w.once("exit", () => workers.delete(w));
    await Promise.race([
      once(w, "message", { signal: AbortSignal.timeout(15000) }),
      once(w, "exit").then(() => {
        throw Error("Worker exited before ready");
      }),
    ]);
    return w;
  }
  async function run(id: string, mode = "normal", count = 10) {
    const started = performance.now();
    const stats: WindowStats = {
      calls: 0,
      peak: 0,
      first: null,
      last: null,
      pids: new Set(),
      children: new Map(),
    };
    effects.set(id, stats);
    const client = await pool.connect();
    let graph;
    try {
      await client.query("BEGIN");
      await client.query("insert into runs(id) values($1)", [id]);
      const tasks = [];
      for (let i = 0; i < count; i++) {
        const data = { run: id, caseNo: Math.floor(i / 2), candidate: i % 2, mode };
        await client.query("insert into children(run,caseno,candidate) values($1,$2,$3)", [
          id,
          data.caseNo,
          data.candidate,
        ]);
        tasks.push({ ref: "case" + i, name: "cases", data });
      }
      graph = await boss.flow(
        [...tasks, { ref: "report", name: "reports", data: { run: id }, dependsOn: tasks.map((t) => t.ref) }],
        { db: { executeSql: (...args) => client.query(...args) } },
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    let summary;
    const until = Date.now() + 35000;
    while (Date.now() < until) {
      summary = (await pool.query("select summary from runs where id=$1", [id])).rows[0].summary;
      if (summary) break;
      await delay(25);
    }
    assert.ok(summary, "Timeout waiting for aggregate " + id);
    const state = mode === "crash-after" ? "uncertain" : "finished";
    assert.deepEqual(summary, [{ n: count, state }]);
    assert.equal(stats.calls, count);
    assert.ok([...stats.children.values()].every((v) => v === 1));
    const deliveries = (await pool.query("select sum(deliveries)::int as n from children where run=$1", [id]))
      .rows[0].n;
    assert.equal(deliveries, mode === "normal" ? count : count + 1);
    assert.ok(stats.first !== null && stats.last !== null);
    const out = {
      id,
      jobs: Object.keys(graph).length,
      caseJobs: count,
      workerProcesses: stats.pids.size,
      peakCalls: stats.peak,
      candidateSubmissions: stats.calls,
      queueDeliveries: deliveries,
      providerWindowMs: Math.round(stats.last - stats.first),
      aggregateMs: Math.round(performance.now() - started),
      summary,
    };
    console.log(JSON.stringify(out));
    return out;
  }
  try {
    await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
    await pool.query(
      "create table runs(id text primary key,summary jsonb);create table children(run text references runs(id),caseno int,candidate int,state text default 'ready',deliveries int default 0,answer text,primary key(run,caseno,candidate));",
    );
    await boss.createQueue("cases", { retryLimit: 2, retryDelay: 0, expireInSeconds: 2 });
    await boss.createQueue("reports", { retryLimit: 1, expireInSeconds: 5 });
    await spawn();
    const one = await run("one-worker");
    assert.equal(one.peakCalls, 1);
    await spawn();
    const two = await run("two-workers");
    assert.equal(two.peakCalls, 2);
    await run("dead-before", "crash-before", 1);
    await spawn();
    await run("dead-after", "crash-after", 1);
  } finally {
    await Promise.all(
      [...workers].map(async (w) => {
        const done = once(w, "exit");
        if (w.connected) w.send("stop");
        const timer = setTimeout(() => w.kill("SIGKILL"), 2500);
        await done;
        clearTimeout(timer);
      }),
    );
    await boss?.stop();
    await pool.end();
    service.closeAllConnections();
    await new Promise((resolve) => service.close(resolve));
  }
}

async function verifyReplication() {
  const pool = new pg.Pool();
  let boss;
  try {
    if (process.argv[2] === "ha-seed") {
      let standby;
      const end = Date.now() + 15000;
      while (Date.now() < end) {
        standby = (
          await pool.query(
            "select state,sync_state from pg_stat_replication where application_name='proof_standby'",
          )
        ).rows[0];
        if (standby?.state === "streaming" && standby.sync_state === "sync") break;
        await delay(50);
      }
      assert.deepEqual(standby, { state: "streaming", sync_state: "sync" });
      const {
        rows: [settings],
      } = await pool.query(
        "select current_setting('synchronous_commit') as commit, current_setting('synchronous_standby_names') as standby",
      );
      assert.equal(settings.commit, "remote_apply");
      boss = await bossInstance();
      await boss.createQueue("ha-routed-cases");
      const ids = [];
      for (let i = 0; i < 5; i++) ids.push(await boss.send("ha-routed-cases", { caseNo: i }));
      assert.ok(ids.every(Boolean));
      assert.equal(new Set(ids).size, 5);
      await writeFile("ha-ids.json", JSON.stringify(ids));
      console.log(
        JSON.stringify({ server: "primary", replication: standby, config: settings, acknowledged: ids.length }),
      );
    } else {
      assert.equal((await pool.query("select pg_is_in_recovery() as recovery")).rows[0].recovery, false);
      boss = await bossInstance();
      const expected = JSON.parse(await readFile("ha-ids.json", "utf8"));
      const jobs = await boss.fetch<{ caseNo: number }>("ha-routed-cases", {
        batchSize: 8,
        includeMetadata: true,
      });
      assert.deepEqual(jobs.map((j) => j.id).sort(), expected.sort());
      assert.deepEqual(jobs.map((j) => j.data.caseNo).sort(), [0, 1, 2, 3, 4]);
      await boss.complete(
        "ha-routed-cases",
        jobs.map((j) => ({ id: j.id, retryCount: j.retryCount })),
      );
      for (const id of expected) assert.equal((await boss.getJobById("ha-routed-cases", id))?.state, "completed");
      console.log(
        JSON.stringify({
          server: "promoted standby",
          fetched: jobs.length,
          completed: expected.length,
          missed: 0,
        }),
      );
    }
  } finally {
    await boss?.stop();
    await pool.end();
  }
}

switch (process.argv[2]) {
  case "worker":
    await work();
    break;
  case "workers":
    await verifyWorkers();
    break;
  case "ha-seed":
  case "ha-consume":
    await verifyReplication();
    break;
  default:
    throw Error("Use run.sh to create the isolated PostgreSQL fixture.");
}
