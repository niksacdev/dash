# Automotive exterior inspection

An operator inspecting a painted exterior door skin should be able to compare two model inventories against an independently checked reference. The part, work order and image are public. A prior-ticket variation adds plausible shop context without changing the physical door or the reference.

The product review required a clean control, an obstructed view, an instance with multiple defect types, an explicit camera-relative location and separate credit for missed and unsupported calls. Repeated observations in one video describe the same part. The technical review required identical ordered image bytes and public questions across the two runtimes, operation-specific D1 discovery, and evidence of returned checkpoint identity. The held-out labels and the source filenames must stay out of inference messages. A changed attachment must have a matching private key.

For acceptance, run the two-defect door from Quick compare. Load the full case sequence through Dataset run, including the four sampled views of the finish defect. Confirm that score receipts identify missed, extra and misplaced findings and preserve partial credit. Inspect false alarms on a clean panel and whether the model calls defects in an area it also describes as obscured. Verify that a missing runtime or incompatible task blocks the affected lane before dispatch.

[Fixtures and annotation provenance](../../packages/service/examples/automotive-panel/README.md) · [Operator workflow](../reader/src/visual-evaluation.md#inspect-automotive-door-panels) · [Architectural decision](../adr/0074-automotive-panel-inspection.md)

## Observed local calibration

DASH ran all four bundled cases through its normal reviewed Dataset launch on an Apple Silicon Mac. D1 used the FP16 Liquid checkpoint via the native MLX decision head. LFM3 Omni 2B used LM Studio visual chat. No hosted inference was involved. Each lane received one frame for cases 01, 03 and 04, and four timestamped samples for case 02. No runtime errors occurred.

| Verified case | D1 Omni output | LFM3 Omni output |
| --- | --- | --- |
| Left contour defect and right scratch | Reported a clean panel. | Located both verified defects and added four unsupported calls. |
| Right paint run in lamp sweep | Found the right paint run and added three unsupported calls. | Called contour defects on both sides and missed the paint run. |
| Clean panel | Returned an empty inventory with both halves assessable. | Reported two contour defects. |
| Right half covered | Marked the right half unassessable and also called a defect there. | Called two contour defects and treated both sides as assessable. |

D1 matched the complete reference on **one of four** cases. LFM matched **zero of four**. Across the three labeled defect-location pairs, D1 found one and LFM found two. These results show why a whole-panel match, missed defects, false alarms and coverage deserve separate readings. The four cases share synthetic geometry and lighting and do not establish production accuracy.

A separate pixel sensitivity check used a clean field and a marked field with the same scratch question. D1's reported positive probability changed from 0.077 to 0.904 and LFM changed its answer from no to yes. This establishes that the two local inference paths responded to those pixels. It does not calibrate either model's confidence for real inspection images.

A separate Quick compare included the prior-work-order handoff on panel-01. Both local candidates completed the same noisy case, with four private inventory graders and two shared diagnostics per candidate. The packet of eight native D1 decisions retained its reported probabilities. No additional inference was needed to compute the four inventory grades.

The uploaded-video smoke on macOS exposed a separate first-frame error. The source control clip contains four blue frames followed by four yellow frames. The original Chromium path could capture black immediately after loading, even with a ready video element. A frame count and distinct digests alone cannot detect that failure. The acceptance check compares each decoded color in temporal order on the candidate wire. The released automotive clip samples are independently verified against the source video.
