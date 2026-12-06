# 0019. Open the Overview with domain scenarios

**Status** Accepted

Nik asked for the industry examples to open the presentation, followed by a task objective and then the benchmark. Users can identify a relevant domain before learning how to run a comparison. This updates the sequence and examples in [0018](0018-capability-diagrams.md).

Use bearing inspection for the manufacturing objective. Pair defect detection with the false-alarm rate so a candidate cannot appear successful simply by flagging every part. The metrics are suggestions that the operator can edit. Explain that the benchmark can use on-premises models or closed models through their APIs.

Keep dataset grading and **Traceability and Observability** in positions four and five. The first shows AI Industry Graders applying the chosen criteria to each answer. The second uses a specific failure to explain a grader’s decision and identifies the case-level tracing available through Opik OSS when a run is synced. Open-ended headings made those two jobs hard to distinguish.

Reserve the sixth slide for **Hardware in the Loop** under **FUTURES**. Show a drive command from the physical controller to a simulated motor and speed feedback returning to the controller. The earlier replay and logging diagram did not show the plant responding to the controller. This decision describes a future evaluation and its illustration. [NI’s hardware-in-the-loop configuration](https://www.ni.com/docs/en-US/bundle/labview-control-design-and-simulation-module/page/lvsimconcepts/sim_c_config.html) · [Captured slides](../design/overview-capabilities.png)

[0087](0087-overview-welcome-tour.md) moves the capability introduction into the Overview welcome dialog and replaces its photographic presentation with animated diagrams.

[0092](0092-overview-agents-hil.md) adds the agent comparison beside the model comparison and moves HIL after the available workflows.
