import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import type {TestContext} from "node:test";

/** A Windows file cannot be unlinked while a test still owns a SQLite handle. */
export function temporaryDatabaseDirectory(t:TestContext,prefix:string) {
  const directory=mkdtempSync(join(tmpdir(),prefix));
  const cleanup:Array<()=>void>=[];
  t.after(()=>{
    const errors:unknown[]=[];
    for(const close of cleanup.reverse()){
      try{close();}catch(error){errors.push(error);}
    }
    try{rmSync(directory,{recursive:true,force:true});}catch(error){errors.push(error);}
    if(errors.length)throw new AggregateError(errors,"Could not clean up the SQLite fixture.");
  });
  return {directory,closeAfterTest:(close:()=>void)=>{cleanup.push(close);}};
}
