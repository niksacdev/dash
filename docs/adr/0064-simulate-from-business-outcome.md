# 0064. Generate simulated requests from the business outcome

**Status** Superseded

Adopted on 2026-12-04 in [PR #75](https://github.com/niksacdev/dash/pull/75) at `c2726ae`.

Extends [ADR 0061](0061-real-world-prompt-simulation.md). An operator previously had to prepare a clean draft before discovering the simulation controls, and could reach model selection without measures for the challenge they introduced.

Place the challenge choices in the first Quick compare step. For an exact bundled starter, use the pack’s reusable, scenario-specific business checks. For a custom objective, run the domain expert and metric auditor alongside the implementer, grounded in the original public record. Explicit operator criteria take precedence. Review a single draft showing the candidate request, separately sourced business measures and per-answer checks for the selected challenges. Keep ordinary prompt generation and manual metric preparation available. Preserve successful partial work when a planning call fails.

Give only the generated text ranges a label and a color in the editable review. On load, reassemble their offsets into the recorded order and verify the composition digest and immutable public-record suffix against the original task. Older or inconsistent annotations fall back to the full request editor. A newly worded direct request has its own label when ambiguity is off. The operator can see the public evidence separately, revise each addition, or ask for a different draft. The author of a variant can identify where a change was made. A single candidate answer can demonstrate that it honored the relevant evidence. Comparing a clean and simulated run is still necessary to measure the change in performance.

Keeping the controls on the review screen alone would leave the first step undiscoverable. Guessing which words describe noise after generation could highlight a fact in the authoritative source. See the [scenario and acceptance checks](../reviews/outcome-workflow.md#simulate-a-request-from-the-business-outcome).

[ADR 0065](0065-sequential-quick-prompt.md) supersedes the parallel prompt and criteria steps for new evaluations. The original contract remains relevant to historical runs.
