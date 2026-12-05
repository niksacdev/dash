# 0074. Compare visual decisions on automotive panel inventories

**Status** Accepted

Extends [case-bound visual evidence](0072-visual-case-evidence.md) and [shared run setup](0041-shared-run-setup.md).

## Context

A receiving inspector needs to identify every visible defect on a painted door. A repeated mark across camera frames, a confirmed clean surface and a part hidden by protective material have different meanings. The installed LM Studio MLX backend rejected the D1 Omni architecture during model loading.

## Decision

Use the operator's existing Quick compare and Dataset run. Bind verified localized findings and visibility to each case's own evidence. Both candidate runtimes receive the same prompt, images in the same order and the same eight questions covering three defect classes and visibility in each of two camera-relative halves. The fixed local D1 decision endpoint returns binary choices and probabilities. Its recorder converts the reported choices into an inventory. LFM3 Omni supplies its inventory using LM Studio visual chat. Each model's raw assertions remain inspectable, including contradictory ones.

Apply deterministic versioned Manufacturing graders for exact inventory, defect coverage, supported calls and visible-area assessment. The private annotations never enter candidate requests. A detector that labels everything can achieve high recall, so the operator needs the false positives and the whole-panel result alongside it.

The maintainer explicitly requested the Liquid Omni pair and reusable automotive inspection graders after LM Studio failed to load the downloaded D1 checkpoint.

## Alternatives and limits

Prompting D1 as a chat model would require an operation unavailable in the local runtime. A text-only judge would score the persuasiveness of the description without independent evidence that it matched the door. Detailed production inspection will need verified defect instances or finer geometry and camera registration. Two defects of the same class in one half collapse to a single finding under this first contract. The synthetic sample is suitable for calibration and checking integration. [Scenario and observed run](../reviews/automotive-panel-inspection.md)
