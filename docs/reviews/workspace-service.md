# Shared application service and evaluation scheduling

## Current behavior

The workspace service exposes typed request operations and one planning event to desktop and headless clients. It owns validation, evaluation, reporting, review and publication. Electron authenticates its sender and supplies its native capabilities. The runner rejects a different launch while a run is active. Startup marks old queued and running records interrupted. The service schedules candidate–case work within the active dataset using Effect and SQLite. Developer controls the maximum active cases. Its admission limit is recorded in the run manifest. [Decision and acceptance criteria](../adr/0102-local-case-concurrency.md)

## Delivery and verification

| Increment | Acceptance |
| --- | --- |
| One service contract | Inventory every preload request. Each has one validated service handler or an explicit host capability. Reject unknown and inherited names, invalid arguments and unauthorized IPC frames before side effects. The headless runtime must import without Electron. |
| Workspace ownership | Open one profile for a long-running case. A second process must receive a busy result before any startup migration or recovery touches the first process's work. Independently owned profiles run concurrently. Closing or killing the owner permits recovery. |
| Two real entry points | Start the same approved setup in Electron and a Node process using separate profile copies. Compare public wire input, immutable candidate and grader IDs, result, missing evidence, and report. Inspect a saved trace after restart. Count candidate submissions under cancellation, lost acknowledgement and optional-enrichment failure. |
| Durable admission, subsequent increment | Submit a dataset and a one-case run while the local runtime is occupied. Both receive stable IDs after persistence. Check queue-full behavior, cancellation before dispatch, and revalidation of an unavailable or retired deployment. Show separate waiting and running times. |
| Recovery and capacity gate | Terminate the worker before dispatch, after confirmed remote acceptance, after an unanswered submission, after saving the candidate answer and during publication. Count provider calls and tool actions. Verify only proven-undispatched work starts automatically and reports retain confirmed evidence. Exercise many queued runs, an overloaded provider and a large dataset during interactive reads. |
| Distributed case execution gate | With one run visible to clients, distribute two candidates across independent cases and at least two workers. Test global provider limits under overlapping runs, a blocked provider, fair progress for a short run, a duplicate completion and a cancelled parent. Keep trace receipts correlated to the original case and attempt. Measure throughput and end-to-end latency against equal work at concurrency one. |
| Shared queue high availability | Fail a worker and then the queue primary at the boundary of acknowledgement, remote dispatch and durable completion. Verify accepted IDs are recoverable, finished results stay available after recovery and ambiguous tool actions have zero automatic resubmissions. Document tested RPO/RTO, which providers support reconciliation and what a client sees during loss of quorum. |

## Independent review findings

The product review found that the benchmark awaited an internal runner promise while Electron assembled the report and post-run services. A supported client needs to wait for a specific run and read its saved result through the contract. The technical review found that creating a second runner on the same file triggers startup reconciliation and can mark the first process's live run interrupted. Acquire the profile lock before opening the database. The technical review also identified optional arguments that preload sent as explicit undefined and desktop-only actions such as a file dialog or clipboard write. Exercise omitted and explicit optional arguments at both entry points and keep native actions behind the host boundary.

The service can run inside Electron or a foreground CI process. Keep long-running inference under the workspace owner's lifecycle. A future network or MCP transport needs its own authorization scope and a policy for private data, inference consent and filesystem access. See [ADR 0100](../adr/0100-workspace-service.md) for queue admission and restart semantics.

The [isolated queue probe](distributed-queue-probe.md) measured case fan-out, worker recovery and manual PostgreSQL standby promotion using synthetic HTTP responses. The production workspace continues to use SQLite and one active run.

The workspace owner acquires the canonical profile before starting its operations journal and retains it until that journal drains. On POSIX hosts, an owner-private directory in the path protects earlier databases with ordinary file read permissions. The bundled commissioning demo opens the same owned desktop service before importing its cases or connecting to an agent. A native test launches the shipped example while a foreground Node case holds the profile, checks the busy result and waits for the original case to finish once. A versioned demo opens its saved setup when its owner connection is unavailable.


### Case, grader and harness measurements

A practitioner compares two candidate releases on the same saved cases, while the service controls how many cases the machine admits. The report must answer three separate questions. Did the candidate complete the task, did each grader evaluate the output against its rule, and how long did the harness and its dependencies take to produce a recorded result? Score coverage and resource use can vary independently.

| Measurement family | Representative evidence | Acceptance |
| --- | --- | --- |
| Candidate on one case | Model TTFT and token usage, or agent model turns, tool outcomes and final answer | A delayed client stream can increase time to first observed output while the runtime reports the same TTFT. An unreported metric remains absent. |
| Grader on a saved output | Grader identity and revision, evidence, score, threshold, verdict and evaluator wall time | Failure of a judge yields an unscored receipt and preserves the candidate output. An immediate local rule and a remote judge have distinct receipts. |
| DASH harness | Monotonic total run time, time with at least one outbound adapter active, complementary time, queue waits, prior writes and downstream reporting | Two overlapping external calls count once against the total run clock. Moving the queue limit or delaying the judge does not change the candidate’s own timing receipt. |

Retain the existing package contract and caller-owned profile. The reviewers requested pinned limit sources, explicit treatment of unobserved and rate-limited calls, and a live case waiting view before an answer exists. Keep diagnostics free of user content and show old runs using the timing evidence originally available.

### GDPval regression across the service boundary

Run `npm run verify:gdpval --workspace @dash/service` to check the five pinned published tasks across industrial engineering, automotive purchasing and financial analysis. A cold cache fetches and verifies each source row. Candidate and judge traffic then stays on loopback. The test runs the real workspace API, case scheduler, Ollama protocol and Opik TypeScript G-Eval orchestration with controlled model responses. It checks candidate input isolation, the published criterion IDs and weights, full and partial credit, a candidate failure, a judge failure and offline reopening of all three occupation reports. A missing or changed source fails the dedicated CI job. The source requirements and scoring scope are described in the [architecture guide](../reader/src/architecture.md).
