# Architecture and request flow

A candidate can finish a task even when its judge or trace destination is unavailable. DASH saves the candidate’s answer, the grader’s assessment and the publication receipt separately. Follow a single case below to see which service owns each result and how it gets back to the caller.

## Follow one case

<figure class="case-sequence" aria-labelledby="sequence-title">
<figcaption id="sequence-title"><strong>From request to saved evaluation</strong><span>One candidate on one case</span></figcaption>
<input type="checkbox" id="animate-case" class="sequence-toggle"><label for="animate-case">Animate message flow</label>
<div class="sequence-head" aria-hidden="true"><span>Client</span><span>Service</span><span>SQLite</span><span>Candidate</span><span>Grader</span><span>Opik</span></div>
<ol class="sequence-messages">
<li class="seq-send" style="--a:2;--b:4;--i:0"><div class="seq-caption"><strong>Submit approved evaluation</strong><span>Case snapshot, candidates and grader versions</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Client → Service</small></li>
<li class="seq-send" style="--a:4;--b:6;--i:1"><div class="seq-caption"><strong>Pin the run</strong><span>Manifest, case identities and selected releases</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Service → SQLite</small></li>
<li class="seq-return" style="--a:2;--b:4;--i:2"><div class="seq-caption"><strong>Acknowledge admission</strong><span>Run ID for progress and readback</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Service → Client</small></li>
<li class="seq-send" style="--a:4;--b:6;--i:3"><div class="seq-caption"><strong>Admit a case and record dispatch intent</strong><span>Claim its ordinal within the local capacity limit</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Service → SQLite</small></li>
<li class="seq-send" style="--a:4;--b:8;--i:4"><div class="seq-caption"><strong>Send public case</strong><span>Direct model request or isolated agent session</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Service → Candidate</small></li>
<li class="seq-return" style="--a:4;--b:8;--i:5"><div class="seq-caption"><strong>Return confirmed answer</strong><span>Text plus available model or agent evidence</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Candidate → Service</small></li>
<li class="seq-send" style="--a:4;--b:6;--i:6"><div class="seq-caption"><strong>Checkpoint the answer</strong><span>Preserve it before grading and optional enrichment</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Service → SQLite</small></li>
<li class="seq-send" style="--a:4;--b:10;--i:7"><div class="seq-caption"><strong>Evaluate the output</strong><span>Pinned rule, saved answer and required evidence</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Service → Grader</small></li>
<li class="seq-return" style="--a:4;--b:10;--i:8"><div class="seq-caption"><strong>Return assessment</strong><span>Score and reason, or an unscored outcome</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Grader → Service</small></li>
<li class="seq-send" style="--a:4;--b:6;--i:9"><div class="seq-caption"><strong>Save assessment and report</strong><span>Link the receipt to its candidate and case</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Service → SQLite</small></li>
<li class="seq-return" style="--a:2;--b:4;--i:10"><div class="seq-caption"><strong>Serve progress or report on request</strong><span>Read the locally recorded evidence</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Service → Client</small></li>
<li class="seq-publish" style="--a:4;--b:12;--i:11"><div class="seq-caption"><strong>Publish when configured</strong><span>Separate delivery of recorded experiments and traces</span></div><div class="seq-grid" aria-hidden="true"><i></i></div><small class="seq-route">Service → Opik</small></li>
</ol>
</figure>

The desktop uses sandboxed IPC to reach the workspace service in Electron’s main process. The CLI opens the same TypeScript service in its Node process. A client supplies the dataset or approved prompt, candidate identities and grader selections. Before dispatch, the service validates the evidence requirements and saves the run manifest with its pinned versions. Admission returns a run ID. The client can follow progress by that ID and reopen the recorded report later. [Workspace API and CLI](ci.md)

For a live dataset, the Effect scheduler admits candidate–case pairs within the workspace and per-candidate limits. Its local SQLite queue holds case ordinals. The runner resolves each one against the manifest and records dispatch intent. Confirmed answers are checkpointed before optional trace enrichment or grading. Several cases can be at different stages at the same time. [Dataset concurrency and recovery](dataset-runs.md)

