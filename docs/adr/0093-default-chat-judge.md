# 0093. Default new chat graders to local Gemma

**Status** Accepted

The maintainer requested Gemma as the default grader after seeing a Liquid Omni model selected. For a commissioning packet evaluated by two agents, the scorer should have a visible, independent identity regardless of which model planned the task.

Preselect a loaded local Gemma for new chat rubrics, Opik metric setup and case judges. Identify the LM Studio checkpoint from its native registration and an Ollama model from its reported architecture when available. Use the owning run’s candidate roster for approved prompt variants. Filter default candidates through the existing independence checks in run setup. An eligible alternative remains an explicit operator choice. The previous first-loaded or designer preference could silently assign an Omni model when inventory order changed.

Keep saved grader pins and run manifests reproducible. Deterministic rules and native decision graders retain their own evidence and execution contracts. The preference changes selection and makes no claim about relative grading accuracy. This extends [judge readiness](0056-judge-readiness.md) and [GDPval source grading](0089-gdpval-industry-samples.md). [Grader guide](../reader/src/graders.md) · [Workflow coverage](../../dash-desktop/test/gdpval-window-smoke.cts)
