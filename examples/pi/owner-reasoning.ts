// Only plaintext explicitly returned in the SDK's typed, nonredacted thinking blocks
// may enter the owner cache. Neither signatures nor text-channel markup are sources.
import type {AssistantMessage} from "@earendil-works/pi-ai";

export type RecordReasoning=(turn:number,parts:readonly string[])=>void;
export interface OwnerReasoning {turn:number;text:string;truncated:boolean}
export const maxReasoningTurns=8;
const maxText=8192;
const invalidUnicode=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
const credential=/\bbearer\s+\S|\bsk-[a-z0-9_-]{10,}|\b(?:gh[pousr]_|github_pat_|xox[baprs]-)[a-z0-9_-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_-]?key|access[_-]?token|password|authorization)\s*(?:["']\s*)?[:=]\s*\S/i;
export function thinkingParts(content:AssistantMessage["content"]):string[]{
  return content.flatMap(b=>b.type==="thinking" && !b.redacted && typeof b.thinking==="string" && b.thinking.trim()?[b.thinking]:[]);
}
export function boundedReasoning(turn:number,parts:readonly string[],ownerKey:string):OwnerReasoning|undefined {
  if(!Number.isSafeInteger(turn) || turn<1 || turn>1024 || !parts.length || !ownerKey)return;
  let text="",truncated=false;
  for(const part of parts){
    // Inspect each full source block before truncation so a partial credential is never saved.
    if(typeof part!=="string" || invalidUnicode.test(part) || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(part) ||
      part.includes(ownerKey) || credential.test(part))return;
    if(!part.trim())continue;
    const separator=text?"\n\n":"";
    const space=maxText-text.length;
    if(separator.length+part.length>space)truncated=true;
    text+=separator.slice(0,space)+part.slice(0,Math.max(0,space-separator.length));
  }
  if(!text)return;
  // A valid astral character may straddle the UTF-16 cut.
  if(/[\uD800-\uDBFF]$/.test(text))text=text.slice(0,-1);
  return {turn,text,truncated};
}
