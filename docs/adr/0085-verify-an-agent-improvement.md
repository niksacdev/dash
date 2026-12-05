# 0085. Verify a proposed improvement against a saved baseline

**Status** Accepted

The maintainer requested a baseline and an improvement loop that measures the system under test across successive runs.

Extends [automatic trace review](0084-automatic-sync-and-trace-review.md), [improvement targets](0073-expert-log-improvement-targets.md) and [agent evaluation](0078-agent-evalbench.md).

## Operator decision

An SME needs to decide whether to adopt a change to an agent. A fast answer can still make the wrong business decision. Two telemetry sources can also report slightly different durations for the same tool-selection turn. Neither a timing difference inside one execution nor approval of a proposed experiment establishes that an agent improved.

## Decision

Keep the saved case, agent release, applicable grader versions, verified measurements and SME decision together. Group local and published measurements of the same pair of turns into one experiment. Retain each source’s values. Use a verified tool request and its later receipt to propose a bounded change to tool selection. A token count can include reasoning. Identify the measured work and leave its cause open.

Offer verification on the approved finding inside Expert Log. Reuse run history and the existing iteration workflow. Compare the saved baseline with an identifiable follow-up on matched case evidence and business checks. Display both traces and the observed change. Treat missing, unmatched and regressed business evidence explicitly. Keep an unsupported causal explanation out of the result. If the target is a grader, use an existing answer for assessment before spending more candidate tokens.

## Alternatives and trade-offs

A new experiment platform would duplicate the evaluation runner and make a reviewer visit another workspace. A suggestion with a link to a trace leaves the SME to remember which revision or metric to check. Matching existing evidence restricts the number of comparable cases but makes it possible to distinguish a measured improvement, a regression and a hypothesis still awaiting a retest.

## Evidence

In an isolated Pi commissioning run, one model turn selected a tool in 25,526 ms and another returned the answer in 4,380 ms according to the published spans. Its local measurements were 25,358 ms and 4,379 ms. The two sources identify one proposed tool-selection experiment. The packet disposition and lookup checks on that run do not establish how a future release will perform. [Acceptance cases and SME review](../reviews/expert-log.md#automatic-publication-and-trace-review)
