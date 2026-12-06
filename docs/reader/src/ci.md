# Run an evaluation from CI

Use a recorded earnings case to check whether the candidate interpreted the revenue unit correctly. CI can gate a change on the same case evidence and thresholds you inspect in the desktop. [Walk through the earnings case](first-run.md)

From the repository root, run `npm ci` and `npm run build --workspace @dash/service`. Use the repository’s `evaluate` script for the example below. Installing the packed service in another Node project also provides the `dash-evaluate` command. The foreground Node client uses the same run admission, scoring and saved report as the desktop. Give each concurrent CI job its own local profile directory. To reuse a desktop profile, close its window and quit DASH first. For a copy, use a closed profile or a SQLite online backup. Keep the profile and private request files outside source control. On macOS and Linux, put the profile in a directory only your account can enter, or give the profile directory itself owner-only access.

If a saved grader uses the historical Python Opik evaluator, set `DASH_OPIK_VENV` to the absolute path of its existing `.opik-venv` before running the root `evaluate` script or the installed `dash-evaluate` command. For a checkout at `/opt/dash`, the original environment is `/opt/dash/dash-desktop/.opik-venv`. The desktop and its `npm --prefix dash-desktop run evaluate` command locate that environment automatically.

## Replay a known decision

Save this request as `earnings.json`. The bundled earnings snapshot contains a synthetic release that states revenue in millions. The recorded answer for `rev-scale` reports 125,000,000 USD and passes the scenario check.

```json
{
  "mode": "dataset",
  "datasetId": "earnings-1efc717066e2d6bf262bdd0b8e761fade88487ca08bf1cb82543b86e9edaee9c",
  "candidateIds": ["fixture/replay-v1"],
  "caseId": "rev-scale",
  "animation": false
}
```

```sh
npm run --silent evaluate -- --profile ./ci-profile run ./earnings.json
```

For datasets above 500 cases the command reads the saved aggregate. It reports confirmed answers, passed and failed business grades, and missing grades across every assigned case. Individual prompts, answers and trace data stay in the local profile. If indexing was interrupted, the command finishes the aggregate from saved receipts. Unreadable evidence keeps the gate from passing.

A successful launch writes an admission event with a run UUID to standard error. The command waits for the run to finish, reads its saved report and writes one JSON summary to standard output. Remove `caseId` to evaluate the whole snapshot. The recorded candidate accepts an adjusted EPS figure as GAAP, so the full replay fails the CI gate. Both examples use bundled answers and deterministic scoring.

Reopen the original report by substituting its UUID below. This operation uses local evidence offline. Background trace review and automatic Opik publication resume when the profile opens in the desktop.

```sh
npm run --silent evaluate -- --profile ./ci-profile report RUN_UUID
```

## Run an approved setup

Supply the existing DASH launch fields, including the selected candidate IDs, pinned grader IDs and `approvedPromptId` for an approved prompt. A reference dataset supplies its own prompts. Use the `datasetId` of that snapshot and its selected scoring method. For a saved run, its exported manifest identifies the approved prompt, candidates, graders and snapshot. The launch request uses their IDs. Keep tokens and provider credentials in the profile or the configured runtime. Run discovery and review grading evidence requirements in the desktop before automating a live setup. A headless launch that needs operator consent to continue without judge scores stops at admission.

Use a fresh UUID as `launchRequestId` for each new evaluation and retain it across retries of that exact request. After a lost acknowledgement, inspect Run history in the same profile or resubmit the same request with the same ID. A changed setup needs its own ID.

| Exit | Meaning |
| --- | --- |
| 0 | Every expected candidate answer was recorded and every business grade in the saved report passed its threshold. |
| 1 | The saved run missed the gate. This includes failed, canceled, interrupted, ungraded, unsafe and incomplete evaluations. |
| 2 | The command, request, workspace, admission or saved report could not be used. Inspect the reported phase. |
| 130 / 143 | The client received SIGINT / SIGTERM and requested workspace shutdown. Check the run UUID or Run history for the last durable state. |

The JSON summary includes `fixture`, the DASH comparison verdict, expected and received answer counts, and passed, failed and missing business-grade counts. CI applies each threshold to every evaluated lane and case. A winner can therefore appear in a failed gate. Informational response diagnostics do not count toward the gate. An unavailable grade stays missing. Open the run in DASH for the individual scores, pinned evidence and trace.

The optional `inferenceDiagnostics` array identifies candidates by their one-based position in the report. Each entry counts confirmed answers and assigned cases. When recorded, it also counts reported length stops, measured output at or above the effective token reserve, structured-output checks and complete agent traces with observed tool outcomes. Each count has its own evidence denominator. For two candidates, `pairedVerdicts` gives gains, losses and unchanged threshold verdicts for the second candidate against the first, by one-based criterion position in the report. Each pair requires both verdicts on the same case. These diagnostics leave the CI gate unchanged.
