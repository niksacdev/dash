import {spawnSync} from "node:child_process";
import {copyFileSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {basename,dirname,join,posix,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {z} from "zod";

// Only these renderer images and their redistribution notice belong in a released workbench.
// The HTML and the inspection example's checksum manifest own the other static file lists.
const images=[
  "dash-icon.png","dash-mark.svg","github-mark.svg","industry-automotive.jpg","industry-financial.jpg",
  "industry-manufacturing.jpg","model-hosting.svg","scarlet-circuit.jpg","model-logos/LICENSE.txt",
  "model-logos/gemma-color.svg","model-logos/liquid.svg","model-logos/meta-color.svg","model-logos/qwen-color.svg",
];
function publicFile(base:string,relative:string):string {
  const path=join(base,relative);
  const file=lstatSync(path);
  if(!file.isFile() || file.nlink!==1 || realpathSync(path)!==path)throw Error("Expected a regular public build input: "+relative);
  return path;
}

function compiledSource(root:string,path:string):boolean {
  const output=path.replace(/\.map$/u,"");
  let source:string;
  if(/^ui\/[^/]+\.js$/u.test(output) && !output.endsWith(".d.js"))source=output.slice(0,-3)+".ts";
  else if(/^(?:(?:lib|agents|ipc|scripts)\/(?:[\w.-]+\/)*)?[\w.-]+\.(?:mjs|cjs)$/u.test(output))
    source=output.slice(0,-3)+(output.endsWith(".mjs")?"mts":"cts");
  else return false;
  return lstatSync(join(root,source),{throwIfNoEntry:false})?.isFile()===true;
}

// TypeScript leaves outputs for removed or renamed source files in place on incremental checkout builds.
function pruneOutputs(root:string,dist:string,allowed:ReadonlySet<string>,directory=""):void {
  for(const entry of readdirSync(join(dist,directory),{withFileTypes:true})){
    const path=posix.join(directory,entry.name),absolute=join(dist,path);
    if(!directory && entry.isDirectory() && !["ui","agents","packs","lib","ipc","scripts","examples","test"].includes(entry.name))continue;
    if(directory==="examples" && entry.name!=="automotive-panel")continue;
    if(entry.isSymbolicLink() && [...allowed].some(asset=>asset.startsWith(path+"/"))){
      rmSync(absolute);
      continue;
    }
    if(entry.isDirectory()){
      pruneOutputs(root,dist,allowed,path);
      if(readdirSync(absolute).length===0)rmSync(absolute,{recursive:true});
    }else{
      const managedBranch=/^(ui|agents|packs|examples\/automotive-panel|test)\//u.test(path);
      const generated=/\.(?:cjs|mjs)(?:\.map)?$/u.test(path);
      if(!(managedBranch || generated || path==="lib/opik_judge.py" || allowed.has(path)))continue;
      if(!entry.isFile() || (!allowed.has(path) && !compiledSource(root,path)) ||
          (allowed.has(path) && lstatSync(absolute).nlink>1))rmSync(absolute);
    }
  }
}
export function publishAssets(project:string):void {
  const root=realpathSync(project),dist=join(root,"dist");
  if(realpathSync(dist)!==dist)throw Error("The DASH build output must be a directory within the checkout.");
  const index=readFileSync(publicFile(root,"ui/index.html"),"utf8");
  const files=new Map<string,string>();
  function add(relative:string){files.set(relative,publicFile(root,relative));}
  add("ui/index.html");
  const performanceScript=createRequire(import.meta.url).resolve("@dash/service/performance-script");
  files.set("ui/performance-summary.js",publicFile(dirname(performanceScript),basename(performanceScript)));
  for(const match of index.matchAll(/<link\b[^>]*\bhref=["']([^"']+\.css)["'][^>]*>/giu)){
    if(!/^[\w-]+\.css$/u.test(match[1]))throw Error("Unsupported renderer stylesheet path: "+match[1]);
    add("ui/"+match[1]);
  }
  for(const image of images)add("ui/assets/"+image);
  for(const file of ["LICENSE","NOTICE"])files.set(file,publicFile(dirname(root),file));

  const manifestVersion:unknown=JSON.parse(readFileSync(publicFile(root,"package.json"),"utf8"));
  const {version}=z.object({version:z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/)}).parse(manifestVersion);
  let revision="";
  if(existsSync(join(root,"..",".git"))){
    const git=spawnSync("git",["describe","--always","--exclude=*","--abbrev=8","--dirty=-modified"],{cwd:root,encoding:"utf8",timeout:2000,windowsHide:true});
    const id=git.stdout?.trim()??"";
    if(git.status===0 && /^[a-f0-9]{8,64}(?:-modified)?$/u.test(id))revision=" · build "+id;
  }
  const allowed=new Set(files.keys());
  pruneOutputs(root,dist,allowed);
  for(const [relative,source] of files){
    const destination=join(dist,relative);
    mkdirSync(dirname(destination),{recursive:true});
    if(relative==="ui/index.html")writeFileSync(destination,index.replaceAll("{{DASH_VERSION}}",version).replace("{{DASH_REVISION}}",revision));
    else copyFileSync(source,destination);
  }
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  publishAssets(fileURLToPath(new URL("../../",import.meta.url)));
}
