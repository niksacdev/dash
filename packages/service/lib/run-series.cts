import type {UiHistoryMembership, UiRunSeries, UiSeriesEntry, UiSeriesMark, UiSeriesSummary} from "../contracts/index.cjs";
import {samplingKeys, samplingSchema, savedSampling, type CandidateSampling} from "./candidate-sampling.cjs";
import {RunLineages} from "./run-lineage.cjs";
import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {hash} from "./packs.cjs";
import type {RunDetail} from "./run-types.cjs";

const text=z.string(), id=text.min(1).max(400);
const member={id:z.uuid(),runId:id,candidateId:id};
const label=text.trim().max(100);
const command=z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("create"),...member,name:label.min(1),label,includePeers:z.boolean().optional()}),
  z.strictObject({action:z.literal("attach"),...member,label,includePeers:z.boolean().optional()}),
  z.strictObject({action:z.literal("baseline"),...member}), z.strictObject({action:z.literal("remove"),...member}),
]);
const mark=z.object({key:text,name:text,score:z.number().min(0).max(1).nullable(),scored:z.number().int().nonnegative(),total:z.number().int().nonnegative()});
const receipt=z.object({
  sampling:samplingSchema.optional(),runId:id,candidateId:id,model:text,provider:text,revision:text.nullable(),label,created:text,title:text,status:text,
  mode:text,prompt:text,promptHash:text,dataset:text,marks:z.array(mark),cases:text,policy:text,comparable:z.boolean(),inputs:text.nullable(),settings:text.nullable(),gates:z.number().int().nonnegative(),
});
type Receipt=z.infer<typeof receipt>;

