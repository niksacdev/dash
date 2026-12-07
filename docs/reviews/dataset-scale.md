# Dataset capacity on one host

An operator-selected JSONL file can be up to 2 GiB and each line can contain up to 2 MB of case data. The service stages validated rows in SQLite before the operator commits the snapshot. Inline imports retain the existing limits of 200 cases and 2 MB. [Streamed import](../../packages/service/lib/paged-datasets.cts) · [Inline import](../../packages/service/lib/dataset-input.cts)

## Two simultaneous agent comparisons

The [parallel queue benchmark](../../packages/service/scripts/benchmark-parallel-queue.mts) submits two comparisons to the same workspace dispatcher. Each comparison consumes every case through two simulated agent versions, one returning the expected disposition and one returning the opposite. It exercises the production Effect queue, workspace permits and SQLite claims. A temporary SQLite table stores compact receipts with a unique run, candidate and case key. After the writer closes, a new read-only connection checks coverage, answers and grades across all four lanes. Real provider calls, trace storage and report generation require separate measurements.

Run from the repository root after building the service. The first argument is the number of cases in each comparison. The second sets a wall-clock deadline in seconds. Its default is two hours and its maximum is four hours. The benchmark stops if the temporary database family grows above 2 GiB or the volume has less than 2 GiB free. It removes its temporary data on exit.

```sh
npm run build --workspace @dash/service
node packages/service/dist/scripts/benchmark-parallel-queue.mjs 500 75
node packages/service/dist/scripts/benchmark-parallel-queue.mjs 300001 7200
```

With 300,001 assigned cases per comparison, the original 35-minute budget expired after 670,376 committed candidate receipts, split evenly across both runs. The first answers arrived at 208 and 210 ms, four execution slots overlapped, and peak process RSS was 413 MiB. The whole-workload offline validation did not execute before the timeout. At the observed 319 receipts per second, 1,200,004 completions would take approximately 63 minutes. The revised two-hour default also allows time for host contention and the final checks.

At 500 cases per comparison, the earlier queue opened independent SQLite migration and write transactions for both runs. The concurrent start failed after 5.29 seconds with a database lock and zero cases dispatched. Sharing the queue runtime and offering a bounded page per lane let both comparisons start. Their first synthetic answers arrived after 51 and 53 ms. The run produced all 2,000 unique receipts in 1.87 seconds with four calls in flight at peak.

### Public workspace measurements

The [operator-path probe](../../packages/service/test/large-agent-workspace.integration.cts) writes a synthetic JSONL file, previews and commits the selected file through the workspace service, connects two simulated Pi releases and starts two comparisons. It opens each run through the history list and the current case page. After closing the workspace it reopens the saved runs offline, visits the last page and verifies both releases’ recorded answers, revision identities, tool calls and exact-reference grades. Complete mode checks the scenario grade totals for every assigned case and opens the first, middle and last trace for each release in each run. It uses a temporary profile and never calls the user’s agents.

| Cases assigned per run | Runs × releases | Work verified | Elapsed, including offline checks | Peak process RSS |
| ---: | --- | --- | ---: | ---: |
| 501 | 2 × 2 | 2,004 outputs and grades | 14.10 s | 219 MiB |
| 1,501 | 2 × 2 | 6,004 outputs and grades | 56.38 s | 259 MiB |
| 300,001, earlier admission path | 2 × 2 | Canceled after 9 synthetic submissions. Each run saved and reopened a graded response with a tool receipt from both releases. | 115.26 s | 1,817 MiB |
| 300,001, cooperative admission | 2 × 2 | 882 confirmed answers from 886 submissions before cancellation. The first run confirmed 870 answers while DASH prepared the second. Both runs reopened their first case and both grades offline. | 74.59 s | 383 MiB |

On the earlier 300,001-case run, the stream imported in 8.69 seconds. By 54.58 seconds the client had observed a graded result from every run and release. The cooperative probe finished writing and importing the file at 11.78 seconds. The first run ID returned 2.92 seconds later (14.70 seconds from test entry), and the second returned 20.59 seconds after that (35.28 seconds from entry). By 35.83 seconds the client had observed both releases’ graded responses in both runs. Four calls overlapped in both measurements. These are wall-clock observations from an Apple M4 Max under concurrent development workloads. The fixture produces short text responses and one tool receipt. Larger responses, tool sequences, and SME or judge evidence change storage and CPU costs.

