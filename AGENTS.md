# Working on DASH

DASH is a local-first domain assessment workbench. Keep the domain, scenario, approved business objective, success measures, dataset snapshot, and run connected. Financial Services and Manufacturing are the first domain packs.

## Architecture

- Author application code in TypeScript. Use the existing Electron desktop shell, Node APIs and the official Opik TypeScript SDK. Compile application sources for distribution. Keep generated JavaScript out of version control.
- Before adding a workflow to a new screen, trace the existing operator path through its UI, typed service operation, review and persistence. Reuse those components and contracts. Extract the shared behavior when needed, and test both entry points. Document any domain requirement that justifies a different path.
- Quick compare and Dataset run share one launch UI for the Starting line, Model roster, grader selection and run action, and one report renderer. Keep automatic checks and selected grader versions visible in both modes and place **Design graders** directly below the automatic checks. Pass mode-specific evidence and rules into those controls. Reviews must walk both launch paths through selection, dispatch and the resulting report whenever either path changes.
- Exercise Discard, Back, and explicit Resume through the real window while generation is pending. A discarded request must never repopulate a new draft. Preserve successful parts of a parallel preparation when another part fails. Exercise regeneration after editing measures, bound inputs and the response schema. Validate annotation ranges against the original evidence and check that the legend remains visible at desktop and mobile widths.
- For an editable workflow with an asynchronous save, keep edits made after submission dirty. Verify that a delayed or failed save preserves them and that a saved setup retains its scoring choices after restarting.
- When a run opens a catalogue picker, test the round trip from that run. Return to the same draft with its selections intact after attach, cancel, Back and reload. A catalogue opened independently keeps its standalone actions.
- Keep labels, input constraints and disabled reasons visible. Verify optional help by keyboard, pointer and touch in both launch workflows. Check focus after dismissal, readable control names and narrow layouts before changing a shared interaction.
- Keep rendering and interaction in the renderer. Use the sandboxed preload to expose a narrow, typed IPC interface. The main process validates IPC requests, owns secrets and filesystem access, and coordinates the runner. The runner and domain scoring code must be exercisable without an Electron window.
- In Quick compare, test the exact order of operator actions and capture their outbound model inputs. Generating the candidate prompt must make zero scoring calls. The domain expert derives criteria from the original business objective and public record only.
- Use Opik's maintained primitives for datasets and their versions, prompt versions, experiments, traces, feedback and supported metrics. Check the installed SDK types and documentation before building a new integration. Keep any DASH-specific grading logic tied to a concrete domain requirement.
- Keep inference local to the selected runtime or connected endpoint. Record provider, model or agent revision, actual dispatched input, grader versions, model output, and available measurements. Use the measured evidence when comparing runs. A missing score or sensor reading stays missing.
- Evaluate an external agent through its owner-deployed inference interface. Verify the actual public case, isolated session, reported runtime and observed tool events. Keep host configuration and permissions with the agent owner, and preserve uncertainty when an action or completion was unobserved.
- Support disconnected runs. Show the Opik destination and scope before synchronizing recorded case data. Persist enough state to resume after an interrupted write and avoid duplicate experiments. Keep credentials and personal run databases out of Git.

## TypeScript and data contracts

- Enable strict compiler checks for migrated application code. Give domain concepts and IPC payloads named types. Use discriminated unions when the allowed operations or result shapes differ. Prefer the SDK's exported data contracts to handwritten copies.
- Treat network responses, JSONL, persisted JSON, and IPC inputs as untrusted data. Decode and validate these at their boundaries. Use `unknown` until narrowed. Avoid broad `any`, unchecked casts, and file-wide compiler suppressions.
- Before dispatching paid or local inference, check each selected grader’s evidence requirements against every case it will grade. Name any missing input in setup and validate it in the main process. Keep the expected answer out of candidate input.
- Give asynchronous operations explicit success, failure, and cancellation behavior. Keep candidate errors separate from grader, telemetry, and sync errors. Do not retry an inference call to recover a telemetry write. Checkpoint a validated final answer before optional usage or trace reads. Exercise process loss during enrichment and reopen the saved case.
- Review operator errors at the boundary that knows whether dispatch and persistence occurred. Test the message and its recovery action, including private provider text, missing measurements and uncertain completion.
- When a renderer depends on a new IPC response shape, test it against the last shipped response. Offer a full app restart for a known incompatible runner and a retry for a temporary read failure.
- Preserve old run records, selected immutable versions and public entry points when changing storage, language, or adapters. A refactor should leave evaluation results comparable.

## Planning, critique, and drift

- Start a substantive feature or architectural change by reading the relevant product specification, ADRs and current implementation. State the operator’s objective, a representative scenario, observable acceptance criteria, and assumptions. Update the existing spec or write a focused one when behavior changes. Straightforward fixes can cite the existing acceptance criterion.
- Before implementing a substantial change, ask an independent product critic to walk through that scenario. Have them challenge whether the feature improves a domain decision, whether the evidence can support the promised outcome, and what can be removed. Resolve findings against the spec.
- Use a technical critic for changes to scoring, data ownership, runtime boundaries, or external integrations. Check SDK reuse, migration and retry behavior, privacy, and the normal user entry points. Record material findings and their resolution in the PR or ADR.
- Recheck the original goal when implementation choices change and before calling work complete. Explain any remaining gap using a concrete example. A working build alone does not establish that a business outcome was achieved.

## Decision records and lineage

