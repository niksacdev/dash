# Test the same decision across many cases

<a id="run-a-dataset"></a>
A model can catch an oversized part and still hold a part exactly on its permitted limit. Test both before deciding whether it can help a receiving team. A dataset run gives one or two models the same saved set of cases and records an answer and grade for each.

**Models and datasets** · [Choose an occupation](#choose-an-occupational-dataset) · [Compare a change](#compare-a-change)

## Choose an occupational dataset

Open **New run → Dataset run**. **Define outcome** starts with **GDPval work samples**, grouped by Manufacturing, Automotive and Financial Services. The assessed collections contain one industrial engineering assignment, two purchasing assignments and two financial analysis assignments. Choose the occupation whose work you want to assess. Review the source cases, the evidence a candidate will receive and which published criteria DASH can score for each assignment. A saved snapshot identifies the exact cases entering this comparison. [GDPval assignments and scoring scope](datasets.md#try-a-published-gdpval-task)

Choose **Use a saved dataset** when repeating an earlier measurement or evaluating your own cases. Under **Choose a snapshot**, select the saved version to open its scenario and scoring controls. The development fixtures are useful for checking the pipeline. The five incoming-inspection records belong to that fixture and have their own scenario rules. If you replay its saved answers while editing a setup, DASH lets you save the draft, discard it or stay before the replay starts.

<a id="run-a-bundled-scenario"></a>

## Evaluate a saved snapshot

1. Select the snapshot and check its name, version, split and case count. For a first run use the saved case prompts.
2. Under **Choose models**, select one or two models. For an agent batch, select the deployed releases under **Choose agents**. Open **Choose graders** to review the checks and selected versions for the run.
3. Inspect scoring coverage before starting. A rule that compares a value with a known answer needs that value for each case it scores. If an expected drawing limit is missing in an inspection dataset, correct the row in a new snapshot or choose a rule that can use the available evidence. [Choose a grader](graders.md#match-a-grader-to-the-claim)
4. Under **Execute**, verify the snapshot, candidate destinations and grading plan. Five cases and two models produce ten answers when all complete. [Sync and sharing settings](opik.md)
5. In the report, inspect the saved responses and case scores. For an inspection, compare the release or hold decision with the active drawing and measurement. False releases and unnecessary holds have different consequences for the receiving team.

## Compare different wording on the same assignment

Under **Define outcome**, select a GDPval collection and choose a condition separately for each task. Each published case retains its own selected criteria and point weights. Review the occupation agent’s wording, approve the pairs and run your candidates against that snapshot. Compare each candidate with itself on the published control and reviewed variation. [Prepare paired GDPval cases](datasets.md#test-wording-on-one-task-at-a-time)

## Compare a change

The first run is the baseline. From its report, choose **Start next iteration**. To compare models, keep the cases, prompt, references and graders fixed. To test prompt wording, keep the model and grading rules fixed and use **Test a prompt variant**. Compare the same cases in **Run history** and inspect any that changed from pass to fail. [Read a comparison](results.md#track-improvement-across-runs)

DASH can send requests to both models concurrently. A shared server may still make one wait. If a run stops partway through, inspect the saved case trace and confirm whether the runtime finished before choosing **Rerun case**. The rerun links back to the original. For a deployed agent, choose **Agent EvalBench → Dataset** to test its answers and tool calls against a snapshot. [Evaluate an agent](agents.md)
