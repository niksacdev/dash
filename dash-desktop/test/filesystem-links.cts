import {realpathSync,symlinkSync} from "node:fs";
import {dirname} from "node:path";

// Developer Mode is optional on Windows. Exercise file symlinks wherever available,
// and still check a genuine NTFS reparse point on an unprivileged installation.
export function linkTestFile(source:string,destination:string):void {
  const target=realpathSync(source);
  try {symlinkSync(target,destination,"file");}
  catch(error){
    if(process.platform!=="win32" || !(error instanceof Error) || !("code" in error) || error.code!=="EPERM")throw error;
    symlinkSync(dirname(target),destination,"junction");
  }
}
