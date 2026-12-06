import { Effect, Layer, Logger, ManagedRuntime, Schema } from "effect";
import { PersistedQueue } from "effect/persistence";
import { SqlClient } from "effect/sql";
import { SqliteClient } from "@effect/sql-sqlite-node";

interface CaseQueueOptions {
  databaseFile: string;
  runId: string;
  caseIds: readonly string[];
  targets: readonly {candidateId: string; limit: number}[];
  limit: number;
  signal: AbortSignal;
  onReady?: () => void;
}

const tableName = "dash_case_queue";
// Every case has been committed before workers start. The store polls again on SQLite errors.
const claimTimeoutMs = 10_000;

function positiveLimit(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("Case concurrency must be a positive integer.");
}

/** Bench owns dispatch intent, answer checkpoints and terminal run status. This table stores ordinals only. */
export async function runCaseQueue(
  options: CaseQueueOptions,
  handle: (candidateId: string, caseId: string, waitMs: number) => Promise<void>,
  fail: (error: unknown) => void,
): Promise<void> {
  const {databaseFile, runId, caseIds, targets, limit, signal} = options;
  if (signal.aborted || !caseIds.length || !targets.length) return;
  positiveLimit(limit);
  for (const target of targets) positiveLimit(target.limit);
  if (new Set(targets.map(target => target.candidateId)).size !== targets.length) throw new Error("Duplicate case queue target.");
  if (new Set(caseIds).size !== caseIds.length) throw new Error("Duplicate case queue case.");

  const sqlite = SqliteClient.layer({filename:databaseFile});
  const store = PersistedQueue.layerStoreSql({tableName});
  // Store retries can log raw SQLite errors to stdout. Bench reports the storage failure through its typed boundary.
  const runtime = ManagedRuntime.make(PersistedQueue.layer.pipe(
    Layer.provide(store), Layer.provideMerge(sqlite), Layer.provideMerge(Logger.layer([])),
  ));
  const stop = new AbortController();
  const stopped = AbortSignal.any([signal, stop.signal]);
  let failure: {error: unknown} | undefined;
  function recordFailure(error: unknown) {
    if (failure) return;
    failure = {error};
    stop.abort();
    // The original scheduling error is authoritative even if the notification callback throws.
    try { fail(error); } catch { /* Report the original error after all handlers drain. */ }
  }
  // Prefix the immutable run ID with a lane ordinal. Candidate labels, prompts and responses stay out of the queue.
  const names = targets.map((_, index) => index + ":" + runId);
  let admitted = false;
  const removeCurrent = SqlClient.SqlClient.use(sql => sql`DELETE FROM dash_case_queue WHERE ${sql.in("queue_name", names)}`);

  try {
    const sql = await runtime.runPromise(SqlClient.SqlClient);
    const lanes = await runtime.runPromise(Effect.forEach(targets, (target, index) => Effect.gen(function*() {
      const queue = yield* PersistedQueue.make({name:names[index], schema:Schema.Int, maxAttempts:1});
      return {target, queue, running:0, remaining:caseIds.length};
    })));

    // Bench startup has already reconciled its abandoned runs. A new run never takes from an older lane.
    await runtime.runPromise(sql.withTransaction(Effect.gen(function*() {
      const [catalog] = yield* sql`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='runs'`;
      if (catalog) {
        yield* sql`DELETE FROM dash_case_queue
          WHERE EXISTS (SELECT 1 FROM runs
            WHERE runs.id = substr(dash_case_queue.queue_name, instr(dash_case_queue.queue_name, ':') + 1)
              AND runs.status IN ('interrupted','failed','canceled','completed'))`;
        const [terminal] = yield* sql`SELECT 1 FROM runs WHERE id=${runId} AND status IN ('interrupted','failed','canceled','completed')`;
        if (terminal) return yield* Effect.fail(new Error("This evaluation has already ended."));
      }
      const existing = yield* sql`SELECT 1 FROM dash_case_queue WHERE ${sql.in("queue_name", names)} LIMIT 1`;
      if (existing.length) return yield* Effect.fail(new Error("This evaluation already owns case queue entries."));
      for (const [index, lane] of lanes.entries()) {
        for (let ordinal = 0; ordinal < caseIds.length; ordinal++) {
          if (stopped.aborted) return yield* Effect.interrupt;
          yield* lane.queue.offer(ordinal, {id:names[index] + ":" + ordinal});
        }
      }
    })));
    admitted = true;
    // Every lane becomes eligible at this same commit. Preflight and queue preparation precede the interval.
    const readyAt = performance.now();
    options.onReady?.();

    let next = 0;
    function claimLane() {
      for (let offset = 0; offset < lanes.length; offset++) {
        const index = (next + offset) % lanes.length;
        const lane = lanes[index];
        if (!lane.remaining || lane.running >= lane.target.limit) continue;
        next = (index + 1) % lanes.length;
        lane.remaining--;
        lane.running++;
        return lane;
      }
      return undefined;
    }

    function processCase(candidateId: string, ordinal: number) {
      // An aborted fiber must still wait for an adapter that ignores cancellation.
      return Effect.uninterruptible(Effect.tryPromise({
        try:async () => {
          if (stopped.aborted) return;
          const caseId = caseIds[ordinal];
          if (caseId === undefined) throw new Error("Invalid persisted case ordinal.");
          await handle(candidateId, caseId, Math.max(0, Math.round(performance.now() - readyAt)));
        },
        catch:error => {
          if (!stopped.aborted) recordFailure(error);
          // The SQL store may persist a failed take. Never serialize provider diagnostics there.
          return new Error("Case handling stopped.");
        },
      }));
    }

    async function worker() {
      while (!stopped.aborted) {
        const lane = claimLane();
        if (!lane) return;
        const claimTimer = setTimeout(() => {
          if (!stopped.aborted) recordFailure(new Error("Could not claim a scheduled case from workspace storage."));
        }, claimTimeoutMs);
        try {
          const take = lane.queue.take(ordinal => {
            // A decoded, claimed case now belongs to the handler, which has its own cancellation policy.
            clearTimeout(claimTimer);
            return processCase(lane.target.candidateId, ordinal);
          });
          await runtime.runPromise(take, {signal:stopped});
        } catch (error) {
          if (!stopped.aborted) recordFailure(error);
        } finally {
          clearTimeout(claimTimer);
          lane.running--;
        }
      }
    }
    const slots = Math.min(limit, targets.reduce((sum, target) => sum + Math.min(target.limit, caseIds.length), 0));
    await Promise.all(Array.from({length:slots}, worker));
  } catch (error) {
    if (!stopped.aborted) recordFailure(error);
  } finally {
    try {
      if (admitted) await runtime.runPromise(removeCurrent);
    } catch (error) {
      recordFailure(error);
    } finally {
      await runtime.dispose();
    }
  }
  if (failure) throw failure.error;
}
