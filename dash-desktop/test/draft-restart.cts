import {spawnSync} from "node:child_process";
import {mkdtempSync,readdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

// The local SQLite profile outlives the first Electron main process.
const executable:unknown=require("electron");
if(typeof executable!=="string")throw Error("Run this restart check with Node.");
const agents=process.argv.includes("--agent-journeys");
const supplied=agents?process.env.DASH_AGENT_JOURNEY_PROFILE:undefined;
const profile=supplied ?? mkdtempSync(join(tmpdir(),agents?"dash-agent-journeys-":"dash-draft-restart-"));
if(supplied && readdirSync(supplied).length)throw Error("Choose an empty isolated profile for this test.");
const name=agents?"Agent EvalBench":"Workbench drafts";
let verified=false;
try{
  for(const phase of ["write","read"]){
    const flag=agents?"--agent-journeys-":"--workbench-restart-";
    const profileVariable=agents?"DASH_AGENT_JOURNEY_PROFILE":"DASH_DRAFT_SMOKE_PROFILE";
    const result=spawnSync(executable,[join(__dirname,"workflow-smoke.cjs"),flag+phase],{
      env:{...process.env,[profileVariable]:profile},stdio:"inherit",timeout:agents?150000:90000
    });
    if(result.error)throw result.error;
    if(result.status!==0)throw Error(name+" restart "+phase+" failed.");
  }
  verified=true;
}finally{
  if(!supplied && (verified || !agents))rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  else console.log("Retained synthetic test profile:",profile);
}
