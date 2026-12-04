# 0061. Simulate real-world requests during Quick prompt review

**Status** Accepted

Adopted on 2026-12-04 in [PR #72](https://github.com/niksacdev/dash/pull/72) at `8735a65`.

Extends [separate prompt actions](0055-separate-prompt-actions.md) and [structured decision responses](0058-decision-response-contract.md).

The operator wants to test the original business decision under the imperfect conditions of a handoff. Reuse the optional proposal review. Add three independent variations to the candidate's request. The domain implementer uses a versioned simulation instruction. The domain expert and rubric continue to own the approved measures. A verified, labeled public record and checked structured bindings stay with the case. A proposed mistaken belief is spoken by the requester and paired with its contradicting source in review. The candidate receives the utterance and the original record. Each candidate uses the same approved prompt.

Replacing the business objective or dataset cases would break comparability. Appending the clean instruction could reveal what a terse request was intended to test. Mixing a new fact into the official record would change the correct answer. Preserve the clean baseline for another simulation, reject requests where the facts cannot be safely separated, and pin the selections and authoring revision on approval. A quoted source establishes provenance. The operator still checks whether that source contradicts the belief and whether the variant tests the intended goal. See the [operator workflow](../reader/src/models.md#simulate-real-world) and [acceptance cases](../reviews/outcome-workflow.md#simulate-a-real-world-request).
