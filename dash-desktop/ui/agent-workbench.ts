"use strict";

const activeScopes:Record<UiMode,UiCandidateScope>={quick:"models",dataset:"models"};
function inferredScope(ids:readonly (string|null)[],explicit?:UiCandidateScope):UiCandidateScope {
  if(explicit)return explicit;
  const chosen=ids.filter((id):id is string=>!!id);
  const agents=chosen.filter(id=>id.startsWith("hermes/")).length;
  return !agents?"models":agents===chosen.length?"agents":"legacy-mixed";
}
function manifestScope(m:UiManifest) {return inferredScope(m.candidates.map(c=>c.id),m.candidateScope);}
function evalEntry(mode:UiMode,scope:UiCandidateScope) {
  if(scope==="models")return mode==="quick"?"compare":"new";
  return "eval-agent/"+(scope==="legacy-mixed"?"legacy-":"")+(mode==="quick"?"single":"dataset");
}
function entryName(mode:UiMode,scope:UiCandidateScope) {
  return scope==="models"?(mode==="quick"?"Quick compare":"Dataset run"):
    "Agent EvalBench · "+(mode==="quick"?"Single case":"Dataset")+(scope==="legacy-mixed"?" · Legacy mixed comparison":"");
}
function entrySegment(mode:UiMode) {
  const scope=activeScopes[mode];return (scope==="agents"?"agent-":scope==="legacy-mixed"?"mixed-":"")+mode;
}
function entryFromHash(hash:string):{mode:UiMode;scope:UiCandidateScope}|null {
  const [page,part="",subject]=hash.replace(/^#/,"").split("?")[0].split("/");
  if(page==="compare" || page==="new")return {mode:page==="compare"?"quick":"dataset",scope:"models"};
  if(page==="eval-agent"){
    const mode=part.endsWith("single")?"quick":part.endsWith("dataset")?"dataset":null;
    if(mode && [evalEntry(mode,"agents"),evalEntry(mode,"legacy-mixed")].includes(page+"/"+part))
      return {mode,scope:part.startsWith("legacy-")?"legacy-mixed":"agents"};
  }
  if((page==="agents" || page==="graders") && subject){
    const parsed=/^(agent-|mixed-)?(quick|dataset)$/.exec(part);
    if(parsed && isRunMode(parsed[2]))return {mode:parsed[2],scope:parsed[1]==="agent-"?"agents":parsed[1]==="mixed-"?"legacy-mixed":"models"};
  }
  return null;
}
function agentEvalWorkbench() {
  return agentCatalogPage(true);
}
function scopedStorage(key:string,mode:UiMode) {return key+(activeScopes[mode]==="models"?"":"."+activeScopes[mode]);}
interface StoredWorkbenchView {
  workflow:UiWorkflow;
  selection:UiModelSelection;
  draft?:MountedDraft;
  recovered:boolean;
  pack?:string;
  dataset?:string;
  scorecard?:typeof activeScorecards[UiMode];
  quickGrades?:typeof quickGradingPlans;
  datasetGrades?:typeof datasetGradeSelections;
  scorers?:typeof datasetScorerChoices;
}
const workbenchViews=new Map<string,StoredWorkbenchView>();
function activateScope(mode:UiMode,scope:UiCandidateScope) {
  const prior=activeScopes[mode];if(prior===scope)return;
  const priorKey=mode+"/"+prior, nextKey=mode+"/"+scope;
  workbenchViews.set(priorKey,{workflow:workflows[mode],selection:modelSelections[mode],draft:mountedDrafts.get(mode),
    recovered:recoveredDraftModes.has(mode),scorecard:activeScorecards[mode],...(mode==="quick"?{quickGrades:quickGradingPlans}:{pack:packId,dataset:datasetId,datasetGrades:datasetGradeSelections,scorers:datasetScorerChoices})});
  const next=workbenchViews.get(nextKey);
  activeScopes[mode]=scope;
  activeScorecards[mode]=next?.scorecard;
  workflows[mode]=next?.workflow ?? plannerState(mode);
  modelSelections[mode]=next?.selection ?? emptySelection();
  if(next?.draft)mountedDrafts.set(mode,next.draft);else mountedDrafts.delete(mode);
  if(next?.recovered)recoveredDraftModes.add(mode);else recoveredDraftModes.delete(mode);
  if(mode==="quick"){
    quickGradingPlans=next?.quickGrades ?? new Map();
    pendingQuickLineup=null;resumedQuickId=null;quickSessionLoaded=false;
    quickSession.active=null;quickSession.lineups=[];clearBudgetPreviews();readQuickSession();
  }else{
    datasetGradeSelections=next?.datasetGrades ?? new Map();datasetScorerChoices=next?.scorers ?? new Map();
    readDatasetSetup=false;missingDatasetSetup=false;currentDatasetScope=null;
    packId=next?.pack ?? "earnings";datasetId=next?.dataset ?? "";
  }
}

// A pre-EvalBench desktop stored model and agent setup receipts under one browser key.
// Move the receipts before either workspace writes its own selection.
let checkedLegacyLineups=false;
type LegacyLineup={promptId:string;lanes:(string|null)[]};
function isLegacyLineup(row:unknown):row is LegacyLineup {
  return isRecord(row) && typeof row.promptId==="string" && Array.isArray(row.lanes) && row.lanes.length===2 &&
    row.lanes.every((id:unknown)=>id===null || typeof id==="string");
}
function migrateLegacyGrading(owners:Map<string,Set<UiCandidateScope>>){
  for(const [subject,scopes] of owners){
    for(const prefix of ["dash.attachedGraders.v1.","dash.weights.1."]){
      const oldKey=prefix+subject,previous=localStorage.getItem(oldKey);
      if(previous===null)continue;
      for(const scope of scopes){
        if(scope==="models")continue;
        const destination=oldKey+"."+scope;
        if(localStorage.getItem(destination)===null)localStorage.setItem(destination,previous);
      }
      if(!scopes.has("models"))localStorage.removeItem(oldKey);
    }
  }
}
function migrateLegacyLineups(){
  if(checkedLegacyLineups)return;
  checkedLegacyLineups=true;
  try{
    const source:unknown=JSON.parse(localStorage.getItem(quickSessionKey) ?? "null");
    const old:LegacyLineup[]=isRecord(source) && Array.isArray(source.lineups)?source.lineups.filter(isLegacyLineup):[];
    const raw=localStorage.getItem(datasetSetupKey),saved:unknown=raw?JSON.parse(raw):null;
    const snapshot=isRecord(saved) && Array.isArray(saved.lanes) && saved.lanes.length===2 &&
      saved.lanes.every((id:unknown)=>id===null || typeof id==="string")?saved:null;
    const owners=new Map<string,Set<UiCandidateScope>>();
    function remember(subject:string,scope:UiCandidateScope){
      const scopes=owners.get(subject) ?? new Set<UiCandidateScope>();
      scopes.add(scope);owners.set(subject,scopes);
    }
    for(const row of old)remember("prompt:"+row.promptId,inferredScope(row.lanes));
    if(snapshot && Array.isArray(snapshot.lanes)){
      const scope=inferredScope(snapshot.lanes);
      if(typeof snapshot.snapshot==="string" && snapshot.snapshot)remember("dataset:"+snapshot.snapshot,scope);
      if(typeof snapshot.variant==="string" && snapshot.variant)remember("prompt:"+snapshot.variant,scope);
    }
    migrateLegacyGrading(owners);
    if(isRecord(source) && old.length){
      const models=old.filter(row=>inferredScope(row.lanes)==="models");
      if(models.length!==old.length){
        for(const scope of ["agents","legacy-mixed"] as const){
          const matching=old.filter(row=>inferredScope(row.lanes)===scope);if(!matching.length)continue;
          const key=quickSessionKey+"."+scope;
          const existing:unknown=JSON.parse(localStorage.getItem(key) ?? "null");
          const rows=isRecord(existing) && Array.isArray(existing.lineups)?existing.lineups:[];
          const ids=new Set(rows.map((row:unknown)=>isRecord(row)?row.promptId:undefined));
          const active=isRecord(existing) && typeof existing.active==="string"?existing.active:
            matching.some(row=>row.promptId===source.active)?source.active:null;
          localStorage.setItem(key,JSON.stringify({active,lineups:[...matching.filter(row=>!ids.has(row.promptId)),...rows].slice(-12)}));
        }
        localStorage.setItem(quickSessionKey,JSON.stringify({active:models.some(row=>row.promptId===source.active)?source.active:null,lineups:models}));
      }
    }
    if(raw && snapshot && Array.isArray(snapshot.lanes)){
      const scope=inferredScope(snapshot.lanes);
      if(scope!=="models"){
        const next=datasetSetupKey+"."+scope;
        if(localStorage.getItem(next)===null)localStorage.setItem(next,raw);
        localStorage.removeItem(datasetSetupKey);
      }
    }
  }catch{/* Keep the original receipt when storage is malformed or unavailable. */}
}
function graderScopeMode(scope:string):UiMode {
  const record=gradeScopeRecord(scope);
  return scope.startsWith("dataset:") || (record && "mode" in record && record.mode==="dataset") ||
    (workflows.dataset.approved && scope==="prompt:"+workflows.dataset.approved.id) ? "dataset":"quick";
}
function graderRunKey(scope:string,mode=graderScopeMode(scope),candidateScope=activeScopes[mode]) {
  return "run/"+mode+"/"+candidateScope+"/"+scope;
}
function graderDesignKey(scope:string,workspace:boolean) {return workspace?"workspace/"+scope:graderRunKey(scope);}
function graderSettingsKey(prefix:string,scope:string) {return scopedStorage(prefix+scope,graderScopeMode(scope));}
