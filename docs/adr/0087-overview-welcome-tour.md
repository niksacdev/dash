# 0087. Put the welcome tour on the first Overview visit and in its toolbar

**Status** Accepted

The maintainer selected this workflow on 2026-12-05.

A first-time evaluator needs an introduction. A returning evaluator needs a clear path to the next run. Nik requested a centered, illustrated tour on first use with an Overview-only control to reopen it, followed by the repository, author, license and getting-started guide.

The first successful Overview render opens a native dialog. A local profile preference records display at that point. Closing the window partway through counts as a visit. Returning to Overview or reopening the application leaves the workbench ready for use. The toolbar opens the tour at its first slide. A deep link to another workspace remains usable until the operator visits Overview.

Keep progression manual and give the diagrams brief animation and equivalent reduced-motion states. A permanent inline carousel competes with daily work. A dropdown in front of the dialog would add an extra action to get help. DASH has local profiles, so the one-time state follows the profile. When preference storage is unavailable, the open window can still remember the visit. Repository and getting-started actions use fixed destinations in the main process.

This replaces the carousel placement and photography requirements of [0015](0015-industry-carousel.md) and the presentation portion of [0017](0017-overview-controls-and-photography.md). It extends the capability sequence from [0018](0018-capability-diagrams.md), [0019](0019-domain-first-overview.md) and the workbench hierarchy in [0086](0086-workbench-reading-order.md). Earlier images and decision records remain in the design archive.

Verify first use, fresh and returning profiles, deep links, keyboard focus and slide controls in Electron. Check small screens and both themes, the final project destinations, and a complete tour with system motion reduction enabled. [Operator guide](../reader/src/index.md#open-the-overview-tour) · [Desktop verification](../../dash-desktop/test/desktop-smoke.cts)