function capture(run:RunDetail,candidateId:string,versionLabel:string,quickEvidence:unknown,pending=false,pinsOnly=false):Receipt {
  const m=run.manifest,c=m.candidates.find(candidate=>candidate.id===candidateId);
  if (!c) throw Error("Choose a candidate saved in this run.");
  if (!pending && (run.status==="running" || run.status==="queued")) throw Error("Wait for the run to finish before adding it to a series.");
  const report=run.report,total=m.caseIds.length;
  const metrics=(report?.metrics ?? []).filter(metric=>!metric.informational);
  const marks:UiSeriesMark[]=metrics.map(metric=>{
    const scores=metric.caseScores.flatMap(row=>{
      const value=row.values.find(v=>v.candidateId===candidateId)?.score;
      return typeof value==="number"?[value]:[];
    });
    return {key:metric.id,name:metric.label+(metric.version!=null?" · "+metric.version:""),total,scored:scores.length,
      score:scores.length?scores.reduce((sum,v)=>sum+v,0)/scores.length:null};
  });
  const lane=report?.scorecard?.lanes.find(l=>l.candidateId===candidateId);
  if(lane) marks.unshift({key:"@weighted",name:"Approved weighted score",total,scored:lane.scoredCases,score:lane.score});
  const judges=metrics.map(metric=>[metric.id,[...new Set(metric.caseScores.flatMap(row=>
    row.values.filter(v=>v.candidateId===candidateId && v.decision?.actualModel).map(v=>v.decision?.actualModel)))].sort()]);
  const candidateResults=new Map(run.results.filter(row=>row.candidateId===candidateId).map(row=>[row.caseId,row]));
  const cases=m.caseIds.map(key=>candidateResults.get(key));
  const visualInputs=new Map(m.visualEvidence?.map(row=>[row.caseId,row.evidenceId]));
  const inputs=cases.length && cases.every(r=>r?.dispatchedMessages?.length) ? hash(cases.map(row=>{
    const evidenceId=row && visualInputs.get(row.caseId);
    return hash(evidenceId ? [row?.dispatchedMessages,evidenceId] : row?.dispatchedMessages);
  })) : null;
  const sampling=c.kind==="agent" || c.provider==="d1-omni"?{}:savedSampling(m.parameters);
  const filters=Object.keys(sampling).some(k=>k==="topP" || k==="topK") ? [sampling.topP ?? null,sampling.topK ?? null] : [];
  const nativeSettings=c.provider==="d1-omni" && cases.length && cases.every(r=>r?.panelDecision && r.guardrail?.status==="not-applicable");
  const settings=nativeSettings ? hash(cases.map(r=>r?.panelDecision?.operation)) : cases.length && cases.every(r=>r?.guardrail?.outputReserve!=null) ? hash([m.parameters.temperature,m.approvedPrompt?.outputSchema ?? m.pack?.outputSchema,
    cases.map(r=>[r?.guardrail?.outputReserve,r?.guardrail?.reasoningPolicy,r?.telemetry?.reasoning_control]),...filters]) : null;
  const gates=lane ? lane.failed.length : cases.filter(r=>r?.score?.falseAccept===true).length;
  return receipt.parse({inputs,settings,gates,...(!m.fixture && Object.keys(sampling).length && {sampling}),runId:m.id,candidateId,model:c.model,provider:c.provider,revision:c.revision ?? null,label:versionLabel,created:m.created,
    title:m.title,status:run.status,mode:m.mode,prompt:m.approvedPrompt?"v"+m.approvedPrompt.version+" · "+m.approvedPrompt.title:m.promptSource || "Recorded prompt",
    promptHash:m.promptHash,dataset:m.datasetId?(m.datasetMetadata?.family || m.title)+" · "+(m.datasetVersion || m.datasetId):"Quick input",
    marks,cases:hash([m.mode,m.fixture,m.datasetId,m.datasetVersion,m.split,m.caseSetHash,m.mode==="quick"?[m.promptHash,quickEvidence]:null]),
    policy:hash([m.policyHash,m.graders,m.measureGraders ?? [],m.scorecard ?? null,m.deliverableChecklistHashes ?? {},m.taskAnswerDecisionGraderIds ?? [],pinsOnly?[]:judges]),
    comparable:!!m.caseSetHash && !!m.promptHash && (m.mode==="quick" || !!m.datasetId && !!m.policyHash) && !m.inspectionOnly &&
      !m.measureGraders?.some(row=>!row.graderId) && !metrics.some(metric=>metric.comparisonIssue)});
}
function compared(entry:Receipt,base:Receipt):UiSeriesEntry {
  const {cases,policy,comparable,inputs,settings,...visible}=entry;
  const baseline=entry.runId===base.runId && entry.candidateId===base.candidateId;
  const candidateChanged=entry.candidateId!==base.candidateId || entry.model!==base.model || entry.provider!==base.provider ||
    entry.revision!==base.revision;
  const promptChanged=entry.promptHash!==base.promptHash;
  const inputChanged=inputs!==null && base.inputs!==null && inputs!==base.inputs;
  const settingsChanged=settings!==null && base.settings!==null && settings!==base.settings;
  const labels={temperature:"Temperature",topP:"Top-p",topK:"Top-k"};
  const samplingDiff=(a:CandidateSampling,b:CandidateSampling)=>samplingKeys.flatMap(key=>
    a[key]===b[key] ? [] : [labels[key]+" "+(a[key] ?? "runtime default")+" → "+(b[key] ?? "runtime default")]);
  const changes=entry.sampling && base.sampling ? samplingDiff(base.sampling,entry.sampling) : [];
  const factors=[
    ...(candidateChanged?["Candidate or revision changed"]:[]), ...(entry.label!==base.label?["Deployment label changed"]:[]), ...(promptChanged?["Prompt changed"]:[]),
    ...(inputChanged?["Dispatched inputs changed"]:[]), ...(settingsChanged?["Recorded inference settings changed"]:[]), ...changes,
    ...(inputs===null || base.inputs===null?["Dispatched input unverified"]:[]),
    ...(settings===null || base.settings===null?["Inference settings unverified"]:[]),
  ];
  const held=entry.status!=="completed" || base.status!=="completed"?"One run did not complete.":
    cases!==base.cases?"Cases, input evidence or snapshot changed.":
    policy!==base.policy?"Graders, judge evidence or scoring policy changed.":
    !comparable || !base.comparable?"Scoring conditions could not be verified.":"";
  let deltas=0;
  const marks=visible.marks.map(m=>{
    const other=base.marks.find(b=>b.key===m.key);
    if(baseline || held || !other || !m.total || m.total!==other.total || m.scored!==m.total || other.scored!==other.total || m.score===null || other.score===null)return m;
    deltas++;
    return {...m,change:100*(m.score-other.score)};
  });
  return {...visible,marks,baseline,factors,modelComparison:!baseline && candidateChanged && !promptChanged && !inputChanged && !settingsChanged && !changes.length &&
    (settings!==null && base.settings!==null || entry.runId===base.runId) &&
    (inputs!==null && base.inputs!==null || entry.runId===base.runId) && !held && deltas>0,comparison:baseline?"Pinned baseline":held || (deltas?"Against the pinned baseline":"No fully scored matching measure.")};
}

