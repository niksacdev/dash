import {lstatSync,mkdirSync,realpathSync,type Stats} from "node:fs";
import {basename,dirname,join,resolve} from "node:path";

export function allowsOtherWrites(stat:Stats):boolean {
  // Windows applies ACLs. Its synthetic POSIX mode does not describe those grants.
  return process.getuid!==undefined && (stat.mode&0o022)!==0;
}

function trustedAncestors(start:string,uid:number,unsafe:()=>Error,allowAliases:boolean):boolean {
  let privateBoundary=false;
  for(let path=start;;path=dirname(path)){
    const stat=lstatSync(path);
    if(stat.uid!==uid && stat.uid!==0)throw unsafe();
    if(!(allowAliases && stat.isSymbolicLink())){
      // Sticky shared directories protect their already-owned child entries.
      if(!stat.isDirectory() || (allowsOtherWrites(stat) && !(stat.mode&0o1000)))throw unsafe();
      if(stat.uid===uid && !(stat.mode&0o011))privateBoundary=true;
    }
    if(path===dirname(path))return privateBoundary;
  }
}

/** Resolve system aliases once and create each missing component below a checked parent. */
export function ensureOwnedDirectory(requested:string,unsafe:()=>Error,create=true):{directory:string;privateBoundary:boolean} {
  const absolute=resolve(requested);
  if(absolute===dirname(absolute))throw unsafe();
  const components=[basename(absolute)];
  let parent=dirname(absolute);
  while(!lstatSync(parent,{throwIfNoEntry:false})){
    if(!create)throw unsafe();
    components.unshift(basename(parent));
    parent=dirname(parent);
  }
  let directory=realpathSync(parent);
  const uid=process.getuid?.();
  if(uid!==undefined && directory!==parent)trustedAncestors(parent,uid,unsafe,true);
  let privateBoundary=uid!==undefined && trustedAncestors(directory,uid,unsafe,false);
  for(const component of components){
    directory=join(directory,component);
    let stat=lstatSync(directory,{throwIfNoEntry:false});
    if(!stat){
      if(!create)throw unsafe();
      try{mkdirSync(directory,{mode:0o700});}
      catch(error){if(!(error instanceof Error && "code" in error && error.code==="EEXIST"))throw error;}
      stat=lstatSync(directory);
    }
    if(!stat.isDirectory() || (uid!==undefined && stat.uid!==uid) || allowsOtherWrites(stat))throw unsafe();
    if(uid!==undefined && !(stat.mode&0o011))privateBoundary=true;
  }
  return {directory,privateBoundary};
}
