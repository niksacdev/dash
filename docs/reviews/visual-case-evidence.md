# Compare models on the same scene

A quality engineer wants to know which local model can review a still or a short recording and accurately report what is visible. A vehicle scene supplies a useful first case. Ask which lane contains an obstruction, what is visible and in which supplied frame it first appears. A model that proposes a maneuver has not answered this observation task.

## Operator path

1. Enter the business objective or select a versioned dataset. Attach public pictures or a clip to the corresponding case. Preview the ordered, normalized frames that the candidates will receive.
2. Record the verified observations in the case's private answer key. Select matching graders. Keep the ground truth separate from instructions, file names and onscreen preview labels.
3. Select eligible local candidates. The same approved text and same ordered frame bytes go to each lane. A source file, downloaded model or catalogue flag alone does not establish a usable inference path.
4. Inspect each model answer, its case evidence, grades and measured runtime. Repeating with the same evidence preserves the comparison. Replacing any frame changes the case identity.

## Acceptance

- With a real attachment and no simulation modifiers, a direct visual question reaches prompt review without a second request for workplace context. A named but missing attachment must be recovered before continuing. Pixels and private references stay outside the text planner and expert calls.
- Quick compare binds evidence to its single case. Dataset run binds it by immutable case ID. A text-only row stays text-only. Back, discard, draft resume and reopening a saved result preserve the correct association.
- A video provides ordered still frames with sample times. Frame order, labels and time are identical across candidates. Neither continuous motion nor audio can be inferred from unsampled data.
- Unsupported media or a missing, incompatible or unavailable model is explained before spending inference tokens. A device or endpoint outside the approved local visual path never receives pixels.
- A correct answer, an answer that gets the object right but its location wrong, and a case in which the object cannot be identified earn distinct evidence-based results. A missing answer key leaves reference-dependent grading unavailable.
- The report identifies the frames tied to the result. Optional Opik synchronization preserves the case identity and distinguishes a record of the input from an independently replayable copy. Raw pixels, source paths and filenames stay local.
- Regression checks cover ordinary text quick and dataset runs, provider identity, private grader inputs, failed imports, restart and exact byte ordering. Record separately which checks used native inference and simulated transport.

## Review decisions

The product review identified a batch-level attachment as a source of false comparisons. Bind it per case, and allow explicit absence in text-only rows. The technical review identified risk from persisting image data in chat history and treating text token estimates as a visual budget. Persist normalized evidence separately, validate it before dispatch, and distinguish measured runtime usage from a text estimate.

[Decision record](../adr/0072-visual-case-evidence.md)

## Native controls on Apple Silicon

A saved Dataset run sent the same question and the same 24 ordered frames per case to Liquid LFM3 Omni 2B in LM Studio and the Alpamayo 2 Edge MLX scene-Q&A service. Only the illuminated traffic-signal color changed between cases. The private references were lowercase `red` and `green`.

| Candidate | Two raw answers | Strict lowercase exact matches | Case-normalized color matches |
| --- | --- | --- | --- |
| Liquid LFM3 Omni 2B | `red`, `green` | 2 of 2 | 2 of 2 |
| Alpamayo 2 Edge MLX Q4 | `Red`, `Green` | 0 of 2 | 2 of 2 |

The second measure was computed from the saved outputs and held-out references with Opik ExactMatch after accepting one standalone color and normalizing case. It rejects wrong and ambiguous answers. Both models identified the observed colors. Only Liquid followed casing exactly. These two positive controls verify grounded dispatch and expose the effect of the chosen grader. They do not estimate real-world driving performance. Liquid reported 2,172 input tokens and 3 output tokens per case. The synchronized native Alpamayo route returned no token counts. Its missing counts remain visible as unavailable.

A separate live Quick compare used [the first published camera view](../reader/src/scene-review/view-1.png), independent of the color controls. The question asked which lane contained the orange cone. Both candidates received the same normalized still. Liquid answered `right` and earned 1 on the saved cone-location grader. Alpamayo answered `none` and earned 0. The expected label was private to the grader. Prompt generation, success-measure review, approval and inference were separate operations.

The Electron tests use real still decoding, a real two-second WebM clip, and simulated model endpoints for reproducible workflow coverage. The optional bridge has separate live native checks. See the [operator example](../reader/src/visual-evaluation.md) and [bridge setup](../../examples/alpamayo/README.md).

The shared upload control displays source limits before selection. A clip may use up to 32 MiB, independently of the 96 MiB image batch allowance. Reject oversized selections before media decoding or inference and preserve the prior case evidence when a replacement fails. These are DASH resource limits. The normalized evidence and saved-run contracts follow [ADR 0072](../adr/0072-visual-case-evidence.md).
