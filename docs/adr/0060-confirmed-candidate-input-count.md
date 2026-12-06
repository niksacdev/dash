# 0060. Grade a confirmed candidate response within its token budget

**Status** Accepted

Merged to `main` at `ad58a44`. [PR #66](https://github.com/niksacdev/dash/pull/66)

Extends the candidate token-count policy in [0011](0011-checkpoint-model-outcomes.md). That record continues to govern checkpointing, uncertain dispatch and judge token checks.

Two local Quick comparisons ended with an ordinary end-of-sequence response. LM Studio's final input counts were 395 and 216 against preflight counts of 394 and 215. Both cases had an active context of 131,072 and an output allocation of 8,192. DASH retained the responses and marked the runs failed. A fresh synthetic valve task on the same live runtime reproduced the difference at 175 checked and 176 reported. The runtime supplied no evidence identifying the extra token.

For a new LM Studio candidate response, require the same model and rendered-template fingerprint check before dispatch. If final input is exactly one token higher than preflight, the runner may grade the answer when the runtime reports end of sequence or a stop string, visible content, and a positive whole output count within the allocation. The reported input must fit any explicit input cap, and the entire reserved output must still fit beside the reported input in the verified active context. Store both counts and the decision with the response. Case detail explains the difference. The operator's pinned checks decide its quality.

Strict equality preserves the earlier reproducibility rule but discarded two completed, affordable answers. Treating every discrepancy as advisory would admit uncharacterized accounting differences. The bounded exception covers the two observed cases. It retains the earlier policy for absent measurements, other discrepancies, failed or partial responses and judge requests. Existing runs and grader receipts keep their original outcomes.

The independent product and technical review requested a shared case-detail explanation and verification of the raw runtime stop reason and complete output reservation. The [SDK regression](../../packages/service/test/token-budget.test.cts) exercises both counts using synthetic evidence and simulated LM Studio transport. The [guardrail tests](../../packages/service/test/guardrail.test.cts) cover hard cap boundaries and missing evidence. [Operator guide](../reader/src/results.md#inspect-a-cases-token-counts)