- Before planning a material product, UX or architecture change, read the [decision log](docs/adr/README.md) and the records it points to. Record durable choices about operator workflows, interaction patterns, runtime boundaries, data ownership, grading, privacy and reproducibility. Routine fixes that implement an existing decision can cite its ADR.
- In the same PR as the change, add the next numbered ADR and append a dated event to the log. Capture the problem, alternatives, chosen approach, trade-offs, evidence and review or implementation link. Identify which prior ADR it extends or supersedes, or mark it as the first decision on that topic.
- On acceptance, rejection, deprecation or replacement, append a new event and update the record’s status. Preserve earlier events and rationale. Link a replacement in both directions. The reviewer or agent completing a merge reconciles the log with the maintainer’s decision and verifies the implementation on the default branch. Do not infer acceptance from a working prototype.

## Verification and review

- Verify changes through their real entry points. Cover domain regressions with synthetic cases, exercise SDK serialization against an isolated service, and run Electron checks against a fresh test profile. Record which paths used real models, simulated transports, or a live service.
- For a shared Opik destination, verify object ownership and retry behavior using two independent local profiles. Native names can be workspace-wide even when a lookup accepts a project parameter.
- When changing a grader agent or rubric, calibrate it with a known pass, a near miss and missing evidence. Check the numeric score against the rubric anchors as well as the threshold verdict. Record whether the judge was live or simulated. Exercise a generated rubric through the same approval, pinning and dispatch path used by the operator. Verify partial credit survives that path and a binary rule rejects off-anchor grades. At design time the candidate answer is a future input; distinguish that from evidence the run cannot collect.
- For a compound rubric, calibrate an answer with one correct fact and an incorrect decision. Verify the earned fraction and the separate threshold verdict through the saved report. Check action spacing and wrapped evidence in both themes at wide and narrow widths.
- Route checks by evidence. Use parsers, verified fields and runtime metadata for exact facts. Use an independent decision judge for a calibrated, bounded semantic question. Test a complete but wrong answer separately from an answer with a missing requirement.
- For factual grading, identify the source of the expected result separately from the candidate answer. Verify an incorrect but well-formed answer fails, absent source evidence stays unscored, and the report exposes the pinned rule, answer and grader receipt. Use a deterministic comparator for a decision that follows directly from verified fields.
- For visual runs, verify the exact ordered frame bytes on the candidate wire, case isolation, and offline replay. Keep image bytes and source paths out of grading messages, exports and Opik.
- When adding a model capability, distinguish downloaded weights, a runtime catalog entry and a successful native request. Use a small synthetic case to verify the exact operation and returned model identity before describing it as live.
- Use the repository's typecheck, build, tests and documentation-link check. GitHub Actions should exercise the same commands that contributors run locally. Update setup instructions with build changes.
- Work on a feature branch and commit each coherent, verified increment. Keep mechanical moves separate from behavioral changes when practical. Push the feature branch and explicitly set every pull request’s base to `main` (including drafts). Verify the base and CI on its current head. Use the PR for review before merging. Include the user-visible effect, verification evidence and any remaining limitations.
- For dependent batches, merge the prerequisite into `main` first. Fetch `origin/main`, confirm the prerequisite is present, then open the next PR against `main` with only its remaining changes. Independent PRs can target `main` in parallel. [Merge policy](docs/adr/0009-main-pr-target.md)
- Use the [documentation index](docs/START_HERE.md) for the original artifacts and product reviews. Maintain a single source for each dataset fixture and preserve original design/specification files when moving them.

## Independent review before every commit

- Stage the complete change, including documentation. Before committing, request independent Codex reviews of the exact parent commit and staged tree. Apply this to every directory and change type. Run the three reviews in the [pre-commit review guide](docs/guides/precommit-review.md).
- A reviewer must be independent of the changes they approve. Require separate security/privacy, reliability/resource lifetime, and quality/extensibility verdicts. Give reviewers the immutable Git IDs, the objective and the verification evidence. Ask for concrete findings and file locations. Resolve blocking findings, stage the fixes, and review the new tree.
- Run the repository checks relevant to the change. Commit through the tracked review hook. In the PR, summarize what each reviewer checked, findings and fixes, tests run, and any limitations. Keep private data and credentials out of reviews.

## Continuous learning

- When an operator-visible workflow, metric, UI label or setup step changes, update its [operator guide chapter](docs/reader/src/SUMMARY.md) in the same PR. Verify the example and run `node --experimental-strip-types docs/reader/build.mts` before committing. Its input allowlist and generated-link checks are part of publication. Explain in the PR when a change leaves operator guidance unaffected.
- Every merge to `main` republishes the reader. Verify the **Operator guide** deployment for the merged commit and open the affected live chapter and link or download. Recover failed publication using the [publishing guide](docs/reader/README.md).

- Before committing, check the changed behavior against its spec, setup guide, agent instructions and ADRs. Update affected documentation in the same change. If the behavior did not change, record the verification in the PR.
- When a real run, incident or review exposes a repeatable failure, capture the smallest reproducible case with synthetic inputs. Fix the cause, add a regression check, and document what the evidence established. Label assumptions and distinguish a simulated transport from a live integration.
- When a lesson applies across future tasks, Codex should call it out in its update or PR, propose a concrete change to this file, and include the change for review. Put task-specific findings in the owning guide or ADR. Keep instructions short and retire superseded guidance.
- When a feature promises model-authored text, verify the actual outbound contract and returned passage on an unfamiliar user-written task. Preserve the distinction between model authorship, a model selecting an existing phrase and operator edits in saved provenance.
- Version runtime agents and their sources alongside the code. Record which revision produced a result. Evaluate changed instructions against representative positive, negative, and missing-evidence cases before adopting them. For wording-only modifiers, inspect an actual generated passage in context and verify that removing it preserves the case answer and scoring basis. Preserve earlier revisions and distinguish local administrator overrides from shipped defaults.
- Make changes small enough to test, review and reverse. Link the spec, critic findings, commit, tests and observed run evidence in the PR when relevant. Keep secrets, private prompts and production outputs out of learning notes and fixtures.
