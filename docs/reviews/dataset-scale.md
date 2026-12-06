# Single-run dataset capacity

DASH’s public JSONL importer accepts up to 200 cases and 2,000,000 bytes per snapshot. It rejected the 500-case, 80,279-byte fixture at line 201. A separate 100,000-case, 10,788,889-byte fixture hit the byte limit before case validation. Neither public attempt dispatched a candidate. Verified storage capacity above those limits informs the design of larger imports. [Public import checks](../../dash-desktop/lib/dataset-input.cts)

## Operator path and storage workload

A separate run on the application-monitoring build used `Bench.importRows` to insert a 500-case snapshot into a temporary profile, bypassing the public import checks. Each case asked for a sample disposition and supplied a controlling instruction of HOLD. The shared `launchEvaluation` operation admitted two simulated candidates. The normal runner made 1,000 submissions and saved 1,000 passing exact-reference grades. On an Apple M4 Max, the typed import took 2.7 ms, admission 11.9 ms, execution 974.8 ms and loading the completed run detail 50.2 ms. The logical database occupied 4.3 MiB and peak process RSS reached 164.9 MiB. Both adapters returned their answers in process.

The storage experiment measures **one run** with two candidate lanes. It captures four production checkpoint shapes from a two-case control run through the normal runner. Those checkpoints record dispatch intent, a streamed fragment, a confirmed answer and a scored answer. The harness generates distinct records for each case, writes them directly to the SQLite results table and verifies every final record after reopening. It uses a fresh temporary database for each configuration. Production must durably record dispatch intent before contacting a provider. [Benchmark source](../../dash-desktop/scripts/benchmark-case-scale.mts)

To reproduce all six measurements, start at the repository root with at least 4 GiB free on the temporary volume. Each invocation emits a JSON result on standard output and removes its temporary profile on normal exit.

```sh
npm --prefix dash-desktop ci
npm --prefix dash-desktop run build
for cases in 500 100000 300000
do
  for batch in 1 64
  do
    node dash-desktop/dist/scripts/benchmark-case-scale.mjs "$cases" "$batch" || exit 1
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

The current application stores and loads a snapshot as one JSON array. Opening a detailed report decodes every result for the run. The bounded page timings above come from the benchmark’s reader. [Dataset storage and report loading](../../dash-desktop/lib/bench.cts)

Before exposing large imports, stream records into a normalized snapshot with per-case validation and duplicate detection. Keep a staged snapshot invisible until its full import succeeds. The scheduler can then read bounded pages and independently checkpoint each attempt. Serve status and summary grades from indexed counters or incremental aggregates, and load a page of results on request. Validate these changes through public import, cancellation, worker loss, restart and report navigation on the full workload. Increasing the importer limit alone would leave the existing full-snapshot and full-report reads on the interactive path.
