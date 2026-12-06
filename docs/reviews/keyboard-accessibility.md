# Keyboard access across evaluation workspaces

A receiving inspector can choose a saved case, move between candidate selection and grading, save unfinished work and return to the outputs of a prior evaluation by keyboard. The originating control still owns submission, model dispatch and any confirmation.

| Surface | Finding and acceptance |
| --- | --- |
| First visit | The modal tour made the underlying page inert. Its visible scene title now provides a level-one heading. Escape returns focus to the tour opener. |
| Workspace chrome | Repeated navigation links preceded the current task. From the start of the page, Tab can reach the workspace or a list of available actions directly. Both actions have a visible focus indicator. |
| Quick compare, Agent EvalBench and Dataset run | Native buttons activate with Enter or Space. On a focused stage button, arrows move focus among unlocked stages. Enter switches stages. The action list uses the actual available controls for the current workspace and draft. Focusing Save or Execute makes zero inference requests. |
| Reports and trace | In the action list, R focuses the saved candidate outputs and E focuses the score disclosure. Opening that disclosure requires a separate activation. The shared journey viewer on Developer and in saved agent cases leaves modified navigation keys available to the platform and assistive tools. |
| Keyboard conflicts | Only the focused shortcuts list handles its displayed letters. The focused New run list and stage navigation own their movement keys. Editable fields, choices in another widget, modified events, composition and held keys keep their original behavior. |

## Verification

The Electron smoke test uses Chromium keyboard input to operate the native popovers, move focus, select an evaluation workspace, traverse eligible stages and inspect a saved report. It checks Escape restoration, a disabled stage, ordinary editor input, modified events and the difference between focusing a control and activating it. The catalogue regression opens two rubrics, dismisses Shortcuts and New run with Escape, and checks both remain expanded. Escape on one rubric closes that disclosure and keeps focus on its button. The saved report tests run at 1280, 390 and 320 CSS pixels. The existing tour and trace tests exercise their actual renderer entry points. [Keyboard regression](../../dash-desktop/test/keyboard-window.cts)

An isolated Electron profile replayed eight bundled earnings cases without contacting a model. axe-core 4.10.3 scanned the first-run tour, Overview, Quick compare, Agent EvalBench single case, Dataset run, the saved report and its open shortcuts list at 1280 pixels in light mode and 390 pixels in dark mode. The rulesets covered WCAG 2.0 and 2.1 A and AA plus axe best practices. The original modal triggered the heading best-practice rule. The updated screens returned zero violations in those 14 scans. Chromium’s accessibility tree exposed the named output and scoring actions. At 200% Electron zoom, the report fit the 640 CSS-pixel viewport and the shortcuts stayed on screen. A spoken VoiceOver or NVDA session, Windows and Linux execution, and application-wide WCAG conformance remain outside the verified coverage.
