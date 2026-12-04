import {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {agentPin,loadAgent} from "../agents/registry.cjs";
import {transaction,type DomainRole} from "./domain-profiles.cjs";
import {isInspectionDecision} from "./inspection-decision.cjs";
import {selectLocalPlanner} from "./planner-routing.cjs";
import {hash} from "./packs.cjs";
import {analyzeOutputs} from "./run-report.cjs";
import type {RunData,RunResult} from "./run-types.cjs";
import {graderRequiredEvidence,type GraderSpec} from "./grader-types.cjs";
import type {RuntimeAdapters,RuntimeInventory} from "./runtime-types.cjs";
import {isCompleteness} from "./semantic-completeness.cjs";

const categories=z.enum(["Decision policy","Source grounding","Deliverable coverage","Output contract","Agent actions","Grader calibration"]);
const filters=z.strictObject({status:z.enum(["pending","approved","dismissed"]),category:categories.optional(),
  trace:z.string().min(1).max(150).optional(),retryUnavailable:z.literal(true).optional(),page:z.number().int().nonnegative().max(1000000).optional()});
const review=z.strictObject({decision:z.enum(["approved","dismissed"]),category:categories,focus:z.string().trim().min(1).max(1200),at:z.string()});
const entry=z.object({id:z.string(),run:z.string(),created:z.string(),trace:z.string(),caseId:z.string(),candidateId:z.string(),model:z.string(),
  revision:z.string().nullable(),industry:z.string(),scenario:z.string(),mode:z.enum(["quick","dataset"]),metric:z.string(),grader:z.string(),
  graderVersion:z.string().nullable(),score:z.number().min(0).max(1),threshold:z.number(),observation:z.string(),
  evidence:z.array(z.object({id:z.string(),source:z.string(),fact:z.string()})),citations:z.array(z.string()),
  category:categories,focus:z.string(),source:z.string(),expertRevision:z.string().nullable(),review:review.nullable()});
const focus:Record<ExpertCategory,string>={
  "Decision policy":"Test whether the response applies the controlling rule and states the required decision when a similar case falls on the other side of the boundary.",
  "Source grounding":"Check the answer against the controlling record. Test whether changing a source value changes the corresponding claim.",
  "Deliverable coverage":"Compare each requested deliverable with what the candidate actually supplied. Retest the omitted requirement with a second case.",
  "Output contract":"Inspect the recorded contract check and test the candidate with another input requiring the same output fields.",
  "Agent actions":"Compare the required action with independently recorded tool events. Verify the observed result separately from any claim in the response.",
  "Grader calibration":"Compare this receipt with a human-labeled answer and a known counterexample before attributing the result to the candidate."
};
function choicesFor(grader:GraderSpec|undefined,result:RunResult,builtIn:boolean):ExpertCategory[] {
  const options:ExpertCategory[]=[];
  if(result.structuredOutputCheck?.valid===false)options.push("Output contract");
  if(isInspectionDecision(grader) || result.score?.falseAccept)options.push("Decision policy");
  if(grader && isCompleteness(grader))options.push("Deliverable coverage");
  if(builtIn || grader?.type==="field" || graderRequiredEvidence(grader).includes("reference"))options.push("Source grounding");
  // Current candidate traces record inference milestones, not instrumented tool invocations.
  // Agents may recommend inspecting action evidence; only a human can confirm that finding.
  if(grader?.type==="trajectory")options.push("Agent actions");
  if(!options.length)options.push("Grader calibration","Deliverable coverage","Source grounding");
  return [...new Set<ExpertCategory>([...options,"Grader calibration"])];
}
type Flag={entry:ExpertObservation;choices:ExpertCategory[]};
export function flaggedCases(run:RunData):Flag[] {
  const m=run.manifest;
  if(m.fixture || run.status==="running" || run.status==="queued")return [];
  const results=new Map(run.results.map(r=>[JSON.stringify([r.candidateId,r.caseId]),r]));
  const pins=new Map(m.graders.map(g=>[g.id,g]));
  const flags:Flag[]=[];
  for(const metric of analyzeOutputs(run,true).metrics){
    if(metric.informational)continue;
    for(const row of metric.caseScores)for(const v of row.values){
      if(v.pass!==false || v.score===null || v.score>=metric.threshold)continue;
      const r=results.get(JSON.stringify([v.candidateId,row.caseId])),candidate=m.candidates.find(c=>c.id===v.candidateId);
      if(!r || !candidate || !r.trace.id || r.dispatchState || r.error || !r.output?.trim() || !r.trace.finished ||
         r.trace.runId!==m.id || r.trace.caseId!==row.caseId || r.trace.candidateId!==v.candidateId)continue;
      const choices=choicesFor(pins.get(metric.id),r,metric.builtIn);
      const version=metric.version===null ? null : String(metric.version);
      const evidence:ExpertObservation["evidence"]=[
        {id:"grade",source:"Grader "+metric.id+" · "+(version ?? "unreported revision"),fact:metric.label+" scored "+v.score+" against a pass threshold of "+metric.threshold+"."},
        {id:"response",source:"Case trace "+r.trace.id,fact:"The candidate response was recorded."},
      ];
      // Map only runner-owned events. Older traces can contain arbitrary provider text at other steps.
      for(const [index,step] of (r.trace.steps ?? []).entries()){
        let id:string,fact:string;
        if(step.action==="Check model capacity"){id="capacity";fact="The runner checked model capacity.";}
        else if(step.action==="Invoke "+candidate.provider){id="dispatch";fact="The runner recorded a candidate invocation.";}
        else if(step.action===(r.structuredOutputCheck?.valid?"Approved JSON contract passed":"Approved JSON contract failed") && r.structuredOutputCheck){
          id="contract";fact=r.structuredOutputCheck.valid?"The trace recorded a passing contract check.":"The trace recorded a failed contract check.";
        }else if(m.pack?.scorer && step.action==="Grade with "+m.pack.scorer){id="scenario";fact="The runner recorded the scenario scoring step.";}
        else continue;
        if(!evidence.some(item=>item.id===id))evidence.push({id,source:"Case trace "+r.trace.id+" · step "+(index+1),fact});
      }
      if(r.structuredOutputCheck)evidence.push({id:"format",source:"Approved output contract · trace "+r.trace.id,
        fact:r.structuredOutputCheck.valid?"The approved output contract passed.":"The approved output contract failed."});
      if(r.score?.falseAccept)evidence.push({id:"disposition",source:"Scenario scorer "+(m.policyHash || m.pack?.scorer || "unreported revision"),
        fact:"The scenario scorer flagged a false acceptance."});
      const category=choices[0],citations=evidence.map(item=>item.id);
      const target=(metric.builtIn ? m.title+" · " : "")+metric.label;
      const proposal="Investigate “"+target+"” for case "+row.caseId+". "+focus[category]+(!r.score?.falseAccept && !r.structuredOutputCheck?" The score alone cannot identify a cause.":"");
      flags.push({choices,entry:{id:hash([m.id,v.candidateId,row.caseId,metric.id,metric.version]),run:m.id,
        created:m.created,trace:r.trace.id,caseId:row.caseId,candidateId:v.candidateId,model:candidate.model,
        revision:candidate.revision ?? null,industry:m.industry || m.approvedPrompt?.domain || m.datasetMetadata?.industry || "Unrecorded",
        scenario:m.approvedPrompt?.title || m.title,mode:m.mode,metric:metric.label,grader:metric.id,
        graderVersion:version,score:v.score,threshold:metric.threshold,
        evidence,citations,observation:evidence.map(item=>item.fact).join(" "),
        category,focus:proposal,source:"Trace and scoring rule",expertRevision:null,review:null}});
    }
  }
  return flags;
}

// Each selected dimension describes a future controlled experiment. It cannot assert facts about a past run.
const variations={
  source:"one verified source value",authority:"which source is current",missing:"whether a required record is present",
  wording:"the wording of one requirement",anchor:"one rubric anchor in a separately graded copy",
  limit:"whether a test measurement is just inside or outside the documented limit",revision:"the applicable instruction revision",
  basis:"whether the reference figure is reported or adjusted",period:"the reporting period on a source record",
};
const comparisons={
  reference:"compare the candidate decision with an independently labeled answer",
  citation:"compare the supporting citation with the controlling source",
  coverage:"check whether each requested deliverable is present",verdict:"compare the grader verdict with an independent review",
  format:"compare the validated response fields with the requested contract",
};
function allowedVariations(domain:string):string[]{
  return ["source","authority","missing","wording","anchor",...(domain==="Manufacturing"?["limit","revision"]:domain==="Financial Services"?["basis","period"]:[])];
}
const variation=z.enum(["source","authority","missing","wording","anchor","limit","revision","basis","period"]);
const comparison=z.enum(["reference","citation","coverage","verdict","format"]);
const evidenceIds=z.enum(["grade","response","format","disposition","capacity","dispatch","contract","scenario"]);
const recommended=z.strictObject({id:z.number().int().nonnegative(),option:z.number().int().nonnegative(),
  variation,comparison,citations:z.array(evidenceIds).min(1).max(8),
  investigation:z.string().trim().max(240).transform(text=>text.match(/^.+?[.!?](?=\s+[A-Z]|$)/)?.[0] ?? text).optional()});
const advice=z.strictObject({findings:z.array(recommended).min(1).max(8)});
function proposedInvestigation(flag:Flag,d:z.infer<typeof recommended>):string|undefined {
  if(!flag.choices[d.option] || !d.citations.includes("grade") || new Set(d.citations).size!==d.citations.length ||
    !d.citations.every(id=>flag.entry.evidence.some(e=>e.id===id)) || !allowedVariations(flag.entry.industry).includes(d.variation) ||
    (d.comparison==="format" && !d.citations.includes("format")))return;
  const experiment="Vary "+variations[d.variation]+" in a paired case and "+comparisons[d.comparison]+".";
  if(!d.investigation)return experiment;
  // The author proposes one test. Actual failures, identities, values and locations come from
  // the typed observations instead of being re-created in generated text.
  const q=d.investigation;
  const numbers=(value:string)=>value.match(/(?<![\w.])-?(?:\d+(?:\.\d+)?|\.\d+)%?/g) ?? [];
  const supported=new Set(flag.entry.evidence.filter(item=>d.citations.some(id=>id===item.id)).flatMap(item=>numbers(item.fact)));
  if(numbers(q).some(number=>!supported.has(number)))return experiment;
  const usable=/^(?:Test whether|Check whether|Compare|Verify whether|Retest) /i.test(q) &&
    !/[@<>\/\[\]{}:\n\r\x00-\x1f]/.test(q) && !/https?|www\.|candidate.{0,40}(?:scor|grad)|caused by|because|due to|proved|proves|root cause|secret|password|credential/i.test(q) &&
    !/\b(?:was|were|had|omitted|ignored|chose|missed|rejected|accepted|skipped|failed)\b|the decision to|based on (?:a|the|its) (?:false|wrong)/i.test(q) &&
    !/[.!?]\s+\S/.test(q) && !/\btool|\bexecuted|\bcalled an? |\binvoked/i.test(q);
  return usable?experiment+" "+q:experiment;
}
export async function consultExpert(flags:Flag[],roles:DomainRole[],inventory:RuntimeInventory[],adapters:RuntimeAdapters,signal:AbortSignal):Promise<void> {
  const first=flags[0];
  const model=selectLocalPlanner(inventory.filter(s=>s.online));
  const expert=roles.find(r=>r.role==="expert" && r.domain===first?.entry.industry) ?? roles.find(r=>r.role==="expert" && r.domain==="General");
  if(!first || !model || !expert || !adapters.expertLogStage || signal.aborted)return;
  const profile=loadAgent("expert-log-review");
  // Bound the call independently of dataset size. Only cases actually
  // shown to the model may be attributed to the expert.
  const sample=flags.slice(0,8);
  const schema={type:"object",additionalProperties:false,required:["findings"],properties:{findings:{type:"array",minItems:1,maxItems:sample.length,
    items:{type:"object",additionalProperties:false,required:["id","option","variation","comparison","citations"],properties:{id:{type:"integer",minimum:0,maximum:sample.length-1},
      variation:{type:"string",enum:allowedVariations(first.entry.industry)},comparison:{type:"string",enum:comparison.options},
      option:{type:"integer",minimum:0,maximum:5},citations:{type:"array",minItems:1,maxItems:8,items:{type:"string",enum:evidenceIds.options}},
      investigation:{type:"string",minLength:18,maxLength:220}}}}}};
  const payload=sample.map((f,id)=>({id,measure:f.entry.metric.slice(0,180),score:f.entry.score,threshold:f.entry.threshold,
    evidence:f.entry.evidence.map(({id:ref,fact})=>({ref,fact})),
    options:f.choices.map((category,option)=>({option,category}))}));
  const bounded=AbortSignal.any([signal,AbortSignal.timeout(12000)]);
  try{
    const result=await adapters.expertLogStage(model,[{role:"system",content:expert.instructions+"\n\n"+profile.instructions},
      {role:"user",content:JSON.stringify({cases:payload,variations:Object.fromEntries(Object.entries(variations).filter(([id])=>allowedVariations(first.entry.industry).includes(id))),comparisons})}],{signal:bounded,structured:schema,maxTokens:1000});
    bounded.throwIfAborted();
    if(result.finishReason==="length" || typeof result.output!=="string" || result.output.length>8000)return;
    const decisions=advice.parse(JSON.parse(result.output)).findings;
    const ids=decisions.map(d=>d.id);
    const pin=agentPin(profile);
    for(const d of decisions){
      const {id,option,citations}=d,flag=sample[id];
      if(!flag || ids.indexOf(id)!==ids.lastIndexOf(id))continue;
      const investigation=proposedInvestigation(flag,d);
      if(!investigation)continue;
      const category=flag.choices[option];
      Object.assign(flag.entry,{category,citations,focus:"For “"+flag.entry.metric+"” on case "+flag.entry.caseId+": "+investigation,source:expert.domain+" expert · "+model.model,
        expertRevision:expert.domain+" expert v"+expert.version+" · "+expert.hash+" · "+pin.id+" v"+pin.version+" · "+pin.hash+" · "+model.provider+"/"+model.model+" · "+(model.revision||"model revision unreported")});
    }
  }catch{ /* Keep the grounded policy suggestion; model output is optional and never a score. */ }
}
function decode(raw:unknown,rawReview:unknown):ExpertObservation {
  if(typeof raw!=="string" || (rawReview!==null && typeof rawReview!=="string"))throw Error("This Expert Log entry could not be read.");
  return {...entry.parse(JSON.parse(raw)),review:rawReview===null?null:review.parse(JSON.parse(rawReview))};
}
export class ExpertLog {
  constructor(private readonly db:DatabaseSync){
    db.exec(`CREATE TABLE IF NOT EXISTS expert_log_runs(run TEXT PRIMARY KEY,state TEXT NOT NULL,retry_count INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS expert_observations(id TEXT PRIMARY KEY,run TEXT NOT NULL,trace TEXT NOT NULL,created TEXT NOT NULL,
        category TEXT NOT NULL,status TEXT NOT NULL,body TEXT NOT NULL,review TEXT);
      CREATE INDEX IF NOT EXISTS expert_observation_status ON expert_observations(status,created DESC,id);
      CREATE INDEX IF NOT EXISTS expert_observation_trace ON expert_observations(trace,status);`);
    if(!db.prepare("SELECT 1 FROM pragma_table_info('expert_log_runs') WHERE name='retry_count'").get())
      db.exec("ALTER TABLE expert_log_runs ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0");
  }
  capture(run:string,flags:Flag[]){
    transaction(this.db,()=>{
      const insert=this.db.prepare("INSERT OR IGNORE INTO expert_observations VALUES(?,?,?,?,?,'pending',?,NULL)");
      for(const {entry:e} of flags)insert.run(e.id,run,e.trace,e.created,e.category,JSON.stringify(e));
      this.db.prepare("INSERT INTO expert_log_runs(run,state) VALUES(?,'indexed') ON CONFLICT(run) DO UPDATE SET state='indexed'").run(run);
    });
  }
  private recover(read:(id:string)=>RunData,trace?:string,retryUnavailable=false){
    // The trace link can open an older run before the global backfill reaches it.
    const rows=this.db.prepare(`SELECT r.id FROM runs r LEFT JOIN expert_log_runs p ON p.run=r.id WHERE (p.run IS NULL OR (?=1 AND p.state='unreadable'))
      AND r.status NOT IN ('running','queued') ${trace?"AND EXISTS(SELECT 1 FROM results s WHERE s.run=r.id AND CASE WHEN json_valid(s.record) THEN json_extract(s.record,'$.trace.id') END=?)":""}
      ORDER BY COALESCE(p.retry_count,-1), r.created DESC,r.id LIMIT 3`).all(Number(retryUnavailable),...(trace?[trace]:[]));
    for(const row of rows){
      if(typeof row.id!=="string")continue;
      let flags:Flag[];
      try{flags=flaggedCases(read(row.id));}
      catch(error){if(error instanceof Error && "code" in error && typeof error.code==="string" && error.code.startsWith("ERR_SQLITE"))throw error;
        this.db.prepare(`INSERT INTO expert_log_runs(run,state) VALUES(?,'unreadable')
          ON CONFLICT(run) DO UPDATE SET retry_count=retry_count+1 WHERE state='unreadable'`).run(row.id);continue;}
      this.capture(row.id,flags);
    }
    return rows.length===3;
  }
  list(raw:unknown,read:(id:string)=>RunData):ExpertLogPage {
    const f=filters.parse(raw);
    const indexing=this.recover(read,f.trace,f.retryUnavailable);
    const where="WHERE status=?"+(f.category?" AND category=?":"")+(f.trace?" AND trace=?":"");
    const args=[f.status,...(f.category?[f.category]:[]),...(f.trace?[f.trace]:[])];
    const total=Number(this.db.prepare("SELECT COUNT(*) AS n FROM expert_observations "+where).get(...args)?.n);
    const page=Math.min(f.page ?? 0,Math.max(0,Math.ceil(total/20)-1));
    const entries=this.db.prepare("SELECT body,review FROM expert_observations "+where+" ORDER BY created DESC,id LIMIT 20 OFFSET ?")
      .all(...args,page*20).map(r=>decode(r.body,r.review));
    const unreadable=Number(this.db.prepare("SELECT COUNT(*) AS n FROM expert_log_runs WHERE state='unreadable'").get()?.n);
    return {entries,total,page,indexing,unreadable};
  }
  decide(raw:unknown):void {
    const request=review.omit({at:true}).extend({id:z.string().min(1).max(100)}).strict().parse(raw);
    const {id,...change}=request;
    const result=this.db.prepare("UPDATE expert_observations SET status=?,category=?,review=? WHERE id=? AND status='pending'")
      .run(change.decision,change.category,JSON.stringify({...change,at:new Date().toISOString()}),id);
    if(!result.changes){
      const saved=this.db.prepare("SELECT review FROM expert_observations WHERE id=?").get(id)?.review;
      if(typeof saved==="string"){
        const prior=review.parse(JSON.parse(saved));
        if(prior.decision===change.decision && prior.category===change.category && prior.focus===change.focus)return;
      }
      throw Error("This observation was already reviewed or is unavailable. Refresh the Expert Log.");
    }
  }
  approvedText(raw:unknown):string {
    const filter=filters.pick({category:true,trace:true}).parse(raw);
    const rows=this.db.prepare("SELECT body,review FROM expert_observations WHERE status='approved'"+(filter.category?" AND category=?":"")+
      (filter.trace?" AND trace=?":"")+" ORDER BY created DESC,id LIMIT 501").all(...(filter.category?[filter.category]:[]),...(filter.trace?[filter.trace]:[]));
    if(rows.length>500)throw Error("Choose an improvement category or an individual trace to copy up to 500 approved observations.");
    return rows.map(r=>{const e=decode(r.body,r.review),d=e.review;if(!d)return "";
      return [e.industry+" · "+e.scenario,e.model+(e.revision?" · "+e.revision:"")+" · case "+e.caseId,e.observation,"Pinned check "+e.grader+" · "+(e.graderVersion ?? "version unreported"),"Approved investigation · "+d.category+" · "+d.focus,
        "Case trace #run/"+encodeURIComponent(e.run)+"/trace-"+encodeURIComponent(e.trace)+" · reviewed "+d.at].join("\n");}).join("\n\n");
  }
}
