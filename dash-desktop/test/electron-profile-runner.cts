import {spawnSync} from "node:child_process";
import {mkdtempSync,readdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

type Smoke = "startup" | "workflow";
const cleanup={recursive:true,force:true,maxRetries:10,retryDelay:100} as const;

export function freshSmokeProfile(name:Smoke):string {
  const supplied=process.env.DASH_SMOKE_PROFILE;
  if(supplied){
    if(readdirSync(supplied).length)throw Error("The fresh Electron smoke profile must be empty.");
    return supplied;
  }
  // Direct Electron invocation is still available for developers inspecting a window.
  const profile=mkdtempSync(join(tmpdir(),"dash-"+name+"-"));
  process.once("exit",code=>{
    if(code===0){
      try {rmSync(profile,{recursive:true,force:true});return;}
      catch { /* The direct Electron process can still hold its files. */ }
    }
    console.log("Retained standalone Electron test profile:",profile);
  });
  return profile;
}

interface RunOptions {
  supplied?:string;
  profileVariable?:string;
  timeout?:number;
  retainOnFailure?:boolean;
}
export function runElectronProfile(name:Smoke,phases:readonly string[][],options:RunOptions={}):void {
  const executable:unknown=require("electron");
  if(typeof executable!=="string")throw Error("Run the Electron profile harness with Node.");
  const profile=options.supplied ?? mkdtempSync(join(tmpdir(),"dash-"+name+"-"));
  if(options.supplied && readdirSync(profile).length)throw Error("Choose an empty isolated profile for this test.");
  let passed=false;
  try{
    for(const args of phases){
      const run=spawnSync(executable,[join(__dirname,name+"-smoke.cjs"),...args],{
        env:{...process.env,[options.profileVariable ?? "DASH_SMOKE_PROFILE"]:profile},
        stdio:"inherit",timeout:options.timeout,
      });
      if(run.error)throw run.error;
      if(run.status!==0)throw Error([name,...args].join(" ")+" smoke failed ("+(run.signal ?? "exit "+String(run.status))+").");
    }
    passed=true;
  }finally{
    // Windows can lock Chromium and SQLite files until Electron exits.
    if(options.supplied || (!passed && options.retainOnFailure))console.log("Retained synthetic test profile:",profile);
    else rmSync(profile,cleanup);
  }
}

if(require.main===module){
  const [name,...args]=process.argv.slice(2);
  if(name!=="workflow" && name!=="startup")throw Error("Choose the startup or workflow Electron smoke.");
  runElectronProfile(name,[args],{retainOnFailure:name==="workflow"});
}
