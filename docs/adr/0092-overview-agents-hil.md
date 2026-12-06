# 0092. Show agent evaluation separately and identify HIL as planned

**Status** Accepted

The maintainer requested a distinct agent comparison on Overview and a HIL heading with a planned-feature label beneath it. The model-only introduction led an evaluator past Agent EvalBench, while the previous hardware heading obscured what DASH would contribute.

Keep Quick compare and Agent EvalBench as separate launch choices. Place the agent example beside the model comparison in the tour. Give Pi and Hermes the same commissioning packet, compare their answers and inspect tool calls when their hosts report them. A compatible endpoint can also expose two releases of one agent. A passing tool call alone cannot establish that the agent gave the correct answer.

Place HIL after the available workflows and before the project links. Show DASH setting a target and observing the result of the physical controller and simulated motor loop. Label the slide **Planned Feature** directly below **HIL**, including in its accessible announcement. A launch action would imply that a hardware connector ships today.

This updates the fixed slide positions in [0019](0019-domain-first-overview.md) and extends the [Overview welcome tour](0087-overview-welcome-tour.md). Folding agents into the model diagram would hide the tool evidence an evaluator needs to inspect. Both comparisons reuse the existing tour and launch routes. [Electron verification](../../dash-desktop/test/overview-tour-smoke.cts) · [Implementation review](https://github.com/niksacdev/dash/pull/111)
