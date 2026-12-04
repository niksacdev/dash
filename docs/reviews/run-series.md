# Follow a model across runs

An operator wants to compare successive revisions of an inspection workflow, including a failed attempt. Open Run series from the Workbench sidebar, name a series, choose a recorded run and candidate as its baseline, then add the next saved candidate. Show the shared ID, model identity, an optional deployment label, pinned prompt, grading versions, timestamp, original outcomes and links back to the evidence. A two-lane run pins the chosen candidate. The operator can include its peer in the same action.

The product critic asked for explicit baseline identity and case coverage. The technical critic found that the existing transient Dataset baseline and its scenario pass counts cannot establish Quick compare equivalence. Quick cases can have different private expected answers even for the same prompt. Freeze compact original marks on attachment, compare only with matching case evidence and scoring conditions, and label missing measurements. Changed prompts on a fixed Dataset snapshot can be studied. Changes to Quick input or grading remain in the timeline. Membership is local and never initiates inference or an Opik export.

The operator specifically wants to know whether a later evaluation improved and how changing models affected the same use case. Show the chronological change in recorded scores and a separate same-task model comparison against the pinned lane. Identify changes to the candidate, deployment, prompt, delivered case input and recorded settings. Preserve mandatory-check failures even with a high weighted score. Show a missing comparison or a mixed result when the saved evidence requires it.

## Repeat a Quick compare from its report

An incoming-quality lead reruns the same inspection after reconnecting a judge. The original attempt may have failed. Run again opens the approved task at its starting line, with the original scoring policy and candidate order. Opening or saving setup spends no candidate tokens. Revise creates a prompt revision. The run ID on the revision screen offers a way back to the approved task.

The product critic identified two sources of drift. Prompt-level preferences can belong to another evaluation, and overlapping manually curated series can have different baselines. Resolve the first through the source run manifest and the second with a dedicated repeat series. The technical critic identified that a terminal receipt must reflect whatever actually completed. Record repeat intent with the queued child, then record candidate receipts at termination, including after an interruption. Preserve prior runs and their private evidence. Verify the report and History entry points, named draft round trip, both lanes, a failed source, and multiple successive repeats.

## Follow a first run and its versions in Run history

An incoming-quality lead runs two candidate models on a bearing inspection and revises the evaluation from its report. Opening **Run history** shows both runs under the original inspection. The first run has one **Baseline · v1** designation covering both candidates. Running again creates v2. Rerunning v1 after v2 creates v3 and records v1 as its source. Preparing, revising or saving a draft creates no version. An unrelated New run starts its own baseline, even when the task text is identical. A grader fixture has a separate labelled baseline. Replaying one of its cases creates a fixture version with its own evidence.

From either run's history row, open the original report and inspect the run version, original responses, grading configuration and source. Check the same path for a Dataset run and a rerun of one case, including the trace link in Expert Log. Keep a failed or interrupted attempt visible with its recorded status. Compare numerical scores only for eligible evidence and name the baseline candidate used for the comparison. Curated collections retain their existing membership, labels and independently chosen comparison candidate.

## Iterate on candidate sampling

Starting from a completed receiving-inspection baseline, open **Start next iteration**, keep its prompt, cases and graders fixed and try temperature 0.35, top-p 0.82 and top-k 17. Opening and editing the setup makes zero candidate inference calls. After dispatch inspect the actual candidate request, stored settings and linked version. Restore a saved draft, reset the filters and repeat. A private endpoint with unverified support cannot take an explicit override. A fixture cannot accept sampling.

The product critic requested a clear distinction between starting setup and dispatch, one profile for both candidates, and visible changes versus baseline. The technical critic identified a separate temperature constant in the verified LM Studio SDK path and the risk of identifying the candidate as the cause of improvement when sampling also changes. Check SDK, native and compatible transports and cover explicit zero, inherited filters, reset and an incompatible launch request ID.

## Use run setup by keyboard, pointer or touch

An operator starts a second inspection run to test sampling settings. They need to find models, understand what top-k changes, check how rubric weighting works and learn what blocks launch. Both Quick compare and Dataset run use the shared controls.

Keep the model search label and selection requirements visible. A hint can supply a practical example while the input keeps a persistent description of its valid values or availability. Hovering, focusing or tapping a help trigger must not change a model, modify a draft or launch inference. Verify dismissal with Escape, moving the pointer into the hint, touch activation and narrow layouts. Check that screen reader names identify the help topic. When a run cannot start, give the same reason beside the launch action that the dispatch guard used.
