# 0100. Share one application contract across DASH clients

**Status** Accepted

The shared desktop and CI workspace contract reached main in [PR #122](https://github.com/niksacdev/dash/pull/122). The durable queue, scheduling and failover sections remain proposals for a separate implementation.

## Operator objective

An evaluation engineer approves a use case once, then runs it from the desktop or a CI process and obtains the same candidate inputs, pinned graders and scored report. An agent evaluation must preserve the deployed release, observed tool calls and evidence even if the submitting client disconnects.

## Application boundary

Keep evaluation in TypeScript and use the existing runner, schema decoders, adapters and SQLite workspace. Put the operation contract and its handlers in a workspace-scoped service that runs without Electron. Electron authenticates the sender before forwarding the operation. The host supplies dialogs, clipboard, file selection, device observations and window events. Use the same admissibility and privacy rules for headless callers. An unattended launch that needs a decision about missing judges must return an actionable result before inference.

One process owns a local profile. Acquire ownership before opening the runner because startup reconciles unfinished evaluations. A CI process can own an isolated profile for the duration of a job. Multiple clients of one live workspace would require a transport to its existing owner. Keep any future MCP or HTTP interface explicitly scoped to the permitted operations.

## Durable queue proposal

The current runner admits one active run and runs up to two candidate lanes within it. Add waiting at run admission when supporting multiple submissions to one workspace. Each Quick compare, Agent EvalBench evaluation or Dataset run has one admission receipt and one run ID. For distributed execution, schedule independent candidate–case pairs as child jobs under the run. A sample that requires a multi-turn agent session keeps its full tool loop on one worker. Its manifest pins approved input, case snapshot, candidates, grader and prompt versions, inference options, and publication consent. A dataset with two candidates and 100 cases has 200 candidate–case outcomes under that run ID. Bind each child to its run, immutable candidate release and case. Enforce uniqueness on that identity and version each authorized attempt. Keep case checkpoints and report individual errors and missing scores.

A submitter supplies an idempotency key. Commit the accepted job and immutable setup in one transaction before acknowledging it. Repeating the same request returns the original ID. Changing the setup with the same key raises a conflict. Provide status, cancellation and a terminal report by run ID. Expose queue wait separately from inference and grading latency. Perform fast validation before admission and recheck mutable runtime readiness before dispatch. A retired agent revision, missing judge or unavailable endpoint must surface with its effect on evaluation. A queued job must never silently substitute a model or rebind a grader.

Start with a bounded SQLite waiting list, FIFO admission and one worker per local workspace. Keep transactions short and release them before network or inference work. Candidate concurrency remains bounded by the provider and workstation. Reject submissions beyond queue capacity promptly. Record pending count, oldest wait, per-runtime utilization and uncertain dispatches before choosing higher concurrency or scheduling priorities.

On restart, resume work proven to be undispatched. Retain finished case answers and grades. Reconcile an accepted remote agent case by its provider run ID when possible. If the provider may have received a request and cannot confirm the outcome, record it as uncertain. A new attempt then requires an explicit choice. Canceling a waiting run must produce zero external calls. Running cancellation records which work had already been dispatched. A separate worker process is needed for execution while the desktop and submitting CI process are both closed.

Keep dataset inspection, input validation and status reads direct. Keep Opik publication and expert review behind their existing durable workers. Retrying publication or enrichment must never submit the candidate again.

## Parallel execution and failover

Keep the client contract the same for local and shared execution. Run admission records the parent and durable work in one transaction. Large snapshots can expand in bounded chunks with a durable cursor and unique child identities. The aggregate report closes only when every expected child reaches a known terminal state. Cancellation wins over unclaimed children. A late response can enrich its original attempt but cannot change the identity of a replacement attempt.

On a local workstation, default to the measured capacity of the selected runtime. A single loaded model can serialize requests internally. Separate case concurrency, provider limits, judge capacity and optional trace-review capacity. Allow independent endpoints to make progress during a provider outage. For agent comparisons requiring discovery of the backing model, keep the existing judge-independence barrier. Report device power only for the hardware and time window actually measured.

For a shared installation, the leading candidate is pg-boss with PostgreSQL as the authority for run admission, child claims and completion receipts. Run workers on more than one host. Where the installed SDK supports transaction binding, create queue entries in the same transaction as the job record. Otherwise use a transactional outbox with duplicate-safe delivery. Publish job IDs and pinned references, keep credentials scoped to each deployment, and send only cases approved for that destination. A worker on another machine cannot read a desktop owner's SQLite file or reach its loopback LM Studio service. Place eligible workers near their provider and replicate only authorized inputs to shared storage.

Workers can be replaced independently. A single PostgreSQL host is still a single point of failure. A shared installation requiring high availability needs a standby in a separate failure domain, an automatic failover mechanism, tested backups and a recovery objective for acknowledged work. Select replication settings accordingly. Before acknowledging HA, kill a worker during a live case, fail over the primary during admission and finalization, interrupt connectivity, restore a backup, and reconcile every acknowledged run ID and external submission. Track queue age, per-endpoint throughput, duplicate suppression, uncertain dispatches and grading lag. No distributed failover result has been established by the local SQLite benchmark.

[pg-boss](https://github.com/timgit/pg-boss) documents concurrent claims and atomic database work. [PostgreSQL standby operations](https://www.postgresql.org/docs/current/warm-standby.html) describe the replication choices. [BullMQ](https://docs.bullmq.io/guide/workers/concurrency) supports distributed Node workers when an organization already operates Redis. Keeping run records in another database requires coordinating both writes. [Temporal](https://docs.temporal.io/activity-definition) is a candidate when workflows wait across human approvals, timers and service boundaries. Its activities also need idempotency. None of these systems can establish whether a disconnected external agent executed a tool without evidence from that provider.

## Alternatives and adoption criteria

An in-memory pending list loses accepted work on process exit. An external broker adds another service to install, protect, back up and reconcile with workspace writes. SQLite already owns local run identity, pinned manifests and checkpoints. The existing [benchmark](../reviews/production-debt-audit.md) covers a single writer and simulated inference. Benchmark queue admission, waiting and crash recovery before making capacity claims. Consider a hosted queue and a server database when workers on multiple machines must share jobs or measured write contention misses the target. Introducing a web framework alone would provide neither persistence nor duplicate-submission protection.

## Lineage and implementation

This extends [the TypeScript runtime](0003-typescript-runtime.md), [checkpointed model outcomes](0011-checkpoint-model-outcomes.md), [candidate concurrency](0043-concurrent-candidate-workers.md), [automatic publication and review](0084-automatic-sync-and-trace-review.md) and [local storage and external recovery](0097-local-storage-and-external-recovery.md). The application boundary and queue rollout have separate acceptance gates in the [service migration and verification plan](../reviews/workspace-service.md).
