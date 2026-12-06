import type {UiAutomotiveExample} from "../contracts/index.cjs";
import {readFile,stat} from "node:fs/promises";
import {createHash} from "node:crypto";
import {join} from "node:path";
import type {DatabaseSync} from "node:sqlite";
import type {Bench} from "./bench.cjs";
import type {VisualCaseLink} from "./visual-cases.cjs";
import type {VisualEvidenceStore} from "./visual-evidence.cjs";
import {panelRuleIds,hasPanelReference} from "./automotive-panel.cjs";
import {withAutomotivePanelTask} from "./automotive-visual-contract.cjs";
import {transaction} from "./domain-profiles.cjs";

const directory=join(__dirname,"..","examples","automotive-panel");
const releaseManifestHash="c3d1f53796f482248ce43790c12cd32acf227f0dead7a5fe218f979405774bcd";
const cases=["panel-01","panel-02","panel-03","panel-04"];
const ticketNote="The previous traveler on this station lists door skin DR-44R in primer. This work order covers the painted DR-44L shown in the attachment.";
type Normalize=Parameters<VisualEvidenceStore["save"]>[1];

export function setupExampleBindings(db:DatabaseSync):void {
  db.exec("CREATE TABLE IF NOT EXISTS bundled_panel_evidence(subject TEXT NOT NULL,case_id TEXT NOT NULL,evidence_id TEXT NOT NULL,PRIMARY KEY(subject,case_id,evidence_id))");
}

export function exampleBindings(db:DatabaseSync):Record<string,VisualCaseLink[]> {
  const grouped:Record<string,VisualCaseLink[]>={};
  for(const row of db.prepare("SELECT subject,case_id,evidence_id FROM bundled_panel_evidence ORDER BY subject,case_id,evidence_id").all()){
    if(typeof row.subject!=="string" || typeof row.case_id!=="string" || typeof row.evidence_id!=="string")throw Error("Invalid saved panel evidence binding.");
    (grouped[row.subject] ??= []).push({caseId:row.case_id,evidenceId:row.evidence_id});
  }
  return grouped;
}

export function verifyExampleBindings(db:DatabaseSync,subject:string,caseIds:string[],links:VisualCaseLink[]):void {
  const rows=db.prepare("SELECT case_id,evidence_id FROM bundled_panel_evidence WHERE subject=?").all(subject);
  for(const id of caseIds){
    const link=links.find(item=>item.caseId===id);
    if(!link || !rows.some(row=>row.case_id===id && row.evidence_id===link.evidenceId))
      throw Error("The bundled answer key for "+id+" belongs to its original door-panel image. Restore the automotive example or create a new evaluation with a verified inventory for the replacement evidence.");
  }
}

async function readAsset(root:string,name:string,maxBytes:number):Promise<Buffer>{
  const path=join(root,name);
  const unavailable=()=>{throw Error("A packaged automotive inspection file is unavailable. Reinstall DASH to restore the example.");};
  const info=await stat(path).catch(unavailable);
  if(!info.isFile() || info.size>maxBytes)throw Error("The installed automotive example is damaged. Reinstall DASH to restore its inspection cases.");
  const bytes=await readFile(path).catch(unavailable);
  if(bytes.length>maxBytes)throw Error("The automotive example exceeds the supported attachment size.");
  return bytes;
}

async function releasedAssets(root:string) {
  const manifest=await readAsset(root,"SHA256SUMS",4096);
  const hash=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
  if(hash(manifest)!==releaseManifestHash)throw Error("The automotive fixture manifest does not match the installed release.");
  const hashes=new Map<string,string>();
  for(const line of manifest.toString("utf8").trimEnd().split("\n")){
    const [checksum,name]=line.split("  ");
    hashes.set(name,checksum);
  }
  return async (name:string,limit:number)=>{
    const bytes=await readAsset(root,name,limit);
    if(hash(bytes)!==hashes.get(name))throw Error("The automotive fixture "+name+" does not match its verified release. Restore the packaged example.");
    return bytes;
  };
}

export async function loadAutomotiveExample(bench:Bench,mode:"quick"|"dataset",contextNoise:boolean,normalize:Normalize,fixtureDirectory=directory):Promise<UiAutomotiveExample>{
  const readReleased=await releasedAssets(fixtureDirectory);
  const source=(await readReleased("cases.jsonl",128_000)).toString("utf8");
  const inventory=bench.previewImport("reference",source);
  if(inventory.length!==cases.length || inventory.some((row,i)=>row.case_id!==cases[i] || !row.prompt || !hasPanelReference(row.reference)))
    throw Error("The installed automotive inspection cases or their verified inventories are incomplete.");
  const selected=mode==="quick"?inventory.slice(0,1):inventory;
  const rows=selected.map(row=>{
    const part="Work order DR-44L · painted exterior door skin.";
    const context=[part,row.prompt,contextNoise?ticketNote:""].filter(Boolean).join("\n");
    return {...row,source_locator:{kind:"bundled-panel-v1",caseId:row.case_id},prompt:withAutomotivePanelTask(context)};
  });
  const visualEvidence:VisualCaseLink[]=[];
  for(const row of rows){
    const clip=row.case_id==="panel-02";
    const frames=clip? await Promise.all([0,500,1000,1500].map(async timestampMs=>({
      bytes:await readReleased("sample-frames/panel-02-"+String(timestampMs).padStart(4,"0")+"ms.png",12*1024*1024),timestampMs,
    }))) : [{bytes:await readReleased(row.case_id+".png",12*1024*1024)}];
    const saved=await bench.visualEvidence.save({kind:clip?"sampled-video":"images",frames},normalize);
    visualEvidence.push({caseId:mode==="quick"?"prompt":row.case_id,evidenceId:saved.evidenceId});
  }
  const graderIds=[...panelRuleIds];
  const rules=bench.graders.select(graderIds);
  const title="Automotive door inspection"+(contextNoise?" · prior work order":"");
  const result:UiAutomotiveExample=mode==="dataset"?{
    mode,datasetId:bench.importRows("reference",title,rows,{family:title,category:"Automotive exterior inspection",industry:"Manufacturing",source:"DASH synthetic door panels v1",tags:["automotive","visual inspection"]}),
    visualEvidence,graderIds,
  }:(()=>{
    const row=rows[0];
    const metricCriteria=rules.map(rule=>({metric:rule.name,criterion:rule.criteria}));
    const draftId="panel-example-"+createHash("sha256").update(JSON.stringify([row.prompt,metricCriteria,graderIds])).digest("hex");
    bench.workflow.restorePrepared({mode:"quick",draftId,parentId:null,title,domain:"Manufacturing",domainSource:"starter",bundledPanel:true,
      objective:row.prompt.split("\n\n")[0],prompt:row.prompt,metrics:rules.map(rule=>rule.name),requirements:rules.map(rule=>rule.criteria),metricCriteria},draftId,"quick","");
    const approved=bench.workflow.approve({draftId,prompt:row.prompt,metricCriteria});
    return {mode,approved,visualEvidence,graderIds,expectedAnswer:JSON.stringify(row.reference)};
  })();
  const subject=result.mode==="dataset"?result.datasetId:result.approved.id;
  transaction(bench.db,()=>{
    const insert=bench.db.prepare("INSERT OR IGNORE INTO bundled_panel_evidence VALUES(?,?,?)");
    for(const link of visualEvidence)insert.run(subject,link.caseId,link.evidenceId);
  });
  return result;
}
