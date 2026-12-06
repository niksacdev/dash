import {lstat,realpath} from "node:fs/promises";
import {dirname,join,resolve} from "node:path";
import {gdpvalKnowledgePins} from "../lib/gdpval-knowledge-catalog.cjs";
import {checkedExcerpt,gdpvalExcerptCacheFile} from "../lib/gdpval-knowledge-search.cjs";
import {decodeGdpvalTaskRow,gdpvalTaskPins,gdpvalTaskCacheFile,readGdpvalCache,writeGdpvalCache} from "../lib/gdpval-source.cjs";

async function checkDestination(path:string):Promise<void>{
  const entry=await lstat(path).catch((error:unknown)=>{
    if(error instanceof Error && "code" in error && error.code==="ENOENT")return undefined;
    throw error;
  });
  if(!entry){
    await checkDestination(dirname(path));
    return;
  }
  if(await realpath(path)!==resolve(path) || !(entry.isDirectory() || entry.isFile() && entry.nlink===1))
    throw Error("DASH could not restore GDPval downloads through a linked or non-regular cache path.");
}

/** Upgrade only allowlisted, verified public projections. A partial download remains usable offline. */
export async function restorePrefetchedGdpval(legacy:string,destination:string):Promise<number>{
  let restored=0;
  async function restore(relative:string,verify:(value:unknown)=>unknown):Promise<void>{
    const source=join(legacy,relative),target=join(destination,relative);
    if(await realpath(dirname(source)).catch(()=>undefined)!==resolve(dirname(source)))return;
    const projection=await readGdpvalCache(source,verify).catch(()=>undefined);
    if(projection===undefined)return;
    await checkDestination(target);
    if(await readGdpvalCache(target,verify)!==undefined)return;
    await writeGdpvalCache(dirname(target),target,projection);
    restored++;
  }
  for(const pin of gdpvalTaskPins)await restore(gdpvalTaskCacheFile(pin),value=>decodeGdpvalTaskRow(pin,value).row);
  for(const pin of gdpvalKnowledgePins)await restore(gdpvalExcerptCacheFile(pin),value=>checkedExcerpt(pin,value));
  return restored;
}
