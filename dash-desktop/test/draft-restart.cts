import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

// The local SQLite profile outlives the first Electron main process.
const executable:unknown=require("electron");
if(typeof executable!=="string")throw Error("Run this restart check with Node.");
const profile=mkdtempSync(join(tmpdir(),"dash-draft-restart-"));
try{
  for(const phase of ["write","read"]){
    const result=spawnSync(executable,[join(__dirname,"workflow-smoke.cjs"),"--workbench-restart-"+phase],{
      env:{...process.env,DASH_DRAFT_SMOKE_PROFILE:profile},stdio:"inherit",timeout:90000
    });
    if(result.error)throw result.error;
    if(result.status!==0)throw Error("Workbench draft restart "+phase+" failed.");
  }
}finally{rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
