# 0091. Distribute DASH platform defaults in a public bootstrap catalogue

**Status** Accepted

Adopted on main at `089b1993` through [PR #107](https://github.com/niksacdev/dash/pull/107).

Extends [GDPval samples](0089-gdpval-industry-samples.md) and [versioned occupational experts](0090-occupational-experts.md).

## Decision

A new operator can reproduce the shipped agent and starter catalogue from a checkout and inspect a downloadable copy using SQLite. Keep one reviewable source for each agent instruction, domain fixture and public source pin. The build generates a public SQLite database from an explicit set of repository inputs. DASH opens it read-only for bundled definitions. Existing local revision stores own the operator's edits. The publishing job regenerates the public catalogue from the checkout in a fresh location.

Every claimed GDPval source must identify a verified task, source revision and occupation. Public task excerpts can inform a hypothesis about an occupation. Published rubric points require the corresponding source item. DASH authors identify their own examples and scoring anchors as such. The grader-design agent uses the Opik G-Eval task introduction and evaluation criteria for semantic rubrics, with observable anchors and evidence the operator can verify. Exact checks use their existing rules.

## Alternatives and consequences

The existing Node SQLite driver, agent registry, pack decoders and Opik SDK cover the required interfaces. A hosted store would add credentials and an availability dependency to initial setup. Shipping a copy of an operator database would mix personal records with public defaults. Building from named public inputs makes publication reproducible and lets operators inspect the defaults offline. Fetching the full upstream benchmark would also require unrelated materials. The optional source download uses the existing verified row readers.

[Installation and source verification](../reader/src/first-run.md)
