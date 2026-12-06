import {lstatSync,realpathSync} from "node:fs";
import {join} from "node:path";

export function publicFile(base:string,relative:string):string {
  const path=join(base,relative);
  const file=lstatSync(path);
  if(!file.isFile() || file.nlink!==1 || realpathSync(path)!==path)throw Error("Expected a regular public build input: "+relative);
  return path;
}
