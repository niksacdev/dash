import type {UiGdpvalCollection, UiGdpvalExample, UiGdpvalTask, UiGdpvalVariation} from "../contracts/index.cjs";
import {z} from "zod";
import {selectedVariationKinds,variationKinds,type GdpvalVariationPair} from "./gdpval-variation-pairs.cjs";
import {applyVariation,applyVariationSet} from "./occupational-variation.cjs";
import {occupationalExpertRoute} from "./occupational-experts.cjs";
import {expertLookupReceipt} from "./expert-lookup.cjs";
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
const writtenScope="DASH adapted this occupational question from GDPval. Its score covers the selected published criteria that can be assessed in a written answer.";
const delivery="DASH text evaluation: Return the content of your proposed deliverable in this response. Identify any work that would require creating or executing a file.";
const id=z.string().min(1).max(100);
const selection=z.strictObject({collectionId:id,taskId:z.uuid(),format:z.literal("written").optional()});
const launch=z.discriminatedUnion("mode",[
  selection.extend({mode:z.literal("quick"),reviewDigest:z.hash("sha256").optional()}),z.strictObject({mode:z.literal("dataset"),collectionId:id,
    format:z.literal("written").optional(),scope:z.literal("occupation").optional(),taskId:z.uuid().optional(),reviewed:z.array(z.strictObject({taskId:z.uuid(),reviewDigest:z.hash("sha256")})).max(32).optional()}),
]);
const approvedSource=z.strictObject({
  datasetId:id,taskId:z.uuid(),revision:id,scope:z.string(),sourceUrl:z.string(),occupation:z.string(),
});
const locator=z.object({
  kind:z.literal("gdpval-content-v1"),taskId:z.uuid(),collectionId:id,revision:id,sourceUrl:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/),
  occupation:z.string(),sector:z.string(),title:z.string(),scope:z.string(),referenceFiles:z.array(z.string()),
  writtenQuestion:z.literal(true).optional(),originalLength:z.int().positive(),deliverableFiles:z.array(z.string()).optional(),
});
type SourceReader=typeof loadGdpvalTask;
type Collection=(typeof gdpvalCollections)[number];

export function setupGdpvalSources(db:DatabaseSync):void {
  db.exec(`CREATE TABLE IF NOT EXISTS gdpval_snapshots (
    dataset_id TEXT PRIMARY KEY REFERENCES datasets(id), collection_id TEXT NOT NULL,
    revision TEXT NOT NULL, projection TEXT NOT NULL, UNIQUE(collection_id,revision,projection));
    CREATE TABLE IF NOT EXISTS gdpval_variations (id TEXT PRIMARY KEY,receipt TEXT NOT NULL,approved INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS gdpval_variation_sets (dataset_id TEXT PRIMARY KEY REFERENCES datasets(id), members TEXT NOT NULL)`);
}

export function gdpvalCatalog():UiGdpvalCollection[] {
  return gdpvalCollections.map(c=>({id:c.id,title:c.title,industry:c.industry,revision:gdpvalRevision,sourceUrl:gdpvalSourceUrl,
    tasks:gdpvalTaskPins.filter(p=>p.collectionId===c.id).map(p=>({id:p.taskId,title:p.title,writtenTitle:p.writtenQuestion?.title,occupation:p.occupation,sector:p.sector,scope:textScope,referenceFiles:[],status:"ready"}))}));
}

function publishedCollection(collectionId:string,taskId?:string):Collection {
  const collection=gdpvalCollections.find(c=>c.id===collectionId);
  if(!collection || (taskId && !collection.taskIds.some(value=>value===taskId)))
    throw Error("Select a published task from this GDPval collection.");
  return collection;
}

function getTask<T extends CaseRow>(locatorId:string,rows:T[]) {
  const row=rows.find(r=>r.case_id===locatorId);
  const source=locator.safeParse(row?.source_locator);
  if(!row?.prompt || !source.success || source.data.taskId!==locatorId || source.data.originalLength>row.prompt.length)
    throw Error("The saved GDPval source record is incomplete. Load the published task again.");
  return {row,source:source.data};
}