A separate live check used a temporary DASH workspace and the two releases of the local Docker Pi commissioning reviewer. DASH sent the same synthetic RC-17 packet to v1 (`e291c052`) and v2 (`a0033870`). The two provider requests overlapped for 130.816 seconds. Both releases returned an answer, identified their served revision, and reported the start and completion of `lookup_packet`. This measures overlap at the Pi inference endpoint. The probe did not measure GPU scheduling or verify numerical grades for these two live answers.

On the live 300,001-case profile with about 944 saved results in one run, a read-only query returned the first 50 candidate rows in a median 16.1 ms (8,616 JSON bytes), 50 waiting rows in the middle in 15.2 ms (8,764 bytes), and the two waiting rows on the final page in 17.6 ms (797 bytes). Each median covers five reads through the production page reader. At 65,252 persisted rows in the same run during concurrent regression tests, page zero took 107.03 ms (8,620 bytes), populated page 1,044 took 87.70 ms (8,793 bytes), and the final waiting page took 97.31 ms (801 bytes). The first two pages each had 50 observed responses. At 581,824 stored candidate results, the first page took 762.43 ms (8,622 bytes), populated page 11,403 took 178.03 ms (8,846 bytes) and the last waiting page took 160.65 ms (803 bytes). Case pages limit the response size. Calculating the record count and extracting case IDs still cost time as a run grows.

### Sustained execution and offline verification

Two simultaneous public-service comparisons each processed 300,001 cases through two simulated Pi revisions. All 1,200,004 submissions returned confirmed answers by the 7,171.4-second sample. Peak concurrency was four. This development build included the shared queue, streamed input and paged result index. It was launched before the later cooperative admission and CLI coverage changes. Its exact source commit was not captured.

Both jobs durably completed. The automated probe exited with code 1 after 7,582.57 seconds because the SQLite database, WAL and shared memory exceeded its original 8 GiB budget during terminal indexing. Their largest sampled combined size was 9,168,963,232 bytes (8.54 GiB). The closed database occupied 7,554,224,128 bytes (7.04 GiB). During terminal indexing macOS reported a lifetime peak physical memory footprint of 886.62 MiB for the workload process. The probe exited before its own offline checks and final RSS report.

An independent offline check retained a read-only file descriptor and APFS-cloned the database after clean shutdown. A one-time SQL audit checked every saved record’s case ordinal, output, pass flag, confirmed agent revision, tool name, remote run identifier and trace-to-case identity. All four run/release combinations held 300,001 distinct, valid candidate results. The grading results agreed with the public service’s persisted aggregate.

| Run | Agent revision | Passed | Failed | Unscored |
| --- | --- | ---: | ---: | ---: |
| First | v1 (HOLD) | 300,001 | 0 | 0 |
| First | v2 (RELEASE) | 0 | 300,001 | 0 |
| Second | v1 (HOLD) | 300,001 | 0 | 0 |
| Second | v2 (RELEASE) | 0 | 300,001 | 0 |

The compiled service at `f23b765` reopened both terminal jobs, including their first and last case pages and first, middle and last traces from each release in each job. All 12 selected traces included the corresponding output, served revision, remote run ID and tool action. The combined independent checks took 69.09 seconds, with 135 MiB peak RSS and zero provider submissions. These measurements cover the local evaluation service under synthetic inference and deterministic scoring. The real Pi transport check above measures a separate workload.

The opt-in complete probe now uses a 12 GiB SQLite-family budget for datasets with at least 300,000 cases. It uses 2 GiB for up to 5,000 cases and 8 GiB for other configurations. Allow 15 GiB or more free on the test volume for a full-scale reproduction. A 3 GiB free-space safeguard and four-hour timeout remain in place. These limits apply to the benchmark. The revised complete probe ran at 501 cases per job and verified the four grade totals and 12 offline traces in 5.81 seconds. The larger budget has not been exercised in a second full-scale execution.

The 501- and 1,501-case completed profiles used 13,880,640 and 40,072,656 bytes respectively after reopening. The difference is approximately 6,548 bytes per additional simulated invocation, including all run storage. The sustained measurement above includes terminal summaries and review records.

```sh
npm run build:test --workspace @dash/service
# Verify large admission, progress, cancellation, and offline replay.
node packages/service/dist/test/large-agent-workspace.integration.cjs
# Run every assigned case. Allow ample free storage and several hours.
node packages/service/dist/test/large-agent-workspace.integration.cjs --complete
```

## Operator path and storage workload

A separate run on the application-monitoring build used `Bench.importRows` to insert a 500-case snapshot into a temporary profile, bypassing the public import checks. Each case asked for a sample disposition and supplied a controlling instruction of HOLD. The shared `launchEvaluation` operation admitted two simulated candidates. The normal runner made 1,000 submissions and saved 1,000 passing exact-reference grades. On an Apple M4 Max, the typed import took 2.7 ms, admission 11.9 ms, execution 974.8 ms and loading the completed run detail 50.2 ms. The logical database occupied 4.3 MiB and peak process RSS reached 164.9 MiB. Both adapters returned their answers in process.

