# Test the same decision across many cases

<a id="run-a-dataset"></a>
A model can catch an oversized part and still hold a part exactly on its permitted limit. Test both before deciding whether it can help a receiving team. A dataset run gives one or two models the same saved set of cases and records an answer and grade for each.

**Models and datasets** · [Run the scenario](#run-a-bundled-scenario) · [Compare a change](#compare-a-change)

## Run a bundled scenario

1. Open **New run → Dataset run**. Choose **Incoming inspection triage** or **Earnings release capture**. Check the dataset version and split. For a first run, use the saved case prompts.
2. In **Model roster**, select one or two models. Open **Choose graders** to attach the checks you need, then **Attach and return to Dataset run**. **Selected graders** shows the versions that will score this run. You can also create a check under **Design graders**.
3. Look at **Verdict coverage** before starting. A rule that checks a value against a known answer needs that value on every case it scores. If an expected drawing limit is missing, correct the affected row in a new dataset version or choose a rule that can use the evidence you have. [Choose a grader](graders.md#match-a-grader-to-the-claim)
4. Open **Execute** to review the selected snapshot, candidates and grading plan. Check the destinations and the data listed under **After this run**, then choose **Run evaluation**. Five cases and two models produce ten answers when all complete. To return to setup later, use **Save draft**. [Sync and sharing settings](opik.md)
5. Open **Business outcomes** and inspect individual **Cases**. For an inspection, compare the release or hold decision with the active drawing and the actual measurement. Review false releases and unnecessary holds separately. Each has a different consequence for the team.

## Compare different wording on the same assignment

In **Choose input → GDPval work samples**, choose a condition separately for each task. Review the occupation agent’s wording, approve the pairs and run your candidates against that snapshot. Compare each candidate with itself on the published control and reviewed variation. [Prepare paired GDPval cases](datasets.md#test-wording-on-one-task-at-a-time)

## Compare a change

The first run is the baseline. From its report, choose **Start next iteration**. To compare models, keep the cases, prompt, references and graders fixed. To test prompt wording, keep the model and grading rules fixed and use **Test a prompt variant**. Compare the same cases in **Run history** and inspect any that changed from pass to fail. [Read a comparison](results.md#track-improvement-across-runs)

DASH can send requests to both models concurrently. A shared server may still make one wait. If a run stops partway through, inspect the saved case trace and confirm whether the runtime finished before choosing **Rerun case**. The rerun links back to the original. For a deployed agent, choose **Agent EvalBench → Dataset** to test its answers and tool calls against a snapshot. [Evaluate an agent](agents.md)
