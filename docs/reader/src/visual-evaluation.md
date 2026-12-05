# Compare models on visual evidence

A scene-review team wants to know whether two models can tell a clear road from a view where a cone cannot be located. Each candidate gets the same question and pictures. The grader uses observations the team verified independently.

## Compare one view

1. Open **New run → Quick compare**. In the objective, ask which lane contains the cone and whether the scene is clear. Attach [the first camera view](scene-review/view-1.png) under **Visual evidence**.
   With a view attached, you can write a direct question such as “Which lane contains the orange traffic cone?” Leave the real-world modifiers off to use that question as written. Generate success measures separately, using descriptions of what a correct observation would establish.
2. Expand the evidence preview and select a frame. Review the exact normalized image that DASH will send. For a short MP4 or WebM clip, review the sampled stills and their timestamps. Audio and events between samples are outside this evaluation.
3. Review the candidate prompt, approve the measures, and choose compatible loaded models in the roster. Check the reason shown for a disabled candidate. A visual model can still participate in text comparisons when its runtime supports text.
4. Keep the expected observations in the private case answer key. For this view, the road is clear and the cone is on the right. One check for visibility and another for cone location preserve partial credit. The report lets you inspect the evidence alongside the answers.

![Quick compare showing a numbered camera frame, its timestamp, and the candidate setup below it](scene-review/setup.png)

## Attachment limits

Quick compare and Dataset run accept up to 24 JPEG or PNG images per case, up to 12 MiB per image and 96 MiB for the selection. For video, attach one MP4 or WebM up to 32 MiB and 60 seconds. Trim a larger clip or export the relevant stills. An oversized replacement leaves the existing attachment in place.

DASH samples up to four frames from a clip and scales each frame to a maximum of 1,280 pixels on its longest side. The prepared frames have a separate 32 MiB budget per case. Model workload also depends on resolution, frame count and the runtime’s loaded context window.

## Run a three-case calibration

Download [the scene cases](scene-review/cases.jsonl) and the three images. Import the JSONL as **Prompt and reference evaluation**, then open **Dataset run**. Under **Visual evidence**, select each case and attach its corresponding view. The JSONL includes the private reference. Attachments are saved with the run setup on this device.

| Case | Attachment | Verified visibility | Verified cone location |
| --- | --- | --- | --- |
| view-1 | [View 1](scene-review/view-1.png) | clear | right |
| view-2 | [View 2](scene-review/view-2.png) | clear | none |
| view-3 | [View 3](scene-review/view-3.png) | obscured | unknown |

Create two **JSON field matches reference** graders. Set both field paths to `visibility` in the first and `cone_lane` in the second. Select both versions. If scoring with weights, give each 50 points. On view-1, an answer of `{"visibility":"clear","cone_lane":"left"}` earns 50 of those 100 points. On view-3, reporting no cone is an unsupported claim. Score the two referenced fields even if the candidate returns them in a different order. Choose the selected-graders scoring method for these two independent checks.

## Compare Liquid and Alpamayo on a Mac

For Liquid, select a loaded **LFM3 Omni 2B** vision model. The ordinary LFM3 1.7B chat model accepts text. For NVIDIA Alpamayo 2 Edge, start the [optional local Apple Silicon scene-Q&A service](https://github.com/niksacdev/dash/tree/main/examples/alpamayo), then refresh the candidates. The service uses the downloaded community Q4 checkpoint through MLX. On the integration Mac, the installed LM Studio runtime listed those same weights but could not load that architecture.

Start with one still, ask both candidates the same question, and use plain text, runtime-default inference settings and an output limit of up to 512 tokens. You can still ask for named fields in the question. A synchronized driving capture requires four frames for each of the six named camera views. Enter the camera and capture time for each image, choose **Order by camera and time**, save, and inspect the resulting frame numbers. Four samples from a single clip have a different shape. DASH checks compatibility before running. The result measures how well each model describes the supplied scene. [Liquid model card](https://huggingface.co/LiquidAI/LFM3-Omni-2B) · [NVIDIA model card](https://huggingface.co/nvidia/Alpamayo2-Edge)

## Revisit the evidence

Open the saved report to inspect the frames used in a case. A changed image, camera, time or frame order changes the evidence identity. Opik synchronization sends an attachment ID, type and frame count along with the run’s text and scores. The actual frame pixels remain in the local DASH profile. Source filenames and original media are unnecessary for replay from that profile. Choose **Save draft** before quitting to retain unsent media. If a recovered setup refers to an unavailable image, DASH names the case and blocks launch until you reattach or explicitly remove it. To reclaim space used by discarded attachments, save wanted drafts, fully quit DASH and reopen it. The startup cleanup preserves evidence pinned by saved runs or drafts.

[Model setup](models.md) · [Dataset runs](dataset-runs.md) · [Grader library](graders.md)
