import {readBootstrapData} from "./bootstrap-catalog.cjs";
import {starterCatalogSchema,type StarterDefinition} from "./bootstrap-seeds.cjs";

const catalog=starterCatalogSchema.parse(readBootstrapData("domain-starters"));
export const starterInspectionV1=catalog.inspectionRecordV1;
type QuickStarter=Pick<StarterDefinition,"packId"|"domain"|"title"|"simulationSubject"|"simulationIntent"|"simulationChecks"> & {quickObjective:string};
export interface Starter extends QuickStarter {task:string}

const priorObjectives=new Map<string,string>();
const bundled=catalog.starters.map(starter=>{
  const {id,packId,title,domain,task,simulationSubject,simulationIntent,simulationChecks}=starter;
  const evidence=starter.evidence.join("\n\n");
  const quickObjective=starter.instruction+"\n\n"+evidence;
  const handoff=starter.handoffInstructionV1 && starter.handoffInstructionV1+"\n\n"+evidence;
  for(const objective of [...starter.previousObjectives,...(handoff?[handoff]:[])])priorObjectives.set(objective,id);
  return {id,task,handoff,quick:{packId,domain,title,quickObjective,simulationSubject,simulationIntent,simulationChecks}};
});
const inspection=bundled.find(starter=>starter.id==="manufacturing");
if(!inspection?.handoff)throw Error("The historical inspection handoff is missing from the bundled catalogue.");
export const inspectionHandoffObjectiveV1=inspection.handoff;
export const inspectionDecisionObjective=inspection.quick.quickObjective;

export const domainStarters:readonly Starter[]=bundled.flatMap(({task,quick})=>task?[{...quick,task}]:[]);
export const quickStarters:readonly (QuickStarter & {id:string})[]=bundled.map(({id,task,quick})=>({...quick,...(task && {task}),id}));

export function packStarterCatalog(packId:string) {
  return {
    starter:domainStarters.find(starter=>starter.packId===packId),
    quickExamples:quickStarters.filter(starter=>starter.packId===packId).map(({id,title,quickObjective})=>({id,title,objective:quickObjective})),
  };
}

export function starterMeasure(domain:string,metric:string,criterion:string|undefined){
  for(const starter of quickStarters){
    if(starter.domain!==domain)continue;
    const measure=starter.simulationChecks.find(check=>check.metric===metric && check.criterion===criterion);
    if(measure)return measure;
  }
  return undefined;
}

export function quickStarterFor(objective:string):QuickStarter|undefined {
  const previous=priorObjectives.get(objective);
  return quickStarters.find(starter=>starter.quickObjective===objective || starter.id===previous);
}
