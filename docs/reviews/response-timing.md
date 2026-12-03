# Read a finished comparison

An operator runs the same inspection on a resident model and an on-disk model. They need to identify each answer, read its case grades, and explain differences in elapsed time. The same question arises on successive cases in a Dataset run.

- Give each saved candidate a stable lane from the manifest. In Quick compare, Dataset run and history, show the model name on a static team-color header with a case-local result. Keep the overall verdict at run scope. An earlier finish cannot establish correctness.
- Measure each local candidate's residency immediately before its request when available. Prefer a model-load receipt for that request over a prior inventory observation. Allow an unknown start. Preserve the existing request timer and expose first visible output and the remaining response time, plus supported runtime stages.
- Group measured requests by start evidence with counts. Report initialization separately from prediction and distinguish runtime counters from client intervals. Historical, nonstreaming and hosted runs may lack individual measurements.
- Preserve normal templates, budgets, parallel lanes, grading and Opik sharing choices. A failed telemetry lookup must not trigger another inference.

The product critic identified ambiguous case versus run scores, duplicate names, stale lane colors and confounding speed with quality. The technical critic identified stale launch inventories, overlapping first-token and load clocks, and missing phase data on strict-schema and buffered responses. Verify both launch paths, persistence, nonresident and resident cases, and incomplete evidence.
