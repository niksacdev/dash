# 0086. Put the operator’s next decision first

**Status** Accepted

The maintainer requested a clearer workbench that prioritizes evaluation choices, results and actionable agent findings. The reviewed implementation was adopted on main in [PR #101](https://github.com/niksacdev/dash/pull/101), at [d74ba46](https://github.com/niksacdev/dash/commit/d74ba46dd19c7c2432b7b7449e820be43771723f).

Extends [domain-first Overview](0019-domain-first-overview.md), [Agent EvalBench](0078-agent-evalbench.md) and [verification of agent improvements](0085-verify-an-agent-improvement.md).

## Context

An operator testing a new agent release needs to select a case, understand the scored answer, and decide what to change. A large introductory tour displaced launch controls. On small windows the second candidate appeared below a full answer and its graders. Shell rules also positioned internal finding headers as though they belonged to the app toolbar.

## Decision

Place the three evaluation entry points, saved drafts and recent runs before the existing capability tour. Show the business purpose and hosting of a deployed agent alongside its selectable versions. Show a finished report’s recorded verdict before responses, with a compact comparison before stacked answers. Lead finding details with their target, observation and next test. Retain full identities and reviewer evidence in the source disclosure.

Use native system typography, neutral canvas and control surfaces, a distinct focus ring, and yellow for primary actions. Compact windows use the same named navigation links in a native popover. Scope layout rules to the shell elements that own them.

## Alternatives and consequences

A denser permanent icon rail saved horizontal space but left several destinations visually indistinguishable. Duplicating navigation in a separate mobile menu would introduce a second set of focus and routing contracts. The popover adds one action when changing pages on a narrow screen. Moving the tour below recent work makes instructional content available after launch and resume actions.

## Evidence and verification

Review launch order, stored scores, case evidence, named navigation and focus return in the real Electron renderer in both themes. A compact case compare reads the same saved score, eligibility and missingness as its full lane. [Desktop entry-point checks](../../dash-desktop/test/desktop-smoke.cts) and [operator guide](../reader/src/index.md).

[0087](0087-overview-welcome-tour.md) moves the capability introduction into the Overview welcome dialog and replaces its photographic presentation with animated diagrams.
