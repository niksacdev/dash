# 0097. Keep local evaluation evidence transactional and recover external work by operation

**Status** Proposed

DASH must be able to reopen a healthy verdict offline when a sibling run is damaged or a provider is unavailable. A runtime may have completed a request even when the caller timed out. Repeating that request could run a tool or bill the caller twice. An external archive going offline must not turn a local evaluation into a failed model answer.

## Storage decision

Keep SQLite in WAL mode as the desktop system of record. Use relational keys for run, case, release, grader and trace identity, structured JSON for versioned provider payloads, and blobs for local evidence frames. Preserve original observations and keep independently derived counts small. Materialize snapshot readiness counts in the same SQLite transaction as the data change so navigation reads scale with the number of snapshots. Preserve historical manifest bytes and confine an unreadable summary to its own history entry. Use an online SQLite backup or a closed profile copy for portability. A live WAL database can have committed data in its sidecar files. [SQLite use cases](https://www.sqlite.org/whentouse.html) · [SQLite backup](https://sqlite.org/backup.html)

PostgreSQL would become a candidate for a shared online service with concurrent writers on several hosts, independent access control and operational ownership. DuckDB merits a benchmark as a separate analytical reader if scans of years of history start interfering with case checkpoints. Either introduces migration, packaging and another data contract today. Retain the existing typed repository and IPC operations. A change of storage engine would also need to replace SQLite-specific views, triggers, JSON queries and recovery transactions. [PostgreSQL concurrency](https://www.postgresql.org/docs/current/mvcc-intro.html) · [DuckDB concurrency](https://duckdb.org/docs/stable/connect/concurrency)

## External operations

At each adapter boundary, establish what the last response actually confirms. Distinguish lookup, admission, observation of an admitted job, and publication of a saved result. Give each operation its own deadline and cancellation path. Preserve the provider’s admitted run ID across observation failures. Keep trace publication recoverable from durable checkpoints. Limit automatic requests to a failing destination and allow other destinations and local scoring to proceed. Cache immutable public reads under their source revision and verify their contents on use. A new evaluation requires a new candidate answer. [Timeouts and backoff](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) · [Circuit breakers](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker) · [Cache-aside](https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside)

The existing adapter registry, SDK configuration, SQLite job claims and source pins provide these boundaries. A process-wide retry interceptor would lose the distinction between a safe status GET and an inference submission. A general-purpose cache would require independent authorization and freshness policies for data already held in the workspace. Revisit a shared resilience library if multiple owners need the same policy and tests can establish equivalent operation semantics.

This extends [durable model outcomes](0011-checkpoint-model-outcomes.md), [domain dataset families](0012-domain-dataset-families.md), [provider prompt caching](0038-provider-prompt-cache.md) and the [public bootstrap catalogue](0091-public-bootstrap.md). The [production audit](../reviews/production-debt-audit.md) records regressions, measurements and test limits.
