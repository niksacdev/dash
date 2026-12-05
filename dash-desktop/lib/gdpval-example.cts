import {z} from "zod";
import type {DatabaseSync} from "node:sqlite";
import {selectOccupationalExpert} from "./occupational-experts.cjs";
import type {Bench} from "./bench.cjs";
import type {ApprovedPrompt} from "./outcome-contracts.cjs";
import {hash} from "./content-hash.cjs";
import {caseMessages,referencePack} from "./evaluation-cases.cjs";
import type {CaseRow,DatasetSnapshot,DatasetCase} from "./run-types.cjs";
import {gdpvalCollections,gdpvalTaskPins,gdpvalRevision,gdpvalSourceUrl,loadGdpvalTask,type GdpvalTask} from "./gdpval-source.cjs";
import {readGdpvalRubric,type GdpvalContentRubric} from "./gdpval-grading.cjs";

const textScope="DASH scores selected published criteria that can be checked in a text response. File creation, formatting and execution are outside this score.";
const delivery="DASH text evaluation: Return the content of your proposed deliverable in this response. Identify any work that would require creating or executing a file.";
const id=z.string().min(1).max(100);
const selection=z.strictObject({collectionId:id,taskId:z.uuid()});
const launch=z.discriminatedUnion("mode",[
  selection.extend({mode:z.literal("quick")}),z.strictObject({mode:z.literal("dataset"),collectionId:id}),
]);
const approvedSource=z.strictObject({
  datasetId:id,taskId:z.uuid(),revision:id,scope:z.string(),sourceUrl:z.string(),occupation:z.string(),
});
const locator=z.object({
  kind:z.literal("gdpval-content-v1"),taskId:z.uuid(),collectionId:id,revision:id,sourceUrl:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/),
  occupation:z.string(),sector:z.string(),title:z.string(),scope:z.string(),referenceFiles:z.array(z.string()),
  originalLength:z.int().positive(),deliverableFiles:z.array(z.string()).optional(),
});
type SourceReader=typeof loadGdpvalTask;
type Collection=(typeof gdpvalCollections)[number];

export function setupGdpvalSources(db:DatabaseSync):void {
  db.exec(`CREATE TABLE IF NOT EXISTS gdpval_snapshots (
    dataset_id TEXT PRIMARY KEY REFERENCES datasets(id), collection_id TEXT NOT NULL,
    revision TEXT NOT NULL, projection TEXT NOT NULL, UNIQUE(collection_id,revision,projection))`);
}

export function gdpvalCatalog():UiGdpvalCollection[] {
  return gdpvalCollections.map(c=>({id:c.id,title:c.title,industry:c.industry,revision:gdpvalRevision,sourceUrl:gdpvalSourceUrl,
    tasks:gdpvalTaskPins.filter(p=>p.collectionId===c.id).map(p=>({id:p.taskId,title:p.title,occupation:p.occupation,sector:p.sector,scope:textScope,referenceFiles:[],status:"ready"}))}));
}

function publishedCollection(collectionId:string,taskId?:string):Collection {
  const collection=gdpvalCollections.find(c=>c.id===collectionId);
  if(!collection || (taskId && !collection.taskIds.some(value=>value===taskId)))
    throw Error("Select a published task from this GDPval collection.");
  return collection;
}

function getTask(locatorId:string,rows:CaseRow[]) {
  const row=rows.find(r=>r.case_id===locatorId);
  const source=locator.safeParse(row?.source_locator);
  if(!row?.prompt || !source.success || source.data.taskId!==locatorId || source.data.originalLength>row.prompt.length)
    throw Error("The saved GDPval source record is incomplete. Load the published task again.");
  return {row,source:source.data};
}

function makeRow(task:GdpvalTask):DatasetCase {
  if(task.referenceFiles.length)throw Error("GDPval task "+task.taskId+" requires source files: "+task.referenceFiles.join(", ")+". This text evaluation cannot supply them.");
  const reference:GdpvalContentRubric={kind:"gdpval-content-v1",taskId:task.taskId,revision:task.revision,totalItems:task.originalRubricCount,
    items:task.rubric.map(item=>({id:item.id,criterion:item.criterion,points:item.weight}))};
  const prompt=task.prompt+"\n\n"+delivery;
  if(!task.prompt.trim() || prompt.length>24_000)throw Error("The complete published request exceeds the Quick compare text limit. No part of the source was removed.");
  return {case_id:task.taskId,dataset_version:task.revision+"-content-v1",split:"development",prompt,reference,
    rubric:textScope,source_locator:{kind:"gdpval-content-v1",taskId:task.taskId,collectionId:task.collectionId,
      revision:task.revision,sha256:task.sha256,sourceUrl:task.sourceUrl,occupation:task.occupation,sector:task.sector,title:task.title,
      originalLength:task.prompt.length,scope:textScope,referenceFiles:task.referenceFiles,deliverableFiles:task.deliverableFiles}};
}

