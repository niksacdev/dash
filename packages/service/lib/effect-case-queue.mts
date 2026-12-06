import { Effect, Layer, Logger, ManagedRuntime, Schema, Semaphore } from "effect";
import { PersistedQueue } from "effect/persistence";
import { SqlClient } from "effect/sql";
import { SqliteClient } from "@effect/sql-sqlite-node";

interface CaseQueueOptions {
  databaseFile: string;
  runId: string;
  caseIds: readonly string[];
  targets: readonly {candidateId: string; limit: number}[];
  limit: number;
  workspace?: CaseQueueWorkspace;
  workspaceLimit?: number;
  signal: AbortSignal;
  onReady?: () => void;
}

const tableName = "dash_case_queue";
// A claim has a deadline once its ordinal has been committed. Provider calls own their own deadline.
const claimTimeoutMs = 10_000;
const pageSize = 32;

function positiveLimit(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("Case concurrency must be a positive integer.");
}

function openQueue(databaseFile: string) {
  const sqlite = SqliteClient.layer({filename:databaseFile});
  const store = PersistedQueue.layerStoreSql({tableName});
  // Store retries can log raw SQLite errors to stdout. Bench reports the storage failure through its typed boundary.
  return ManagedRuntime.make(PersistedQueue.layer.pipe(
    Layer.provide(store), Layer.provideMerge(sqlite), Layer.provideMerge(Logger.layer([])),
  ));
}

// One SQLite queue store and one pool of inference slots for all active dataset runs in this workspace.
export class CaseQueueWorkspace {
  private current?: {file: string; runtime: ReturnType<typeof openQueue>; permits: Semaphore.Semaphore; limits: Map<string,number>};

  open(file: string, limit: number, key: string) {
    positiveLimit(limit);
    const pool = this.current ??= {file,runtime:openQueue(file),permits:Semaphore.makeUnsafe(limit),limits:new Map()};
    if (pool.file !== file) throw new Error("A workspace queue only serves its own database.");
    if (pool.limits.has(key)) throw new Error("This evaluation already owns a case queue.");
    pool.limits.set(key,limit);
    const resize = () => Effect.runSync(pool.permits.resize(Math.min(...pool.limits.values())));
    resize();
    const withSlot = (task:()=>Promise<void>,signal:AbortSignal) =>
      pool.runtime.runPromise(pool.permits.withPermit(Effect.uninterruptible(Effect.promise(task))),{signal});
    return {runtime:pool.runtime,permits:pool.permits,withSlot,release:async () => {
      if (!pool.limits.delete(key)) return;
      if (pool.limits.size) {resize(); return;}
      this.current = undefined;
      await pool.runtime.dispose();
    }};
  }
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

  const workspace = options.workspace ?? new CaseQueueWorkspace();
  const lease = workspace.open(databaseFile, options.workspaceLimit ?? limit, runId);
  const {runtime, permits} = lease;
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
      return {target, queue, name:names[index], running:0, remaining:caseIds.length, offered:0, refill:undefined as Promise<void>|undefined};
    })));

    // The pinned manifest holds every case. Keep only a short prefix of each lane in the
    // SQL work queue so another run can start while the first is processing a large dataset.
    type Lane = typeof lanes[number];
    function fill(lane: Lane) {
      const end = Math.min(caseIds.length,lane.offered + pageSize);
      return Effect.gen(function*() {
        if (lane.offered) yield* sql`DELETE FROM dash_case_queue WHERE queue_name=${lane.name} AND state='completed'`;
        for (let ordinal=lane.offered; ordinal<end; ordinal++) {
          if (stopped.aborted) return yield* Effect.interrupt;
          yield* lane.queue.offer(ordinal,{id:lane.name + ":" + ordinal});
        }
        lane.offered=end;
      });
    }
    // Bench startup has already reconciled its abandoned runs. A new run never takes from an older lane.
    await runtime.runPromise(Effect.gen(function*() {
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
      admitted = true;
      for (const lane of lanes) yield* fill(lane);
    }));
    // All lanes can start after their first page commits.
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
        return {lane,required:caseIds.length-lane.remaining};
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
        const claim = claimLane();
        if (!claim) return;
        const {lane,required}=claim;
        if (lane.refill || required>lane.offered) {
          try {
            lane.refill ??= runtime.runPromise(fill(lane)).finally(()=>{lane.refill=undefined;});
            await lane.refill;
          } catch (error) {
            if (!stopped.aborted) recordFailure(error);
            lane.running--;
            return;
          }
        }
        const claimTimer = setTimeout(() => {
          if (!stopped.aborted) recordFailure(new Error("Could not claim a scheduled case from workspace storage."));
        }, claimTimeoutMs);
        try {
          const take = lane.queue.take(ordinal => {
            // A decoded, claimed case now belongs to the handler, which has its own cancellation policy.
            clearTimeout(claimTimer);
            return permits.withPermit(processCase(lane.target.candidateId, ordinal));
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
      await lease.release();
    }
  }
  if (failure) throw failure.error;
}
