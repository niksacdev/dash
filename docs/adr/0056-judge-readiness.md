# 0056. Check pinned local judges before candidate inference

**Status** Accepted

Merged into `main` on 2026-12-03 at `1425b715`. [Merged PR #64](https://github.com/niksacdev/dash/pull/64)

This extends [independent grading](0046-independent-completeness-judge.md). Operators found a saved Opik rubric with a pinned LM Studio judge and no score. The runtime had failed while opening the judge. The model pin alone could not establish that a model served a grading request.

Check the actual grader versions for Quick compare, Dataset run and case reruns. Resolve generated rubrics under the existing run policy. Roll back provisional versions before starting network checks. Local chat judges must match their checkpoint registration. For LM Studio, check the loaded model with a synthetic one-turn template and the tokenizer. Native decisions use the existing native inventory policy, including their pinned alternate. These checks do not run inference. A chat-template check cannot predict that a future response will fit the context or will conform to the rubric.

Present affected judges and checks before sending candidate inference. **Fix setup** keeps the draft. **Continue without these scores** retains the pins and an explicit skipped-judge reason, runs the other checks, and leaves the unavailable grades missing. An unavailable saved pin remains selectable. A changed checkpoint identity blocks the run. Check candidate aliases against the live inventory for native decision judges too. Every new run checks again. Fixed responses can be reviewed separately with the pinned grader after the runtime is restored. A successful supplemental review can restore the reviewed verdict while the launch result retains its missing score. Never replace the judge automatically or turn a missing score into a zero.

A catalogue-only check would accept downloaded files which the chat runtime cannot open. Probing each grader by sending a real case would consume inference and expose case data. The chosen preflight spends a bounded local discovery and template check per distinct route. [Operator workflow](../reader/src/graders.md#when-a-judge-cannot-score)
