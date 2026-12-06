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
