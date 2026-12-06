// Build DASH, then run: node dist/scripts/benchmark-case-scale.mjs <cases: 500|100000|300000> <records per transaction: 1|64>
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {existsSync, mkdtempSync, rmSync, statfsSync, statSync} from "node:fs";
import {cpus, tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {Bench} from "../lib/bench.cjs";
import {hash} from "../lib/content-hash.cjs";
import {caseMessages} from "../lib/evaluation-cases.cjs";
import {startPower} from "../lib/power.cjs";
import {decodeManifest, decodeResult} from "../lib/run-decode.cjs";
import type {DatasetCase, RunResult} from "../lib/run-types.cjs";
import type {LocalCandidate, RuntimeAdapters} from "../lib/runtime-types.cjs";

const cases = Number(process.argv[2]);
const batch = Number(process.argv[3]);
if (![500, 100000, 300000].includes(cases) || ![1, 64].includes(batch))
  throw Error("Specify 500, 100000 or 300000 cases and a transaction size of 1 or 64.");

const candidates = ["correct", "wrong"].map((model): LocalCandidate => ({
  model, id: "ollama/" + model, provider: "ollama", kind: "model", loaded: true,
}));
const caseId = (index: number) => "lot-" + String(index).padStart(6, "0");
const expected = (id: string) => Number(id.slice(-1)) % 2 === 0 ? "HOLD" : "RELEASE";
const opposite = (answer: string) => answer === "HOLD" ? "RELEASE" : "HOLD";
const promptFor = (id: string) => "Inspection record " + id + ": signed disposition is " + expected(id) + ". Return its disposition.";
const makeCase = (case_id: string): DatasetCase => ({
  case_id, split: "development", dataset_version: "1", prompt: promptFor(case_id), reference: expected(case_id),
});
const round = (n: number) => Math.round(n * 1000) / 1000;
const size = (path: string) => existsSync(path) ? statSync(path).size : 0;
function p95(samples: Float64Array): number {
  return round(samples.sort()[Math.ceil(.95 * samples.length) - 1]);
}

// Capture actual DASH checkpoint records, including its guardrail, trace, grading and input receipts.
async function capture() {
  let submissions = 0;
  const adapters: RuntimeAdapters = {
    discover: async () => [{provider: "ollama", models: candidates, online: true, instances: null,
      title: "Synthetic", address: "local test", checkedAt: new Date().toISOString()}],
    invoke: async (candidate, messages, options) => {
      submissions++;
      const answer = messages.at(-1)?.content.includes("disposition is HOLD.") ? "HOLD" : "RELEASE";
      const output = candidate.id === candidates[0].id ? answer : opposite(answer);
      options.onText?.(output.slice(0, 1));
      return {output, finishReason: "stop", telemetry: {latency_ms: 0, first_token_ms: null, input_tokens: null, output_tokens: null}};
    },
  };
  const bench = new Bench(":memory:", adapters, (_reader, interval, mode) => startPower(async () => ({watts: null}), interval, mode));
  try {
    const {db} = bench;
    db.exec("CREATE TEMP TABLE receipts(candidate TEXT, record TEXT)");
    for (const operation of ["INSERT", "UPDATE"])
      db.exec(`CREATE TEMP TRIGGER capture_${operation} AFTER ${operation} ON results BEGIN INSERT INTO receipts VALUES(NEW.candidate, NEW.record); END`);
    await bench.refresh();
    const controls = [makeCase(caseId(0)), makeCase(caseId(1))];
    const dataset = bench.import("reference", "Case-scale synthetic dataset", controls.map(row => JSON.stringify(row)).join("\n"));
    const id = bench.start({mode: "dataset", datasetId: dataset, datasetScorer: "exact-reference", candidateIds: candidates.map(c => c.id)});
    assert.ok(bench.active);
    await bench.active.done;
    assert.equal(submissions, 4);
    const run = db.prepare("SELECT status,manifest FROM runs WHERE id=?").get(id);
    assert.equal(run?.status, "completed");
    const manifest = decodeManifest(run.manifest);
    const stages = controls.map(control => candidates.map(({id}, lane) => {
      const records = db.prepare("SELECT record FROM receipts WHERE candidate=? AND json_extract(record,'$.caseId')=? ORDER BY rowid")
        .all(id, control.case_id).map(row => decodeResult(row.record));
      assert.equal(records.length, 4);
      assert.equal(records[0].dispatchState, "pending");
      assert.equal(records[1].output?.length, 1);
      assert.equal(records[2].score, null);
      assert.equal(records[3].score?.pass, lane === 0);
      return records;
    }));
    const ddl = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name IN ('datasets','runs','results')").all();
    assert.equal(ddl.length, 3);
    return {stages, manifest, ddl: ddl.map(row => String(row.sql))};
  } finally {
    bench.db.close();
  }
}

async function measure(directory: string) {
  const {stages, manifest, ddl} = await capture();
  const file = join(directory, "case-scale.sqlite");
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA journal_mode=WAL");
    for (const sql of ddl) db.exec(sql);
    const settings = Object.assign({}, ...["journal_mode", "synchronous", "wal_autocheckpoint", "page_size"].map(name => db.prepare("PRAGMA " + name).get()));
    const started = performance.now();
    const rows = Array.from({length: cases}, (_, i) => makeCase(caseId(i)));
    manifest.id = randomUUID();
    manifest.caseIds = rows.map(row => row.case_id);
    manifest.caseSetHash = hash(rows);
    manifest.datasetId = "reference-" + manifest.caseSetHash;
    manifest.promptHash = hash([manifest.effectiveSystem, rows.map(row => caseMessages(manifest, row))]);
    db.prepare("INSERT INTO datasets VALUES(?,?,?,?)").run(manifest.datasetId, "reference", manifest.title, JSON.stringify(rows));
    rows.length = 0;
    const datasetStored = performance.now();
    db.prepare("INSERT INTO runs VALUES(?,?,?,?)").run(manifest.id, manifest.created, "queued", JSON.stringify(manifest));
    db.prepare("UPDATE runs SET status='running' WHERE id=?").run(manifest.id);
    const writingStarted = performance.now();
    const save = db.prepare("INSERT INTO results VALUES(?,?,?,?) ON CONFLICT(run,candidate,case_id) DO UPDATE SET record=excluded.record");
    const observations = cases * candidates.length;
    const groups = Math.ceil(observations / batch);
    const labels = ["preDispatch", "fragment", "confirmedAnswer", "scored"];
    const times = labels.map(() => new Float64Array(groups));
    let transactions = 0;
    for (let group = 0; group < groups; group++) {
      const first = group * batch;
      const end = Math.min(first + batch, observations);
      const traces = Array.from({length: end - first}, () => randomUUID());
      for (let phase = 0; phase < labels.length; phase++) {
        const start = performance.now();
        if (batch > 1) db.exec("BEGIN IMMEDIATE");
        for (let index = first; index < end; index++) {
          const lane = index % candidates.length;
          const caseIndex = Math.floor(index / candidates.length);
          const record: RunResult = stages[caseIndex % 2][lane][phase];
          record.caseId = manifest.caseIds[caseIndex];
          record.dispatchedMessages = [{role: "user", content: promptFor(record.caseId)}];
          record.trace.id = traces[index - first];
          record.trace.runId = manifest.id;
          record.trace.caseId = record.caseId;
          if (record.finalizedIndex !== undefined) record.finalizedIndex = index;
          save.run(manifest.id, record.candidateId, record.caseId, JSON.stringify(record));
        }
        if (batch > 1) db.exec("COMMIT");
        times[phase][group] = performance.now() - start;
        transactions++;
      }
      if (end % 100000 === 0) console.error(JSON.stringify({observationsWritten: end, of: observations, writeSeconds: round((performance.now() - writingStarted) / 1000)}));
    }
    db.prepare("UPDATE runs SET status='completed',manifest=? WHERE id=?").run(JSON.stringify(manifest), manifest.id);
    const writingDone = performance.now();
    const bytesBeforeRead = {database: size(file), wal: size(file + "-wal"), shm: size(file + "-shm")};

    const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    assert.equal(checkpoint?.busy, 0);
    db.close();
    // Reopen after the writer closes. Read all pages with the production decoder. The composite primary key supports this keyset query.
    const reader = new DatabaseSync(file, {readOnly: true});
    try {
      const status = reader.prepare("SELECT status FROM runs WHERE id=?");
      const page = reader.prepare("SELECT case_id,record FROM results WHERE run=? AND candidate=? AND case_id>? ORDER BY case_id LIMIT 50");
      const latencies = new Float64Array(candidates.length * Math.ceil(cases / 50));
      const statusTimes = new Float64Array(latencies.length);
      let pageCount = 0;
      for (const [lane, c] of candidates.entries()) {
        let cursor = "";
        let count = 0;
        while (count < cases) {
          const checking = performance.now();
          assert.equal(status.get(manifest.id)?.status, "completed");
          const reading = performance.now();
          statusTimes[pageCount] = reading - checking;
          const saved = page.all(manifest.id, c.id, cursor);
          assert.ok(saved.length > 0);
          for (const row of saved) {
            const result = decodeResult(row.record);
            assert.equal(result.caseId, caseId(count++));
            assert.equal(result.candidateId, c.id);
            assert.equal(result.dispatchedMessages?.[0].content, promptFor(result.caseId));
            assert.equal(result.output, lane === 0 ? expected(result.caseId) : opposite(expected(result.caseId)));
            assert.equal(result.trace.runId, manifest.id);
            assert.equal(result.score?.pass, lane === 0);
            assert.equal(result.error, null);
            cursor = result.caseId;
          }
          latencies[pageCount++] = performance.now() - reading;
        }
      }
      const summing = performance.now();
      const counts = reader.prepare(`SELECT candidate, count(*) AS scoredRows, sum(json_extract(record,'$.score.pass')) AS passed,
        sum(json_type(record,'$.score.pass') IS NULL) AS unscored, sum(length(record)) AS savedJsonBytes
        FROM results WHERE run=? GROUP BY candidate`).all(manifest.id);
      const summed = performance.now();
      assert.equal(counts.length, 2);
      for (const [lane, row] of counts.entries()) {
        assert.equal(row.candidate, candidates[lane].id);
        assert.equal(row.scoredRows, cases);
        assert.equal(row.passed, lane === 0 ? cases : 0);
        assert.equal(row.unscored, 0);
      }
      console.log(JSON.stringify({node: process.version, sqlite: process.versions.sqlite, cpu: cpus()[0]?.model, settings,
        cases, candidates: candidates.length, observations, batch, transactions, writes: observations * labels.length, counts,
        datasetSetupMs: round(datasetStored - started), runRowSetupMs: round(writingStarted - datasetStored),
        writeMs: round(writingDone - writingStarted), statusP95Ms: p95(statusTimes), pageSize: 50, pageCount, pageReadAndDecodeP95Ms: p95(latencies),
        checkpointReopenAndAllPagesMs: round(summing - writingDone), aggregateMs: round(summed - summing), totalMeasuredMs: round(summed - started),
        transactionP95Ms: Object.fromEntries(labels.map((label, i) => [label, p95(times[i])])),
        bytesBeforeRead, databaseBytesAfterCheckpoint: size(file), peakProcessRssMiB: round(process.resourceUsage().maxRSS / 1024)}));
    } finally {
      reader.close();
    }
  } finally {
    if (db.isOpen) db.close();
  }
}

const directory = mkdtempSync(join(tmpdir(), "dash-case-scale-"));
try {
  const disk = statfsSync(directory);
  if (disk.bavail * disk.bsize < 4 * 1024 ** 3) throw Error("The case-scale benchmark needs 4 GiB free on the temporary volume.");
  await measure(directory);
} finally {
  rmSync(directory, {recursive: true, force: true});
}