function makeRow(task:GdpvalTask,format?:"written"):DatasetCase {
  const question=format?gdpvalTaskPins.find(p=>p.taskId===task.taskId)?.writtenQuestion:undefined;
  if(format && !question)throw Error("No standalone written question is available for this published task.");
  const scope=question?writtenScope:textScope;
  const rubric=question?task.rubric.filter(item=>question.rubricItemIds.includes(item.id)):task.rubric;
  if(question && rubric.length!==question.rubricItemIds.length)throw Error("The written question is missing verified source criteria.");
  if(task.referenceFiles.length)throw Error("GDPval task "+task.taskId+" requires source files: "+task.referenceFiles.join(", ")+". This text evaluation cannot supply them.");
  const reference:GdpvalContentRubric={kind:"gdpval-content-v1",taskId:task.taskId,revision:task.revision,totalItems:task.originalRubricCount,
    items:rubric.map(item=>({id:item.id,criterion:item.criterion,points:item.weight}))};
  const prompt=question?.prompt ?? task.prompt+"\n\n"+delivery;
  if(!task.prompt.trim() || prompt.length>24_000)throw Error("The complete published request exceeds the Quick compare text limit. No part of the source was removed.");
  return {case_id:task.taskId,dataset_version:task.revision+(question?"-written-v1":"-content-v1"),split:"development",prompt,reference,
    rubric:scope,source_locator:{kind:"gdpval-content-v1",taskId:task.taskId,collectionId:task.collectionId,
      revision:task.revision,sha256:task.sha256,sourceUrl:task.sourceUrl,occupation:task.occupation,sector:task.sector,title:question?.title ?? task.title,
      ...(question && {writtenQuestion:true}),originalLength:(question?.prompt ?? task.prompt).length,scope,referenceFiles:task.referenceFiles,deliverableFiles:task.deliverableFiles}};
}

function collectionTasks(collection:Collection,format?:"written"){
  return format?collection.taskIds.filter(id=>gdpvalTaskPins.some(p=>p.taskId===id && p.writtenQuestion)):collection.taskIds;
}
function projectionFor(collection:Collection,taskIds:readonly string[],format?:"written"):string {
  if(format)return "written-"+hash(taskIds.map(id=>[id,gdpvalTaskPins.find(p=>p.taskId===id)?.writtenQuestion]));
  if(taskIds.length===1)return taskIds[0]===collection.taskIds[0]?"gdpval-content-v1":"case-"+taskIds[0];
  return "occupation-"+hash(taskIds);
}

