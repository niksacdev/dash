"use strict";
const api = window.dash;
async function readDatasetPage(id:string,offset:number,limit:number){
  if(typeof api.datasetPage==="function")return api.datasetPage(id,offset,limit);
  const previous=await api.dataset(id);
  return {...previous,offset,count:previous.rows.length,rows:previous.rows.slice(offset,offset+limit)};
}
async function readDatasetCase(id:string,caseId:string){
  if(typeof api.datasetCase==="function")return api.datasetCase(id,caseId);
  return (await api.dataset(id)).rows.find(row=>row.case_id===caseId) ?? null;
}
type UiField = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
function textInput(target: unknown): target is UiField {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}
function dashElement<T extends Element>(selector: string, ctor: {new(): T}, root: ParentNode = document): T | null {
  const node = root.querySelector(selector);
  return node instanceof ctor ? node : null;
}
function requireElement<T extends Element>(selector: string, ctor: {new(): T}, root: ParentNode = document): T {
  const node = dashElement(selector, ctor, root);
  if (!node) throw Error("Missing screen control " + selector);
  return node;
}
const $ = (selector:string, root:ParentNode=document) => requireElement(selector,HTMLElement,root);
function formText(form:HTMLFormElement,name:string):string {
  const field=form.elements.namedItem(name);
  return textInput(field) ? field.value : "";
}
function staleDesktopMethod(error:unknown) {
  return /No handler registered|(?:api|window\.dash)\.[\w$]+ is not a function/i.test(error instanceof Error?error.message:String(error));
}
function errorText(error:unknown):string {
  if(staleDesktopMethod(error))return "This action is unavailable in the current desktop session. Quit and reopen DASH to load its desktop services.";
  const raw=error instanceof Error?error.message:String(error);
  return raw.replace(/^(?:Error: )?(?:Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?)+/i,"").trim() || "DASH could not complete this action.";
}
function inlineError(host:HTMLElement,error:unknown) {
  if(!host.isConnected)return;
  const note=host.querySelector<HTMLElement>(":scope > [data-action-error]") || document.createElement("div");
  note.dataset.actionError="";note.className="wf-error spacer";note.setAttribute("role","alert");
  note.textContent=errorText(error);
  if(!note.isConnected)host.append(note);
}
function readFailure(label:string,error:unknown,button:string) {
  return '<section class="wf-error spacer" data-read-error role="alert"><strong>'+esc(label)+'</strong><p>'+esc(errorText(error))+
    '</p><button type="button" data-act="retry-read">'+esc(button)+'</button></section>';
}
let visit=0;
function currentVisit() {
  const started=visit;
  return ()=>started===visit;
}
function isRecord(value:unknown):value is Record<string,unknown> {return value!==null && typeof value==="object" && !Array.isArray(value);}
function isRunMode(value:unknown):value is UiMode { return value==="quick" || value==="dataset"; }
function isGradeType(value:unknown):value is UiGradeType {
  return typeof value==="string" && Object.hasOwn(graderTypes,value);
}
function isNumber(value:unknown):value is number {return typeof value==="number" && Number.isFinite(value);}
const htmlEscapes:Record<string,string> = {"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"};
const esc = (v:unknown) => String(v ?? "").replace(/[&<>"']/g, c => htmlEscapes[c]);
const pretty = (v:unknown) => esc(JSON.stringify(v, null, 2));
const nav = [
  ["home", "Overview", "home"],
  ["compare", "Quick compare", "compare"],
  ["new", "Dataset run", "runs"],
  ["eval-agent", "Agent EvalBench", "candidate"],
  ["history", "Run history", "case"],
  ["series", "Curated series", "runs"],
  ["drafts", "Drafts", "case"],
  ["expert-log", "Expert Log", "case"],
  ["datasets", "Datasets", "database"],
  ["prompts", "Prompt catalog", "case"],
  ["agents", "Agents", "candidate"],
  ["roles", "Domain agents", "candidate"],
  ["graders", "Graders", "runs"],
  ["providers", "Local runtimes", "device"],
  ["developer", "Developer", "runs"],
];
const svg = (name:string, cl = "icon") =>
  '<svg class="' +
  cl +
  '" aria-hidden="true"><use href="#' +
  name +
  '"/></svg>';
const btn = (title:string, act:string, cl = "") =>
  '<button class="' + cl + '" data-act="' + act + '">' + title + "</button>";
const link = (title:string, to:string, cl = "button") =>
  '<a href="#' + to + '" class="' + cl + '">' + title + "</a>";
const tag = (t:unknown, status = false) =>
  '<span class="tag"' + (status ? ' data-status="' + esc(t) + '"' : "") + '>' + esc(t) + "</span>";
const heading = (over:string, title:string, desc = "") =>
  '<div class="heading"><span class="above">' +
  esc(over) +
  "</span><h1>" +
  esc(title) +
  "</h1>" +
  (desc ? "<p>" + esc(desc) + "</p>" : "") +
  "</div>";
const bar = (title:string, action = "") =>
  '<div class="bar"><h2>' + esc(title) + "</h2>" + action + "</div>";
function setupHelp(id:string,label:string,example:string) {
  const target=esc("setup-help-"+id);
  return '<button type="button" class="setup-help-trigger" aria-label="'+esc(label)+'" aria-describedby="'+target+'" interestfor="'+target+'" popovertarget="'+target+'" popovertargetaction="show"><span aria-hidden="true">?</span></button>'+
    '<span class="setup-help-content" id="'+target+'" role="tooltip" popover="hint">'+esc(example)+'</span>';
}
function runToolbar(status:string, actions:string) {
  return '<div class="workspace-toolbar"><div class="row run-metadata">'+status+
    '</div><div class="row run-actions">'+actions+'</div></div>';
}
const opt = (value:unknown, title:unknown, chosen:unknown) =>
  '<option value="' +
  esc(value) +
  '" ' +
  (chosen === value ? "selected" : "") +
  ">" +
  esc(title) +
  "</option>";
const displayTime = (s:string) =>
  new Date(s).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const box = (label:string, data:unknown) =>
  "<h3>" + esc(label) + "</h3><pre>" + pretty(data) + "</pre>";
let state:UiState,
  packId = "earnings",
  datasetId = "",
  token = 0,
  poll:number|undefined,
  toastTimer:number|undefined,
  baseline = "",
  baselineCandidate = "",
  currentCandidate = "",
  current:UiRunDetail|null = null;
function message(s:string) {
  $("#msg").textContent = s;
  $("#msg").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#msg").hidden = true), 6500);
}
function trail() {
  const parts=(visibleHash.slice(1) || "home").split("/");
  const entry=entryFromHash(visibleHash);
  if(parts[0]==="eval-agent" && entry)return [entry.mode==="quick"?"compare":"new"];
  return parts;
}
function dataset() {
  return state.datasets.find(d=>d.id===datasetId && d.pack===packId);
}
function pack() {
  return state.packs.find((p) => p.id === packId);
}
function models() {
  return state.servers.flatMap((p) => p.models);
}
function pickers() {
  const choices = state.datasets.filter((d) => d.pack === packId);
  return (
    '<div class="cols"><label class="field"><span>Scenario</span><select id="pack">' +
    state.packs.filter(p=>state.datasets.some(d=>d.pack===p.id)).map((p) => opt(p.id, p.title, packId)).join("") +
    '</select></label><label class="field"><span>Dataset snapshot</span><select id="ds">' +
    choices
      .map((d) =>
        opt(
          d.id,
          savedSnapshotLabel(d),
          datasetId,
        ),
      )
      .join("") +
    "</select></label></div>"
  );
}
function tile(to:string, icon:string, title:string, desc:string) {
  return link(
    svg(icon + "-i") +
      "<span><b>" +
      title +
      "</b><small>" +
      desc +
      "</small></span><em>↗</em>",
    to,
    "tile",
  );
}
function overviewRuns(items:UiRunSummary[]) {
  if (!items.length) return '<div class="empty">Your saved runs will appear here.</div>';
  const labels = '<div class="overview-run overview-run-head" aria-hidden="true"><span>Run</span><span>Execution</span><span>Started</span><span>Status</span></div>';
  return labels + items.map(r =>
    '<a class="overview-run" href="#run/' + esc(r.id) + '"><div><strong>' + esc(r.title) +
    '</strong><small>' + esc(r.id.slice(0, 8)) + '</small></div><span class="execution">' + esc(runKind(r)) +
    '</span><time datetime="' + esc(r.created) + '">' + esc(displayTime(r.created)) + '</time>' + tag(r.status, true) + '</a>'
  ).join("");
}
function loadedModelCount() {
  const online = state.servers.filter(s => s.online);
  if (!online.length) return "—";
  const inventory = online.flatMap(s => s.models);
  const loaded = inventory.filter(m => m.loaded === true).length;
  return loaded || !inventory.some(m => m.loaded == null) ? String(loaded) : "—";
}
function memorySize(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes)) return "Unavailable";
  const gib = bytes / 2 ** 30;
  return gib.toLocaleString(undefined, {maximumFractionDigits:2}) + " GiB";
}
function cpuPercent(value?: number | null): string {
  return value == null || !Number.isFinite(value) ? "Unavailable" :
    value.toLocaleString(undefined, {maximumFractionDigits:2}) + "%";
}
function deviceDetails(power:UiPower|null) {
  const host = power?.host;
  const platforms: Record<string,string> = {darwin:"macOS",win32:"Windows",linux:"Linux"};
  const platform = [platforms[host?.platform ?? ""] || host?.platform, host?.arch].filter(Boolean).join(" · ") || state.device;
  const lines: [string, string][] = [
    ["Platform", platform], ["Processor", host?.cpu || "Unavailable"],
    ["DASH memory", memorySize(power?.memory?.appWorkingSetBytes)],
    ["Host memory", memorySize(power?.memory?.freeBytes) + " free / " + memorySize(power?.memory?.totalBytes ?? (host?.memoryGiB ? host.memoryGiB * 2 ** 30 : null))],
    ["DASH CPU", cpuPercent(power?.cpu?.appPercent)], ["Host CPU", cpuPercent(power?.cpu?.systemPercent)],
    ["Data volume", memorySize(power?.disk?.usedBytes) + " used · " + memorySize(power?.disk?.availableBytes) + " available"],
    ["Device power", isNumber(power?.watts) ? developerMetric(power.watts," W") : "Unavailable"],
  ];
  const time = power?.at ? Date.parse(power.at) : NaN;
  return '<b>Device details</b><dl>' + lines.map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>').join("") +
    '</dl><small>DASH memory sums Electron process working sets. CPU is a share of host capacity. Data volume holds this workspace.</small>' +
    '<small>'+esc([power?.source, Number.isFinite(time) ? new Date(time).toLocaleTimeString() : ""].filter(Boolean).join(" · "))+'</small>';
}
function overviewStats(power:UiPower|null) {
  const host=power?.host;
  const hint=[host?.cpu || state.device,host?.memoryGiB ? host.memoryGiB+" GiB RAM" : "",power?.watts!=null ? developerMetric(power.watts," W") : ""].filter(Boolean).join(" · ");
  return '<div class="timing-strip"><div class="power-stat"><button type="button" class="device-stat" popovertarget="device-details" title="'+esc(hint+'. Open live device measurements.')+'">'+
    'Device power<strong>'+(isNumber(power?.watts) ? developerMetric(power.watts," W") : "Unavailable")+'</strong><span aria-hidden="true">ⓘ</span></button>'+
    '<div id="device-details" popover="auto" role="region" aria-label="Live device measurements">'+deviceDetails(power)+'</div></div>'+
    '<a href="#providers" title="Models confirmed loaded by the latest LM Studio and Ollama inventory.">Loaded models<strong id="overview-loaded-models">'+loadedModelCount()+'</strong></a>'+
    '<a href="#datasets" title="Versioned snapshots in the local DASH dataset catalog.">Dataset snapshots<strong>'+state.datasets.length+'</strong></a>'+
    '<a href="#history" title="Every saved run in this workspace, including failed runs and grader tests.">Total runs<strong id="overview-total-runs">'+(state.runs.length+(state.unavailableRunIds?.length ?? 0))+'</strong></a></div>';
}
function bindDeviceDetails() {
  const stat = dashElement(".power-stat",HTMLElement);
  if (!stat) return;
  const button = stat.querySelector("button"), details = dashElement("[popover]",HTMLElement,stat);
  if (!button || !details) return;
  let generation = 0;
  let refreshTimer: number | undefined;
  details.addEventListener("toggle", () => {
    const current = ++generation;
    window.clearTimeout(refreshTimer);
    if (!details.matches(":popover-open")) return;
    const refresh = async () => {
      if (!details.isConnected || current !== generation || !details.matches(":popover-open")) return;
      const reading = await api.power(true).catch(() => null);
      if (!details.isConnected || current !== generation || !details.matches(":popover-open")) return;
      details.innerHTML = deviceDetails(reading);
      const value = button.querySelector("strong");
      if (value) value.textContent = isNumber(reading?.watts) ? developerMetric(reading.watts," W") : "Unavailable";
      refreshTimer = window.setTimeout(refresh, 3000);
    };
    void refresh();
  });
}
async function home() {
  const power = typeof api.power === "function" ? await api.power().catch(() => null) : null;
  return '<div class="overview"><div class="overview-work"><h1>Overview</h1><p class="overview-description">Domain Assessment &amp; Scoring Harness · Evaluate models and deployed agents against your business criteria.</p><section aria-labelledby="start-evaluation">'+
    '<h2 id="start-evaluation">Start an evaluation</h2><div class="tiles">'+
    tile("compare","compare","Quick compare","Compare model answers to one prompt")+
    tile("eval-agent","candidate","Agent EvalBench","Compare Pi, Hermes or your own compatible agent endpoints on the same cases")+
    tile("new","runs","Dataset run","Evaluate candidates across a saved set of cases")+'</div></section>'+
    '<section class="overview-gdpval" aria-labelledby="overview-gdpval"><h2 id="overview-gdpval">GDPval work samples</h2>'+
    '<p>Run a synthetic evaluation using a task written by an industry expert. DASH uses OpenAI’s GDPval tasks for Manufacturing, Automotive and Financial Services. Its graders score the written response against selected criteria from the published rubric.</p>'+
    '<div class="row">'+link("Try a Quick sample","compare/gdpval","link")+link("Explore GDPval datasets","new/gdpval","link")+'</div></section>'+
    bar("Recent runs",'<div class="row">'+link("Open drafts","drafts","link")+link("View history →","history","link")+'</div>')+
    '<div class="overview-runs">'+overviewRuns(state.runs.slice(0,6))+'</div></div>'+
    overviewStats(power)+'<section class="overview-workflow" aria-label="Evaluation workflow">'+
    '<h2 class="workflow-title">Evaluation workflow</h2>'+outcomeTrack()+'</section></div>';
}
function developerMetric(value:unknown, unit = "") {
  return typeof value === "number" && Number.isFinite(value)
    ? esc(value.toLocaleString(undefined, { maximumFractionDigits: 2 }) + unit)
    : "—";
}
const operationLabels:Record<UiMonitorSnapshot["rows"][number]["operation"],string>={
  "workspace.open":"Open workspace", "catalog.refresh":"Refresh runtime inventory", "prompt.prepare":"Prepare candidate prompt",
  "run.admit":"Accept run", "run.execute":"Execute run", "model.infer":"Observe model request", "agent.infer":"Observe agent request",
  "case.checkpoint":"Save case record", "grader.evaluate":"Evaluate grader", "expert.review":"Review evidence", "opik.sync":"Publish to Opik",
};
const exportLabels:Record<UiMonitorSnapshot["exportStatus"],string>={
  local:"External export is off.", starting:"External export is starting.", enabled:"External export is configured.",
  invalid:"The external export configuration is invalid.", unavailable:"The external collector is unavailable.", stopped:"External export has stopped.",
};
async function readApplicationMonitoring():Promise<{html:string;ok:boolean}> {
  const restart="<p>Quit DASH completely and reopen it to load application monitoring.</p>";
  if(typeof api.applicationMonitoring!=="function")return {html:restart,ok:false};
  try {
    const snapshot=await api.applicationMonitoring();
    const rows=snapshot.rows.filter(row=>row.active+row.completed+row.failed+row.canceled>0);
    const observed=rows.length ? table(["Operation","Active","Succeeded","Failed","Canceled","Last","Longest"],rows.map(row=>[
      esc(operationLabels[row.operation]),developerMetric(row.active),developerMetric(row.completed),developerMetric(row.failed),developerMetric(row.canceled),
      row.lastMs===null?"—":esc(timingDuration(row.lastMs)),row.lastMs===null?"—":esc(timingDuration(row.maxMs)),
    ])) : "<p>No monitored operations have started in this session.</p>";
    const queue=snapshot.caseQueue?.length?'<details><summary>DASH execution queue</summary>'+
      table(["Concurrency limit","Cases started","Mean wait","Longest wait"],snapshot.caseQueue.filter(row=>row.samples>0).map(row=>[
        esc(row.limit),esc(row.samples),esc(timingDuration(row.totalWaitMs/row.samples)),esc(timingDuration(row.maxWaitMs)),
      ]))+'</details>':"";
    const outcomes={success:"Succeeded",failed:"Failed",canceled:"Canceled"};
    const recent=snapshot.recent.length ? '<details><summary>Recent operations</summary>'+
      table(["Most recent first","Outcome","Duration"],snapshot.recent.map(event=>[
        esc(operationLabels[event.operation]),outcomes[event.outcome],esc(timingDuration(event.durationMs)),
      ]))+"</details>" : "";
    const logStatus={starting:"DASH is opening the local operations log. Select Refresh monitoring to check its status.",
      active:"The local operations log saves completed stages, outcomes and durations across restarts.",
      unavailable:"The local operations log is unavailable. Session counts are still available here.",disabled:"The local operations log is off for this session."};
    return {ok:true,html:"<p>Counts since "+esc(displayTime(snapshot.since))+". "+exportLabels[snapshot.exportStatus]+
      (snapshot.dropped?" Dropped export records: "+developerMetric(snapshot.dropped)+".":"")+"</p>"+observed+queue+recent+
      "<p>"+logStatus[snapshot.localPersistence]+(snapshot.localPersistence==="active"?" DASH keeps <code>operations.log</code> and one backup, about 1 MiB each.":"")+
      (snapshot.localDropped?" Dropped local log entries: "+developerMetric(snapshot.localDropped)+".":"")+"</p>"};
  } catch(error) {
    return {ok:false,html:incompatibleDesktopMethod(error)?restart:"<p>Couldn’t read monitoring for this session. Refresh monitoring to try again.</p>"};
  }
}
function applicationMonitoringPanel(content:string) {
  return '<section id="application-monitoring" class="panel" aria-labelledby="application-monitoring-title">'+
    '<div class="bar"><h2 id="application-monitoring-title">Application monitoring</h2>'+btn("Refresh monitoring","refresh-monitoring")+'</div>'+
    '<div data-monitor-summary>'+content+'</div><span data-monitor-announcement class="visually-hidden" role="status"></span>'+
    btn("Open log folder","open-monitoring-folder")+'</section>';
}
function validCaseConcurrencySettings(value:unknown):value is Awaited<ReturnType<DashBridge["caseConcurrencySettings"]>> {
  if(!isRecord(value))return false;
  const limit=(v:unknown)=>typeof v==="number" && Number.isInteger(v) && v>=1 && v<=4;
  return (value.mode==="manual" || (value.mode==="auto" && value.limit===value.automaticLimit)) &&
    limit(value.limit) && limit(value.automaticLimit) && typeof value.rationale==="string";
}
function incompatibleDesktopMethod(error:unknown) {
  return staleDesktopMethod(error) || (error instanceof Error && error.message.includes("unavailable in the running version of DASH"));
}
async function caseConcurrencyPanel() {
  const title='<section class="panel" aria-labelledby="case-concurrency-title"><h2 id="case-concurrency-title">Case concurrency</h2>';
  const restart="<p>Quit DASH completely and reopen it to load case concurrency settings.</p>";
  if(typeof api.caseConcurrencySettings!=="function" || typeof api.setCaseConcurrency!=="function")return title+restart+"</section>";
  try {
    const settings=await api.caseConcurrencySettings();
    if(!validCaseConcurrencySettings(settings))return title+restart+"</section>";
    const selected=settings.mode==="auto"?"auto":String(settings.limit);
    return title+'<form id="case-concurrency"><label class="field">Maximum concurrent cases'+
      '<select id="case-concurrency-limit" aria-describedby="case-concurrency-help">'+
      opt("auto","Automatic",selected)+'<optgroup label="Manual">'+
      [1,2,3,4].map(n=>opt(String(n),n===1?"1 case":n+" cases",selected)).join("")+
      '</optgroup></select></label><p id="case-concurrency-help"><span data-capacity-rationale>'+esc(settings.rationale)+'</span>'+
      ' Automatic allows up to four deployed-agent requests across dataset runs, with one case per agent per run. Local models use the host estimate and their reported prediction slots. A manual limit applies across runs.</p>'+
      '<button type="submit" disabled>Save case limit</button> <span role="status">Current setting is saved.</span></form></section>';
  } catch(error) {
    return title+(incompatibleDesktopMethod(error)?restart:"<p>Couldn’t read the case limit. "+btn("Retry case limit","retry-read")+"</p>")+"</section>";
  }
}

