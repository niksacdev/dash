# Production regression and technical debt audit

## Status and measured impact

Checked on 6 December 2026. The production audit, accessibility changes, native platform checks and single-run capacity study landed separately. The absolute timings below come from one Apple M4 Max. [Production fixes](https://github.com/niksacdev/dash/pull/116) · [Accessibility](https://github.com/niksacdev/dash/pull/118) · [Native platform checks](https://github.com/niksacdev/dash/pull/117) · [Capacity study and raw measurements](https://github.com/niksacdev/dash/pull/119)

| Question | Observed result | What it establishes |
| --- | --- | --- |
| Is browsing a populated workspace faster? | Median workspace listing fell from 74.4 ms to 1.2 ms with 40 snapshots and 8,000 cases. | The workbench can obtain counts without parsing every case. Empty-profile medians were 0.9 and 1.2 ms. |
| Does ordinary scoring survive persistence and restart? | 240 simulated runs produced 1,920 saved grades. In the largest history setup the median run took 115.0 ms on file-backed SQLite and 109.7 ms in memory. | SQLite added 5.3 ms to this workload. Real inference, long traces and media have different costs. |
| Can one local database preserve a large run? | Two simulated lanes, 300,000 cases and 2.4 million checkpoint writes. The extracted service’s storage harness took 55.06 seconds to write in batches of 64 and 69.97 seconds for the measured workload. All 600,000 outcomes reopened. The resulting database occupied 1.25 GiB. | This verifies local storage and paged reads. A later [operator-path probe](dataset-scale.md#public-workspace-measurements) imported 300,001 cases from a selected file and reopened saved agent responses. Inline imports retain the 200-case and 2 MB limits. |
| Do desktop and headless callers agree on the business result? | The same earnings snapshot passed its single correct case. The full snapshot recorded seven passes and one failure in both layouts. Each could reopen the other’s report. The standalone package also ran in a clean Node project. | The split preserved answers, per-case grades, candidate configurations and snapshot hashes for these recorded cases. |

### What an evaluation report tells the operator

Open the saved case under **Run history**. Start with the candidate’s answer, its grader’s expected result and the evidence for the score. In the earnings replay, the candidate attributed $0.85 to GAAP diluted EPS. The release gives $0.74 for GAAP and $0.85 for adjusted diluted EPS. That case remains a failure across both layouts. A report can show partial credit, an unscored check or a failed threshold separately. Measured startup state, latency and token usage help explain execution cost. An SME can challenge a verdict against its pinned rule and source. [Interpret an evaluation report](../reader/src/results.md) · [Replay the case in CI](../reader/src/ci.md)

### Distributed execution

Production admits one active run per SQLite workspace. A separate working prototype stored a parent evaluation and ten candidate-case jobs in the same PostgreSQL transaction using pg-boss. With a 250 ms synthetic endpoint, two worker processes returned the report in 3.512 s versus 6.528 s for one. Each configuration made exactly ten provider submissions. When a worker died before dispatch intent, its replacement finished the case. After an acknowledged submission with no saved answer, redelivery marked the case uncertain and made no duplicate call. A manually promoted standby on the same machine recovered five of five acknowledged jobs. Distributed dispatch through DASH, provider-wide concurrency limits, cancellation and automatic recovery after host loss are open. [Measurements, fault tests and reproduction](distributed-queue-probe.md)

### Database portability

Keep SQLite as the default for disconnected desktop workspaces. In the extracted tree, 31 service implementation modules reference `node:sqlite`, 15 contain `json_extract`, and nine use `BEGIN IMMEDIATE`. These counts overlap. The renderer and the shared command types contain zero SQLite imports. The desktop and CLI already share an application API. A second storage implementation still requires work inside that boundary.

Start with the operations needed to distribute a run. Admit its pinned snapshot and candidate-case jobs atomically, claim a case with a fenced attempt ID, checkpoint its answer and score idempotently, and read results in stable pages. Define those operations in TypeScript with asynchronous results. Keep SQL, isolation levels, conflict handling and JSON queries inside each adapter. Keep a PostgreSQL run and its pg-boss jobs in the same transaction when using the hosted backend. The existing local workspace can retain its SQLite file and recovery rules.

For a first PostgreSQL slice, evaluate Kysely against the existing typed SQLite code. Its typed query builder and dialects can reduce duplicated query construction. Introducing it throughout the current service would also require migrating synchronous call sites and retesting the Electron driver and distribution. Prove the interface on real SQLite and PostgreSQL with the same saved grades, duplicate completions, cancellation, crash/reopen behavior and paging. A later profile migration should preserve run, case, grader and trace IDs and verify record counts and content hashes before cutover. [SQLite deployment guidance](https://www.sqlite.org/whentouse.html) · [Kysely](https://www.kysely.dev/) · [pg-boss](https://github.com/timgit/pg-boss)

### Open debt and acceptance criteria

| Priority | Remaining work | Evidence needed to close it |
| --- | --- | --- |
| 1 | Reduce large-run startup time and memory. A 300,001-case streamed snapshot now runs through two concurrent agent comparisons, paged history and saved case inspection. | Benchmark fully completed agent jobs including terminal review and compare peak memory, time to first output and page-read latency against the [public path measurements](dataset-scale.md#public-workspace-measurements). |
| 2 | Validate execution beyond one host when a deployment needs multiple workers. One local profile supports concurrent agent dataset runs. The distributed queue experiment used synthetic HTTP requests and manual database failover. | A deployment test must recover accepted jobs after losing a worker or primary and show zero automatic resubmissions for ambiguous provider calls. |
| 3 | Extend performance coverage to long tool traces, visual evidence and slow storage. Application operation measurements and Opik’s evaluation traces answer different questions. | Report latency percentiles, row sizes, memory and serving conditions for those workloads, and check the original answer survives a delayed or unavailable exporter. |
| 4 | Recheck the transitive SDK dependency flagged in the original advisory scan. | Record an updated advisory scan against the lockfile and verify model discovery, token preflight and native inference after an upstream-compatible update. |

The [capacity study](dataset-scale.md) lists the supported public limits and the measured SQLite workloads. The [service migration record](workspace-service.md) and [queue experiment](distributed-queue-probe.md) describe the application boundary and the conditions required for distributed dispatch.

## Scope

The initial inventory covered 670 tracked files at `56c35257`, including the Electron application, TypeScript contracts, provider integrations, release scripts, Pi and Hermes examples, tests, CI and operator documentation. The acceptance scenario was to launch a case from a fresh profile, make one candidate submission, inspect what earned the grade and reopen the same evidence offline. Additional fault cases included contradictory structured answers, a budget violation after completion, unreadable history, an unavailable service and an incremental desktop build. The original suite passed 628 tests before the new checks were added.

## Reproductions and corrections

| Area | Observed failure | Regression evidence |
| --- | --- | --- |
| Business grading | Conflicting JSON dispositions could pass a field comparison or exact reference after the parser retained the last occurrence. | The structured checks reject duplicate keys and retain the raw answer, numerical score and evaluator identity. The tests reopen both a passing control and a contradictory answer offline. |
| Reporting | A confirmed normal-stop output that exceeded a budget was described as a missing answer. | The saved report and live count show the answer received alongside the failed budget and absent business score. Interrupted streams remain distinguishable. |
| Recovery | A malformed sibling manifest made the entire workspace list fail. Recovery could also abort on malformed result and saved-review records. | Restart with healthy and damaged rows together. Open the healthy report from history, verify the trend and preserve the unreadable bytes. |
| Dataset navigation | Listing the workspace parsed every case twice to count reference and rubric availability. | Counts change transactionally on snapshot insertion or edit. Tests cover existing profiles, rollback, deletion and reopening. |
| Distribution | Unlisted local files and obsolete static assets could enter the renderer distribution during an incremental build. | Fresh and repeated builds exercise explicit public inputs, retired assets, an unrelated directory, links, and the offline public cache. |
| First use | The first-run guide gave the scenario title in place of the visible dataset choice and omitted the draft dialog. | Select by visible labels in an actual Electron window, inspect the incorrect $0.85 figure, and reopen its $0.74 reference from history. |
| Test commands | The contributor workflow command omitted two restart/draft paths covered by CI. A clean host Pi test lacked the generated register provided by the container. | Local and CI desktop commands share the same suite lists. The Pi test generates its isolated public register from the same source as the container. |

## External boundaries

| Operation | Recovery and caching contract |
| --- | --- |
| LM Studio, Ollama and compatible model generation | Validate local readiness where supported and persist dispatch evidence. The HTTP path has a 180-second request deadline. The pinned native LM Studio SDK submits one prediction per response request. On an uncertain response, preserve any observed fragments and expose the failure. Inference sampling or a prompt-cache hit still represents a distinct model call. |
| Pi and Hermes | Resolve the deployed revision and use a separate session for each case. After admission, follow the same run ID for status, tool events and the final answer. A transient observation failure belongs to that remote run. |
| Decision models, vision adapters and planning fallback | The OpenRouter decision request has a 30-second deadline. The planner can request one correction after receiving invalid output and suppresses hosted fallback after ambiguous dispatch. Keep the selected operation, model capabilities, bounded request, consent, and the evidence required for grading explicit. A failed judge can leave its own grade unavailable even when the candidate answered. |
| GDPval | Read the verified profile or installation cache first. Use only pinned public rows, bounded reads, and source verification before atomic cache publication. Concurrent requests for an identical row and transport share the download. Canceling one reader leaves the other readers active. |
| Opik | The local outcome survives an offline destination. Publish to the original target from persisted checkpoints, distinguish run-specific contention from an outage, and avoid repeating candidate work. |

A loopback agent gateway accepted a case and then rate-limited its first status read. The earlier client abandoned the admitted run before the next read could return the final answer. The shared Pi/Hermes adapter now distinguishes admission from status polling. A local SDK test with 16 queued Opik jobs reproduced 16 failed attempts across two immediate checks. After the repair, one failed destination request starts a 15-second cooldown, consecutive failures increase it up to one hour, and recovery permits a single probe across two workers. A run-specific conflict leaves sibling jobs eligible.

For the next harness, implement the existing [agent adapter contract](../../packages/service/lib/agent-providers.cts) and register it with the [provider registry](../../packages/service/lib/agent-provider-registry.cts). Keep the provider’s admission receipt, run/session identity, cancellation and status-read semantics inside that adapter. For a model runtime, implement the [runtime operations](../../packages/service/lib/runtime-types.cts) and return observed usage and completion evidence. Existing reports and offline storage consume those contracts. Exercise rejection before admission, an interrupted response after admission, a completed response with missing telemetry and two independent cancellations before adding a provider to a launch screen.

## Measurements and verification

A paired local catalog benchmark used 40 snapshots of 200 cases and 24,273,760 bytes of synthetic JSONL. Seven synchronous `Bench.list()` calls on each implementation produced medians of 74.4 ms before and 1.2 ms after materializing counts. Empty-profile medians were 0.9 ms and 1.2 ms respectively. This measures workspace navigation separately from inference.

### SQLite on the evaluation path

Run `npm run build --workspace @dash/service` and then `node packages/service/dist/scripts/benchmark-sqlite.mjs` from the repository root. The benchmark creates temporary profiles, launches through the real dataset runner and verifies eight candidate submissions and their saved grades per run. Two simultaneous candidates each process four cases. Every simulated candidate waits 25 ms per answer. Twenty quiet and twenty interactive runs per condition produced 240 measured runs. Each interactive run performs one workspace listing during evaluation. Results below use milliseconds on an Apple M4 Max with Node 22.23.4 and SQLite 3.54.1.

| Storage and history at setup | Quiet median | Quiet p95 | With list median | With list p95 |
| --- | ---: | ---: | ---: | ---: |
| In memory, fresh | 110.2 | 116.1 | 110.8 | 112.7 |
| File WAL, fresh | 116.1 | 120.9 | 116.4 | 119.2 |
| In memory, 8,000 saved cases | 108.9 | 111.3 | 109.4 | 113.0 |
| File WAL, 8,000 saved cases | 115.4 | 119.5 | 115.9 | 120.2 |
| In memory, 8,000 saved cases and 250 prior runs | 109.7 | 113.0 | 110.2 | 112.3 |
| File WAL, 8,000 saved cases and 250 prior runs | 115.0 | 126.7 | 115.1 | 119.7 |

All 1,920 submissions produced persisted passing grades. The larger file-backed database occupied 39.1 MiB of logical SQLite pages. Time outside the observed adapter waits had a 6.0 ms median and included orchestration, grading and persistence. A separate connection held a read transaction while evaluation proceeded. SQLite checkpointed all 178 pending WAL pages after the reader released it. A held write transaction caused launch to fail in 1.1 ms with zero candidate submissions. A fresh launch succeeded after the writer released the lock.

The largest measured workspace showed a 5.3 ms difference (4.8%) between file and in-memory median run times. Timer scheduling, warm-up and host load affect these figures. The experiment covers one local filesystem, short answers and this history range. Long tool traces, large media, slow disks and sustained concurrent writers require separate load tests. Use the benchmark to compare later changes under equivalent conditions.

The [single-run dataset capacity study](dataset-scale.md) separately measures hundreds of thousands of cases under one run ID and checks what the current public importer and reports support.

### Integration checks

One real, preloaded local `lfm3-1.7b` received a synthetic 10.6 mm shaft case with a 10.2 mm maximum. It returned `HOLD`, recorded 55 input tokens and 211 output tokens, and earned 1 on the exact disposition check. One real local Pi commissioning run on RC-17 returned `HOLD` and requested the missing signed C checklist. Its reopened record contained two model turns, the start and completion of `lookup_packet`, and full credit for disposition and observed lookup. These examples verify the recording chain for the sampled deployments. Automated five-case agent journeys use controlled transports for repeatable failures. No external customer cases are needed for these checks.

The published npm audit endpoint was unavailable from the audit environment. An OSV batch query checked all 235 unique npm package/version pairs in the desktop and Pi lockfiles. It returned one listed advisory, for Zod 3.25.76 beneath the current LM Studio SDK 2.1.0. The upstream package still requires Zod 3. An untested major-version override would change the SDK’s runtime validation. Track the upstream release and re-run model discovery, token preflight and native inference when a compatible patch ships. This check covers public npm advisories for the locked versions. [Dependency decision](../adr/0003-typescript-runtime.md#dependency-review) · [Upstream advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)

## Monitoring DASH itself

The Developer platform traces show model requests made by DASH specialists. Saved case diagnostics explain candidate completion and grading. The Electron entry point reports a startup failure locally. Developer’s application monitor records operation counts, outcomes and elapsed time for workspace opening, inference, grading, answer checkpoints and Opik publication. Its local operations journal retains two files of about 1 MiB each. Installations can opt in to OTLP export through a collector. [Application monitoring guide](../reader/src/opik.md#find-a-slow-or-failed-dash-operation) [Current diagnostics](../../packages/service/lib/diagnostics.cts) · [Desktop entry point](../../dash-desktop/main.cts)

Keep the bundled Node SQLite driver and typed operations for local processing. The measured improvement came from changing what the listing reads. A new ORM or native driver would add migration and Electron packaging work. If synchronous queries start delaying interaction, instrument their duration and the main-process event loop, inspect the slow query plan, then benchmark a worker for that operation. [Node SQLite](https://nodejs.org/docs/latest-v22.x/api/sqlite.html) · [SQLite query plans](https://sqlite.org/eqp.html)

For application operations we exercised Effect 4.1.7 with its maintained OTLP layer in Electron 44.11.3 on macOS. The framework generated logs, spans and a counter for concurrent SQLite writes. Each log carried the correct checkpoint span and the parent run’s trace ID. A third write survived an unavailable receiver. The fixture uses synthetic records and a loopback receiver. The OTLP module is marked unstable, so pin its version and repeat this contract check when upgrading. Sentry’s Electron SDK is an alternative for installations that also want Sentry crash capture. The existing Opik evaluation evidence stays authoritative. [Effect OTLP](https://effect.website/docs/v4/api/effect/observability/Otlp) · [Sentry for Electron](https://docs.sentry.io/platforms/javascript/guides/electron/)

Start with elapsed time for answer checkpoints, database lock failures, renderer exits, safe status-read retries and the age of the oldest pending Opik job. Correlate scoped operation and run IDs in traces and logs. Use bounded operation and outcome labels for aggregate metrics. Allowlist event fields at the source, exclude prompts, answers, SQL arguments, private reasoning, credentials and filesystem paths, and enable network export only for an explicitly configured destination. Verify a delayed checkpoint, an offline collector and a failed publisher against one known run. The engineer should be able to identify the failed operation and confirm the persisted answer and candidate submission count.

## Remaining engineering decisions

Keep the desktop workspace local. Benchmark an analytical reader if long report queries miss an agreed interactive latency budget on representative workspaces. Revisit a server database when multiple machines require concurrent writes to the same workspace. The large runner and workflow modules remain maintenance debt. Extract a boundary during the next behavioral change, with a before-and-after wire or persistence test for its callers. [Storage and adapter decision](../adr/0097-local-storage-and-external-recovery.md)
