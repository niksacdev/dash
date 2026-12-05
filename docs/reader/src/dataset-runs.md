# Run a dataset

Choose **New run ▾ → Dataset run**. When using a prompt variant, select **Business outcome** or **Review prompt** in the step row to revisit it. **Set up evaluation** returns to your model and grader choices. The launch button inside setup dispatches the evaluation.

Opening a new Dataset run checks the snapshot’s graders before the setup form appears. Use **Save draft** to retain the snapshot, model roster, graders, token budgets and weights. Resume it from Workbench → Drafts. [Save and resume an evaluation](models.md#save-and-resume-an-evaluation)

Use **Weighted scenario rubric** in the shared grader controls to allocate points and set mandatory thresholds across the snapshot. [Choose and weight criteria](graders.md#weight-a-scenario-rubric)

Choose this workflow when you want to ask the same questions again after changing a model, prompt or grader. One run can use one or two candidates. To test a deployed agent, choose **Agents** in the **Model and agent roster**. Select two published releases of the same flow to compare their answers and tool traces across the snapshot. [Select agent versions](agents.md)

When a grader needs an expected answer, setup checks coverage across the selected snapshot. Each row supplies its own verified answer or facts. Setup names examples of missing cases so you can correct those rows in a new dataset version. [How case answer keys work](graders.md#supply-a-case-answer-key) Complete missing rows in a new dataset version, or select a grader whose rule can be applied to the task and response alone. Review **Verdict coverage** to see which check applies to each selected candidate. DASH verifies native decision-server availability before candidate inference.

## Run a bundled scenario

1. Open **Dataset run**. Choose **Earnings release capture** for financial extraction or **Incoming inspection triage** for manufacturing, then verify the dataset snapshot and split.
2. Review the authored inputs and scenario grader. Use the saved case prompts for a baseline. **Test a prompt variant** is for an intentional change to the prompt.
3. Open **Choose graders** beside the Model roster. Select a saved version and choose **Attach and return to Dataset run**. **Selected graders** shows the pinned versions for this snapshot. Use **Change** to replace a version or **×** to remove it. Each case keeps its own input and held-out grading evidence. When you switch snapshots, you can open the new snapshot’s grader catalogue immediately. Run evaluation becomes available once DASH verifies its grading options.
4. Select one or two connected models in the **Model roster**, check the **Starting line**, and choose **Run evaluation**. With five cases and two candidates, expect ten candidate responses on a completed run. **Automatic checks** and the optional **Design graders** action appear in the same place as in Quick compare. [Choose a grader](graders.md)
5. In the completed run, inspect **Business outcomes** and **Cases**. In the Manufacturing example, check the active drawing, its limits, and the part disposition. A plausible measurement alone cannot justify release against an older drawing.

## Compare a change

Choose **Start next iteration** from the saved run to reopen its setup. When you launch, **Run history** groups the new version with the original baseline. Keep the same case IDs, snapshot, split and grader revisions when comparing a new candidate. When testing a prompt revision, hold the candidates and grader revisions fixed. Run history retains the selected versions.

DASH checks the selected cases before sending any candidate request. It then starts one worker per selected model, up to two in a run. Each worker follows the snapshot’s case order and finishes grading its answer before it takes its next case. For example, LFM3 can start its second inspection while Gemma is still waiting for its first answer. A shared runtime controls when each request gets compute time.

Stopping a run asks both workers to stop. If DASH loses a connection or closes during generation, open the case trace to see which answers were saved and where the outcome is uncertain. Inspect the runtime before choosing **Rerun case**. A rerun creates a linked run using the original pins. [Read scores and timings](results.md)

For a scene comparison, see [Attach and grade visual evidence](visual-evaluation.md).
