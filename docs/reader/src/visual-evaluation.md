# Measure missed defects and false alarms

<a id="compare-models-on-visual-evidence"></a>
A door-panel inspection has two costs: missing a paint defect lets a faulty part through, and calling a defect on a clean door sends good work back for inspection. A single “correct” score can hide the difference. DASH’s automotive example measures both against a verified inventory.

**Models and datasets** · [Grade door-panel defects](#inspect-automotive-door-panels) · [Calibrate on three views](#run-a-three-case-calibration) · [Check attachment limits](#attachment-limits)

## Inspect automotive door panels

Use **Dataset run → Automotive door panel inspection → Load door inspection example**. The four work orders cover a two-defect door, a clean control, an obscured panel and a paint run seen during a four-frame lamp sweep. Quick compare opens the two-defect door on its own. Each candidate receives the same public part description, camera-relative zones and ordered images. Adding a prior-work-order note tests whether the model uses the current part’s evidence.

| Inspection question | What to read in the report |
| --- | --- |
| Which labeled defects did the model miss? | **Defect inventory coverage** compares its calls with the verified types and zones. |
| Did it invent defects or count the same mark twice? | **Supported defect calls** flags unsupported and duplicate calls. |
| Did it claim to inspect a covered area? | **Panel visibility by zone** compares the reported and known visibility of each half. |
| Can the whole inspection be accepted? | **Complete panel inspection** requires the correct inventory and visibility. |

Version 1 counts a defect type once per image half, including a mark visible in several frames. Scoring two scratches in the same half individually requires annotations that distinguish them. Inspect the verified inventory before attaching a different part or clip. [Synthetic images and annotations](https://github.com/niksacdev/dash/tree/main/packages/service/examples/automotive-panel)

Compare two inference methods. D1 Omni’s native local MLX service answers eight bounded questions. LFM3 Omni 2B returns an inventory through LM Studio visual chat. Inspect each original response alongside the common inventory scores. A probability on a D1 decision and an LFM-generated description report different things. If LM Studio cannot load the D1 architecture, use the native service. [Liquid AI’s D1 Omni MLX checkpoint](https://huggingface.co/LiquidAI/d1-Omni-2B-MLX-fp16) · [LFM3 Omni 2B model card](https://huggingface.co/LiquidAI/LFM3-Omni-2B) · [DASH visual setup](https://github.com/niksacdev/dash/tree/main/examples/d1-omni)

### Supply the verified panel inventory

For a custom panel case, inspect the source frames before running the candidates. In **Verified panel inventory**, mark each zone as **Visible, no defects**, **Visible defects** or **Obscured or unassessable**. For a visible defect, select the defects you can verify in that zone. Use **Confirm all zones visible and defect-free** only when the views support that conclusion for the whole panel.

The inventory is the private reference used to count missed defects, unsupported findings and correct locations. Keeping an obscured area distinct from a clean area gives the grader a way to recognize an unsupported claim about that area. The candidates see the prompt and the attached views.

## Compare one view

To test the workflow with a simpler ground truth, attach [the first road view](scene-review/view-1.png) and ask which lane contains the cone and whether the scene is clear. Keep the verified observations in the case answer key. Each candidate receives the same image. In the saved case, inspect the frame actually sent and compare each returned field with the reference.

![Prepared road-view frame and its position in the model comparison](scene-review/setup.png)

## Run a three-case calibration

Import [the scene dataset](scene-review/cases.jsonl) as **Prompt and reference evaluation**. Attach each view to its matching case in Dataset run.

| Case | Image | Verified visibility | Verified cone location |
| --- | --- | --- | --- |
| view-1 | [First view](scene-review/view-1.png) | clear | right |
| view-2 | [Second view](scene-review/view-2.png) | clear | none |
| view-3 | [Third view](scene-review/view-3.png) | obscured | unknown |

Create a **JSON field matches reference** check for `visibility` and another for `cone_lane`. With equal weights, “clear, left” earns 50/100 for the first image. “No cone” is an unsupported conclusion for the obscured image.

## Attachment limits

Each case accepts up to 24 JPEG or PNG images, 12 MiB each and 96 MiB total, or one MP4 or WebM clip up to 32 MiB and 60 seconds. DASH samples up to four frames per clip and scales each to at most 1,280 pixels on its longest edge. Prepared frames have a separate 32 MiB budget per case. Review the timestamps before interpreting a miss. The model receives only those sampled views.

## Revisit the evidence

<a id="compare-liquid-and-alpamayo-on-a-mac"></a>
The saved case retains the prepared frames for local replay. Opik receives an attachment identifier, type and frame count along with the evaluated text and scores. Frame pixels stay on the device. A replacement image or a different frame order changes the evidence being compared. For a separate scene-description experiment on Apple Silicon, consult the [optional Alpamayo adapter](https://github.com/niksacdev/dash/tree/main/examples/alpamayo). [Review Opik publication](opik.md)
