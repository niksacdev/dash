# 0098. Scope evaluation shortcuts to the focused control

**Status** Proposed

An evaluator needs to move from a long case to its next action, compare candidate evidence and save a draft by keyboard. A shortcut that submits while someone types a case or uses a screen reader could change an evaluation. This extends [accessible run help](0069-accessible-run-help.md) and [shared evaluation stages](0094-guided-evaluation-stages.md).

Use native buttons, a native dismissible popover and the existing shared stage and trace controls. The first two Tab stops bypass the navigation. The shortcuts list advertises the actions available on the current screen. Its letters move focus to an existing control. Enter or Space activates that control through its original handler. A stage button supports Left, Right, Home and End while focused. The popover lists use Up, Down, Home and End. Modified, repeated and composing input stays with its owner. Keep the normal Tab order available.

Global accelerators would need separate conflict management for each operating system, keyboard layout and assistive tool. A command-palette dependency would add another command registry and release dependency for six focus destinations. The native popover already supplies dismissal, focus restoration and accessibility semantics. The renderer adds only discovery, available destinations and scoped movement. Use the maintained axe scanner during audits alongside actual Electron keyboard tests. [Acceptance and findings](../reviews/keyboard-accessibility.md) · [Operator instructions](../reader/src/first-run.md#use-the-keyboard-in-a-run)
