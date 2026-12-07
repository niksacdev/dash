# Choose cases that can reveal an error

The sample picker opens with **Occupational questions · adapted from GDPval**. Each question can be answered from the case text. An industrial engineer can explain how Clearbend should route an irregular parcel. An automotive buyer can weigh a supply interruption against domestic redevelopment lead times. A financial analyst can recommend an American option pricing method and explain its operating risks. The grader uses the published criteria selected for that question.

Choose **Original GDPval assignments** to inspect the full published requests, including their file deliverables. Open an adapted question’s original assignment to compare the wording. Each format saves a separate snapshot. The Latin American fintech presentation is available in the original-assignment list because its published rubric primarily assesses slides.


<a id="import-and-version-cases"></a>
Include an ordinary case, one close to a decision boundary and one where a record is missing. Write down what a reviewer should accept in each. This gives you a way to tell a model that follows the rule from one that usually guesses the common outcome.

**Models and datasets** · [Import inspection cases](#try-a-two-case-manufacturing-dataset) · [Choose a GDPval assignment](#try-a-published-gdpval-task) · [Version a dataset](#build-a-later-version)

In the desktop app, you can import a JSONL file up to 2 GiB. Each line can use up to 2 MB. DASH validates the rows locally as it reads them. Saving the version adds it to the catalogue. A validation error points to the line to correct, and cancelling the preview releases the staged rows. For large snapshots, use **Previous cases** and **Next cases** below **Case inputs** to inspect successive pages.

## Try a two-case Manufacturing dataset

The sample contains two bearing measurements. One exceeds the upper limit and requires `HOLD`. The other sits exactly on the inclusive limit and requires `RELEASE`. [Download the two-case dataset](bearing-inspection.jsonl)

1. In **Workspace → Datasets**, select **Prompt and reference evaluation** under **Scenario for import**. Choose **Upload JSONL** and select the downloaded file.
2. In **Catalog this version**, select **Manufacturing**, name the family **Bearing inspection** and use **Incoming quality** as the category. Confirm two cases, version `1` and the `development` split. Choose **Save dataset version**.
3. In **Dataset run**, select that snapshot and **Match the reference exactly**. Choose the model and start the run. This check expects the literal decision. For a task that also needs an explanation, give the decision and explanation separate grading rules.

Here is the first row. The model receives the prompt. The grader uses the reference to check the answer.

```json
{{#include bearing-inspection.jsonl:1}}
```

## Try a published GDPval task

GDPval supplies professional assignments and expert-written criteria. In the **Define outcome** stage, select a published assignment to preview its request and the criteria DASH can score before using it in Quick compare or Dataset run. The original criterion IDs and point values keep the scoring basis traceable to the source task. The written question is the entire candidate prompt. Choosing an original assignment instead sends its published request with a text-delivery instruction. [OpenAI’s GDPval paper](https://arxiv.org/abs/2510.04374)

Each of these three occupations has five tasks in the pinned GDPval release. The four default questions draw on one Industrial Engineers assignment, two Buyers and Purchasing Agents assignments and one Financial and Investment Analysts assignment. Their source revisions also support five original-assignment runs. The table gives the scoring scope for those original assignments. The other ten include three tasks reserved for developing the experts and seven that require unavailable source files or historical valuation evidence.

| Collection | Assignment | Criteria scored in DASH |
| --- | --- | --- |
| Manufacturing · Industrial Engineers | [Map a parcel-routing process](https://huggingface.co/datasets/openai/gdpval/viewer/default/train?row=100) | 6 of 31 criteria, worth 10 points |
| Automotive · Buyers and Purchasing Agents | [Revise an automotive electronics sourcing workflow](https://huggingface.co/datasets/openai/gdpval/viewer/default/train?row=15) | 6 of 51, worth 11 points |
| Automotive · Buyers and Purchasing Agents | [Plan for a tail lamp supplier’s exit](https://huggingface.co/datasets/openai/gdpval/viewer/default/train?row=17) | 6 of 46, worth 11 points |
| Financial Services · Financial and Investment Analysts | [Compare methods for pricing American options](https://huggingface.co/datasets/openai/gdpval/viewer/default/train?row=63) | 4 of 43, worth 5 points |
| Financial Services · Financial and Investment Analysts | [Prepare a Latin American fintech client brief](https://huggingface.co/datasets/openai/gdpval/viewer/default/train?row=62) | 5 of 14, worth 8 points |

For the tail lamp case, a buyer can earn points for handling the supplier exit, alternate sourcing, timing and stock. For the fintech brief, the selected criteria cover the requested business topics, connection to the client’s strategy and avoidance of specific investment recommendations. Financial research verification, slide rendering and file delivery fall outside that score.

For a published-task comparison, keep the verified request and source revision fixed. Choose a local judge independent of the candidate. A buyer’s score of 11/11 means the written response earned all selected points. The original assignment also required a deliverable. Assessing a file’s layout or running code would require further checks. The assignment links open the current public viewer. To reproduce the scores, use the original records and criterion IDs for the revision DASH ships. [OpenAI dataset file at the pinned revision](https://huggingface.co/datasets/openai/gdpval/blob/11e7900cdcac61bc4daf59e65feb238acda98fbf/data/train-00000-of-00001.parquet) · [Task and criterion IDs selected by DASH](https://github.com/niksacdev/dash/blob/main/packages/service/bootstrap/sources/gdpval-launch.json) · [Prepare the examples offline](first-run.md#prepare-optional-sources-and-services)

## Test wording on one task at a time

Open **GDPval work samples**, choose a question or an original assignment and expand **Test a wording variation**. Leave all conditions unchecked to use the chosen wording, or select one or more for this task. **Ambiguity** makes a phrase less explicit. **Incidental detail** adds nearby work context. A **False premise** introduces a belief the supplied evidence contradicts. **Anchoring bias** tests whether a sender’s preference for one available option sways the response.

The task’s occupation agent writes one request containing all selected changes. A model pinned in **Domain agents** runs locally. If you enabled a direct OpenAI planning fallback, an unpinned author or review step can send the public task, specialist instructions, selected guidance and proposed wording to that model. The preview shows this setting before generation. A second agent checks it against the original assignment and every selected condition. Review each labeled highlight, original request, author, model and reviewer observation. Approve it only if the same evidence still supports the same deliverable. The Developer trace shares the proposal’s ID.

In Quick compare, approval gives both candidates the same reviewed request. In Dataset run, select and review each additional task separately, then choose **Approve and use**. Each selected task contributes two cases to a new snapshot, the selected control and its reviewed variation. The two share the same published scoring points. The original GDPval collection remains available for a clean run. [Interpret a run](results.md)

## Build a later version

For your own cases, use one JSON object per line, a unique `case_id`, and a common `dataset_version` and `split`. Supply a `prompt` or `messages` ending with a user turn. Keep expected facts in `reference` and reviewer guidance in `rubric` or `sme_rationale`. A field grader needs its specific expected field in each row. An empty list can be a verified answer for a clean part.

When you add or correct a case, update the version on every row. Import it under the same industry, scenario and family, select the earlier **Parent version**, and describe **What changed?** The earlier snapshot remains available for comparisons. Before syncing a dataset containing company records, review which inputs, references and reviewer notes will be shared. [Domain-specific import formats](https://github.com/niksacdev/dash/tree/main/packages/service/packs) · [Opik sharing settings](opik.md)
