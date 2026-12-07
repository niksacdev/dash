# 0105. Share local execution capacity across agent dataset runs

**Status** Proposed

An evaluation engineer needs to compare two agent releases across two large datasets on one machine. Previously one active run owned the workspace, a memory estimate could serialize deployed agents, and queue creation scaled with the complete dataset before the first request. A running label also failed to distinguish a local wait from a deployment acknowledgment.

Extend [local case concurrency](0102-local-case-concurrency.md) with independent run ownership and one bounded scheduling pool. Allocate up to four observations for agent datasets in automatic mode, with one in-flight case per candidate per run. An explicit manual ceiling applies across runs. Preserve independent sessions, immutable release identities, dispatch checkpoints and per-run cancellation. Keep local model inference subject to its runtime and host budget.

Reuse Effect and the workspace SQLite database. Window durable queue entries and read case bodies by key. A broker would add installation and failure recovery work to a local deployment. An unbounded promise per case would consume local memory and transfer the queue to the agent host. A Pi acknowledgment establishes receipt. Display host-reported status and tool events separately from the local queue. A saved run row opens its own monitor or report.

DASH limits overlapping run ownership to deployed-agent datasets. Quick compare and local model runs keep exclusive workspace use for their local runtime and device measurements. A later change in Developer settings applies to new runs. Simultaneous runs share the lowest workspace ceiling pinned by any of their active queues. Requests already processing can finish before a lower limit takes effect.

All batches share the Effect queue store and semaphore in the owning process. Each lane offers its first 32 ordinals before starting, replenishes its own page as cases are claimed, and removes completed queue entries. The immutable case list and final results remain in SQLite. Offers commit individually so the queue holds no open write transaction while another run needs to checkpoint through the service connection. A second profile cannot acquire the same workspace database. Cancellation waits for already-dispatched calls to settle and releases only the selected run’s queue.

Keep case inputs, original grader evidence, pagination and external sync boundaries explicit. Use an isolated profile and simulated endpoints for high-volume measurements. Report queue delivery, service execution and real deployment inference separately.

[Dataset execution](../reader/src/dataset-runs.md#choose-case-concurrency) · [Recorded progress](../reader/src/results.md#follow-an-active-case) · [Scale measurements](../reviews/dataset-scale.md)
