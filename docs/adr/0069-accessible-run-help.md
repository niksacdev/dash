# 0069. Make contextual help available during run setup

**Status** Accepted

Extends [shared run setup](0041-shared-run-setup.md) and [candidate inference settings](0068-candidate-sampling.md). An operator comparing two candidates needs to understand what a setting changes and recover when launch is unavailable using their preferred input device.

Keep labels, accepted ranges, selection requirements and blocking reasons visible beside the controls they govern. Reserve a named help control for optional explanations. Share it across run modes. Hover, keyboard focus and touch must reveal the same content. Escape dismisses help without changing the current input or moving the layout. Keep help inside the renderer.

Native title attributes are inexpensive but difficult to discover with touch or keyboard. Permanently expanding examples can push the actions below the viewport. A shared contextual help control adds a focus stop but keeps examples available on demand. Verify dismissal, pointer travel, control names and layout in Electron. [Operator scenario](../reviews/run-series.md#use-run-setup-by-keyboard-pointer-or-touch) · [W3C guidance](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html)

Accepted on 2026-12-04 after the accessible help controls and keyboard, pointer and touch checks reached the default branch. [PR #81](https://github.com/niksacdev/dash/pull/81)