function publishedSnapshot(bench:Bench,collectionId:string,projection:string):DatasetSnapshot|undefined {
  const binding=bench.db.prepare("SELECT dataset_id FROM gdpval_snapshots WHERE collection_id=? AND revision=? AND projection=?").get(collectionId,gdpvalRevision,projection);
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
  const variation=approved.gdpvalVariationId===undefined?undefined:storedVariation(bench,z.uuid().parse(approved.gdpvalVariationId),true);
  const candidate=variation?variationRequest(bench,variation):row.prompt;
  if((variation && (variation.datasetId!==snapshot.id || variation.taskId!==bound.taskId)) ||
     approved.outputSchema || approved.input || approved.prompt!==candidate || snapshot.metadata.industry!==approved.domain ||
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

function reviewRow(row:DatasetCase,task?:GdpvalTask):UiGdpvalTask {
  const {source}=getTask(row.case_id,[row]);
  const ref=readGdpvalRubric(row.reference);
  if(ref.taskId!==source.taskId || ref.revision!==source.revision)throw Error("The source rubric belongs to a different task or revision.");
  const published=task?.publishedRubric;
  if(published && (task?.sha256!==source.sha256 || published.length!==ref.totalItems || ref.items.some(scored=>
    !published.some(item=>item.id===scored.id && item.criterion.trim()===scored.criterion && item.points===scored.points))))
    throw Error("The complete published rubric and the scoring criteria do not match. Reopen the verified source.");
  const sourceRow=gdpvalTaskPins.find(pin=>pin.taskId===source.taskId)?.rowIndex;
  return {id:source.taskId,title:source.title,occupation:source.occupation,sector:source.sector,scope:source.scope,
    referenceFiles:source.referenceFiles,status:"ready",...(source.writtenQuestion && {writtenQuestion:true,publishedPrompt:task?.prompt}),prompt:row.prompt!.slice(0,source.originalLength),rubricItems:ref.items,totalRubricItems:ref.totalItems,
    sourceRow,revision:source.revision,publishedRubric:published,reviewDigest:hash([source.sha256,source.scope,ref,...(source.writtenQuestion?[row.prompt]:[])])};
}

export async function previewGdpvalTask(bench:Bench,raw:unknown,cache:string,read:SourceReader=loadGdpvalTask):Promise<UiGdpvalTask> {
  const request=z.union([selection,z.strictObject({datasetId:id,taskId:z.uuid()})]).parse(raw);
  const {taskId}=request;
  const saved="datasetId" in request?bench.dataset(request.datasetId):undefined;
  if(saved && !verifyGdpvalSnapshot(bench.db,saved))throw Error("Choose a verified GDPval snapshot.");
  const collectionId="collectionId" in request?request.collectionId:getTask(taskId,saved!.rows).source.collectionId;
  const collection=publishedCollection(collectionId,taskId);
  const format="collectionId" in request?request.format:undefined;
  if(format && !collectionTasks(collection,format).includes(taskId))throw Error("This assignment has no standalone written question.");
  const stored=saved ?? publishedSnapshot(bench,collectionId,projectionFor(collection,[taskId],format)) ??
    publishedSnapshot(bench,collectionId,projectionFor(collection,collectionTasks(collection,format),format));
  if(stored){
    const {row}=getTask(taskId,stored.rows);
    // The original scoring projection is pinned in SQLite, including in older profiles.
    // Supplement it with the full rubric only from a locally verified source row.
    const cached=await read(taskId,cache,{offline:true}).catch(()=>undefined);
    return reviewRow(row,cached);
  }
  const verified=await read(taskId,cache);
  return reviewRow(makeRow(verified,format),verified);
}

export async function loadGdpvalExample(bench:Bench,raw:unknown,cache:string,read:SourceReader=loadGdpvalTask,requireReviewedSource=false):Promise<UiGdpvalExample> {
  const request=launch.parse(raw);
  if(requireReviewedSource && request.mode==="quick" && !request.reviewDigest)
    throw Error("Preview the published task and approve its source rubric before continuing.");
  if(requireReviewedSource && request.mode==="dataset" && request.scope!=="occupation")
    throw Error("Preview this occupation and approve its source rubrics before using the dataset.");
  const collection=publishedCollection(request.collectionId,request.taskId);
  const isSlice=request.mode==="dataset" && request.scope==="occupation";
  if(isSlice && request.taskId)throw Error("Select a published task or a complete occupation slice.");
  const eligible=collectionTasks(collection,request.format);
  const ids=isSlice?eligible:[request.taskId ?? eligible[0]!];
  if(!ids.length || ids.some(id=>!eligible.includes(id)))throw Error("This assignment has no standalone written question.");
  const projection=projectionFor(collection,ids,request.format);
  const validateReview=(rows:DatasetCase[])=>{
    if(request.mode==="quick" && request.reviewDigest && reviewRow(getTask(request.taskId,rows).row).reviewDigest!==request.reviewDigest)
      throw Error("The source rubric changed after preview. Review this task again before approving.");
    if(!isSlice || !requireReviewedSource)return;
    const reviewed=request.reviewed;
    if(!reviewed || reviewed.length!==ids.length || ids.some(id=>
      !reviewed.some(r=>r.taskId===id && r.reviewDigest===reviewRow(getTask(id,rows).row).reviewDigest)))
      throw Error("Review the source criteria for every task in this occupation before using the dataset.");
  };
  let dataset=publishedSnapshot(bench,collection.id,projection);
  if(!dataset) {
    const rows=await Promise.all(ids.map(async taskId=>{
      // A saved single case and its occupation slice share the identical source row.
      const otherIds=ids.length===1?eligible:[taskId];
      if(otherIds.length!==ids.length){
        const existing=publishedSnapshot(bench,collection.id,projectionFor(collection,otherIds,request.format));
        if(existing)return getTask(taskId,existing.rows).row;
      }
      const task=await read(taskId,cache);
      if(task.taskId!==taskId || task.collectionId!==collection.id)throw Error("The verified source does not match this occupation and task.");
      return makeRow(task,request.format);
    }));
    validateReview(rows);
    const title=(request.format?"GDPval written questions · ":"GDPval · ")+(isSlice && ids.length>1 ? rows.length+" cases · "+getTask(ids[0]!,rows).source.occupation :
      (ids[0]===collection.taskIds[0]?collection.title:getTask(ids[0]!,rows).source.title));
    const checkedRows=bench.previewImport("reference",rows.map(row=>JSON.stringify(row)).join("\n"));
    const datasetId=bench.importRows("reference",title,checkedRows,{
      family:title,industry:collection.industry,category:"GDPval text content",source:gdpvalSourceUrl,
      changeNote:request.format?writtenScope:textScope,tags:["gdpval",request.format?"adapted written questions":"text content"],
    },snapshotId=>{
      bench.db.prepare("INSERT INTO gdpval_snapshots VALUES(?,?,?,?) ON CONFLICT(dataset_id) DO NOTHING").run(snapshotId,collection.id,gdpvalRevision,projection);
      verifyGdpvalSnapshot(bench.db,bench.dataset(snapshotId));
    });
    dataset=bench.dataset(datasetId);
  }else validateReview(dataset.rows);
  const datasetId=dataset.id,graderIds:string[]=[];
  if(request.mode==="dataset")return {mode:"dataset",datasetId,graderIds};
  return approveSourcePrompt(bench,dataset,request.taskId);
}
function approveSourcePrompt(bench:Bench,dataset:DatasetSnapshot,taskId:string,variation?:VariationReceipt,recordApproval?:()=>void):UiGdpvalExample {
  const {row,source}=getTask(taskId,dataset.rows),datasetId=dataset.id,graderIds:string[]=[];
  const collection=publishedCollection(source.collectionId,taskId);
  const prompt=variation?variationRequest(bench,variation):caseMessages({pack:referencePack},row)[0]!.content;
  const gdpvalSource={datasetId,taskId:source.taskId,revision:source.revision,scope:source.scope,sourceUrl:source.sourceUrl,occupation:source.occupation};
  const title=(variation?"DASH variation · "+receiptKinds(variation).join(" + ")+" · ":source.writtenQuestion?"GDPval written question · ":"GDPval · ")+source.title;
  const rubric=readGdpvalRubric(row.reference);
  const metricCriteria=[{metric:"Published content criteria",criterion:"Earn at least 80% of the selected "+rubric.items.length+" published criteria’s positive points in the written response. The complete task has "+rubric.totalItems+" rubric items."}];
  const occupationalExpert=variation?.expert ?? selectOccupationalExpert({domain:collection.industry,objective:prompt,verifiedOccupation:source.occupation,
    role:bench.workflow.roles().find(role=>role.domain===collection.industry && role.role==="expert")},undefined,bench.workflow.occupationalProfiles);
  const draftId="gdpval-"+hash([datasetId,source.taskId,metricCriteria,occupationalExpert,...(variation?[variation.id]:[])]);
  bench.workflow.restorePrepared({mode:"quick",draftId,occupationalExpert,parentId:null,title,domain:collection.industry,domainSource:"starter",gdpvalSource,...(variation && {gdpvalVariationId:variation.id}),
    objective:row.prompt!.slice(0,source.originalLength),prompt,metrics:metricCriteria.map(m=>m.metric),requirements:metricCriteria.map(m=>m.criterion),metricCriteria},draftId,"quick","");
  const approved=bench.workflow.approve({draftId,prompt,metricCriteria},recordApproval);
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

const variationModel=z.object({provider:id,model:z.string().min(1).max(500),revision:z.string().nullable()});
const agentRevision=z.object({id,version:z.int().positive(),path:id,hash:z.hash("sha256")});
const variationEdit=z.object({anchor:z.string().min(2).max(400),wording:z.string().min(5).max(400)});
const receiptBase=z.object({
  id:z.uuid(),datasetId:id,taskId:z.uuid(),sourceHash:z.hash("sha256"),promptHash:z.hash("sha256"),kind:z.enum(variationKinds),
  expert:occupationalExpertRoute,assignment:agentRevision,authorModel:variationModel,reviewer:agentRevision,
  reviewModel:variationModel,observation:z.string().min(5).max(400),lookup:expertLookupReceipt.optional(),
});
const variationReceipt=z.union([
  receiptBase.extend({edit:variationEdit,edits:z.never().optional()}),
  receiptBase.extend({edits:z.array(variationEdit.extend({kind:z.enum(variationKinds)})).min(2).max(variationKinds.length),edit:z.never().optional()})
    .refine(r=>r.edits.every((e,i)=>variationKinds.indexOf(e.kind)>(i===0?-1:variationKinds.indexOf(r.edits[i-1]!.kind))) && r.edits[0]?.kind===r.kind),
]);
type VariationReceipt=z.infer<typeof variationReceipt>;
function receiptKinds(receipt:VariationReceipt){
  return receipt.edits?.map(e=>e.kind) ?? [receipt.kind];
}
function replayEdits(original:string,receipt:VariationReceipt){
  if(receipt.edits)return applyVariationSet(original,receipt.edits);
  const {request,start,end}=applyVariation(original,receipt.kind,receipt.edit);
  return {request,changes:[{kind:receipt.kind,start,end}]};
}
const memberIds=z.array(z.uuid()).min(1).max(8).refine(ids=>new Set(ids).size===ids.length);
const variationLoad=z.strictObject({mode:z.enum(["quick","dataset"]),ids:memberIds});

function storedVariation(bench:Bench,id:string,approved:boolean){
  const row=bench.db.prepare("SELECT receipt,approved FROM gdpval_variations WHERE id=?").get(id);
  if(typeof row?.receipt!=="string" || (approved && row.approved!==1))throw Error("Review and approve this variation before running.");
  const stored=variationReceipt.parse(JSON.parse(row.receipt));
  if(stored.id!==id)throw Error("The saved variation identity does not match. Generate another variation.");
  return stored;
}
function variationSource(bench:Bench,receipt:VariationReceipt){
  const snapshot=bench.dataset(receipt.datasetId);
  if(!verifyGdpvalSnapshot(bench.db,snapshot))throw Error("This variation requires its verified source snapshot.");
  const {source,row}=getTask(receipt.taskId,snapshot.rows);
  if(source.sha256!==receipt.sourceHash || receipt.expert.occupation!==source.occupation)throw Error("The original task differs from the occupational variation.");
  return {source,row};
}
function variationRequest(bench:Bench,receipt:VariationReceipt){
  const {row,source}=variationSource(bench,receipt),original=row.prompt!;
  const changed=replayEdits(original.slice(0,source.originalLength),receipt).request+original.slice(source.originalLength);
  if(hash(changed)!==receipt.promptHash)throw Error("The reviewed variation differs from the saved input.");
  return changed;
}
function reviewPreview(bench:Bench,receipt:VariationReceipt):UiGdpvalVariation{
  const {source,row}=variationSource(bench,receipt);
  const original=row.prompt!.slice(0,source.originalLength);
  const {request,changes}=replayEdits(original,receipt);
  const {start,end}=changes.find(change=>change.kind===receipt.kind)!;
  if(hash(request+row.prompt!.slice(source.originalLength))!==receipt.promptHash)throw Error("The saved wording failed verification. Generate a new variation.");
  return {id:receipt.id,taskId:source.taskId,title:source.title,occupation:source.occupation,kind:receipt.kind,original,request,start,end,...(receipt.edits && {changes}),
    observation:receipt.observation,author:receipt.expert.id,authorVersion:receipt.expert.version,
    authorModel:receipt.authorModel.model,reviewer:receipt.reviewer.id,reviewModel:receipt.reviewModel.model};
}
export async function prepareGdpvalVariation(bench:Bench,raw:unknown,cache:string,read:SourceReader,shutdown:AbortSignal):Promise<UiGdpvalVariation>{
  const base=selection.extend({requestId:z.uuid()});
  const input=z.union([base.extend({kind:z.enum(variationKinds)}),base.extend({kinds:selectedVariationKinds})]).parse(raw);
  const kinds="kinds" in input?input.kinds:[input.kind];
  const collection=publishedCollection(input.collectionId,input.taskId);
  if(bench.db.prepare("SELECT 1 FROM gdpval_variations WHERE id=?").get(input.requestId)){
    const saved=storedVariation(bench,input.requestId,false);
    if(Boolean(variationSource(bench,saved).source.writtenQuestion)!==Boolean(input.format) || saved.taskId!==input.taskId || receiptKinds(saved).join(",")!==kinds.join(","))throw Error("This request ID belongs to a different variation.");
    return reviewPreview(bench,saved);
  }
  return bench.workflow.withVariationRequest(input.requestId,shutdown,async signal=>{
    const baseline=await loadGdpvalExample(bench,{mode:"dataset",collectionId:collection.id,taskId:input.taskId,format:input.format},cache,(id,dir)=>read(id,dir,{signal}));
    signal.throwIfAborted();
    const snapshot=bench.dataset(baseline.datasetId),{row,source}=getTask(input.taskId,snapshot.rows);
    const original=row.prompt!.slice(0,source.originalLength);
    const task={taskId:source.taskId,request:original,domain:collection.industry,occupation:source.occupation};
    const generated=kinds.length===1?await bench.workflow.proposeCaseVariation(task,kinds[0]!,input.requestId,signal)
      :await bench.workflow.proposeCaseVariationSet(task,kinds,input.requestId,signal);
    signal.throwIfAborted();
    const candidateRequest=generated.request+row.prompt!.slice(source.originalLength);
    if(candidateRequest.length>24000)throw Error("The proposed change exceeds the case input limit. Choose a shorter variation.");
    const receipt=variationReceipt.parse({...generated,id:input.requestId,datasetId:snapshot.id,taskId:source.taskId,kind:kinds[0],
      sourceHash:source.sha256,promptHash:hash(candidateRequest)});
    if(receiptKinds(receipt).join(",")!==kinds.join(","))throw Error("The reviewed wording must cover every selected condition.");
    const preview=reviewPreview(bench,receipt);
    bench.db.prepare("INSERT INTO gdpval_variations(id,receipt) VALUES(?,?)").run(receipt.id,JSON.stringify(receipt));
    return preview;
  });
}
function variationCases(bench:Bench,receipts:VariationReceipt[]) {
  return receipts.map(receipt=>{
    const {row,source}=variationSource(bench,receipt);
    const conditions=receipt.edits?{conditions:receiptKinds(receipt)}:{};
    const locator={kind:"dash-gdpval-variation-v1",taskId:source.taskId,sourceDatasetId:receipt.datasetId,variationId:receipt.id,
      occupation:source.occupation,revision:source.revision,condition:receipt.kind,...conditions};
    const pair:GdpvalVariationPair={taskId:source.taskId,title:source.title,occupation:source.occupation,condition:receipt.kind,...conditions,
      sourceDatasetId:receipt.datasetId,sourceRevision:source.revision,variationId:receipt.id,
      controlCaseId:source.taskId+"/control",variationCaseId:source.taskId+"/variant"};
    const rows:DatasetCase[]=(["control","variant"] as const).map(arm=>({...row,case_id:arm==="control"?pair.controlCaseId:pair.variationCaseId,
      dataset_version:"dash-variation-v1",source_locator:{...locator,arm},prompt:arm==="control"?row.prompt:variationRequest(bench,receipt)}));
    return {pair,rows};
  });
}
export function verifiedVariationSet(bench:Bench,snapshot:DatasetSnapshot):GdpvalVariationPair[]|undefined{
  const reg=bench.db.prepare("SELECT members FROM gdpval_variation_sets WHERE dataset_id=?").get(snapshot.id);
  const claims=snapshot.rows.some(r=>r.source_locator && typeof r.source_locator==="object" && "kind" in r.source_locator && r.source_locator.kind==="dash-gdpval-variation-v1");
  if(!reg && !claims)return undefined;
  if(typeof reg?.members!=="string" || snapshot.pack!=="reference")throw Error("This variation dataset lacks its approved source binding.");
  const receipts=memberIds.parse(JSON.parse(reg.members)).map(id=>storedVariation(bench,id,true));
  const verified=variationCases(bench,receipts), digest=hash(snapshot.rows);
  if(snapshot.id!=="reference-"+digest || hash(verified.flatMap(v=>v.rows))!==digest)throw Error("The paired cases no longer match the reviewed variations.");
  return verified.map(v=>v.pair);
}
export function useGdpvalVariations(bench:Bench,raw:unknown):UiGdpvalExample{
  const {mode,ids}=variationLoad.parse(raw);
  const receipts=ids.map(id=>storedVariation(bench,id,false));
  if(new Set(receipts.map(r=>r.taskId)).size!==receipts.length || (mode==="quick" && receipts.length!==1))
    throw Error("Use one variation per task in each comparison.");
  const approve=()=>{const accept=bench.db.prepare("UPDATE gdpval_variations SET approved=1 WHERE id=?");for(const id of ids)accept.run(id);};
  const first=receipts[0];
  if(mode==="quick")return approveSourcePrompt(bench,bench.dataset(first.datasetId),first.taskId,first,approve);
  const rows=variationCases(bench,receipts).flatMap(v=>v.rows);
  const title="DASH robustness test · "+receipts.map(r=>r.expert.occupation).filter((v,i,a)=>a.indexOf(v)===i).join(", ");
  const domain=receipts.every(r=>r.expert.domain===first.expert.domain)?first.expert.domain:"Cross-industry";
  const datasetId=bench.importRows("reference",title,rows,{family:title,industry:domain,category:"Paired wording variations",
    source:gdpvalSourceUrl,tags:["GDPval source","DASH variation"],changeNote:"Each source case is paired with one human-approved variation and scored against the same published written-content criteria."},
    id=>{approve();bench.db.prepare("INSERT INTO gdpval_variation_sets VALUES(?,?) ON CONFLICT(dataset_id) DO NOTHING").run(id,JSON.stringify(ids));
      verifiedVariationSet(bench,bench.dataset(id));});
  return {mode,datasetId,graderIds:[]};
}
