# 0079. Draft before asking for more information

**Status** Accepted

## Operator problem

A coordinator typed a commissioning task, clicked Generate and saw another text box asking what decision to make. The previous release offered an alternative button to continue, but it disabled Generate and moved keyboard focus into the answer box. Even when the public records supported drafting, the operator still had to decide how to dismiss a planning question.

## Decision

Open prompt review from a single generation action in Quick compare and Agent EvalBench single-case. Preserve the operator’s explicit task and available records. For an implicit task, use the existing planner to select a focus grounded in that case. For text with insufficient context for a defensible expansion, retain the operator’s words and identify their origin. The review itself is where the operator can refine the request.

Apply each selected simulation condition the source supports. Explain omissions beside the editable prompt. Keep that explanation, private reference answers, unsent replies and grading criteria outside the candidate request. A real planning service failure retains its own error and recovery. Prompt generation and success-criteria generation remain separate actions.

## Alternatives and trade-offs

The optional second form in [ADR 0076](0076-infer-quick-task.md) made clarification possible but added a step even when the operator wanted a first draft immediately. Always supplying a plausible missing detail could give the prompt a wrong part number, record or approval. Leaving that uncertainty visible in an editable draft lets the operator decide whether it matters. Cases with sparse context may exercise fewer challenges than originally selected.

## Verification

[Single-case acceptance scenarios](../reviews/outcome-workflow.md#plan-the-workplace-situation-before-writing-a-variation) · [Operator guide](../reader/src/models.md#simulate-real-world)
