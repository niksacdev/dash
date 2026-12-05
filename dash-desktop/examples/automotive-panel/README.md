# Painted exterior door inspection

These four development cases use original synthetic renderings of a metallic painted door in an inspection bay. The work order asks a quality inspector to inventory visible surface defects across the left and right halves of the camera image. The camera orientation, part geometry, finish and lights are held fixed so the cases exercise specific differences.

## Assets and private references

The four neutral case IDs in [cases.jsonl](cases.jsonl) match the four PNG filenames. Each frame is 1,152 by 704 pixels. The case reference is private grading evidence. The shared candidate task specifies the inventory format and defect vocabulary. The clean public work order has identical wording for every panel. Choosing the prior-work-order noise adds a separate ticket about a similar revision.

Quick compare opens the first panel as one still. The Dataset run uses three still cases and four ordered samples from the [two-second sweep](panel-02.webm) for panel-02. The VP9 clip has 24 frames at 12 fps and no audio. The lamp moves across the same stationary door, and the right-side sag remains visible throughout. Count a repeated observation of this mark once. [The rendered still](panel-02.png) documents the modeled panel. The supplied dataset's reference is paired with the four released samples. Substituting a source requires a new case and an independently verified private reference for that evidence.

| Sample time | Source frame (zero-based) | Ordered PNG | RGB24 frame MD5 |
| --- | --- | --- | --- |
| 0 ms | 0 | [Frame 1](sample-frames/panel-02-0000ms.png) | `9fd5e3e870073d4375c43efdc2945cab` |
| 500 ms | 6 | [Frame 2](sample-frames/panel-02-0500ms.png) | `cd14321fc816d41347adb2035fcac5da` |
| 1,000 ms | 12 | [Frame 3](sample-frames/panel-02-1000ms.png) | `5b3673fe6ea7033748326a4dc8b30864` |
| 1,500 ms | 18 | [Frame 4](sample-frames/panel-02-1500ms.png) | `391f8d46c13b862dff6f2174439388cf` |

The extraction uses the same quarter-duration timestamps as the DASH clip sampler. Each checked-in PNG decoded to the same RGB24 bytes as its frame in a sequential FFmpeg decode of the released clip. A visual review of the four images confirmed that the lamp reflection changes while the vertical sag stays in the same location. DASH records the identity of the normalized bytes actually sent to each candidate.

## Asset provenance and audit

[The generator](render.py) constructs the window, handle, factory seams, metal height field, reflection bands and coating in the images. It uses fixed noise seeds. The contour case displaces a localized area of sheet metal, bending the reflected lamp bands. The scratch cuts diagonally across the clear coat. In the finish case a narrow vertical sag ends in a bead. The control carries the normal contours and handle recess. A folded protective sheet covers one side in the visibility case. None of the images contains a part label, answer overlay or source photograph.

References describe observable type and location. A single view of a bent reflection supports a contour abnormality without establishing the sign of the displacement. The coverage field records which half the inspector cannot see. A covered half requires another view. These are synthetic calibration cases. Production performance would require independent inspection labels from held-out physical panels with varied finishes, lighting and camera positions.

To rebuild the images, run this command from the fixture directory with Python, NumPy and Pillow. Use the second command to also encode the VP9 clip and extract its four PNG samples with FFmpeg.

```sh
python3 render.py
python3 render.py --clip
```

Run `shasum -a 256 -c SHA256SUMS` from this directory to verify the case snapshot, original PNGs, released clip and its ordered samples. DASH checks the release manifest and hashes the bytes it will normalize before binding the private reference. When publishing a new reviewed fixture revision, update the dataset version, regenerate the manifest with `LC_ALL=C shasum -a 256 cases.jsonl panel-??.* sample-frames/*.png > SHA256SUMS`, then update `releaseManifestHash` in [the loader](../../lib/automotive-example.cts) from `shasum -a 256 SHA256SUMS`.

The checked-in assets were generated with NumPy 2.3.5, Pillow 13.0.0 and FFmpeg 9.0.1. The released pixels and their case snapshot identify this revision.

Two additional Codex reviewers inspected the rendered stills. One read panel-01 with the generator and references closed and independently identified the left-side distortion and right-side diagonal scratch. A second read panels 02–04 without their expected labels and identified the hanging right-side sag, an intact control, and an opaque sheet obscuring the right half. These are independent visual checks of the synthetic fixtures. A physical part and a shop-floor inspector were outside this calibration.
