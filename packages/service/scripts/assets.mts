import {createHash} from "node:crypto";
import {copyFileSync,lstatSync,mkdirSync,readFileSync,realpathSync,readdirSync,rmSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";

function publicFile(base:string,relative:string):string {
  const path=join(base,relative);
  const file=lstatSync(path);
  if(!file.isFile() || file.nlink!==1 || realpathSync(path)!==path)throw Error("Expected a regular public build input: "+relative);
  return path;
}

// A tarball may only ship compiled modules that still have a source in this checkout.
function pruneModules(root:string,relative:string):void {
  const directory=join(root,"dist",relative);
  for(const entry of readdirSync(directory,{withFileTypes:true})){
    const name=join(relative,entry.name),file=join(root,"dist",name);
    if(entry.isDirectory()){pruneModules(root,name);continue;}
    const output=/^(.*)\.(d\.[cm]ts|[cm]js)(?:\.map)?$/u.exec(name);
    if(!output)continue;
    const stem=output[1],extension=output[2].replace(/^d\./u,"");
    const source=join(root,stem+"."+extension[0]+"ts");
    // Declaration inputs never emit JavaScript or declarations of their own.
    if(stem.endsWith(".d") || !lstatSync(source,{throwIfNoEntry:false})?.isFile())rmSync(file);
  }
}

const root=realpathSync(fileURLToPath(new URL("../../",import.meta.url))),dist=join(root,"dist");
const files=new Map<string,string>();
function add(relative:string){files.set(relative,publicFile(root,relative));}
const panel="examples/automotive-panel/";
add(panel+"SHA256SUMS");
const manifest=readFileSync(publicFile(root,panel+"SHA256SUMS"),"utf8");
for(const line of manifest.trimEnd().split(/\r?\n/u)){
  const match=/^([a-f0-9]{64})  ((?:[a-z0-9-]+\/)*[a-z0-9-]+\.(?:jsonl|png|webm))$/u.exec(line);
  if(!match)throw Error("Invalid path or digest in the automotive release manifest.");
  const relative=panel+match[2],source=publicFile(root,relative);
  if(files.has(relative) || createHash("sha256").update(readFileSync(source)).digest("hex")!==match[1])
    throw Error("Duplicate or changed automotive release asset: "+match[2]);
  files.set(relative,source);
}

for(const name of ["LICENSE","NOTICE"])files.set(name,publicFile(resolve(root,"../.."),name));
add("lib/opik_judge.py");
for(const dir of ["lib","agents","contracts"])pruneModules(root,dir);
// Only the checksum manifest's public inspection media belong in a packaged service.
rmSync(join(dist,panel),{recursive:true,force:true});
for(const [relative,source] of files){
  const destination=join(dist,relative);
  mkdirSync(dirname(destination),{recursive:true});
  copyFileSync(source,destination);
}
