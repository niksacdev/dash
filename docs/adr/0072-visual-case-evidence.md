# 0072. Bind visual evidence to each evaluation case

**Status** Accepted

Extends [shared run setup](0041-shared-run-setup.md) and [case answer keys](0048-case-answer-keys-and-model-hosting-guide.md).

## Context

An operator needs to compare model answers to the same visual question and inspect what each candidate actually received. Videos, camera sequences and local model catalogues can give a misleading impression of the evidence available to a particular runtime.

## Decision

Quick compare and Dataset run bind an immutable ordered set of normalized public frames to the case. The application displays those frames and records their identity for drafts, repeats and reports. A clip is sampled before dispatch. The adapter checks compatibility with the operation and includes the same pixels with the candidate-visible prompt. A private expected observation remains an input to the existing graders. Native Opik records can identify the visual input while the image content stays on the evaluating device.

On Apple Silicon, use an optional owner-started MLX scene-Q&A service for Alpamayo. The installed LM Studio runtime rejected the downloaded community checkpoint. Connect through a fixed loopback address once the pinned service reports its native visual self-test. Verify the operation and returned model identity. The service owns its Python environment and model weights. DASH continues to evaluate through its TypeScript runtime layer.

## Alternatives and trade-offs

Embedding original uploads in every chat transcript would simplify replay but would also duplicate large records and publish pixels as ordinary text telemetry. An attachment shared by a whole dataset could apply another case’s evidence to a candidate. A caption generated in advance would test the caption as an intermediary. Sampling a clip allows still-image models to compete on identical observations, at the cost of missing events between frames.

The maintainer requested implementing the shared visual comparison after reviewing the observation-only scenario. The measured native run and prior alternatives are recorded in the linked review.

## Verification

Walk both run types from case preparation through the report. Compare the dispatched image hashes in order. Verify that a missing frame or unsupported model fails before inference. Include a partially correct scene description and a genuinely unobservable detail when calibrating the graders. [Scenario and review](../reviews/visual-case-evidence.md)