The storage experiment measures **one run** with two candidate lanes. It captures four production checkpoint shapes from a two-case control run through the normal runner. Those checkpoints record dispatch intent, a streamed fragment, a confirmed answer and a scored answer. The harness generates distinct records for each case, writes them directly to the SQLite results table and verifies every final record after reopening. It uses a fresh temporary database for each configuration. Production must durably record dispatch intent before contacting a provider. [Benchmark source](../../packages/service/scripts/benchmark-case-scale.mts)

To reproduce all six measurements, start at the repository root with at least 4 GiB free on the temporary volume. Each invocation emits a JSON result on standard output and removes its temporary profile on normal exit.

```sh
npm ci
npm run build --workspace @dash/service
for cases in 500 100000 300000
do
  for batch in 1 64
  do
    node packages/service/dist/scripts/benchmark-case-scale.mjs "$cases" "$batch" || exit 1
  done
done
```

## Measurements

On an Apple M4 Max, Node 22.23.4 and SQLite 3.54.1, the benchmark used a file-backed database in WAL mode with FULL synchronous writes, 4,096-byte pages and automatic checkpointing every 1,000 pages. Each dataset case contained a unique lot number and an alternating disposition. One candidate produced the correct answer, and one produced the opposite answer. For each scale, the verifier required every expected case ID, candidate ID, prompt, answer and grade to survive reopening. Times below are single local measurements with synthetic short answers.

| Cases in one run | Outcomes | Checkpoint writes | Group size | Write time | Total including verification | 50-row page read and decode, p95 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 500 | 1,000 | 4,000 | 1 | 0.408 s | 0.462 s | 2.773 ms |
| 500 | 1,000 | 4,000 | 64 | 0.092 s | 0.147 s | 2.680 ms |
| 100,000 | 200,000 | 800,000 | 1 | 137.932 s | 143.007 s | 1.527 ms |
| 100,000 | 200,000 | 800,000 | 64 | 16.822 s | 21.409 s | 1.303 ms |
| 300,000 | 600,000 | 2,400,000 | 1 | 424.933 s | 438.640 s | 1.288 ms |
| 300,000 | 600,000 | 2,400,000 | 64 | 51.344 s | 66.115 s | 1.461 ms |

At 300,000 cases, single-record commits took 424.933 seconds to write all four phases. Grouping 64 records within a phase reduced that time to 51.344 seconds across 37,500 transactions. Every commit completed before the next phase in its group. This experiment measured throughput with synthetic writes. A production batching policy must also preserve the boundary between committing dispatch intent and sending the candidate request.

For both 300,000-case configurations, an independent read-only connection verified 300,000 passing grades and 300,000 intentionally failing grades after the writer closed. It decoded 12,000 pages, each with 50 outcomes. With group size 64, the indexed run-status query took 0.027 ms at p95 and a full SQL count and grade aggregate took 3.706 seconds. These are local reads after recent writes.

Both configurations ended with a 1,340,858,368-byte database (1.25 GiB) and an observed end-of-write WAL of 55,624,152 bytes (53.0 MiB). Peak process RSS was 561.3 MiB with single-record commits and 567.5 MiB with groups of 64. The final result JSON alone totaled 1,051,688,890 bytes (about 1.05 GB), before deserialization and report construction. This explains why paging matters for a single large run even when a 50-row query is fast. The harness covers selected storage tables and a paged reader. Full Electron report rendering, model inference, distributed writers, long tool traces and media require separate measurements.

## Implications for the evaluation service

Preserve a run ID for the parent and pin its case snapshot and candidate releases. Give each candidate–case execution its own stable identity. On a single host, limit provider concurrency and serialize short durable writes. In a distributed deployment, workers must claim work and acknowledge completion through a service or shared transactional database. SQLite WAL requires processes accessing the file to run on the same host. [SQLite WAL](https://sqlite.org/wal.html)

DASH preserves older snapshots stored as JSON arrays. Newly streamed files use keyed case rows. The large-run monitor requests 25 assigned cases at a time and opens a single case trace on demand. The full assigned case-ID list remains part of the pinned manifest. Measure admission, memory, time to first answer and page retrieval separately when sizing a shared deployment. The reported peaks include task preparation, execution, aggregation and reopening. Back-to-back tests on a development machine can experience different system load.
