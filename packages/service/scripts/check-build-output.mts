import {lstatSync,readdirSync} from "node:fs";
import {join} from "node:path";

// Run from source before TypeScript emits anything. Only walk destinations owned by
// the compiler, the asset publisher, and the public bootstrap/prefetch commands.
const target=process.argv[2] ?? "dist";
if(target!=="dist" && target!=="test-dist")throw Error("Unknown build output.");
const dist=join(process.cwd(),target);
const generatedTrees=new Set(["agents","contracts","shared","ipc","lib","scripts","test","ui","packs","examples","bootstrap"]);
function managed(parent:string,name:string):boolean {
  if(target==="test-dist")return true;
  if(!parent)return generatedTrees.has(name) || /\.(?:[cm]?js)(?:\.map)?$/u.test(name) || /\.d\.(?:cts|mts)$/u.test(name) || name==="LICENSE" || name==="NOTICE";
  if(parent==="examples")return name==="automotive-panel";
  if(parent==="bootstrap")return name==="dash-bootstrap.sqlite" || name==="gdpval-source";
  return true;
}
function check(relative:string):void {
  const path=join(dist,relative);
  const entry=lstatSync(path,{throwIfNoEntry:false});
  if(!entry)return;
  if(entry.isDirectory()){
    for(const name of readdirSync(path)){
      if(managed(relative,name))check(relative?relative+"/"+name:name);
    }
    return;
  }
  if(!relative || !entry.isFile() || entry.nlink!==1)
    throw Error("Unsafe DASH build output at "+(relative?target+"/"+relative:target)+
      ". Move the linked or non-regular output aside and rebuild with ordinary files and directories.");
}
check("");