## Where inference runs

<div class="hosting-routes">
<div><h3>Direct model</h3><p><strong>Workspace</strong><br>Model adapter</p><p><strong>Model server</strong><br>LM Studio or Ollama</p><p><strong>Inference engine</strong><br>For example, llama.cpp with GGUF weights inside LM Studio</p><small>Returns the answer, stop reason and available runtime measurements.</small></div>
<div><h3>External agent</h3><p><strong>Workspace</strong><br>Agent provider adapter</p><p><strong>Agent harness</strong><br>Owner-deployed Pi or Hermes endpoint</p><p><strong>Model and tools</strong><br>Tool calls and a model API, such as LM Studio or a tool-capable llama-server behind Pi.</p><small>Returns the answer and the model turns, tool events and usage the host reports.</small></div>
</div>

**LM Studio and llama.cpp occupy different layers.** DASH discovers a model instance through LM Studio and sends inference to that server. LM Studio can execute GGUF weights with llama.cpp or, on Apple Silicon, use an MLX runtime. DASH attributes model TTFT to an instance only when the saved provider evidence identifies it. [LM Studio runtimes](https://lmstudio.ai/docs/app) · [Interpret timing measurements](results.md#separate-candidate-and-harness-measurements)

**A standalone llama.cpp server can sit behind an agent.** The sample Pi owner sends OpenAI-compatible chat requests to the API base in `DASH_PI_MODEL_URL` using the served identifier in `DASH_PI_MODEL`. An owner can point Pi at a reachable `llama-server` API ending in `/v1`, with a model and chat template that support the agent’s tool calls. Docker Model Runner is another owner-side host that can run llama.cpp. DASH connects to the versioned Pi endpoint in this configuration. A generic model-server URL has no standalone llama.cpp discovery adapter in DASH today. [Pi owner configuration](https://github.com/niksacdev/dash/tree/main/examples/pi) · [llama.cpp HTTP server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) · [Docker Model Runner engines](https://docs.docker.com/ai/model-runner/#inference-engines)

An agent provider sends the public task under a case-specific session and the selected deployment revision. The owner controls model configuration, retrieval and tool permissions. A reported tool request, its result and a later model turn are separate pieces of evidence. The report can link them when the host supplies matching call references. [Follow a commissioning agent’s tool call](agents.md#diagnose-a-lookup)

## What the grader receives

The candidate receives the public task and any approved candidate inputs. The grading layer receives the recorded answer, the pinned rule and the evidence that rule requires. An exact field check runs inside the service. A semantic check can use the Opik G-Eval SDK with an independent judge endpoint. SQLite retains the numeric score, threshold verdict, grader revision and explanation. [Grading methods](opik.md#which-engine-grades-a-response)

Consider the published industrial engineering task on parcel routing. In a local calibration using two of its 31 published criteria, a control response unloaded parcels at receiving and then sent every parcel down one conveyor. Gemma awarded the receiving step **1 point** and the missing automation-versus-manual decision **0 of 2 points**, for **1/3**. A control that included both steps earned **3/3**. Removing the source rubric produced an unscored assessment and zero judge requests. This example measures those two written requirements. [Choose GDPval tasks](datasets.md) · [Calibrate a rubric](graders.md)

## What survives an interruption

| Interruption | Evidence available to the caller |
| --- | --- |
| Candidate dispatch was recorded, but the connection dropped before an answer was confirmed | The dispatch checkpoint identifies the case. Its outcome stays unknown. Recovery avoids submitting the case a second time automatically. |
| The candidate answered, then the judge failed | The answer and available candidate trace remain readable. The grader receipt explains the unscored check. |
| Opik is offline after grading | The local report, points and trace remain readable. When publication is enabled, the sync worker resumes from its delivery journal for the configured destination. |

The local report joins results by run, candidate and case. Expert review can use that evidence to propose a change for human approval. Optional Opik publication sends the configured experiment, pinned dataset, trace and score data to its selected workspace, which can include references held back from candidates. [Trace publication and scope](opik.md) · [Review and compare results](results.md)
