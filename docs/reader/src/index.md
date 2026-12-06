# Evaluate models and agents on professional tasks

DASH compares the work that two models or agent versions produce from the same request. For its published work samples, **GDPval supplies the assignment and the expert-written scoring criteria. Opik G-Eval uses an independent language model to judge the answer against each selected criterion.** DASH records the answer, points and judge’s explanation so a domain reviewer can check the assessment. [OpenAI’s GDPval study](https://openai.com/index/gdpval/) · [Published dataset](https://huggingface.co/datasets/openai/gdpval) · [Opik’s G-Eval metric](https://www.comet.com/docs/opik/evaluation/metrics/g_eval)

**Evaluation method** · [Automotive sourcing](#what-an-automotive-sourcing-score-tells-you) · [Choose a workflow](#choose-a-workflow) · [Compare with a baseline](#compare-a-change-with-the-baseline)

## What an automotive sourcing score tells you

A GDPval assignment asks a purchasing manager to revise the sourcing process for automotive electronics. One criterion asks what happens to the supplier quote if the design changes after the supplier has been nominated. An answer earns **2 points** for explaining that only the affected pricing modules need revision. “Update the quote” leaves the buyer guessing whether to repeat the entire quotation process. [Original purchasing assignment and rubric](https://huggingface.co/datasets/openai/gdpval/viewer/default/train?row=15)

DASH scores six criteria observable in the written response, worth **11 points** altogether. A response that meets the other five and misses this one would earn **9/11**. An engineer can run two candidate models on the same published assignment and inspect the passages behind their scores. A purchasing lead can then check which proposal tells the buyer what to reprice. The original assignment has 51 criteria and also calls for a Word document. The DASH score covers the selected written requirements. [Try this work sample](datasets.md#try-a-published-gdpval-task)

Follow the requests and responses for one case across the workspace, model or agent host, judge and local store. [Architecture and request flow](architecture.md)

## Choose a workflow

| Question | Evaluation and evidence |
| --- | --- |
| Would a model put the right earnings figure in an analyst’s report? | Replay an answer that quotes adjusted diluted EPS of $0.85 when the release reports GAAP diluted EPS of $0.74. The earnings grader checks the figure against the requested basis. [Inspect the recorded case](first-run.md#find-an-incorrect-earnings-figure) |
| Does a model release an out-of-tolerance part? | Give two models the same drawing and inspection record in [Quick compare](models.md#try-one-objective-in-quick-compare). Use the known limits to check the decision, then [repeat on a dataset](dataset-runs.md) that includes a part exactly on the limit. |
| Did an agent consult the register before recommending closure? | Use [Agent EvalBench](agents.md). Inspect which record the tool returned, which revision the agent cited, and how each was graded. |
| Does a visual model miss defects or raise false alarms? | Compare its findings with a [verified door-panel inspection](visual-evaluation.md#inspect-automotive-door-panels). Score missed defects, unsupported calls and obscured areas separately. |

## Compare a change with the baseline

Keep the cases, reference answers and grader versions fixed. Change one thing, such as the candidate model, its prompt or the agent release. Inspect which cases improved, which regressed and how long each answer took. If two incompatible decisions both earn full credit, test the grader on those saved answers before drawing a conclusion about either model. [Design a grading rule](graders.md) · [Compare runs and challenge a score](results.md)

## Open the Overview tour

On **Overview**, choose **Quick compare** to give two models the same inspection record. Choose **Agent EvalBench** to compare Pi and Hermes, or two releases from your own compatible agent endpoint. Give both the same commissioning packet and check whether each requested the missing checklist. The answer shows its recommendation. Reported tool calls show which records it consulted. [Try the agent comparison](agents.md#try-the-commissioning-example)

Open **Overview tour** in the toolbar to see both comparisons. The **HIL** slide is marked **Planned Feature**. It shows how a future Hardware in the Loop test could set a target speed in DASH and compare it with the speed returned by a simulated motor under a physical controller.
