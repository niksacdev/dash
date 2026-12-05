# 0090. Build and version occupational experts in DASH

**Status** Accepted

[Merged implementation, PR #106](https://github.com/niksacdev/dash/pull/106)

Extends [GDPval domain evaluation](0089-gdpval-industry-samples.md), [domain routing](0033-domain-routing-provenance.md) and [local provider reasoning](0088-local-provider-reasoning.md).

## Decision

Keep platform occupational agents in the local DASH runtime. The industry groups related specialists and supplies a fallback. Each specialist has a stable identity, versioned instructions, an optional local model and access to the verified GDPval lookup by default. Record how the task selected a specialist and which version actually ran. Preserve compatibility with saved workflows that predate occupational routing. The operator can save a new specialist version without changing a colleague's agent in another occupation.

Use actual public GDPval tasks and human criteria to elicit hypotheses about a repeatable professional practice. Require identifiable supporting criteria and SME review before adoption. Scope approved knowledge to its occupation. Preserve the original proposal, the operator's edit, source identity, model and ensuing revision. The lessons change the agent's instructions. The backing model's weights stay under its runtime owner's control.

A read-only lookup can consult other pinned public task excerpts. Search terms and the incoming task are matched locally. The remote request retrieves a fixed official row. Keep the three evaluation starters outside the searchable development collection, and exclude an identifiable active source task. A failed search can leave the current task as the expert's only evidence. Official GDPval graders continue to apply their pinned published criteria. Custom judges use their approved rubric and independently selected inference model.

The Developer view owns local platform execution traces. It uses the same journey selector, accessible keyboard navigation and private reasoning reader as the saved customer run. Source-specific adapters supply the steps, recorded evidence and authorized local reads. Preserve stage sequence, source retrieval, model identity, completion, and available provider-reported reasoning. Use separate access to inspect private model text. This lets an operator investigate the DASH expert that designed a check independently of the customer agent that produced the answer.

## Alternatives and limits

The existing planning route, SQLite revisions, local model adapters and trace inspector already cover dispatch, persistence and inspection. A separate agent framework would add another runtime to deploy and another trace format to maintain. The custom pieces address two DASH requirements. They pin reviewed knowledge to one occupation and exclude evaluation tasks from source retrieval.

Running every platform expert in a Pi container would introduce a deployment and credential dependency for each workspace. The existing Agent EvalBench provider contract remains available for independently hosted agents. Treating each sample or retrieval result as a new expert instruction automatically would amplify unsupported domain claims. Fine-tuning would require a separate training corpus, model ownership and evidence of transfer to unseen work. A score on a task used to extract a lesson measures performance on familiar material.

[Operator scenarios and acceptance checks](../reviews/outcome-workflow.md#create-and-improve-a-platform-occupational-expert) · [GDPval release](https://openai.com/index/gdpval/)