function publishedSnapshot(bench:Bench,collectionId:string):DatasetSnapshot|undefined {
  const binding=bench.db.prepare("SELECT dataset_id FROM gdpval_snapshots WHERE collection_id=? AND revision=? AND projection='gdpval-content-v1'").get(collectionId,gdpvalRevision);
  if(!binding)return undefined;
  if(typeof binding.dataset_id!=="string")throw Error("The saved GDPval dataset identity is invalid.");
  const snapshot=bench.dataset(binding.dataset_id);
  verifyGdpvalSnapshot(bench.db,snapshot);
  return snapshot;
}

export function verifyGdpvalSnapshot(db:DatabaseSync,snapshot:DatasetSnapshot):boolean {
  const registered=db.prepare("SELECT revision,collection_id FROM gdpval_snapshots WHERE dataset_id=?").get(snapshot.id);
  const hasSource=snapshot.rows.some(row=>locator.safeParse(row.source_locator).success ||
    (row.source_locator && typeof row.source_locator==="object" && "kind" in row.source_locator && row.source_locator.kind==="gdpval-content-v1"));
  if(!registered && !hasSource)return false;
  if(!registered || snapshot.pack!=="reference" || snapshot.id!=="reference-"+hash(snapshot.rows) ||
     snapshot.rows.some(row=>{
       const source=locator.safeParse(row.source_locator);
       return !source.success || source.data.referenceFiles.length>0 || source.data.taskId!==row.case_id ||
         source.data.revision!==registered.revision || source.data.collectionId!==registered.collection_id;
     }))throw Error("The GDPval snapshot or required source files cannot be verified. Load the published collection again before running.");
  return true;
}

export function quickGdpvalRow(bench:Bench,approved:ApprovedPrompt|null):CaseRow|undefined {
  if(approved?.gdpvalSource===undefined)return undefined;
  const bound=approvedSource.parse(approved.gdpvalSource);
  const snapshot=bench.dataset(bound.datasetId);
  if(!verifyGdpvalSnapshot(bench.db,snapshot))throw Error("This Quick compare needs its verified GDPval source snapshot.");
  const {row,source}=getTask(bound.taskId,snapshot.rows);
  if(approved.outputSchema || approved.input || approved.prompt!==row.prompt || snapshot.metadata.industry!==approved.domain ||
     source.revision!==bound.revision || source.scope!==bound.scope || source.occupation!==bound.occupation || source.sourceUrl!==bound.sourceUrl)
    throw Error("This prompt differs from the verified GDPval task. Reopen the published task or use a custom evaluation.");
  return row;
}

/** Reopen the verified input side of the published task. This path never creates a new run. */
export function savedGdpvalTask(bench:Bench,datasetId:string,taskId:string):GdpvalTask {
  const snapshot=bench.dataset(datasetId);
  if(!verifyGdpvalSnapshot(bench.db,snapshot))throw Error("Choose a task from a verified GDPval snapshot.");
  const {source,row}=getTask(taskId,snapshot.rows);
  const rubric=readGdpvalRubric(row.reference);
  const collection=gdpvalCollections.find(c=>c.id===source.collectionId);
  if(!collection || rubric.taskId!==source.taskId || rubric.revision!==source.revision || source.referenceFiles.length)
    throw Error("The saved GDPval task and its scoring evidence disagree.");
  return {taskId,collectionId:collection.id,title:source.title,sector:source.sector,occupation:source.occupation,
    prompt:row.prompt!.slice(0,source.originalLength),referenceFiles:source.referenceFiles,deliverableFiles:source.deliverableFiles ?? [],
    rubric:rubric.items.map(({id,criterion,points})=>({id,criterion,weight:points})),originalRubricCount:rubric.totalItems,
    revision:source.revision,sha256:source.sha256,sourceUrl:source.sourceUrl};
}

function reviewRow(row:DatasetCase):UiGdpvalTask {
  const {source}=getTask(row.case_id,[row]);
  const ref=readGdpvalRubric(row.reference);
  return {id:source.taskId,title:source.title,occupation:source.occupation,sector:source.sector,scope:source.scope,
    referenceFiles:source.referenceFiles,status:"ready",prompt:row.prompt!.slice(0,source.originalLength),rubricItems:ref.items,totalRubricItems:ref.totalItems};
}

