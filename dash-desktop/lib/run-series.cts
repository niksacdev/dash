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
  runId:id,candidateId:id,model:text,provider:text,revision:text.nullable(),label,created:text,title:text,status:text,
  mode:text,prompt:text,promptHash:text,dataset:text,marks:z.array(mark),cases:text,policy:text,comparable:z.boolean(),inputs:text.nullable(),settings:text.nullable(),gates:z.number().int().nonnegative(),
});
type Receipt=z.infer<typeof receipt>;

function capture(run:RunDetail,candidateId:string,versionLabel:string,quickEvidence:unknown):Receipt {
  const m=run.manifest,c=m.candidates.find(candidate=>candidate.id===candidateId);
  if (!c) throw Error("Choose a candidate saved in this run.");
  if (run.status==="running" || run.status==="queued") throw Error("Wait for the run to finish before adding it to a series.");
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
  const inputs=cases.length && cases.every(r=>r?.dispatchedMessages?.length) ? hash(cases.map(r=>hash(r?.dispatchedMessages))) : null;
  const settings=cases.length && cases.every(r=>r?.guardrail?.outputReserve!=null) ? hash([m.parameters.temperature,m.approvedPrompt?.outputSchema ?? m.pack?.outputSchema,
    cases.map(r=>[r?.guardrail?.outputReserve,r?.guardrail?.reasoningPolicy,r?.telemetry?.reasoning_control])]) : null;
  const gates=lane ? lane.failed.length : cases.filter(r=>r?.score?.falseAccept===true).length;
  return receipt.parse({inputs,settings,gates,runId:m.id,candidateId,model:c.model,provider:c.provider,revision:c.revision ?? null,label:versionLabel,created:m.created,
    title:m.title,status:run.status,mode:m.mode,prompt:m.approvedPrompt?"v"+m.approvedPrompt.version+" · "+m.approvedPrompt.title:m.promptSource || "Recorded prompt",
    promptHash:m.promptHash,dataset:m.datasetId?(m.datasetMetadata?.family || m.title)+" · "+(m.datasetVersion || m.datasetId):"Quick input",
    marks,cases:hash([m.mode,m.fixture,m.datasetId,m.datasetVersion,m.split,m.caseSetHash,m.mode==="quick"?[m.promptHash,quickEvidence]:null]),
    policy:hash([m.policyHash,m.graders,m.measureGraders ?? [],m.scorecard ?? null,m.deliverableChecklistHashes ?? {},m.taskAnswerDecisionGraderIds ?? [],judges]),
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
  const factors=[
    ...(candidateChanged?["Candidate or revision changed"]:[]), ...(entry.label!==base.label?["Deployment label changed"]:[]), ...(promptChanged?["Prompt changed"]:[]),
    ...(inputChanged?["Dispatched inputs changed"]:[]), ...(settingsChanged?["Recorded inference settings changed"]:[]),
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
  return {...visible,marks,baseline,factors,modelComparison:!baseline && candidateChanged && !promptChanged && !inputChanged &&
    (inputs!==null && base.inputs!==null || entry.runId===base.runId) && !held && deltas>0,comparison:baseline?"Pinned baseline":held || (deltas?"Against the pinned baseline":"No fully scored matching measure.")};
}

export class RunSeries {
  constructor(private readonly db:DatabaseSync,private readonly detail:(id:string)=>RunDetail) {
    db.exec(`CREATE TABLE IF NOT EXISTS run_series(id TEXT PRIMARY KEY,name TEXT NOT NULL,base_run TEXT NOT NULL,base_candidate TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS run_series_members(series TEXT NOT NULL REFERENCES run_series(id),run TEXT NOT NULL REFERENCES runs(id),
        candidate TEXT NOT NULL,created TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(series,run,candidate));
      CREATE INDEX IF NOT EXISTS series_chronology ON run_series_members(series,created,run,candidate);
      CREATE INDEX IF NOT EXISTS series_by_run ON run_series_members(run,series);`);
  }
  candidates(raw:unknown):{id:string;model:string}[] {
    const row=this.db.prepare("SELECT json_extract(manifest,'$.candidates') AS roster FROM runs WHERE id=?").get(id.parse(raw));
    if(!row)throw Error("Choose a saved run.");
    return z.array(z.object({id,model:text})).parse(JSON.parse(text.parse(row.roster)));
  }
  historyMemberships(raw:unknown):UiHistoryMembership[] {
    const ids=z.array(id).max(100).parse(raw);
    const entry=z.object({runId:id,seriesId:z.uuid(),name:text});
    const rows=this.db.prepare(`SELECT DISTINCT m.run AS runId,s.id AS seriesId,s.name
      FROM run_series_members m JOIN run_series s ON s.id=m.series
      WHERE m.run IN (SELECT value FROM json_each(?)) ORDER BY s.name COLLATE NOCASE,s.id,m.run`).all(JSON.stringify(ids));
    return rows.map(row=>entry.parse(row));
  }
  list(runId?:unknown):UiSeriesSummary[] {
    const filter=runId===undefined?"":" WHERE s.id IN (SELECT series FROM run_series_members WHERE run=?)";
    const params=runId===undefined?[]:[id.parse(runId)];
    return this.db.prepare("SELECT s.id,s.name,COUNT(m.run) AS members FROM run_series s LEFT JOIN run_series_members m ON m.series=s.id"+filter+" GROUP BY s.id ORDER BY s.name COLLATE NOCASE,s.id")
      .all(...params).map(row=>z.object({id:z.uuid(),name:text,members:z.number()}).parse(row));
  }
  get(raw:unknown,requestedPage:unknown=1):UiRunSeries {
    const seriesId=z.uuid().parse(raw);
    const row=this.db.prepare("SELECT * FROM run_series WHERE id=?").get(seriesId);
    if(!row) throw Error("This series could not be found. Open Run series and choose it again.");
    const baseRow=this.db.prepare("SELECT receipt FROM run_series_members WHERE series=? AND run=? AND candidate=?").get(seriesId,row.base_run,row.base_candidate);
    if(!baseRow) throw Error("The baseline receipt is missing. Open the original reports in Run history.");
    const parse=(value:unknown)=>receipt.parse(JSON.parse(text.parse(value)));
    const base=parse(baseRow.receipt),size=25;
    const count=z.number().int().nonnegative().parse(this.db.prepare("SELECT COUNT(*) AS n FROM run_series_members WHERE series=?").get(seriesId)?.n);
    const pages=Math.max(1,Math.ceil(count/size)),page=Math.min(pages,z.number().int().min(1).safe().parse(requestedPage));
    const members=this.db.prepare("SELECT receipt FROM run_series_members WHERE series=? ORDER BY created,run,candidate LIMIT ? OFFSET ?")
      .all(seriesId,size,(page-1)*size).map(r=>parse(r.receipt));
    return {id:seriesId,name:text.parse(row.name),page,pages,baselineEntry:compared(base,base),entries:members.map(m=>compared(m,base))};
  }
  save(raw:unknown):string {
    const q=command.parse(raw);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing=this.db.prepare("SELECT name,base_run,base_candidate FROM run_series WHERE id=?").get(q.id);
      const memberExists=!!this.db.prepare("SELECT 1 FROM run_series_members WHERE series=? AND run=? AND candidate=?").get(q.id,q.runId,q.candidateId);
      if(q.action==="create" && existing && (existing.name!==q.name || !memberExists)) throw Error("This series ID is already in use. Open Run series and try again.");
      if(q.action!=="create" && !existing) throw Error("Choose an existing run series.");
      if(q.action==="create" || q.action==="attach"){
        if(!memberExists || q.includePeers){
          const run=this.detail(q.runId);
          const expected=run.manifest.mode==="quick" ? [
            this.db.prepare("SELECT answer FROM quick_expected_answers WHERE run=?").get(q.runId)?.answer ?? null,
            this.db.prepare("SELECT facts,inspection FROM quick_case_answer_keys WHERE run=?").get(q.runId) ?? null,
          ]:null;
          const selected=capture(run,q.candidateId,q.label,expected);
          const entries=[selected,...(q.includePeers?run.manifest.candidates.filter(c=>c.id!==q.candidateId).map(c=>capture(run,c.id,"",expected)):[])];
          if(q.action==="create" && !existing) this.db.prepare("INSERT INTO run_series VALUES(?,?,?,?)").run(q.id,q.name,q.runId,q.candidateId);
          const attach=this.db.prepare("INSERT INTO run_series_members VALUES(?,?,?,?,?) ON CONFLICT(series,run,candidate) DO NOTHING");
          for(const entry of entries) attach.run(q.id,q.runId,entry.candidateId,entry.created,JSON.stringify(entry));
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
