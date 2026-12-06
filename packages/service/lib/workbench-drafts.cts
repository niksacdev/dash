import {candidateScope,runLineup,sameLineup,scopeForLanes,type SavedLineup} from "./candidate-scope.cjs";
import {randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {visualCaseLinks,pinVisualCases} from "./visual-cases.cjs";
import {VisualEvidenceStore} from "./visual-evidence.cjs";
import {restoredPlanningBrief,planningAnswers} from "./simulation-scene.cjs";
import {simulationMeasures} from "./simulation-measures.cjs";
import type {OutcomeWorkflow} from "./outcome-workflow.cjs";

const id=z.string().min(1).max(500), text=z.string().max(24000);
const editor=z.strictObject({binary:z.boolean().optional(),judgeEdited:z.boolean().optional(),choice:z.string().max(520),
  removedChoice:z.string().max(520).optional(),judgeId:z.string().max(500),threshold:z.string().max(24),
  evidence:z.enum(["task-answer","reference"]),edited:z.boolean()});
const points=z.strictObject({key:id,weight:z.int().min(0).max(100),mandatory:z.boolean()});
const samplingText=z.string().max(32).regex(/^[0-9.\-]*$/).optional();
const form=z.strictObject({
  candidateScope:candidateScope.optional(),
  visualEvidence:visualCaseLinks.optional(),
  lineageParentId:id.optional(),launchRequestId:z.uuid().optional(),
  sampling:z.strictObject({temperature:samplingText,topP:samplingText,topK:samplingText}).optional(),
  repeat:z.strictObject({sourceId:z.uuid(),requestId:z.uuid()}).optional(),
  mode:z.enum(["quick","dataset"]),datasetId:z.string().max(256),approvedId:id.nullable(),preparedId:z.uuid().nullable(),parentId:id.nullable(),sourceRunId:id.nullable(),
  // Legacy drafts stored submitted public answers separately. Recover them even if
  // the resulting editor text must be shortened before its next inference call.
  objective:z.string().max(40000),metrics:text,domain:z.string().max(120),expertOccupation:z.string().max(180).optional(),chosenMetrics:text.nullable(),criteria:text,inputCap:z.string().max(12),outputCap:z.string().max(12),
  difficulties:z.array(z.enum(["ambiguity","noise","false-premise"])).max(3).refine(v=>new Set(v).size===v.length).optional(),
  clarification:z.strictObject({kind:z.literal("needs-detail"),missing:z.enum(["decision","public-record","work-context"]),question:z.string().trim().min(1).max(600),reply:z.string().max(12000).optional(),answers:planningAnswers.optional()}).optional(),
  runStage:z.enum(["input","candidates","graders","execute"]).optional(),
  quickStep:z.union([z.literal(0),z.literal(1),z.literal(2)]).optional(),sourceOffset:z.int().min(0).max(24000).optional(),reviewBindings:z.string().max(64000).optional(),
  inlineMarks:z.array(z.strictObject({kind:z.enum(["ambiguity","noise","false-premise"]),start:z.int().min(0).max(24000),end:z.int().min(0).max(24000),sourceStart:z.int().min(0).max(24000).optional()})).max(12000).optional(),
  simulationEdits:z.array(text).max(3).optional(),revisionInstruction:z.string().max(400).optional(),viewedStep:z.union([z.literal(0),z.literal(1)]).optional(),
  reviewPairs:z.array(simulationMeasures.element.extend({metric:z.string().max(2000),criterion:z.string().max(2000)})).max(8).optional(),
  structuredOutput:z.boolean(),variant:z.boolean(),reviewPrompt:text,reviewMetrics:text,reviewSchema:z.string().max(64000),reviewInput:z.string().max(64000),
  lanes:z.array(id.nullable()).length(2),graderIds:z.array(id).max(32),measures:z.array(z.strictObject({metric:text,customRubric:z.boolean(),checkpoints:z.enum(["off","custom","proposed"]).optional(),customIntroduction:z.boolean().optional(),editor})).max(8),
  designed:z.boolean(),inspectionOnly:z.boolean(),scorer:z.enum(["scenario","case-judge","selected-graders","exact-reference"]).nullable(),
  caseJudgeId:z.string().max(500),weights:z.strictObject({enabled:z.boolean(),rows:z.array(points).max(32)}).nullable()
}).refine(b=>!(b.preparedId && b.approvedId) && (b.mode==="quick" ? !b.datasetId : !!b.datasetId),"The run setup has conflicting references.");
const request=z.strictObject({id:z.uuid(),revision:z.int().nonnegative(),body:form});
const info=z.object({candidateScope,id:z.uuid(),revision:z.int().positive(),mode:z.enum(["quick","dataset"]),title:z.string(),snapshot:z.string(),stage:z.string(),updated:z.string()});
const columns="id,revision,mode,title,snapshot,stage,updated";
const summaryColumns=columns+",json_extract(body,'$.candidateScope') AS candidateScope,json_extract(body,'$.lanes[0]') AS firstLane,json_extract(body,'$.lanes[1]') AS secondLane";
function draftSummary(row:Record<string,unknown>){
  const lanes=z.array(id.nullable()).parse([row.firstLane ?? null,row.secondLane ?? null]);
  return info.parse({...row,candidateScope:row.candidateScope ?? scopeForLanes(lanes)});
}

function decode(text:unknown):unknown{
  if(typeof text!=="string")throw Error("This saved evaluation setup could not be read.");
  return JSON.parse(text);
}
const savedLineup=z.object({mode:z.enum(["quick","dataset"]),datasetId:z.string(),lanes:z.array(id.nullable()).length(2),candidateScope:candidateScope.optional()});
export function savedDraftLineup(db:DatabaseSync,draftId:string|undefined):SavedLineup|undefined {
  if(!draftId)return;
  const row=db.prepare("SELECT body FROM workbench_drafts WHERE id=?").get(draftId);
  return row ? savedLineup.parse(decode(row.body)) : undefined;
}
export class WorkbenchDrafts {
  constructor(private db:DatabaseSync,private workflow:OutcomeWorkflow){
    db.exec("CREATE TABLE IF NOT EXISTS workbench_drafts(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, mode TEXT NOT NULL, title TEXT NOT NULL, snapshot TEXT NOT NULL, stage TEXT NOT NULL, updated TEXT NOT NULL, body TEXT NOT NULL, prepared TEXT)");
  }
  list(){return this.db.prepare("SELECT "+summaryColumns+" FROM workbench_drafts ORDER BY updated DESC,id").all().map(draftSummary);}
  save(raw:unknown){
    const parsed=request.safeParse(raw);
    if(!parsed.success)throw Error("Check the evaluation setup before saving the draft.");
    const {id,revision,body}=parsed.data;
    const current=this.db.prepare("SELECT "+summaryColumns+",body FROM workbench_drafts WHERE id=?").get(id);
    const previous=current ? savedLineup.parse(decode(current.body)) : undefined;
    const selected=body.lanes.filter(lane=>lane!==null);
    const actual=scopeForLanes(selected);
    const sourceId=body.repeat?.sourceId ?? body.lineageParentId ?? body.sourceRunId ?? body.parentId;
    const requested=body.candidateScope ?? (selected.length ? actual : previous?.candidateScope ?? (sourceId?runLineup(this.db,sourceId)?.candidateScope:undefined)) ?? "models";
    if(selected.length && requested!==actual)
      throw Error("The selected lanes belong to a different workbench. Choose models or agents from this setup.");
    if(requested==="legacy-mixed" && !sameLineup(previous,body.mode,body.datasetId,selected,requested) &&
        !sameLineup(runLineup(this.db,sourceId ?? undefined),body.mode,body.datasetId,selected,requested))
      throw Error("A mixed lineup can be resumed from its saved draft or source run.");
    body.candidateScope=requested;
    const data=JSON.stringify(body);
    if(current?.revision===revision+1 && current.body===data)return draftSummary(current);
    if((current?.revision ?? 0)!==revision)throw Error("A newer saved copy exists. Stay here to keep your edits, or reopen the saved draft.");
    const snapshot=body.datasetId?this.db.prepare("SELECT name,json_extract(rows,'$[0].dataset_version') AS version FROM datasets WHERE id=?").get(body.datasetId):null;
    if(body.datasetId && typeof snapshot?.name!=="string")throw Error("The selected dataset snapshot is unavailable. Choose it again before saving.");
    if(body.visualEvidence?.length){
      const caseIds=body.mode==="quick"?["prompt"]:this.db.prepare("SELECT json_extract(value, '$.case_id') AS caseId FROM datasets,json_each(datasets.rows) WHERE datasets.id=?").all(body.datasetId).map(row=>String(row.caseId));
      pinVisualCases(new VisualEvidenceStore(this.db),body.visualEvidence,caseIds);
    }
    const approved=body.approvedId?this.workflow.get(body.approvedId):null;
    if(body.repeat && (body.mode!=="quick" || !approved || !this.db.prepare(
      "SELECT 1 FROM runs WHERE id=? AND json_extract(manifest,'$.mode')='quick' AND json_extract(manifest,'$.approvedPromptId')=?"
    ).get(body.repeat.sourceId,approved.id)))throw Error("The repeat draft needs its original Quick compare and approved prompt.");
    const prepared=body.preparedId?this.workflow.preparedForSave(body.preparedId):null;
    for(const p of [approved,prepared])if(p && (p.mode!==body.mode || (p.datasetId ?? "")!==body.datasetId))
      throw Error("The referenced prompt belongs to a different dataset or run type.");
    const reached=approved || (body.mode==="dataset" && !body.variant) ? 2 : prepared ? 1 : 0;
    const staged=prepared?.workflowVersion===2 || approved?.workflowVersion===2;
    const quickReached=approved?3:prepared?.criteriaStage==="review"?2:prepared?1:0;
    const stages={input:"Define outcome",candidates:requested==="agents"?"Choose agents":requested==="legacy-mixed"?"Choose candidates":"Choose models",graders:"Choose graders",execute:"Execute"};
    const inspectingInput=body.runStage==="input" && (staged?body.quickStep!==undefined:body.viewedStep!==undefined);
    const stage=body.runStage && reached===2 && !inspectingInput?stages[body.runStage]:staged?["Task objective","Prompt review","Success criteria","Run setup"][Math.min(body.quickStep ?? quickReached,quickReached)]:
      ["Task objective","Prompt review","Run setup"][Math.min(body.viewedStep ?? reached,reached)];
    const row={id,candidateScope:requested,revision:revision+1,mode:body.mode,title:(approved?.title || prepared?.title || body.objective.trim() || String(snapshot?.name || "Quick compare")).slice(0,140),
      snapshot:snapshot?String(snapshot.name)+" · "+String(snapshot.version ?? body.datasetId.slice(-8)):"",stage,updated:new Date().toISOString()};
    const trusted=prepared?JSON.stringify(prepared):null;
    const saved=revision===0?this.db.prepare("INSERT INTO workbench_drafts("+columns+",body,prepared) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING")
      .run(id,row.revision,row.mode,row.title,row.snapshot,row.stage,row.updated,data,trusted):
      this.db.prepare("UPDATE workbench_drafts SET revision=?,mode=?,title=?,snapshot=?,stage=?,updated=?,body=?,prepared=? WHERE id=? AND revision=?")
        .run(row.revision,row.mode,row.title,row.snapshot,row.stage,row.updated,data,trusted,id,revision);
    if(!saved.changes){
      const existing=this.db.prepare("SELECT "+summaryColumns+",body FROM workbench_drafts WHERE id=?").get(id);
      if(existing?.revision===row.revision && existing.body===data)return draftSummary(existing);
      throw Error("A newer saved copy exists. Stay here to keep your edits, or reopen the saved draft.");
    }
    return row;
  }
  open(raw:unknown){
    const key=z.uuid().parse(raw);
    const r=this.db.prepare("SELECT * FROM workbench_drafts WHERE id=?").get(key);
    if(!r)throw Error("This saved draft is unavailable.");
    const body=form.parse(decode(r.body));
    if(body.datasetId && !this.db.prepare("SELECT 1 FROM datasets WHERE id=?").get(body.datasetId))throw Error("The original dataset snapshot is unavailable. Reconnect it before opening this draft.");
    if(body.approvedId)this.workflow.get(body.approvedId);
    const prepared=body.preparedId?this.workflow.restorePrepared(decode(r.prepared),body.preparedId,body.mode,body.datasetId):null;
    if(body.mode==="quick" && body.clarification){
      const {answers,reply,...question}=body.clarification;
      if(answers?.length)body.objective=restoredPlanningBrief(body.objective,answers);
      if(reply?.trim())body.clarification={...question,reply};
      else delete body.clarification;
    }
    body.candidateScope??=scopeForLanes(body.lanes);
    return {info:info.parse({...r,candidateScope:body.candidateScope}),body,prepared};
  }
}


/** Advance only the consumed intent in the named draft. The caller owns the queued-run transaction. */
export function advanceLaunchedDraft(db:DatabaseSync,draftId:string,request:string,run:string,mode:"quick"|"dataset",strictRepeat:boolean){
  const row=db.prepare(`SELECT d.body,json_extract(r.manifest,'$.parentId') AS parent,
    json_extract(r.manifest,'$.approvedPromptId') AS approved,json_extract(r.manifest,'$.datasetId') AS dataset
    FROM workbench_drafts d JOIN runs r ON r.id=? WHERE d.id=? AND d.mode=? AND json_valid(r.manifest)
      AND json_extract(r.manifest,'$.id')=r.id AND json_extract(r.manifest,'$.mode')=d.mode`).get(run,draftId,mode);
  if(!row)return;
  const body=form.parse(decode(row.body));
  const runScope=runLineup(db,run)?.candidateScope;
  if(runScope && (body.candidateScope ?? scopeForLanes(body.lanes))!==runScope)return;
  const recorded=strictRepeat?body.repeat?.requestId:body.launchRequestId ?? draftId;
  if(recorded!==request || (body.datasetId || null)!==row.dataset ||
    (strictRepeat && (body.repeat?.sourceId!==row.parent || body.approvedId!==row.approved)))return;
  body.lineageParentId=run;
  body.launchRequestId=randomUUID();
  if(strictRepeat && body.repeat)body.repeat={sourceId:run,requestId:randomUUID()};
  db.prepare("UPDATE workbench_drafts SET body=?,revision=revision+1,updated=? WHERE id=?")
    .run(JSON.stringify(body),new Date().toISOString(),draftId);
}