export class RunSeries {
  readonly lineages:RunLineages;
  constructor(private readonly db:DatabaseSync,private readonly detail:(id:string)=>RunDetail) {
    db.exec(`CREATE TABLE IF NOT EXISTS run_series(id TEXT PRIMARY KEY,name TEXT NOT NULL,base_run TEXT NOT NULL,base_candidate TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS run_series_members(series TEXT NOT NULL REFERENCES run_series(id),run TEXT NOT NULL REFERENCES runs(id),
        candidate TEXT NOT NULL,created TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(series,run,candidate));
      CREATE INDEX IF NOT EXISTS series_chronology ON run_series_members(series,created,run,candidate);
      CREATE INDEX IF NOT EXISTS series_by_run ON run_series_members(run,series);
      CREATE TABLE IF NOT EXISTS quick_repeat_lineage(run TEXT PRIMARY KEY REFERENCES runs(id),series TEXT NOT NULL REFERENCES run_series(id),
        request TEXT UNIQUE,request_hash TEXT,attached INTEGER NOT NULL CHECK(attached IN (0,1)));
      CREATE INDEX IF NOT EXISTS pending_repeat_receipts ON quick_repeat_lineage(series) WHERE attached=0;`);
    this.lineages=new RunLineages(db);
  }
  repeatSeriesId(run:string):string|undefined {
    const row=this.db.prepare("SELECT series FROM quick_repeat_lineage WHERE run=?").get(run);
    return row ? z.uuid().parse(row.series) : undefined;
  }
  previousRepeat(request:string,fingerprint:string):string|undefined {
    const row=this.db.prepare("SELECT run,request_hash FROM quick_repeat_lineage WHERE request=?").get(z.uuid().parse(request));
    if(!row)return;
    if(row.request_hash!==fingerprint)throw Error("This repeat request was used for a different setup. Open the saved run before starting another comparison.");
    return id.parse(row.run);
  }
  completeRepeat(run:string) {
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const pending=this.db.prepare(`SELECT q.series FROM quick_repeat_lineage q JOIN runs r ON r.id=q.run
        WHERE q.run=? AND q.attached=0 AND r.status NOT IN ('running','queued')`).get(run);
      if(pending){
        const detail=this.detail(run),first=detail.manifest.candidates[0];
        if(!first)throw Error("The saved comparison has no candidate lanes.");
        this.attachReceipts(z.uuid().parse(pending.series),detail,first.id,"",true);
        this.db.prepare("UPDATE quick_repeat_lineage SET attached=1 WHERE run=?").run(run);
      }
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  recoverRepeats(scope?:{series:string}|{runs:string[]},limit=25):number {
    const bySeries=scope && "series" in scope;
    const filter=scope ? bySeries ? " AND q.series=?" : " AND q.run IN (SELECT value FROM json_each(?))" : "";
    const params=scope ? [bySeries?scope.series:JSON.stringify(scope.runs)] : [];
    const pendingSql=" FROM quick_repeat_lineage q JOIN runs r ON r.id=q.run LEFT JOIN run_series_versions v ON v.run=q.run WHERE q.attached=0 AND r.status NOT IN ('running','queued')"+filter;
    const rows=this.db.prepare("SELECT q.run"+pendingSql+" ORDER BY COALESCE(v.attempts,0),r.created,q.run LIMIT ?").all(...params,limit);
    for(const row of rows){
      try {this.completeRepeat(id.parse(row.run));}
      catch {this.db.prepare("UPDATE run_series_versions SET attempts=attempts+1 WHERE run=?").run(row.run);}
    }
    return Number(this.db.prepare("SELECT COUNT(*) AS n"+pendingSql).get(...params)?.n);
  }
  private quickEvidence(run:RunDetail) {
    const runId=run.manifest.id;
    return run.manifest.mode==="quick" ? [
      this.db.prepare("SELECT answer FROM quick_expected_answers WHERE run=?").get(runId)?.answer ?? null,
      this.db.prepare("SELECT facts,inspection FROM quick_case_answer_keys WHERE run=?").get(runId) ?? null,
    ]:null;
  }
  comparisonBasis(run:RunDetail,candidate:string,comparePinnedRulesOnly=false) {
    // After a baseline produced no final answer, its answering judge has no execution receipt to compare.
    const {cases,policy,inputs,comparable}=capture(run,candidate,"",this.quickEvidence(run),false,comparePinnedRulesOnly);
    return {cases,policy,inputs,comparable};
  }
  private attachReceipts(series:string,run:RunDetail,candidate:string,versionLabel:string,peers:boolean) {
    const runId=run.manifest.id,expected=this.quickEvidence(run);
    const selected=capture(run,candidate,versionLabel,expected);
    const entries=[selected,...(peers?run.manifest.candidates.filter(c=>c.id!==candidate).map(c=>capture(run,c.id,"",expected)):[])];
    const attach=this.db.prepare("INSERT INTO run_series_members VALUES(?,?,?,?,?) ON CONFLICT(series,run,candidate) DO NOTHING");
    for(const entry of entries)attach.run(series,runId,entry.candidateId,entry.created,JSON.stringify(entry));
  }
  candidates(raw:unknown):{id:string;model:string}[] {
    const row=this.db.prepare("SELECT json_extract(manifest,'$.candidates') AS roster FROM runs WHERE id=?").get(id.parse(raw));
    if(!row)throw Error("Choose a saved run.");
    return z.array(z.object({id,model:text})).parse(JSON.parse(text.parse(row.roster)));
  }
  historyMemberships(raw:unknown):UiHistoryMembership[] {
    const ids=z.array(id).max(100).parse(raw);
    this.recoverRepeats({runs:ids});
    const entry=z.object({runId:id,seriesId:z.uuid(),name:text});
    const rows=this.db.prepare(`WITH selected(run) AS (SELECT value FROM json_each(?)),
      membership(run,series) AS (
        SELECT m.run,m.series FROM run_series_members m JOIN selected USING(run)
        UNION SELECT q.run,q.series FROM quick_repeat_lineage q JOIN selected USING(run) JOIN runs r ON r.id=q.run
          WHERE q.attached=0)
      SELECT m.run AS runId,s.id AS seriesId,s.name FROM membership m JOIN run_series s ON s.id=m.series
      ORDER BY s.name COLLATE NOCASE,s.id,m.run`).all(JSON.stringify(ids));
    const versions=this.lineages.all(ids);
    return rows.map(row=>{const result=entry.parse(row),lineage=versions.get(result.runId);
      return lineage?.seriesId===result.seriesId?{...result,lineage}:result;});
  }
  list(runId?:unknown):UiSeriesSummary[] {
    const run=runId===undefined?null:id.parse(runId);
    if(run)this.recoverRepeats({runs:[run]});
    const filter=run?" WHERE s.id IN (SELECT series FROM run_series_members WHERE run=? UNION SELECT series FROM pending WHERE run=?)":"";
    const rows=this.db.prepare(`WITH pending AS (
        SELECT q.run,q.series FROM quick_repeat_lineage q JOIN runs r ON r.id=q.run
        WHERE q.attached=0)
      SELECT s.id,s.name,COUNT(m.run) AS members,(SELECT COUNT(*) FROM pending p JOIN runs r ON r.id=p.run WHERE p.series=s.id AND r.status NOT IN ('queued','running')) AS pending,
      (SELECT COUNT(*) FROM run_series_versions v WHERE v.series=s.id) AS versionCount
      FROM run_series s LEFT JOIN run_series_members m ON m.series=s.id`+filter+" GROUP BY s.id ORDER BY s.name COLLATE NOCASE,s.id")
      .all(...(run?[run,run]:[]));
    return rows.map(row=>{
      const {pending,versionCount,...summary}=z.object({id:z.uuid(),name:text,members:z.number(),pending:z.number(),versionCount:z.number()}).parse(row);
      return {...summary,...(pending && {pendingReceipts:pending}),...(versionCount && {automatic:true as const,versionCount})};
    });
  }
  get(raw:unknown,requestedPage:unknown=1):UiRunSeries {
    const seriesId=z.uuid().parse(raw);
    const pendingReceipts=this.recoverRepeats({series:seriesId});
    const row=this.db.prepare("SELECT * FROM run_series WHERE id=?").get(seriesId);
    if(!row) throw Error("This series could not be found. Open Run series and choose it again.");
    const baseRow=this.db.prepare("SELECT receipt FROM run_series_members WHERE series=? AND run=? AND candidate=?").get(seriesId,row.base_run,row.base_candidate);
    const parse=(value:unknown)=>receipt.parse(JSON.parse(text.parse(value)));
    const versionCount=Number(this.db.prepare("SELECT COUNT(*) AS n FROM run_series_versions WHERE series=?").get(seriesId)?.n);
    const size=25,count=versionCount || Number(this.db.prepare("SELECT COUNT(*) AS n FROM run_series_members WHERE series=?").get(seriesId)?.n);
    const pages=Math.max(1,Math.ceil(count/size)),page=Math.min(pages,z.number().int().min(1).safe().parse(requestedPage));
    const versions=versionCount?this.lineages.page(seriesId,size,(page-1)*size):undefined;
    let base:Receipt;
    if(baseRow)base=parse(baseRow.receipt);
    else if(versionCount){
      const run=this.detail(id.parse(row.base_run));
      base=capture({...run,report:null,results:[]},id.parse(row.base_candidate),"",null,true);
    }else throw Error("The baseline receipt is missing. Open the original reports in Run history.");
    const members=versions?this.db.prepare(`SELECT m.receipt FROM run_series_members m JOIN run_series_versions v ON v.run=m.run AND v.series=m.series
      WHERE m.series=? AND v.version BETWEEN ? AND ? ORDER BY v.version,m.candidate`).all(seriesId,(page-1)*size+1,page*size):
      this.db.prepare("SELECT receipt FROM run_series_members WHERE series=? ORDER BY created,run,candidate LIMIT ? OFFSET ?").all(seriesId,size,(page-1)*size);
    const entries=members.map(r=>{const value=parse(r.receipt),lineage=versions?.find(v=>v.runId===value.runId)?.lineage;
      return {...compared(value,base),...(lineage && {lineage})};});
    const baseline=compared(base,base),baselineLineage=versionCount?this.lineages.forRun(base.runId):undefined;
    return {id:seriesId,name:text.parse(row.name),page,pages,...(pendingReceipts && {pendingReceipts}),entries,
      ...(versions && {automatic:true as const,versionCount,versions}),baselineEntry:{...baseline,...(baselineLineage && {lineage:baselineLineage})}};
  }
  save(raw:unknown):string {
    const q=command.parse(raw);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing=this.db.prepare("SELECT name,base_run,base_candidate FROM run_series WHERE id=?").get(q.id);
      if(existing && this.db.prepare("SELECT 1 FROM run_series_versions WHERE series=? LIMIT 1").get(q.id))
        throw Error("This evaluation history keeps its original baseline and runs. Create a separate curated comparison to choose your own baseline.");
      const memberExists=!!this.db.prepare("SELECT 1 FROM run_series_members WHERE series=? AND run=? AND candidate=?").get(q.id,q.runId,q.candidateId);
      if(q.action==="create" && existing && (existing.name!==q.name || !memberExists)) throw Error("This series ID is already in use. Open Run series and try again.");
      if(q.action!=="create" && !existing) throw Error("Choose an existing run series.");
      if(q.action==="create" || q.action==="attach"){
        if(!memberExists || q.includePeers){
          const run=this.detail(q.runId);
          if(q.action==="create" && !existing) this.db.prepare("INSERT INTO run_series VALUES(?,?,?,?)").run(q.id,q.name,q.runId,q.candidateId);
          this.attachReceipts(q.id,run,q.candidateId,q.label,!!q.includePeers);
        }
      } else if(q.action==="baseline"){
        if(!memberExists) throw Error("Choose a candidate already in this series.");
        this.db.prepare("UPDATE run_series SET base_run=?,base_candidate=? WHERE id=?").run(q.runId,q.candidateId,q.id);
      } else {
        if(existing?.base_run===q.runId && existing.base_candidate===q.candidateId) throw Error("Pin another baseline before removing this entry.");
        this.db.prepare("DELETE FROM run_series_members WHERE series=? AND run=? AND candidate=?").run(q.id,q.runId,q.candidateId);
      }
      this.db.exec("COMMIT");return q.id;
    } catch(error){this.db.exec("ROLLBACK");throw error;}
  }
}
