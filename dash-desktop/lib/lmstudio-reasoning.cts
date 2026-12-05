import {unsafeReasoningText} from "./reasoning-privacy.cjs";
import type {InvokeOptions} from "./runtime-types.cjs";

const maxText=8192;

/** Keep only the separately identified provider reasoning for one direct candidate request in memory.
 * Stream deltas concatenate verbatim. Distinct native response items retain a paragraph break.
 */
export function lmStudioReasoning(consume:InvokeOptions["onProviderReasoning"]) {
  if(!consume)return;
  let text="",truncated=false,withheld=false,tail="";
  return {
    append(value:unknown,separateBlock=false){
      if(typeof value!=="string" || !value || withheld)return;
      const boundary=tail+value;
      if(unsafeReasoningText(boundary)){
        withheld=true;
        text="";
        tail="";
        return;
      }
      // Recognize a split credential even when the display limit falls inside it.
      tail=boundary.slice(-256);
      if(truncated)return;
      const prefix=separateBlock && text?"\n\n":"";
      const room=maxText-text.length;
      truncated=prefix.length+value.length>room;
      text+=prefix.slice(0,room)+value.slice(0,Math.max(0,room-prefix.length));
    },
    publish(){
      if(truncated && /[\uD800-\uDBFF]$/.test(text))text=text.slice(0,-1);
      if(withheld || !text.trim() || unsafeReasoningText(text))return;
      try{Promise.resolve(consume(1,text,truncated)).catch(()=>{});}
      catch{/* A trace attachment cannot change the recorded answer or trigger inference again. */}
    },
  };
}
