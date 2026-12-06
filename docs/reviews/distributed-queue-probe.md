# Distributed case queue probe

A local Node experiment measured how quickly workers could finish one synthetic evaluation with five cases and two candidates. It used pg-boss 12.40.0 and PostgreSQL 18.7 on Apple Silicon. Each candidate request went to a loopback HTTP service that waited 250 ms. The experiment exercised queue coordination and recovery independently of the DASH runner.

## Fan-out, recovery and failover

The producer stored the run and its ten case records in the same PostgreSQL transaction as a pg-boss flow. The report job depended on all ten candidate-case jobs. Each Node worker accepted one case at a time. The measured window includes polling, the transactional enqueue, and report completion. [pg-boss flows](https://pgboss.io/api/jobs) · [Worker concurrency](https://pgboss.io/api/workers)

| One evaluation | Peak simultaneous calls | Provider submissions | Time to report |
| --- | ---: | ---: | ---: |
| One worker process | 1 | 10 | 6.528 s |
| Two worker processes | 2 | 10 | 3.512 s |

The second worker shortened this run by 3.016 s. A second checkout reproduction took 6.015 s with one worker and 3.545 s with two. On-device model throughput, host quotas and grading need measurements against the selected deployment before choosing its concurrency limit.

| Fault injected into one case | Queue deliveries | Provider submissions | Saved result |
| --- | ---: | ---: | --- |
| Kill the worker before recording dispatch intent | 2 | 1 | Finished in 4.019 s |
| Kill it after the provider answered, before saving the answer | 2 | 1 | Uncertain in 4.027 s |

The second delivery checked durable dispatch intent before calling the provider. An intent without a saved answer can also mean the first worker died immediately before submitting. The fixture reports uncertainty in that gap. A real adapter can resolve it when the provider supports lookup by stable attempt ID. [pg-boss delivery semantics](https://pgboss.io/introduction)

Two PostgreSQL processes on the same machine then used synchronous streaming replication with `synchronous_commit=remote_apply`. The primary acknowledged five queued jobs. The probe stopped it immediately, explicitly promoted the standby and connected a new client to its port. That client fetched and completed the exact five acknowledged job IDs. Automatic failover, network partitions, host or zone loss, and provider availability remain untested. A deployment that promises to survive host loss also needs independent failure domains, fencing of the old primary, and a tested way for clients to reach the promoted writer. [PostgreSQL standby and synchronous replication](https://www.postgresql.org/docs/18/warm-standby.html) · [Failover](https://www.postgresql.org/docs/18/warm-standby-failover.html)

## Reproduce

From the checkout, use Node 22.13 or newer, npm and Bash under an unprivileged account.

```sh
bash examples/distributed-queue-probe/run.sh
```

The script installs pinned packages in a fresh temporary directory. Set `PG_BINDIR` to an existing PostgreSQL 18.7 binary directory to use that installation. Both paths create private test clusters and use random loopback ports. The printed artifact directory contains `worker-results.jsonl`, `primary-result.json`, `standby-result.json` and the resolved package lock. The script stops its servers and removes its temporary clusters and dependencies on exit. [Launcher](../../examples/distributed-queue-probe/run.sh) · [Synthetic jobs and assertions](../../examples/distributed-queue-probe/probe.mts)

For a future shared evaluator, pg-boss permits queue admission and run evidence to share one transactional store. BullMQ provides dependency flows and stalled-job recovery, including a PostgreSQL backend alongside Redis. Temporal offers durable workflow history when workflows need longer-lived coordination and replay. All three still require a provider-side strategy for an external request that outlives its worker. [BullMQ flows](https://docs.bullmq.io/guide/flows/) · [BullMQ PostgreSQL backend](https://docs.bullmq.io/guide/postgresql) · [Temporal activity idempotency](https://docs.temporal.io/activity-definition)


## A hosted run from request to report

The present SQLite benchmark measures persistence. The loopback experiment above measures worker throughput. Neither measures HTTP admission under load. A hosted service should accept an idempotent request, durably record the run and its immutable snapshot and return the run ID. Expand a large snapshot into bounded batches of candidate-case jobs off the request path. Enforce a concurrency limit for each provider across runs.

Each worker verifies its attempt ID and checkpoints the candidate answer before grading or publishing traces. Store durable outcomes and their contribution to run totals once. A cache can serve a verified, versioned prompt or rubric. Use the durable record to determine whether a provider call was issued, an answer exists or a job is complete. A reconnecting client reads a summary and subscribes from a progress cursor. Publish compact counts and case IDs, and fetch answers and traces on demand. A hosted HTTP adapter can stream updates with server-sent events. The same underlying progress contract can serve the Electron renderer or a CLI.

The pg-boss experiment established a baseline for each candidate-case job, crash recovery and report dependencies. **DBOS** is a second candidate when the hosted service also needs durable multi-step execution and resumable progress streams. The TypeScript library uses a PostgreSQL system database. Its stream reader supports a starting offset, and its queues support concurrency limits. DBOS documents Conductor for automatic recovery across executors. Pin the deployment and exercise its recovery behavior. Workflow inputs and step outputs can enter the system database, so pass record IDs through the orchestrator and keep private answers, reference keys and traces in their owning store. [DBOS architecture](https://docs.dbos.dev/architecture) · [Queues and concurrency](https://docs.dbos.dev/typescript/tutorials/queue-tutorial) · [Stream offsets](https://docs.dbos.dev/typescript/reference/methods#dbosreadstream)

Choose one scheduler for a hosted deployment. Compare both candidates on the same ten-job fixture and then on representative datasets. Record admission p95 independently from time waiting for a worker, inference duration and time until a saved result is visible. Count provider submissions after a retry, duplicate completions, missed or repeated progress updates after reconnect, pending jobs at failover, and the storage writes per finished case. The production adoption gate includes provider capacity, failover across hosts and parity with DASH grading.

## A queue for concurrent cases on desktop and cluster

For independent cases, evaluate NATS JetStream as a durable work queue. A desktop host can start a pinned, platform-specific NATS server on loopback with private credentials and file storage. Multiple TypeScript workers pull from the same durable consumer. On a cluster the same workers can point to a replicated stream. A single local broker shares its machine's failure domain. A clustered deployment needs independent hosts, a quorum and an authoritative result store accessible to the workers. [JetStream](https://docs.nats.io/concepts/jetstream) · [Pull consumers](https://docs.nats.io/learn/jetstream/pull-consumers) · [Cluster replication](https://docs.nats.io/learn/topologies/jetstream-in-a-cluster)

Commit evaluation admission and a pending publication in the same workspace transaction. Publish the run, case, candidate revision and attempt identifiers. A worker checks its claim, requests the candidate response and saves the outcome before acknowledging the message. Redelivery after a committed outcome reuses that outcome. A worker lost after external dispatch and before saving the answer leaves an uncertain attempt unless the provider can reconcile it. Keep reference answers and trace bodies in the owning workspace. One cap across workers that share a model endpoint protects its capacity. Independent GPUs or model replicas can each have their own measured capacity. Keep a complete multi-turn session with one agent endpoint.

DBOS TypeScript 5.7.0 was also exercised against PostgreSQL 18.7 in a separate prototype for durable workflows. On two trials with the same ten 250 ms loopback requests, one worker took 6.810–6.860 seconds from submission to a durable report and two took 2.792–2.870 seconds. Resuming the progress stream at offset three returned the seven remaining receipts. After a worker died following a provider response, the dispatch record preserved one submission and an uncertain outcome. A different executor required an explicit recovery request in the test. These results cover workflow recovery on one machine. DBOS requires PostgreSQL. For installations that already maintain a step history and progress in DASH, a work queue has a smaller responsibility. [DBOS recovery](https://docs.dbos.dev/production/workflow-recovery)

### What a second inference slot changes

An independent local check sent five short decision tasks directly to a warm LFM3 1.7B instance in LM Studio on Apple Silicon. Effect 4.1.7 limited simultaneous HTTP requests. Temperature, seed, model, task text and scoring stayed fixed. Each task specified a one-word disposition. The in-process scheduler ran concurrency one, two, two and one in that order. These are model endpoint measurements under development-machine load. They exclude broker latency and full DASH grading.

| Simultaneous requests | Five-case batch times | Expected one-word decisions |
| --- | --- | --- |
| One | 40.7 s and 44.9 s | 4 of 5 in each trial |
| Two | 27.4 s and 28.6 s | 4 of 5 in each trial |

The shaft disposition case itself took 12.7–13.4 seconds with one slot and 14.7–16.3 seconds with two. Shorter time for the dataset can coexist with a longer wait for an individual answer. At a 1,024-token limit every batch missed the purchase-order exact match and one serial response hit the length limit. At a 128-token limit all twenty attempts hit that limit before producing visible answers. Track queue wait, time to first visible answer, completion time, truncations and paired scores separately. A larger representative workload is necessary to establish an acceptable quality margin for each model and deployment. [Effect concurrency](https://effect.website/docs/v4/concurrency/basic-concurrency)


### Packaged service inference check

A separate five-case evaluation used the packaged local service, a fresh temporary profile, a warm LM Studio LFM3 1.7B instance, a 1,024-token output ceiling and the exact-reference scorer. The automatic workspace ceiling was two and the instance advertised four prediction slots. DASH observed two simultaneous cases, five final answers and five exact-reference passes. This checks recording and attribution on a small synthetic fixture. The earlier direct-endpoint trials used a different request path and answer contract.

| Elapsed measurement | Observed |
| --- | --- |
| Total from execution start to terminal decision | 13.033 s |
| Wall time with at least one external adapter active | 12.629 s |
| Outside those adapter intervals | 0.404 s |
| Shaft decision · queue admission | 14 ms |
| Shaft decision · runtime-reported TTFT | 103.474 ms |
| Shaft decision · first visible output at the client | 4,649 ms |
| Shaft decision · client-observed request completion | 4,679 ms |

A synthetic overlap test separately measured a 60 ms total with 35 ms inside external adapters and 25 ms outside, including two different roles active at the same time. Judge throttling used a loopback HTTP service, with offline readback of candidate and grader receipts. These tests control the relevant failure and timing boundaries. A single live batch cannot establish a general speed or quality improvement.