export async function previewGdpvalTask(bench:Bench,raw:unknown,cache:string,read:SourceReader=loadGdpvalTask):Promise<UiGdpvalTask> {
  const {collectionId,taskId}=selection.parse(raw);
  publishedCollection(collectionId,taskId);
  const stored=publishedSnapshot(bench,collectionId);
  const row=stored?.rows.find(r=>r.case_id===taskId) ?? makeRow(await read(taskId,cache));
  return reviewRow(row);
}

export async function loadGdpvalExample(bench:Bench,raw:unknown,cache:string,read:SourceReader=loadGdpvalTask):Promise<UiGdpvalExample> {
  const request=launch.parse(raw);
  const collection=publishedCollection(request.collectionId,request.mode==="quick"?request.taskId:undefined);
  let dataset=publishedSnapshot(bench,collection.id);
  if(!dataset) {
    const rows=await Promise.all(collection.taskIds.map(async taskId=>makeRow(await read(taskId,cache))));
    const title="GDPval · "+collection.title;
    const checkedRows=bench.previewImport("reference",rows.map(row=>JSON.stringify(row)).join("\n"));
    const datasetId=bench.importRows("reference",title,checkedRows,{
      family:title,industry:collection.industry,category:"GDPval text content",source:gdpvalSourceUrl,
      changeNote:textScope,tags:["gdpval","text content"],
    },snapshotId=>{
      bench.db.prepare("INSERT INTO gdpval_snapshots VALUES(?,?,?,?) ON CONFLICT(dataset_id) DO NOTHING").run(snapshotId,collection.id,gdpvalRevision,"gdpval-content-v1");
      verifyGdpvalSnapshot(bench.db,bench.dataset(snapshotId));
    });
    dataset=bench.dataset(datasetId);
  }
  const datasetId=dataset.id,graderIds:string[]=[];
  if(request.mode==="dataset")return {mode:"dataset",datasetId,graderIds};
  const {row,source}=getTask(request.taskId,dataset.rows);
  const prompt=caseMessages({pack:referencePack},row)[0]!.content;
  const gdpvalSource={datasetId,taskId:source.taskId,revision:source.revision,scope:source.scope,sourceUrl:source.sourceUrl,occupation:source.occupation};
  const title="GDPval · "+source.title;
  const rubric=readGdpvalRubric(row.reference);
  const metricCriteria=[{metric:"Published content criteria",criterion:"Earn at least 80% of the selected "+rubric.items.length+" published criteria’s positive points in the written response. The complete task has "+rubric.totalItems+" rubric items."}];
  const occupationalExpert=selectOccupationalExpert({domain:collection.industry,objective:prompt,verifiedOccupation:source.occupation,
    role:bench.workflow.roles().find(role=>role.domain===collection.industry && role.role==="expert")},undefined,bench.workflow.occupationalProfiles);
  const draftId="gdpval-"+hash([datasetId,source.taskId,metricCriteria,occupationalExpert]);
  bench.workflow.restorePrepared({mode:"quick",draftId,occupationalExpert,parentId:null,title,domain:collection.industry,domainSource:"starter",gdpvalSource,
    objective:prompt.slice(0,source.originalLength),prompt,metrics:metricCriteria.map(m=>m.metric),requirements:metricCriteria.map(m=>m.criterion),metricCriteria},draftId,"quick","");
  const approved=bench.workflow.approve({draftId,prompt,metricCriteria});
  return {mode:"quick",datasetId,graderIds,approved};
}

/** Planning inputs are scoped to one verified snapshot. The candidate path uses only caseMessages. */
export function gdpvalPlannerCases(db:DatabaseSync,snapshot:DatasetSnapshot,taskId?:string) {
  if(!snapshot.rows.some(row=>locator.safeParse(row.source_locator).success) || !verifyGdpvalSnapshot(db,snapshot))return [];
  return snapshot.rows.filter(row=>!taskId || row.case_id===taskId).map(row=>{
    const {source}=getTask(row.case_id,snapshot.rows);
    const rubric=readGdpvalRubric(row.reference);
    return {taskId:row.case_id,revision:source.revision,sector:source.sector,occupation:source.occupation,title:source.title,
      originalRequest:row.prompt!.slice(0,source.originalLength),scope:source.scope,criteria:rubric.items};
  });
}
