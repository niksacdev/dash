import {createHash} from "node:crypto";

export const hash = (value:unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Encode the same nested JSON arrays as historical manifests, one case at a time. */
export function datasetDigestBuilder(system:string|null|undefined,visuals:readonly unknown[]){
  const withVisual=visuals.length>0;
  const cases=createHash("sha256").update(withVisual?"[[":"[");
  const prompts=createHash("sha256").update(withVisual?"[[":"[").update(JSON.stringify(system ?? null)).update(",[");
  let first=true;
  return {
    add(row:unknown,messages:unknown) {
      if(!first){cases.update(",");prompts.update(",");}
      cases.update(JSON.stringify(row));
      prompts.update(JSON.stringify(messages));
      first=false;
    },
    finish(){
      cases.update("]");
      prompts.update("]]");
      if(withVisual){
        const suffix=","+JSON.stringify(visuals)+"]";
        cases.update(suffix);
        prompts.update(suffix);
      }
      return {caseSetHash:cases.digest("hex"),promptHash:prompts.digest("hex")};
    }
  };
}

export function datasetDigests<T>(rows:Iterable<T>,system:string|null|undefined,messages:(row:T)=>unknown,visuals:readonly unknown[]){
  const digest=datasetDigestBuilder(system,visuals);
  for(const row of rows)digest.add(row,messages(row));
  return digest.finish();
}
