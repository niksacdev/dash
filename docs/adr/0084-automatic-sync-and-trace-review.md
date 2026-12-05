# 0084. Publish new evaluations and review their traces in DASH

**Status** Accepted

The maintainer requested automatic Opik delivery with a Developer setting to disable it, and trace-review agents that propose improvements for human review inside DASH.

Extends [Opik and offline runs](0002-opik-and-offline-runs.md), [Expert Log](0062-expert-log.md), [improvement targets](0073-expert-log-improvement-targets.md) and [tool call evidence](0083-tool-call-evidence.md). This changes the default delivery trigger and adds a local inference route for reviewing public case excerpts.

## Context

A commissioning agent found a signed revision C checklist, correctly recommended closure and said “No documents are missing.” Its disposition and tool-use checks passed. An SME needs to compare the wider claim with the actual register entry. Requiring the SME to publish the run, find the case in Opik and open a passing grade by hand makes that discrepancy hard to find.

## Decision

At launch, bind each new live evaluation to the configured Opik API, workspace and project if automatic delivery is enabled. Show the destination and disclosure in the shared run setup. The publisher sends the full pinned dataset, including held-out references and SME guidance, and the recorded results for the evaluated cases. Give each local workspace a persistent Developer setting. Disabling it pauses pending automatic deliveries. Enabling it schedules future runs. Older and paused runs can be published individually.

After the local run reaches a terminal state, publish with the existing resumable SDK operations. Reuse native dataset and prompt versions, experiment items, case traces, spans, measured usage and feedback. The recorded evaluation is available during an outage. A changed destination requires an explicit choice for an existing run. An interrupted delivery can resume against its original destination.

Run two versioned starter reviewers against saved case evidence. One examines claims against the public evidence available for the case. The other examines measured model turns or the calibration of a pinned score. After publication, read native spans and feedback for the exact saved trace and experiment. Validate their identities and source before making them available for local review. Review coverage identifies local and retrieved evidence separately.

For reviewer inference, send the local model bounded excerpts of the public answer, the identifiable public source record, published tool facts, measured timings and grading signals applicable to its check. Keep held-out answers, credentials, arbitrary tool payloads and private model channels outside the reviewer request. The candidate input never acquires the private answer key. Require real evidence citations for proposed changes. An answer can warrant a finding even if a different business check passed. Preserve a missing grade and partial tool coverage as observed. A reviewer with insufficient evidence can abstain. Store the exact target, reviewer identity, source and proposed retest for an SME in Expert Log. Human approval records a proposed follow-up and preserves the original score.

## Alternatives and trade-offs

An Opik-only queue would strand offline evaluations and lose the richer local tool receipt. Reviewing every historical run on upgrade would publish existing datasets unexpectedly and create an inference backlog. Automatically logging every passing score would crowd out findings that an SME can act on. New runs therefore use the background services by default. Existing runs retain an explicit review and publication path. The two local reviewers consume model capacity and can finish after the candidate run. The report exposes queue, review and delivery status separately.

[Operator acceptance cases and critic findings](../reviews/expert-log.md#automatic-publication-and-trace-review) · [Operator guide](../reader/src/opik.md)