async function saveCaseConcurrency(form:HTMLFormElement) {
  const select=requireElement("select",HTMLSelectElement,form), button=requireElement("button",HTMLButtonElement,form);
  const status=requireElement('[role="status"]',HTMLElement,form);
  if(form.hasAttribute("data-nav-saving") || !navFieldChanged(select))return;
  const submitted=select.value;
  form.dataset.navSaving="";
  button.disabled=true;
  status.textContent="Saving case limit…";
  try {
    const saved=await api.setCaseConcurrency(submitted==="auto"?{mode:"auto"}:{mode:"manual",limit:Number(submitted)});
    if(!form.isConnected)return;
    if(!validCaseConcurrencySettings(saved)){
      status.textContent="Quit DASH completely and reopen it to confirm the saved case limit.";
      return;
    }
    requireElement('option[value=auto]',HTMLOptionElement,select).textContent="Automatic ("+saved.automaticLimit+")";
    requireElement('[data-capacity-rationale]',HTMLElement,form).textContent=saved.rationale;
    const value=saved.mode==="auto"?"auto":String(saved.limit);
    navSavedValues.set(select,value);
    select.toggleAttribute("data-nav-edited",navFieldChanged(select));
    select.toggleAttribute("data-nav-recent",navFieldChanged(select));
    const label=saved.mode==="auto"?"Automatic":String(saved.limit);
    status.textContent="Saved "+label+"."+ (navFieldChanged(select)?" Your later change is unsaved.":"");
  } catch(error) {
    if(form.isConnected)status.textContent=incompatibleDesktopMethod(error)
      ?"Quit DASH completely and reopen it to save the case limit.":"Couldn’t save the case limit. Select Save case limit to try again.";
  } finally {
    delete form.dataset.navSaving;
    button.disabled=!navFieldChanged(select);
  }
}

