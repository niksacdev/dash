# 0067. Award credit for independent facts

**Status** Accepted

Adopted on main in [PR #79](https://github.com/niksacdev/dash/pull/79) at `ee5ceb2`.

Extends [weighted scenario rubrics](0047-weighted-scenario-rubrics.md) and [reviewable G-Eval instructions](0059-geval-instructions.md). A receiving inspector's answer identified the governing drawing but misstated its limit. The saved judge awarded zero while its explanation acknowledged the correct revision. The existing generic rubric described both binary and proportional grading without fixing the units of credit.

Allow two to six independent, equally weighted checkpoints on a G-Eval rubric. Review the list before launch and pin it with the judge, evidence scope and rubric revision. Invoke the existing Opik metric for each checkpoint, carrying the same candidate answer and permitted supporting evidence. Award the fraction supported. A missing reference or unusable judge verdict leaves the measure unscored. The pass threshold operates on the earned fraction. Keep an indivisible release decision binary. When the output is structured and the reference is verified, the revised active drawing rule grades the four facts with local comparisons.

Inferring a new score from an old rationale would change a published result. A second judge call per fact can cost more than one holistic assessment. The setup discloses this cost and lets the operator choose the applicable scoring method. Existing revisions remain available. The report separately identifies each model's answer, the expected condition, earned credit, threshold and recorded judge evidence. Status and run actions form separate groups with space before the following section.

[Acceptance cases and review](../reviews/grader-library.md#give-credit-for-independently-verifiable-facts) · [Operator instructions](../reader/src/graders.md#score-independent-facts)
