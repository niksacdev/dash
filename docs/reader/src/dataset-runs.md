# Test the same decision across many cases

<a id="run-a-dataset"></a>
A model can catch an oversized part and still hold a part exactly on its permitted limit. Test both before deciding whether it can help a receiving team. A dataset run gives one or two models the same saved set of cases and records an answer and grade for each.

**Models and datasets** · [Choose an occupation](#choose-an-occupational-dataset) · [Compare a change](#compare-a-change)

## Choose an occupational dataset

Open **New run → Dataset run**. **Define outcome** starts with **GDPval work samples**, grouped by Manufacturing, Automotive and Financial Services. The default collections contain one industrial engineering question, two automotive purchasing questions and one financial analysis question. Choose **Original GDPval assignments** to evaluate the published requests instead. Choose the occupation whose work you want to assess. Review the source cases, the evidence a candidate will receive and which published criteria DASH can score for each assignment. A saved snapshot identifies the exact cases entering this comparison. [GDPval assignments and scoring scope](datasets.md#try-a-published-gdpval-task)

Choose **Use a saved dataset** when repeating an earlier measurement or evaluating your own cases. Under **Choose a snapshot**, select the saved version to open its scenario and scoring controls. The development fixtures are useful for checking the pipeline. The five incoming-inspection records belong to that fixture and have their own scenario rules. If you replay its saved answers while editing a setup, DASH lets you save the draft, discard it or stay before the replay starts.

<a id="run-a-bundled-scenario"></a>

## Evaluate a saved snapshot

1. Select the snapshot and check its name, version, split and case count. For a first run use the saved case prompts.
2. Under **Choose models**, select one or two models. For an agent batch, select the deployed releases under **Choose agents**. Open **Choose graders** to review the checks and selected versions for the run.
3. Inspect scoring coverage before starting. A rule that compares a value with a known answer needs that value for each case it scores. If an expected drawing limit is missing in an inspection dataset, correct the row in a new snapshot or choose a rule that can use the available evidence. [Choose a grader](graders.md#match-a-grader-to-the-claim)
4. Under **Execute**, verify the snapshot, candidate destinations and grading plan. Five cases and two models produce ten answers when all complete. [Sync and sharing settings](opik.md)
5. In the report, inspect the saved responses and case scores. For an inspection, compare the release or hold decision with the active drawing and measurement. False releases and unnecessary holds have different consequences for the receiving team.

## Compare different wording on the same assignment

Under **Define outcome**, select a GDPval collection and choose zero or more wording conditions separately for each task. Each published case retains its own selected criteria and point weights. Review the occupation agent’s wording, approve the pairs and run your candidates against that snapshot. Compare each candidate with itself on the published control and reviewed variation. [Prepare paired GDPval cases](datasets.md#test-wording-on-one-task-at-a-time)

## Compare a change

The first run is the baseline. From its report, choose **Start next iteration**. To compare models, keep the cases, prompt, references and graders fixed. To test prompt wording, keep the model and grading rules fixed and use **Test a prompt variant**. Compare the same cases in **Run history** and inspect any that changed from pass to fail. [Read a comparison](results.md#track-improvement-across-runs)

DASH can send requests to both models concurrently. A shared server may still make one wait. If a run stops partway through, inspect the saved case trace and confirm whether the runtime finished before choosing **Rerun case**. The rerun links back to the original. For a deployed agent, choose **Agent EvalBench → Dataset** to test its answers and tool calls against a snapshot. [Evaluate an agent](agents.md)

## Choose case concurrency

Open **Developer → Case concurrency** to choose how many dataset cases may run at once in this workspace. **Automatic** uses the computer’s processors, available memory and reported prediction slots for local model inference. For deployed agents, DASH can observe up to four requests across active dataset runs. Each comparison can send one case to each of its two agents at the same time. The agent host controls when inference begins. Select **1 case**, **2 cases**, **3 cases** or **4 cases** to set the workspace ceiling yourself. The setting applies to subsequent dataset runs, including runs against deployed agents. Each agent keeps its full tool session for a case.

When two agent datasets overlap, they share the lower of their saved workspace ceilings. Quick compare and local model runs use the workspace exclusively. The report records the limit used for that run. To tune it, use the same dataset, model revision, settings and graders. Compare time to the first answer and the whole batch, then inspect paired scores and truncated responses. A shorter batch can still mean a slower individual response. Stopping a run closes its queue while DASH finishes observing its active requests. Other active comparisons keep their own queues. Reopening an interrupted run shows saved answers and flags any dispatch whose final answer could not be confirmed.

Open **DASH case concurrency** in the run to see the workspace setting, the effective ceiling for each candidate and its source. A ceiling limits simultaneous cases. Only an endpoint response establishes that the endpoint rate-limited a request. [Read performance measurements](results.md#separate-candidate-and-harness-measurements)

### Follow a live agent comparison

The monitor shows the number of input cases, selected releases and planned executions. One invoice sent to two releases counts as two executions. Each release shows its latest reported model turn, tool call or retry when the host supplies those events. A turn start means Pi entered that turn. Its duration can grow before the next observable event.

The status reply time measures contact between DASH and the agent host. A recent reply during a quiet turn means the host still answers status requests. A failed or rate-limited check displays its retry separately from the last observed work. Grading starts after an answer is available.