function developerRuntimeInventory(server:UiServer|undefined) {
  const instances=server?.instances;
  return (
    '<section class="panel">' +
    '<div class="row">' +
    tag(server?.online ? "Connected" : server ? "Offline" : "Checking") +
    (server?.checkedAt
      ? "<small>Checked " +
        esc(new Date(server.checkedAt).toLocaleTimeString()) +
        "</small>"
      : "") +
    "</div>" +
    (Array.isArray(instances)
      ? instances.length
        ? table(
            ["Loaded instance", "Model", "Context", "Parallel predictions", "Quantization"],
            instances.map((i) => [
              esc(i.id),
              esc(i.model),
              developerMetric(i.context),
              developerMetric(i.parallelCapacity),
              esc(i.quantization) || "—",
            ]),
          )
        : "<p>No model instances are loaded.</p>"
      : "<p>Loaded-instance inventory is unavailable.</p>") +
    "</section>"
  );
}
async function refreshDeveloperInventory(panel:HTMLElement) {
  panel.setAttribute("aria-busy","true");
  try {
    const servers=await api.refresh();
    if(panel.isConnected)panel.innerHTML=developerRuntimeInventory(servers.find(server=>server.provider==="lmstudio"));
  } catch(error) {
    if(panel.isConnected)panel.insertAdjacentHTML("afterbegin",readFailure("Couldn’t refresh the LM Studio session inventory",error,"Retry session check"));
  } finally {panel.removeAttribute("aria-busy");}
}
async function developerPage(id?:string) {
  const [platformTraces,monitoring,concurrency]=await Promise.all([platformTraceCollection(),readApplicationMonitoring(),caseConcurrencyPanel()]);
  const server=state.servers.find(server=>server.provider==="lmstudio");
  const checkInventory=!server || Date.now()-Date.parse(server.checkedAt)>15_000;
  let out =
    heading(
      "Workspace",
      "Developer",
      "Inspect local model sessions and the traces saved by DASH.",
    ) +
    concurrency+applicationMonitoringPanel(monitoring.html)+developerTraceSettings()+platformTraces+bar("LM Studio sessions",btn("Refresh sessions","refresh"))+
    "<div"+(checkInventory?" data-check-inventory":"")+">"+developerRuntimeInventory(server)+"</div>";
  if (!state.runs.length)
    return (
      out +
      bar("Run traces") +
      '<div class="panel">Saved runs will appear here.</div>'
    );
  const key = id || state.runs[0].id;
  out +=
    bar("Run traces", link("Open run", "run/" + key, "link")) +
    '<div class="panel"><label class="field"><span>Saved run</span><select id="developer-run">' +
    state.runs
      .map((r) =>
        opt(
          r.id,
          r.title + " · " + displayTime(r.created) + " · " + r.id.slice(0, 8),
          key,
        ),
      )
      .join("") +
    '</select></label>';
  let run:UiDiagnostic;
  try{run=await api.diagnostics(key);}
  catch(error){return out+'</div>'+readFailure("Couldn’t read the saved run traces",error,"Retry traces");}
  out+='<div class="row">'+tag(run.status, true) +
    tag(run.fixture ? "Fixture replay" : "Live inference") +
    "</div>";
  const counts = run.candidates.map((c) => {
    const cases = run.traces.filter((r) => r.candidateId === c.id);
    function medianTiming(key:"latency_ms"|"provider_first_token_ms"|"first_token_ms") {
      const readings=cases.map(r=>r.telemetry?.[key]).filter((v):v is number=>typeof v==="number" && Number.isFinite(v) && v>=0).sort((a,b)=>a-b);
      const n=readings.length;
      if(!n)return "—";
      const median=(readings[(n-1)>>1]+readings[n>>1])/2;
      return developerMetric(median," ms")+" ("+n+"/"+cases.length+")";
    }
    const count = (stage:string) => cases.filter((r) => r.stage === stage).length;
    return [
      esc(c.model),
      cases.length,
      count("Runtime error"),
      count("Output format"),
      count("Grading"),
      medianTiming("latency_ms"),
      medianTiming("provider_first_token_ms"),
      medianTiming("first_token_ms"),
    ];
  });
  out +=
    table(
      [
        "Candidate",
        "Traces",
        "Runtime errors",
        "Format failures",
        "Other grade failures",
        "Median latency",
        "Median model TTFT",
        "Median DASH first visible output",
      ],
      counts,
    ) + "</div>";
  if (!run.traces.length)
    return (
      out + '<p class="muted">No completed case traces in this snapshot.</p>'
    );
  out +=
    bar("Case telemetry") +
    '<div class="panel">' +
    table(
      [
        "Case",
        "Candidate",
        "Stage",
        "Device power",
        "Latency",
        "Model TTFT",
        "DASH first visible output",
        "Input tokens",
        "Cached input tokens",
        "Output tokens",
        "DASH device energy (est.)",
      ],
      run.traces.map((r) => [
        link(esc(r.caseId), "run/" + key + "/" + r.index, "link"),
        esc(r.candidateId),
        esc(r.stage),
        developerMetric(r.telemetry?.device_power?.average_w, " W"),
        developerMetric(r.telemetry?.latency_ms, " ms"),
        developerMetric(r.telemetry?.provider_first_token_ms," ms"),
        developerMetric(r.telemetry?.first_token_ms," ms"),
        developerMetric(r.telemetry?.input_tokens),
        cachedInputLabel(r.telemetry?.cached_input_tokens),
        developerMetric(r.telemetry?.output_tokens),
        deviceEnergyReading(r.telemetry?.device_power),
      ]),
    ) +
    "<small>Energy covers this device, including other activity. Remote server energy is unavailable.</small></div>" +
    bar("Trace details") +
    '<div class="stack">' +
    run.traces
      .map(
        (r) =>
          '<details class="card"><summary>' +
          esc(r.caseId) +
          " · " +
          esc(r.candidateId) +
          " · " +
          esc(r.stage) +
          "</summary><p>" +
          esc(r.note) +
          "</p>" +
          box("Trace", {
            trace_id: r.traceId,
            adapter: r.adapter,
            started: r.started,
            finished: r.finished,
            finish_reason: r.finishReason,
          }) +
          box("Collected telemetry", r.telemetry) +
          link(
            "Inspect input and response",
            "run/" + key + "/" + r.index,
            "link",
          ) +
          "</details>",
      )
      .join("") +
    "</div>";
  return out;
}
let loadingModelKey:string|null=null;
function loadModelButton(model:UiModel):string {
  if (model.provider!=="lmstudio" || model.loadIssue || !model.nativeKey || model.loaded!==false) return "";
  const pending=loadingModelKey===model.nativeKey;
  const disabled=loadingModelKey!==null || !!state.active;
  return '<button type="button" class="btn" data-act="load-local-model" data-key="'+esc(model.nativeKey)+'"'+
    (disabled?' disabled':'')+' aria-label="'+esc((pending?"Loading ":"Load ")+model.nativeKey)+'">'+
    (pending?"Loading…":state.active?"Run active":"Load")+'</button>';
}
function runtimeModelRow(model:UiModel):string {
  let status = "Load state unknown";
  if (model.loadIssue) status = "Native decision service required";
  else if (model.loaded === true) status = "Loaded and ready";
  else if (loadingModelKey !== null && model.provider === "lmstudio" && model.nativeKey === loadingModelKey) status = "Loading";
  else if (model.loaded === false) status = "On disk";
  const metadata = [
    model.loadIssue,
    model.nativeKey !== model.model ? model.nativeKey : null,
    model.quantization,
    model.revision?.slice(0, 18) || "Revision unavailable",
  ].filter(Boolean).join(" · ");
  return '<div class="listrow runtime-model"><div class="runtime-model-info"><div class="runtime-model-heading"><strong>' +
    esc(model.model) + '</strong>' + tag(status, true) + '</div><small>' + esc(metadata) +
    '</small></div>' + loadModelButton(model) + '</div>';
}
function providersPage() {
  return (
    heading(
      "Workspace",
      "Local runtimes",
      "Load a local model, inspect your runtimes, or connect a Pi or Hermes agent.",
    ) +
    '<div class="bar"><h2>Connections</h2>' +
    btn("Refresh models", "refresh") +
    '</div><div class="cols runtime-connections">' +
    state.servers
      .map(
        (s) =>
          '<div class="panel"><div class="row"><h3>' +
          esc(s.title) +
          "</h3>" +
          tag(s.online ? "Connected" : "Offline", true) +
          '</div><p class="mono">' +
          esc(s.address) +
          "</p>" +
          (s.online && s.models.length
            ? s.models.map(runtimeModelRow).join("")
            : "<small>" +
              esc(
                s.online
                  ? "No models listed."
                  : "Start the local server, then refresh.",
              ) +
              "</small>") +
          "</div>",
      )
      .join("") +
    "</div>" + agentConnections()
  );
}
function table(cols:string[], rows:unknown[][]) {
  return (
    '<div class="tablewrap"><table><thead><tr>' +
    cols.map((x) => "<th>" + esc(x) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (row) =>
          "<tr>" + row.map((c) => "<td>" + c + "</td>").join("") + "</tr>",
      )
      .join("") +
    "</tbody></table></div>"
  );
}
async function paired(run:UiRunDetail) {
  const m = run.manifest;
  const choices = state.runs.filter(
    (r) =>
      r.id !== m.id &&
      r.status === "completed" &&
      r.mode === "dataset" &&
      Boolean(r.fixture) === m.fixture,
  );
  if (!choices.length) return "";
  let content = "";
  if (choices.some((r) => r.id === baseline)) {
    const other = await api.detail(baseline),
      b = other.manifest;
    if (
      b.datasetId !== m.datasetId ||
      b.policyHash !== m.policyHash ||
      b.caseSetHash !== m.caseSetHash
    )
      content =
        "<p>Dataset, case set or scoring policy differs. Choose a compatible run.</p>";
    else {
      const c =
        m.candidates.find((x) => x.id === currentCandidate) || m.candidates[0];
      const ref =
        b.candidates.find((x) => x.id === baselineCandidate) ||
        b.candidates.find((x) => x.id === c.id) ||
        b.candidates[0];
      const pairs = run.results.flatMap(r => {
        if (r.candidateId !== c.id || !r.score) return [];
        const baselineScore = other.results.find(o => o.caseId === r.caseId && o.candidateId === ref.id && o.score)?.score;
        return baselineScore ? [{current:r.score, baseline:baselineScore}] : [];
      });
      content =
        '<div class="cols"><label class="field"><span>Current candidate</span><select id="currentCandidate">' +
        m.candidates.map((v) => opt(v.id, v.model, c.id)).join("") +
        '</select></label><label class="field"><span>Baseline candidate</span><select id="baselineCandidate">' +
        b.candidates.map((v) => opt(v.id, v.model, ref.id)).join("") +
        "</select></label></div>" +
        baselineComparison(pairs,c.model,ref.model) +
        "<small>Current minus baseline on shared scored cases. Fewer false accepts means fewer incorrect proposals to auto-accept.</small>" +
        (b.promptHash !== m.promptHash ? "<p>These runs use different prompts. The difference in scores can reflect the instructions as well as the candidate.</p>" : "");
    }
  }
  return (
    bar("Baseline comparison") +
    '<div class="panel"><label class="field"><span>Saved baseline</span><select id="baseline">' +
    opt("", "Choose a completed run", baseline) +
    choices
      .map((r) =>
        opt(
          r.id,
          r.title + " · " + displayTime(r.created) + " · " + r.id.slice(0, 8),
          baseline,
        ),
      )
      .join("") +
    "</select></label>" +
    content +
    "</div>"
  );
}
function observationLabel(result:UiResult):string|null {
  if (result.dispatchState==="canceled") return "Observation canceled";
  if (result.dispatchState==="interrupted") return "Observation interrupted";
  return null;
}
function usageLabels(row:UiResult|undefined,checked:number|undefined,running:boolean,usage?:CandidateUsage) {
  const actual=row?.telemetry?.input_tokens ?? usage?.inputTokens, output=row?.telemetry?.output_tokens ?? usage?.outputTokens;
  const verified=row?.inputBudget?.tokens ?? checked;
  const waiting=running?"Pending":"Unreported";
  const input=actual!=null?actual.toLocaleString():verified!=null?verified.toLocaleString()+" checked":waiting;
  const produced=output!=null?output.toLocaleString():usage?.approximateOutputTokens!=null?"≈"+usage.approximateOutputTokens.toLocaleString():waiting;
  const cached=cachedInputLabel(row?.telemetry?.cached_input_tokens ?? usage?.cachedInputTokens,running);
  const visible=row?.telemetry?.first_token_ms ?? usage?.firstTokenMs;
  const modelTtft=!row?.agent?row?.telemetry?.provider_first_token_ms:null;
  const first=(modelTtft!=null?" · Model TTFT "+developerMetric(modelTtft," ms"):"")+
    (visible!=null?" · First visible output (DASH) "+developerMetric(visible," ms"):"");
  return {input,cached,produced,first};
}
function responseTokenUsage(row:UiResult|undefined,part:UiLanePartial|undefined,running:boolean,provider:string,sharedPower:boolean) {
  const {input,cached,produced,first}=usageLabels(row,part?.checkedInputTokens,running,running ? part?.usage : undefined);
  const energy=sharedPower ? "" : ' · Device energy (est.) <strong>'+deviceEnergyReading(row?.telemetry?.device_power,provider,running)+'</strong>';
  return '<p class="muted response-token-usage"'+(running && part?' data-current-usage="'+esc(part.candidateId)+'" data-current-case="'+esc(part.caseId)+'"':'')+'>Input tokens <strong data-input-count>'+esc(input)+
    '</strong> · <span title="'+cacheUsageHint+'">Cached input tokens <strong data-cached-input>'+esc(cached)+'</strong></span> · Output tokens <strong data-output-count>'+esc(produced)+'</strong><span data-first-output>'+esc(first)+'</span>'+energy+'</p>';
}
function concurrentRun(m:UiManifest):boolean {
  return m.executionMode==="parallel-lanes" || m.executionMode==="parallel-cases";
}
function sharedPowerMeasurement(m:UiManifest,live:boolean) {
  if(!concurrentRun(m))return "";
  const power=m.sharedDevicePower;
  return '<p class="muted" data-shared-device-power>Whole-device energy (est.) <strong>'+deviceEnergyReading(power,undefined,live)+'</strong>'+
    (power?.average_w!=null?' · Average power <strong>'+esc(developerMetric(power.average_w," W"))+'</strong>':'')+
    ' · Covers concurrent work and grading on the DASH device.</p>';
}
function activeRunPartials(run:UiRunDetail):UiLanePartial[] {
  if (run.liveLaneProgressVersion===1 && Array.isArray(run.candidatePartials))return run.candidatePartials;
  const part=run.partial;
  return part && typeof part.candidateId==="string" && typeof part.caseId==="string" && !part.stage ?
    [{...part,candidateId:part.candidateId,caseId:part.caseId}] : [];
}
function executionProgress(run:UiRunDetail) {
  const {manifest}=run;
  const active=activeRunPartials(run);
  const part=active[0];
  const candidate=manifest.candidates.find(c=>c.id===part?.candidateId);
  const saved=run.results.filter(r=>r.dispatchState!=="pending");
  const answers=run.receivedAnswerCount ?? saved.filter(r=>!r.dispatchState && !r.error && !!r.output?.trim()).length;
  const issues=saved.filter(r=>r.dispatchState || r.error || !r.output?.trim()).length;
  const grades=run.assessments.length;
  const total=manifest.candidates.length*manifest.caseIds.length;
  const estimates=total*manifest.graders.length;
  const waiting=active.find(lane=>agentWaitingAction(lane.agentProgress?.status));
  let activity=run.status==="queued" ? "Waiting to start" :
    manifest.candidates.some(item=>item.kind==="agent")?"Checking candidate readiness":"Checking model token budgets";
  if (manifest.fixture && !part) activity="Preparing recorded answers";
  if (run.partial?.stage) activity="Preparing the evaluation report · "+run.partial.stage;
  else if (waiting) {
    const lane=manifest.candidates.find(c=>c.id===waiting.candidateId);
    activity=candidateName(lane,waiting.candidateId)+" · "+agentWaitingAction(waiting.agentProgress?.status,agentProviderName(lane?.provider));
  }
  else if (active.length===1 && candidate && part && !part.grading && isAgentLane(candidate) && !saved.some(r=>r.candidateId===candidate.id && r.caseId===part.caseId))
    activity=liveAgentStage(part.agentProgress,agentProviderName(candidate.provider));
  else if (active.length>1) activity=active.length+" executions in progress · "+active.filter(lane=>lane.grading).length+" being graded";
  else if (candidate && part?.grading) activity="Scoring "+candidateName(candidate)+" · "+part.grading.name+" v"+part.grading.version;
  else if (candidate) activity=saved.some(r=>r.candidateId===candidate.id && r.caseId===part?.caseId)
    ? "Recording the result for "+candidateName(candidate) : candidateName(candidate)+(manifest.mode==="dataset" && part?.caseId ? " · "+part.caseId : " · Candidate response");
  return '<section class="run-activity" aria-label="Evaluation progress"><h2>Evaluation in progress</h2><p>'+esc(runWorkload(manifest.caseIds.length,manifest.candidates.length,manifest.candidates.every(c=>c.kind==="agent")))+'</p><p role="status">'+esc(activity)+'</p>'+
    candidateRace(run)+'<div class="run-activity-counts"><div><strong>'+esc(answers)+' / '+esc(total)+'</strong><span>Answers received</span>'+
    (issues ? '<small>'+esc(issues)+' interrupted or failed</small>' : '')+'</div>'+
    (estimates ? '<div><strong>'+esc(grades)+' / '+esc(estimates)+'</strong><span>Grader assessments recorded</span>'+
      '</div>' : '')+'</div></section>';
}
function runResponseIndex(run:UiRunDetail, record:string|undefined):number {
  if (!record)return -1;
  if (record.startsWith("trace-")) return run.results.findIndex(item=>expertTraceId(item)===record.slice(6));
  return /^\d+$/.test(record) ? Number(record) : -1;
}
async function runPage(id:string, record:string|undefined, seq:number) {
  const run = await api.detail(id),
    m = run.manifest;
  if (seq!==token) return "";
  current = run;
  if (record !== undefined) {
    const responseIndex=runResponseIndex(run,record);
    const r = run.results[responseIndex];
    if (!r) throw Error("Case result unavailable.");
    const snapshot=state.datasets.find(item=>item.id===m.datasetId);
    const row = m.datasetId
      ? await readDatasetCase(m.datasetId,r.caseId)
      : null;
    const deployment=m.candidates.find(candidate=>candidate.id===r.candidateId);
    if(isAgentLane(deployment)){
      const candidates=run.report?.candidates ?? m.candidates.map(c=>({id:c.id,label:c.model}));
      const lane=candidates.find(candidate=>candidate.id===r.candidateId) ?? {id:r.candidateId,label:r.candidateId};
      const trace=expertTraceId(r);
      return '<div class="row trace-navigation">'+link("← Run detail","run/"+encodeURIComponent(id),"link")+
        (record.startsWith("trace-") && trace?link("Expert Log for this trace",expertListPath({status:"pending",trace,page:0}),"link"):"")+'</div>'+
        heading("Agent EvalBench",r.caseId)+
        caseResponseCard(run,lane,candidates,r.caseId,true)+
        '<section class="agent-followup"><h2>Evaluate a change</h2>'+
        '<details class="card" data-agent-regrade><summary>Re-grade this saved output</summary>'+caseGrading(run,r,responseIndex,row,true)+'</details>'+
        ((!["queued","running"].includes(run.status) && repeatRunButton(m))?'<div><h3>Test another agent release</h3><p>Choose a release for a new run on the same cases.</p>'+repeatRunButton(m)+'</div>':"")+'</section>'+
        '<details class="card spacer"><summary>Case record and measurements</summary>'+
        (row?datasetCaseDetails(row,m.pack,snapshot):"")+(r.error && r.output?box("Runtime error",r.error):"")+
        (r.gradingError?box("Grading error",r.gradingError):"")+
        (r.score?box("Scenario score",r.score):"")+workflowCaseSummary(m,r)+responseTimings(r,deployment)+
        box("Trace",r.trace)+box("Collected telemetry",r.telemetry)+guardrailDetails(r.guardrail)+'</details>'+
        caseRerunControl(m);
    }
    return (
      '<div class="row trace-navigation">' + link("← Run detail", "run/" + id, "link") +
      (record.startsWith("trace-") ? link("Expert Log for this trace","expert-log/pending/"+encodeURIComponent(record.slice(6)),"link") : "")+ '</div>' +
      heading("Case detail", r.caseId, candidateName(m.candidates.find(c=>c.id===r.candidateId),r.candidateId)) +
      '<div class="row">' +
      tag(
        r.error
          ? observationLabel(r) ?? "Runtime error"
          : r.score
            ? r.score?.pass
              ? "Passed"
              : "Failed check"
            : r.gradingError ? "Scenario grader unavailable" : "Response",
      ) +
      '</div>'+caseRerunControl(m)+'<div class="cols spacer"><div class="panel">' +
      (row ? datasetCaseDetails(row,m.pack,snapshot) : box("Input", m.prompt)) +
      '</div><div class="panel"><h3>' + (r.dispatchState ? "Partial candidate output" : "Candidate output") + '</h3><pre>' +
      esc(r.output ?? (r.dispatchState ? "No response text was observed." : r.error)) +
      "</pre>" +
      (!m.fixture && !m.approvedPrompt ? responseTokenUsage(r,undefined,false,m.candidates.find(c=>c.id===r.candidateId)?.provider ?? "",concurrentRun(m)) : "") +
      (!m.fixture ? responseTimings(r,deployment) : "") +
      (!m.fixture && deployment?.provider==="lmstudio" ? providerReasoningDisclosure(id,expertTraceId(r),1,"LM Studio",r.telemetry?.reasoning_content_present===true || (r.telemetry?.reasoning_tokens ?? 0)>0) : "") +
      (r.telemetry?.input_count_difference_within_budget && r.inputBudget && r.telemetry.input_tokens!=null
        ? '<p class="note">LM Studio counted '+esc(r.inputBudget.tokens)+' input tokens before dispatch and reported '+esc(r.telemetry.input_tokens)+
          ' at completion. The response fit the recorded token limits.</p>' : "") +
      (r.error ? box(observationLabel(r) ?? "Runtime error", r.error) : "") +
      (r.gradingError ? '<p class="note">'+esc(r.gradingError)+'</p>' : "") +
      (r.score ? box("Score explanation", r.score) : "") +
      '</div></div>'+
      '<details class="card spacer"><summary>Case trace and telemetry</summary>' +
      box("Trace", r.trace) +
      box("Collected telemetry", r.telemetry) +
      "</details>" + guardrailDetails(r.guardrail) + workflowCaseSummary(m,r) + caseGrading(run,r,responseIndex,row)
    );
  }
  const live = ["queued", "running"].includes(run.status);
  let out =
    heading(
      m.fixture
        ? "Grader test · saved answers"
        : entryName(m.mode,manifestScope(m)),
      m.title,
      displayTime(m.created) + " · " + id.slice(0, 8),
    ) +
    runToolbar(
      tag(run.status, true) + (m.mode==="quick" && !m.industry ? "" : tag(m.industry || state.datasets.find(d=>d.id===m.datasetId)?.metadata?.industry || "Industry unrecorded")) + runVersionStatus(run),
      (!live ? repeatRunButton(m) : "") + runVersionLink(run) +
        (live ? btn("Stop run", "stop") : btn("Export run JSON", "export", "secondary-action"))
    );
  if (live) out+='<div id="live-read-status"></div>'+executionProgress(run);
  if (live && !m.fixture && run.liveUsageVersion!==1)
    out+='<p class="muted">This runner reports token usage when a response finishes. Quit and reopen DASH for live provider counts.</p>';
  if (m.error) out += '<div class="wf-error spacer" role="alert">' + esc(m.error) + "</div>";
  const partials=activeRunPartials(run);
  const sharedPower=concurrentRun(m);
  out+=runConcurrencySummary(m);
  if (live && m.mode==="dataset")out+=responseComparison(run);
  if (live) out+=sharedPowerMeasurement(m,true);
  if (live && !m.fixture && m.mode==="dataset") for(const part of partials) {
    if(part.grading)continue;
    const candidate=m.candidates.find(c=>c.id===part.candidateId);
    const saved=run.results.find(r=>r.candidateId===part.candidateId && r.caseId===part.caseId);
    if (candidate && !isAgentLane(candidate) && (!saved || saved.dispatchState==="pending")) out+='<p class="muted">'+esc(candidateName(candidate))+
      ' · '+esc(part.caseId)+'</p>'+responseTokenUsage(saved,part,true,candidate.provider,sharedPower);
  }
  if (m.guardrailFailure) out += guardrailDetails(m.guardrailFailure);
  if (!live) {
    out += responseComparison(run) + evaluationVerdict(run) + inferenceDiagnostics(run.report) +
      '<details class="report-disclosure"><summary>Performance and usage</summary>'+harnessRunMeasurements(m)+sharedPowerMeasurement(m,false)+performanceCharts(await runPerformance(id,run))+'</details>'+
      '<details class="report-disclosure"><summary data-report-scores>Evaluation scores and evidence</summary>'+scenarioResults(run)+evaluationReport(run)+structuredOutputSummary(run)+'</details>'+
      runTraceStatus(run)+'<details class="report-disclosure"><summary>Run configuration and telemetry</summary>';
  }
  out += workflowRunSummary(m, run.status);
  if(!m.fixture && m.parameters){
    const hasNative=m.candidates.some(c=>c.provider==="d1-omni");
    const generationModels=m.candidates.filter(c=>c.provider!=="d1-omni" && c.kind!=="agent");
    if(!hasNative || generationModels.length)out+='<p class="run-version-context"><strong>Candidate inference settings</strong> · '+
      (hasNative?esc(generationModels.map(c=>displayModel(c.model)).join(" · "))+" · ":"")+esc(formatSampling(m.parameters))+'</p>';
    if(hasNative)out+='<p class="run-version-context"><strong>D1 Omni</strong> · Eight native visual decisions. No generation budget or sampling controls.</p>';
  }
  if (m.fixture) out += '<p class="muted">These results show how the grader handled saved answers. Choose models in Dataset run to evaluate the saved cases live.</p>';
  if (m.mode === "quick") {
    out +=
      '<div class="panel spacer">' +
      box("Shared prompt", m.prompt) +
      "</div>";
    if (live) out += bar("Responses") +
      '<div class="responses">' +
      m.candidates
        .map((c) => {
          const i = run.results.findIndex((r) => r.candidateId === c.id),
            r = run.results[i];
          const part = partials.find(p=>p.candidateId===c.id);
          const streaming=live && !!part && !part.grading && (!r || r.dispatchState==="pending");
          const answer=streaming ? part?.text || r?.output : r?.output;
          return (
            '<article class="panel"><h3>' +
            esc(c.model) +
            "</h3><small>" +
            esc(c.provider) +
            '</small><pre data-live-candidate="' + esc(c.id) + '">' +
            esc(
              answer ||
                r?.error ||
                (live ? "Waiting…" : "No response"),
            ) +
            "</pre>" +
            (r || part ? responseTokenUsage(r,part,streaming,c.provider,sharedPower) : "")+
            (r && observationLabel(r) ? tag(observationLabel(r) ?? "") : "") +
            (r ? link("Inspect trace", "run/" + id + "/" + i, "link") : "") +
            "</article>"
          );
        })
        .join("") +
      "</div>";
  } else {
    if (live) out+=scenarioResults(run);
    if (!live) out+=bar("Candidate progress")+candidateRace(run);
    if (!live || run.results.length) out +=
      bar(live?"Saved cases":"Cases") +
      '<div class="panel">' +
      (run.results.length
        ? table(
            ["Case", "Candidate", "Result", "Reason"],
            run.results.map((r, i) => [
              link(esc(r.caseId), "run/" + id + "/" + i, "link"),
              esc(r.candidateId),
              esc(
                r.error
                  ? observationLabel(r) ?? "Runtime error"
                  : r.gradingError ? "Scenario grader unavailable" : !r.score ? "Grader evaluation" : r.score?.pass
                    ? "Passed"
                    : "Failed check",
              ),
              esc(r.error || r.gradingError || r.score?.reasons.join(", ") || (r.score ? "Matched reference" : "See grader scores and rationale")),
            ]),
          )
        : '<div class="empty">This run ended before DASH saved a case result.</div>') +
      "</div>";
    if (!live && m.pack?.kind !== "reference") out += await paired(run);
  }
  if(live && run.assessments?.length)out+=bar("Grader evaluations")+'<div class="panel">'+scoreRows(run.assessments)+"</div>";
  if (!m.fixture && (!live || run.results.length))
    out +=
      bar("Telemetry") +
      '<div class="panel">' +
      table(
        [
          "Candidate",
          "Case",
          "Latency",
          "Device power",
          "Model TTFT",
          "DASH first visible output",
          "Input tokens",
          "Cached input tokens",
          "Output tokens",
          "Device energy (est.)",
        ],
        run.results.map((r) => {
          const t = r.telemetry ?? {};
          return [
            esc(r.candidateId),
            esc(r.caseId),
            t.latency_ms != null ? esc(t.latency_ms) + " ms" : "—",
            developerMetric(t.device_power?.average_w, " W"),
            developerMetric(r.agent?null:t.provider_first_token_ms," ms"),
            developerMetric(t.first_token_ms," ms"),
            t.input_tokens ?? "—",
            cachedInputLabel(t.cached_input_tokens),
            t.output_tokens ?? "—",
            deviceEnergyReading(t.device_power,m.candidates.find(c=>c.id===r.candidateId)?.provider),
          ];
        }),
      ) +
      "<small>Model TTFT is the runtime’s time to its first generated token. DASH measures when the first visible answer fragment arrives. Energy covers sampled intervals on the device running DASH, including other activity. Remote server energy is unavailable.</small></div>";
  if(!live)out+="</details>";
  return (
    out +
    '<details class="card spacer"><summary>Run manifest</summary><pre>' +
    pretty(m) +
    "</pre></details>"
  );
}
function updateLaneStream(part:UiLanePartial,cursor:UiLaneCursor,update:UiLaneUpdate) {
  const id=CSS.escape(part.candidateId);
  if(update.contact && part.agentProgress && !part.grading){
    part.agentProgress.contact=update.contact;
    const label=agentStatusContact(part.agentProgress);
    for(const slot of document.querySelectorAll<HTMLElement>('[data-agent-contact="'+id+'"][data-contact-case="'+CSS.escape(part.caseId)+'"]')){
      if(slot.textContent!==label)slot.textContent=label;
    }
  }
  let outputObserved=!!update.text;
  if(update.usage) {
    const previous=part.usage;
    part.usage=update.usage;cursor.usageRevision=update.usage.revision;
    outputObserved ||= (update.usage.firstTokenMs!=null && previous?.firstTokenMs==null) ||
      (update.usage.outputTokens ?? 0)>(previous?.outputTokens ?? 0) ||
      (update.usage.approximateOutputTokens ?? 0)>(previous?.approximateOutputTokens ?? 0);
    const slot=document.querySelector<HTMLElement>('[data-current-usage="'+id+'"][data-current-case="'+CSS.escape(part.caseId)+'"]');
    if(slot) {
      const labels=usageLabels(undefined,part.checkedInputTokens,true,update.usage);
      requireElement("[data-input-count]",HTMLElement,slot).textContent=labels.input;
      requireElement("[data-cached-input]",HTMLElement,slot).textContent=labels.cached;
      requireElement("[data-output-count]",HTMLElement,slot).textContent=labels.produced;
      requireElement("[data-first-output]",HTMLElement,slot).textContent=labels.first;
    }
  }
  if(update.text) {
    const field=document.querySelector<HTMLElement>('[data-live-candidate="'+id+'"]');
    if(!field)return false;
    if(cursor.offset && field.firstChild instanceof Text)field.firstChild.appendData(update.text);
    else field.textContent=update.text;
    cursor.offset+=update.text.length;
  }
  if(outputObserved)showGenerating(part.candidateId);
  return true;
}
function pollRunProgress(seq:number,id:string,run:UiRunDetail) {
  const revision=run.liveRevision;
  const multiLane=run.liveLaneProgressVersion===1;
  if(revision==null || (multiLane ? typeof api.runLaneProgress : typeof api.runProgress)!=="function") {
    poll=window.setTimeout(()=>{if(seq===token)void render();},2000);return;
  }
  const parts=activeRunPartials(run);
  const cursors=parts.map(part=>({candidateId:part.candidateId,caseId:part.caseId,offset:part.text?.length ?? 0,usageRevision:part.usage?.revision ?? 0}));
  async function readProgress(revision:number):Promise<UiLaneProgress> {
    if(multiLane)return api.runLaneProgress(id,revision,cursors);
    const cursor=cursors[0];
    const update=run.liveUsageVersion===1 ? await api.runProgress(id,revision,cursor?.offset ?? 0,cursor?.usageRevision ?? 0) :
      await api.runProgress(id,revision,cursor?.offset ?? 0);
    if(update.kind==="refresh" || (update.kind==="append" && update.candidateId!==cursor?.candidateId))return {kind:"refresh"};
    return {kind:"lanes",updates:cursor && (update.kind==="append" || update.usage) ?
      [{candidateId:cursor.candidateId,caseId:cursor.caseId,...(update.kind==="append" && {text:update.text}),usage:update.usage}] : []};
  }
  const schedule=(failures=0)=>{
    poll=window.setTimeout(async()=>{
      try {
        const update=await readProgress(revision);
        if(seq!==token)return;
        document.getElementById("live-read-status")?.replaceChildren();
        document.querySelector(".candidate-race[data-stale]")?.removeAttribute("data-stale");
        if(update.kind==="refresh"){await render();return;}
        for(const delta of update.updates) {
          const index=cursors.findIndex(p=>p.candidateId===delta.candidateId && p.caseId===delta.caseId);
          if(index<0 || !updateLaneStream(parts[index],cursors[index],delta)){await render();return;}
        }
        schedule();
      } catch (e) {
        if(seq!==token)return;
        document.querySelector(".candidate-race")?.setAttribute("data-stale","true");
        const slot=document.getElementById("live-read-status");
        if(slot && !slot.firstElementChild)slot.innerHTML=readFailure("Live updates paused. Showing the last received result.",e,"Refresh run");
        if(failures<3)schedule(failures+1);
      }
    },failures ? 1000 * 2**(failures-1) : 220);
  };
  schedule();
}
const renderedNavigation=new Map<HTMLElement,string>();
function updateNavigation(selector:string,links:string) {
  const group=$(selector);
  if(renderedNavigation.get(group)===links)return;
  group.innerHTML=links;
  renderedNavigation.set(group,links);
}
let renderedLocation:string|null=null;
async function render(discardEdits=false) {
  const seq = ++token;
  clearTimeout(poll);
  const [route, id, segment, index] = trail();
  if (route!=="home") setOverviewTourAvailable(false);
  const measure = route==="run" && segment==="measure" && /^\d+$/.test(index ?? "") ? index : undefined;
  const historyOrigin=route==="run" && (segment==="history" || segment==="agent-history")
    ? (segment==="agent-history"?"history/agents/":"history/")+id+(index?"/"+index:"") : undefined;
  const rec = measure===undefined && historyOrigin===undefined ? segment : undefined;
  const place=visibleHash;
  const screen=$("#screen"), replacing=renderedLocation!==place;
  const historyFocus=renderedLocation?.startsWith("#run/")?"run":document.activeElement?.matches(".history-summary")?"summary":undefined;
  if(replacing){
    current=null;
    screen.innerHTML='<p role="status">Loading workspace…</p>';
  }
  try {
    const latest = await api.list();
    if (seq !== token) return;
    state = latest;
    migrateLegacyLineups();
    const entry=entryFromHash(place);if(entry)activateScope(entry.mode,entry.scope);
    readQuickSession();
    const editingRun=currentDraftMode(place);
    if(editingRun){await recoverNamedDraft(editingRun,()=>seq===token);if(seq!==token)return;}
    recoverDatasetSetup();
    if(pendingQuickLineup && state.servers.length && workflows.quick.approved?.id===pendingQuickLineup) recoverQuickLineup(workflows.quick.approved);
    if (route==="compare" || runAgentCatalogMode(place)==="quick") restoreActiveQuick();
    const sourceMode=id==="gdpval" && (route==="compare" || route==="new")?(route==="compare"?"quick":"dataset"):null;
    if(sourceMode && replacing && (sourceMode==="dataset" || renderedLocation==="#home"))workflows[sourceMode].runStage="input";
    $("#machine").textContent = state.device;
    const navRoute = route === "run" ? "history" : place.startsWith("#eval-agent/")?"eval-agent":route;
    const items = nav.map(
      ([key, label, ico]) =>
        '<a href="#' +
        (key==="graders" && (route==="compare" || route==="new" || runLibraryRoute())?runLibraryPath(runLibraryRoute()?.mode ?? (route==="new"?"dataset":"quick")):key==="agents" && editingRun && activeScopes[editingRun]==="agents"?runAgentCatalogPath(editingRun):key) +
        '" ' +
        (key==="graders"?'data-workspace-graders ':"")+(key === navRoute ? 'aria-current="page"' : "") +
        ">" +
        svg(ico + "-i") +
        esc(label) +
        "</a>",
    );
    updateNavigation("#work",items.slice(0,4).join("")+'<div class="railgroup rail-subgroup">Review</div>'+items.slice(4,8).join(""));
    updateNavigation("#env",items.slice(8).join(""));
    $("#crumb").textContent =
      route === "run"
        ? rec === undefined
          ? "Run detail"
          : "Case detail"
        : nav.find((r) => r[0] === navRoute)?.[1] || "Overview";
    let html;
    switch (route) {
      case "compare":
        if(workflows.quick.repeat)await loadRepeatSetup(workflows.quick);
        else await loadQuickGrading(workflows.quick.approved);
        if (seq !== token) return;
        html=(resumedQuickId && resumedQuickId===workflows.quick.approved?.id ? '<p class="wf-hint" role="status">Resumed your approved Quick setup.</p>' : "")+workflowPage("quick");
        break;
      case "new":{
        if(missingDatasetSetup){html='<section class="panel" role="status"><h2>Saved dataset setup unavailable</h2><p>The pinned snapshot or prompt version is missing.</p><button type="button" data-new-dataset-setup>Start a new dataset setup</button></section>';break;}
        const selected=workflows.dataset.approved?.datasetId ?? dataset()?.id;
        if(datasetGradingRead.snapshot!==selected)applyDatasetGrading(pendingDatasetGrading(selected ?? null));
        if(currentDatasetScope!==activeDatasetGraderScope())rememberDatasetSetup();
        if(replacing && datasetGradingRead.pending){
          // A fresh draft needs its scoring defaults before edits can be tracked.
          // An existing draft already has that baseline when returning from its catalogue.
          const pending=mountedDrafts.has("dataset") ? workflowPage("dataset") : datasetGradingFailure();
          paintWorkspace(screen,pending,false);
          renderedLocation=place;
        }
        const choices=selected ? await fetchDatasetGrading(selected) : null;
        if(seq!==token)return;
        if(choices)applyDatasetGrading(choices);
        html = workflowPage("dataset");
        if(!workflows.dataset.variant || workflows.dataset.approved)rememberDatasetSetup();
        break;
      }
      case "drafts": html=await workbenchDraftPage();break;
      case "prompts":
        html = promptCatalogPage();
        break;
      case "eval-agent": html=agentEvalWorkbench();break;
      case "agents": html=agentCatalogPage();break;
      case "roles":
        html = domainRolesPage();
        break;
      case "datasets":
        html = await catalogPage(id);
        break;
      case "graders":{
        const origin=quickLibraryPrompt();
        if (origin) {
          await loadQuickGrading(origin);
          if (seq!==token) return;
          if(replacing)quickChooserFilter="";
        }
        if(runLibraryRoute()?.mode==="dataset") {
          const snapshot=libraryDataset();
          if(snapshot && datasetGradingRead.snapshot!==snapshot.id)applyDatasetGrading(pendingDatasetGrading(snapshot.id));
          if(replacing && snapshot && datasetGradingRead.pending){screen.innerHTML=runChooserPage();renderedLocation=place;}
          const choices=snapshot?await fetchDatasetGrading(snapshot.id):null;
          if(seq!==token)return;
          if(choices)applyDatasetGrading(choices);
          if(replacing)quickChooserFilter="";
        }
        html = await gradersPage();
        break;
      }
      case "developer":
        html = await developerPage(id);
        break;
      case "providers":
        html = providersPage();
        break;
      case "expert-log":
        html=await expertLogPage();
        break;
      case "series":
        html=await seriesPage(id,segment);
        break;
      case "history":
        html = id==="agents"?await historyPage(segment,seq,index,true):await historyPage(id,seq,segment);
        break;
      case "run":
        const runSummary=state.runs.find(run=>run.id===id);
        if(runSummary?.caseWindow){html=await largeDatasetPage(runSummary,seq);break;}
        html = await runPage(id, rec, seq);
        if(rec===undefined && measure===undefined)
          html='<p class="trace-navigation">'+link("← Run history",historyOrigin ?? "history/"+id,"link run-history-return")+'</p>'+html;
        break;
      default:
        html = await home();
    }
    if (seq !== token) return;
    const active = document.activeElement;
    const editing = active?.closest(".wf-page") && active.id && active.matches("input,textarea") ? active.id : null;
    const selection = editing && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && active.selectionStart!==null ? [active.selectionStart,active.selectionEnd] as const : null;
    const focus = active instanceof HTMLElement ? active.dataset.act : undefined;
    const reportFocus = route==="run" && !replacing
      ? ["[data-report-outputs]","[data-report-scores]"].find(selector=>active?.matches(selector))
      : undefined;
    const open = Array.from(
      document.querySelectorAll("details[open]:not([data-own-open]) > summary"),
      (el) => el.textContent,
    );
    const decision=navigationDecisionResult;
    if(renderedLocation===place && decision) {
      const left=await decision;
      // The original action owns the destination. Reconcile the latest held paint on Stay
      // or after an action that leaves the operator on this page.
      if(seq===token && visibleHash===place && (!left || location.hash===place))await render(discardEdits);
      return;
    }
    paintWorkspace(screen,html,renderedLocation===place && !discardEdits);
    if(sourceMode && replacing){
      const choices=screen.querySelector<HTMLDetailsElement>("[data-gdpval-mode]");
      if(choices && currentRunStage(workflows[sourceMode])==="input"){choices.open=true;choices.querySelector("summary")?.focus({preventScroll:true});}
    }
    const tracePanel=screen.querySelector<HTMLElement>("[data-trace-processing]");
    if(tracePanel?.dataset.traceProcessing)void paintTraceStatus(tracePanel,tracePanel.dataset.traceProcessing);
    const inventory=screen.querySelector<HTMLElement>("[data-check-inventory]");
    if(inventory)void refreshDeveloperInventory(inventory);
    const connectionForm=screen.querySelector<HTMLFormElement>("#agent-endpoint-form");
    if(connectionForm)syncLocalPiAction(connectionForm);
    if(route==="agents" || route==="eval-agent")syncAgentCatalog();
    if(route==="history" && replacing)revealHistorySelection(screen,historyFocus);
    if(route==="expert-log" && replacing)screen.querySelector<HTMLElement>("[data-expert-title]")?.focus();
    renderedLocation=place;
    if(route==="compare" || route==="new")establishDraft(route==="new"?"dataset":"quick");
    if(route==="graders")applyCatalogFilter();
    if (route==="compare")scheduleBudgetPreview();
    if (route==="compare" || route==="new")focusReturnedQuickControl();
    if (editing) {
      const field=document.getElementById(editing);
      if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && !field.disabled) {
        field.focus({preventScroll:true});
        if (selection) field.setSelectionRange(...selection);
      }
    }
    if (route === "datasets") filterCatalog();
    if (route === "home") {
      bindDeviceDetails();
      setOverviewTourAvailable(true);
    }
    for (const d of document.querySelectorAll<HTMLDetailsElement>("details:not([data-own-open])"))
      if (open.includes(d.querySelector("summary")?.textContent ?? "")) d.open = true;
    if (replacing && measure!==undefined) {
      const evidence=screen.querySelector<HTMLDetailsElement>('.er-evidence[data-metric-index="'+measure+'"]');
      if (evidence) {
        for(let details:HTMLDetailsElement|null=evidence;details;details=details.parentElement?.closest("details") ?? null)details.open=true;
        evidence.querySelector("summary")?.focus({preventScroll:true});
        evidence.scrollIntoView({block:"center"});
      }
    }
    if (reportFocus) screen.querySelector<HTMLElement>(reportFocus)?.focus({preventScroll:true});
    if (focus)
      document
        .querySelector<HTMLElement>('[data-act="' + CSS.escape(focus) + '"]')
        ?.focus({ preventScroll: true });
    if(route==="run")pollLargeRun(screen,seq);
    if(replacing && route==="run" && rec!==undefined && index==="regrade")openAgentRegrade();
    if (
      route === "run" &&
      rec === undefined &&
      current && ["queued", "running"].includes(current.status)
    )
      pollRunProgress(seq,id,current);
  } catch (e) {
    if(seq!==token)return;
    const failure=readFailure("Couldn’t load "+(route==="run"?"this run":nav.find(([key])=>key===route)?.[1] || "this view"),e,"Try again");
    if(replacing){screen.innerHTML=failure;}
    else {screen.querySelector(":scope > [data-route-failure]")?.remove();screen.insertAdjacentHTML("afterbegin",failure);screen.firstElementChild?.setAttribute("data-route-failure","");}
  }
}
document.addEventListener("change", (e) => {
  const t = e.target;
  if (!textInput(t)) return;
  if(t.id==="case-concurrency-limit" && t.form) {
    if(!t.form.hasAttribute("data-nav-saving")){
      const changed=navFieldChanged(t);
      requireElement("button",HTMLButtonElement,t.form).disabled=!changed;
      requireElement('[role="status"]',HTMLElement,t.form).textContent=changed?"Unsaved change.":"Current setting is saved.";
    }
    return;
  }
  if (t.id === "developer-run") {
    location.hash = "developer/" + encodeURIComponent(t.value);
    return;
  }
  if (t.id==="pack" || t.id==="ds") {
    const previous=dataset();
    if(t.id==="pack"){
      packId=t.value;datasetId=defaultDatasetForPack(packId)?.id ?? "";
      if(!datasetId && trail()[0]==="new"){workflows.dataset.datasetId="";workflows.dataset.runStage="input";resetDatasetSetupReceipt();}
    }else datasetId=t.value;
    if(trail()[0]==="new" && dataset()?.id!==previous?.id)clearVisualSnapshot(workflows.dataset);
    if(trail()[0]==="new" && workflows.dataset.lineageParentId){
      const next=dataset(),info=previous && dsMeta(previous);
      if(!next || !previous || !info || next.pack!==previous.pack || !sameFamily(next,info.family,info.industry || "Unclassified")){
        delete workflows.dataset.lineageParentId;workflows.dataset.sourceRunId=null;
        workflows.dataset.launchRequestId=crypto.randomUUID();
      }
    }
    if(trail()[0]==="new" && t.form?.id==="dataset-run-form") {
      const snapshot=dataset();
      if(snapshot){
        datasetId=snapshot.id;workflows.dataset.datasetId=snapshot.id;
        applyDatasetGrading(pendingDatasetGrading(snapshot.id));
        rememberDatasetSetup();
        const sidebar=document.querySelector<HTMLAnchorElement>("[data-workspace-graders]");
        if(sidebar)sidebar.setAttribute("href","#"+runLibraryPath("dataset"));
        // A same-tick click, including a keyboard submit, must target the new draft.
        // Preserve independently edited forms such as the endpoint configuration.
        paintWorkspace($("#screen"),workflowPage("dataset"),true);
        document.getElementById(t.id)?.focus({preventScroll:true});
      }
    }
  }
  else if (t.id === "baseline") baseline = t.value;
  else if (t.id === "baselineCandidate") baselineCandidate = t.value;
  else if (t.id === "currentCandidate") currentCandidate = t.value;
  else return;
  render();
});
async function finishRunLaunch(w:UiWorkflow,run:string,ownsSetup:()=>boolean) {
  if(workflows[w.mode]!==w)return;
  w.launchRequestId=crypto.randomUUID();
  w.lineageParentId=run;
  if(w.repeat)w.repeat={...w.repeat,sourceId:run,requestId:crypto.randomUUID()};
  if(!ownsSetup()){
    const draft=mountedDrafts.get(w.mode);
    let status="Evaluation started. Open it in Run history.";
    if(draft?.info){
      draft.acceptedRun=run;
      try{await reconcileLaunchedDraft(w,draft);}
      catch{status+=" Save the draft to retry reading its updated version.";}
    }
    if(workflows[w.mode]===w){
      if(w.mode==="dataset")rememberDatasetSetup();
      if(workflowMode()===w.mode)message(status);
    }
    return;
  }
  detachWorkbenchDraft(w.mode);
  if(w.mode==="quick"){leaveQuickSetup();workflows.quick=plannerState("quick");}
  else resetDatasetSetupReceipt();
  baseline="";navigateAfterDecision("run/"+run);
}
document.addEventListener("submit", async (e) => {
  if (!(e.target instanceof HTMLFormElement))return;
  if(e.target.id==="case-concurrency"){e.preventDefault();await saveCaseConcurrency(e.target);return;}
  if(e.target.id!=="setup")return;
  e.preventDefault();
  const runMode = workflowMode();
  if (!runMode) return;
  const w = workflows[runMode],ownsSetup=launchOwnsSetup();
  if (!w?.approved || w.busy || runWorkspaceBusy(runMode) || currentRunStage(w)!=="execute") return;
  const form = e.target, approved = w.approved;
  const candidateIds = selectedModels(runMode);
  if (runMode === "quick" ? !canStartQuick() : !canStartDataset()) return;
  w.busy = "start";
  const launchButton=requireElement("button[type=submit]",HTMLButtonElement,form);
  launchButton.disabled=true;
  launchButton.setAttribute("aria-busy","true");
  launchButton.textContent="Checking run setup…";
  try {
    const repeat=w.repeat;
    const grading = repeat ? {graderIds:[],repeatOf:repeat.sourceId,repeatRequestId:repeat.requestId} : runMode === "quick" ? quickGradePayload(quickGradePlan()) : {graderIds:selectedGraderIds()};
    const scope=runMode==="quick"?"this Quick comparison across "+candidateIds.length+" candidates":
      "this dataset run of "+(state.datasets.find(d=>d.id===approved.datasetId)?.count ?? 0)+" cases across "+candidateIds.length+" candidates";
    const consent=repeat?.pins ? hostedDecisionConsent(repeat.pins.graders,scope) : graderConsentById(grading.graderIds,scope);
    if(!consent)return;
    if(!await verifyLaunchSharing(form) || !ownsSetup())return;
    const id = await api.start({
      ...consent, mode: runMode, datasetId: approved.datasetId || null, approvedPromptId: approved.id,
      ...grading,...(!repeat && visualLaunchFields(w)),...samplingLaunch(runMode),...(!repeat && launchWeights(runMode)),...versionLaunch(w), candidateIds,
      animation: !matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    await finishRunLaunch(w,id,ownsSetup);
  } catch (error) {
    w.error = errorText(error);

  } finally {
    w.busy = "";
    if (showCurrentWorkflow(w)) await render();
  }
});
document.addEventListener("click", async (e) => {
  const el = e.target instanceof Element ? e.target.closest("button[data-act]") : null;
  if (!(el instanceof HTMLButtonElement)) return;
  e.preventDefault();
  const act = el.dataset.act;
  const [, id, rec] = trail();
  const stillHere=currentVisit();
  if(act==="refresh-monitoring"){
    const panel=el.closest("#application-monitoring"),body=panel?.querySelector<HTMLElement>("[data-monitor-summary]");
    const announcement=panel?.querySelector<HTMLElement>("[data-monitor-announcement]");
    if(!body || !announcement || el.getAttribute("aria-disabled")==="true")return;
    el.setAttribute("aria-disabled","true");
    body.setAttribute("aria-busy","true");
    announcement.textContent="Refreshing monitoring.";
    try {
      const refreshed=await readApplicationMonitoring();
      if(!body.isConnected)return;
      const detailsOpen=body.querySelector("details")?.open;
      body.innerHTML=refreshed.html;
      const details=body.querySelector("details");
      if(detailsOpen && details)details.open=true;
      announcement.textContent=refreshed.ok?"Monitoring refreshed.":"Monitoring could not be refreshed.";
    } finally {el.removeAttribute("aria-disabled");body.removeAttribute("aria-busy");}
    return;
  }
  el.disabled = true;
  try {
    if(act==="open-monitoring-folder"){await api.openMonitoringFolder();return;}
    if(act==="retry-read"){await render();return;}
    if (act==="load-local-model" && el.dataset.key && !loadingModelKey) {
      const key=el.dataset.key;
      loadingModelKey=key;
      try {
        await render();
        const result=await api.loadLocalModel(key);
        if (result.status==="unconfirmed") message("Load status is unconfirmed. Check LM Studio and refresh Local runtimes before requesting another load.");
        else message("LM Studio confirms a loaded instance: "+result.instanceId);
      } finally {
        loadingModelKey=null;
        if(stillHere() || trail()[0]==="providers")await render();
      }
    }
    if (act === "refresh") {
      el.textContent = "Checking…";
      clearBudgetPreviews();
      budgetPreviews.refreshing=true;
      paintBudgetPreviews();
      try { await api.refresh(); }
      finally {
        budgetPreviews.refreshing=false;
        if(stillHere())await render();
      }
    }
    if (act === "cancel-import" && await allowPageReplacement("Discard import metadata") && stillHere()) { await discardDatasetImport(); await render(true); }
    if (act === "import") {
      if (!api.commitImport) throw Error("Reopen DASH to register a dataset with metadata.");
      if(importPicking || document.querySelector("#catalog-import[data-nav-saving]"))return;
      const prior=document.querySelector<HTMLFormElement>("#catalog-import");
      if(prior && !await allowPageReplacement("Choose another file","",prior))return;
      if(!stillHere())return;
      const pack=dashElement("#catalog-pack",HTMLSelectElement)?.value || packId;
      importPicking=true;
      const unlock=prior && lockNavigationWrite(prior);
      try {
        const draft=await api.import(pack);
        if(draft) {
          importDraft=draft;
          if(prior)forgetNavigationEdits(prior);
          if(stillHere()){
            await render(true);
            dashElement("#catalog-import [name=family]",HTMLInputElement)?.focus();
          }
        }
      }finally{importPicking=false;unlock?.();}
    }
    if (act === "stop") {
      await api.stop(id);
      await render();
    }
    if (act === "export" && (await api.export(id))) message("Run exported.");
    if (act === "rerun" && current) {
      const r = current.results[runResponseIndex(current,rec)], m = current.manifest;
      if (!r || !m.datasetId) throw Error("This saved case is unavailable. Open its run report and select a case.");
      const consent=hostedDecisionConsent(m.graders || [],"this rerun of case "+r.caseId);
      if(!consent)return;
      if(!m.fixture){
        const host=el.closest<HTMLElement>("[data-case-rerun]");
        if(!host || !await verifyLaunchSharing(host) || !stillHere() || !el.isConnected)return;
      }
      const launchRequestId=el.dataset.launchRequest ?? (el.dataset.launchRequest=crypto.randomUUID());
      const next = await api.start({
        ...consent, mode: "dataset",launchRequestId,
        datasetId: m.datasetId,
        ...(m.approvedPrompt?.id && {approvedPromptId: m.approvedPrompt.id}),
        candidateIds: [r.candidateId],
        caseId: r.caseId,
        // Main restores every immutable grader pin from the saved parent, including defaults.
        graderIds: [],
        parentId: id,
        animation: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
      delete el.dataset.launchRequest;
      if(stillHere())location.hash = "run/" + next;
    }
  } catch (err) {
    if(stillHere())inlineError(el.isConnected ? el.closest<HTMLElement>("form,section,.panel,.card") || $("#screen") : $("#screen"),err);
  } finally {
    el.disabled = false;
  }
});
function finishWorkspaceNavigation() {
  clearSampleAnswerReview();
  for(const w of Object.values(workflows))cancelVisualPreparation(w);
  visit++;
  clearBudgetPreviews();
  baseline = "";
  render();
  window.scrollTo(0, 0);
  $("#screen").focus({ preventScroll: true });
}
async function bootWorkspace() {
  const stillHere=currentVisit();
  await render();
  const servers=await api.refresh();
  quickDiscoverySettled=true;
  if(pendingQuickLineup && workflows.quick.approved?.id===pendingQuickLineup) {
    state.servers=servers;
    recoverQuickLineup(workflows.quick.approved);
    if (!stillHere() && trail()[0]==="compare") await render();
  }
  if(!stillHere() || navigationLoss())return;
  clearBudgetPreviews();
  const route = trail()[0];
  const count = document.getElementById("overview-loaded-models");
  if (route === "home" && count) {
    state.servers = servers;
    count.textContent = loadedModelCount();
  } else if ((["home", "providers", "compare", "new", "developer"].includes(route) || runLibraryRoute())) {
    await render();
  }
}
void bootWorkspace().catch(error => message(errorText(error)));
