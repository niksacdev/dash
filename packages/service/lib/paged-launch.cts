import {setImmediate as yieldToRuntime} from "node:timers/promises";
import {datasetDigestBuilder,hash} from "./content-hash.cjs";
import {agentCaseInput} from "./agent-case.cjs";
import {caseMessages} from "./evaluation-cases.cjs";
import type {PagedCases} from "./paged-datasets.cjs";
import type {CaseRow,ScenarioPack} from "./run-types.cjs";
import type {ApprovedPrompt} from "./outcome-contracts.cjs";
import type {GraderSpec} from "./graders.cjs";
import {hasPanelReference,isPanelGrader} from "./automotive-panel.cjs";
import {hasInspectionReferenceFor,inspectionCaseReference,isInspectionCheck} from "./inspection-decision.cjs";
import {graderRequiredEvidence,parseFieldRule} from "./grader-types.cjs";
import {checklistHelp,completenessChecklist,isCompleteness} from "./semantic-completeness.cjs";
import {hasEvidence} from "./opik-library.cjs";
import {isRecord} from "./run-types.cjs";
import {packField} from "./packs.cjs";

export function hasRowAnswer(row:CaseRow,field?:string):boolean {
  const value=row.reference ?? row.gold;
  return field===undefined ? hasEvidence(value) : packField(value,field)!==undefined;
}

export function completeScan<T>(scan:Generator<void,T>):T {
  let next=scan.next();
  while(!next.done)next=scan.next();
  return next.value;
}

export async function completeScanCooperatively<T>(scan:Generator<void,T>,signal:AbortSignal):Promise<T> {
  signal.throwIfAborted();
  let next=scan.next();
  while(!next.done){
    await yieldToRuntime(undefined,{signal});
    next=scan.next();
  }
  return next.value;
}

export interface PagedLaunchContext {
  rows:PagedCases;
  pack:ScenarioPack;
  effectiveSystem:string|null;
  approved:ApprovedPrompt|null;
  graders:GraderSpec[];
}

export function pagedLaunchKey({rows,pack,effectiveSystem,approved,graders}:PagedLaunchContext):string {
  return hash([rows.id,rows.length,pack,effectiveSystem,approved,graders]);
}

export type PagedLaunchFacts=ReturnType<typeof analyzePagedLaunch> extends Generator<void,infer T> ? T : never;
export interface PendingPagedLaunch {scan:ReturnType<typeof analyzePagedLaunch>}

/** Fold all pre-dispatch evidence and the exact candidate wire input while each page is resident. */
export function* analyzePagedLaunch(context:PagedLaunchContext,key:string) {
  const {rows,pack,effectiveSystem,approved,graders}=context;
  const ids:string[]=[];
  const referenceChecks=graders.filter(grader=>graderRequiredEvidence(grader).includes("reference")).map(grader=>{
    const field=grader.type==="field" ? parseFieldRule(grader.criteria).referenceField : undefined;
    const matches=isPanelGrader(grader) ? (row:CaseRow)=>hasPanelReference(row.reference ?? row.gold) :
      isInspectionCheck(grader) ? (row:CaseRow)=>hasInspectionReferenceFor(grader,inspectionCaseReference(grader,row,pack)) :
      (row:CaseRow)=>hasRowAnswer(row,field);
    return {id:grader.id,matches,count:0,missing:undefined as string|undefined};
  });
  const coverage=new Map<string,{count:number;missing?:string}>();
  const checklistHashes:Record<string,string>|undefined=graders.some(isCompleteness) ? Object.create(null) : undefined;
  const digest=datasetDigestBuilder(effectiveSystem,[]);
  let exactUnavailable=false,needsIndependentCriteria=false,hasRubric=false,structured=false,bundled=false;
  let largest:{caseId:string;bytes:number}|undefined;
  for(let offset=0;offset<rows.length;){
    const page=rows.page(offset,100);
    if(!page.length)throw Error("The saved dataset is missing cases.");
    for(const row of page){
      ids.push(row.case_id);
      const messages=caseMessages({pack,effectiveSystem},row);
      digest.add(row,messages);
      const bytes=Buffer.byteLength(agentCaseInput(messages));
      if(!largest || bytes>largest.bytes)largest={caseId:row.case_id,bytes};
      for(const check of referenceChecks){
        if(check.matches(row))check.count++;
        else check.missing ??= row.case_id;
      }
      if(checklistHashes){
        const checklist=completenessChecklist({row,pack,approved});
        if(!checklist)throw Error("Case "+row.case_id+": "+checklistHelp);
        checklistHashes[row.case_id]=hash(checklist);
      }
      exactUnavailable ||= row.reference==null || !!row.rubric;
      needsIndependentCriteria ||= !hasEvidence(row.reference) && !row.rubric;
      hasRubric ||= !!row.rubric;
      structured ||= typeof row.reference!=="string";
      bundled ||= isRecord(row.source_locator) && row.source_locator.kind==="bundled-panel-v1";
    }
    offset+=page.length;
    yield;
  }
  for(const check of referenceChecks)coverage.set(check.id,{count:check.count,missing:check.missing});
  const digests=digest.finish();
  if(ids.length!==rows.length || pack.id+"-"+digests.caseSetHash!==rows.id)
    throw Error("The saved cases differ from their imported dataset snapshot. Import a verified copy before evaluating it.");
  return {key,ids,coverage,checklistHashes,exactUnavailable,needsIndependentCriteria,hasRubric,structured,bundled,
    digests,agentInputs:largest?[largest]:[]};
}
