import {publicHandoff} from "./finance-receipt.ts";
import { hasPrivateChannelMarker, publicAgentMetadata } from "./public-text.ts";

// The owner publishes only observed operations and the commissioning tool's public projection.
type Wire = Record<string, unknown>;
function record(value:unknown): value is Wire {
  return typeof value==="object" && value!==null && !Array.isArray(value);
}
export const identifier=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
function label(value:unknown,ownerKey?:string):value is string {
  return typeof value==="string" && value.length>0 && value.length<=240 && publicAgentMetadata(value) && !(ownerKey && value.includes(ownerKey));
}
function count(value:unknown):value is number {
  return typeof value==="number" && Number.isSafeInteger(value) && value>=0;
}
function runtime(value:unknown,ownerKey?:string) {
  return record(value) && label(value.provider,ownerKey) && label(value.model,ownerKey) ? {provider:value.provider,model:value.model} : undefined;
}
function usage(value:unknown) {
  if(!record(value))return;
  const fields:Record<string,number>={};
  for(const key of ["input_tokens","output_tokens","cache_read_tokens","cache_write_tokens"]){
    const n=value[key];
    if(count(n))fields[key]=n;
  }
  return Object.keys(fields).length?fields:undefined;
}
const revision=(v:unknown):v is string=>typeof v==="string" && /^[A-Z]$/.test(v);
export const commissioningTools = ["lookup_checklist_index", "lookup_signed_inventory"] as const;
export type CommissioningTool = typeof commissioningTools[number];
const publicTools = ["lookup_packet", ...commissioningTools, "delegate_ledger_review", "lookup_invoice"] as const;
export type PublicTool = typeof publicTools[number];
export function isPublicTool(name: unknown): name is PublicTool {
  return publicTools.some(tool => tool === name);
}
export function offeredTools(value: unknown): PublicTool[] | undefined {
  if (!Array.isArray(value) || value.length > publicTools.length || !value.every(isPublicTool) || new Set(value).size !== value.length) return;
  return [...value];
}
export interface ToolRef {tool:PublicTool;callId:string}
export interface ToolResultRef extends ToolRef {error:boolean}
export interface PacketRecordDetails {
  cell:string; document:"commissioning checklist"; inventoryComplete:boolean; inventory:readonly {revision:string;signed:boolean}[];
}
export type PacketEvidence =
  | {kind:"commissioning-packet";status:"not_found"}
  | {kind:"commissioning-packet";status:"found";packetId:string;requiredSignedRevision:string;signedRevisions:readonly string[];record?:PacketRecordDetails};
export type SectionEvidence =
  | {kind:"checklist-index" | "signed-inventory"; status:"not_found"}
  | {kind:"checklist-index"; status:"found"; packetId:string; requiredSignedRevision:string}
  | {kind:"signed-inventory"; status:"found"; packetId:string; signedRevisions:readonly string[]};
export function sectionEvidence(tool: unknown, value: unknown): SectionEvidence | undefined {
  const kind = tool === "lookup_checklist_index" ? "checklist-index" : tool === "lookup_signed_inventory" ? "signed-inventory" : undefined;
  if (!kind || !record(value) || value.kind !== kind) return;
  if (value.status === "not_found") return { kind, status:"not_found" };
  const { packetId, requiredSignedRevision, signedRevisions } = value;
  if (value.status !== "found" || typeof packetId !== "string" || !/^RC-\d{1,6}$/.test(packetId)) return;
  if (kind === "checklist-index" && revision(requiredSignedRevision)) {
    return { kind, status:"found", packetId, requiredSignedRevision };
  }
  if (kind === "signed-inventory" && Array.isArray(signedRevisions) && signedRevisions.length <= 8 && signedRevisions.every(revision)) {
    return { kind, status:"found", packetId, signedRevisions:[...signedRevisions] };
  }
}
export function packetRequest(v:unknown):{packet_id:string}|undefined {
  if(record(v) && Object.keys(v).length===1 && typeof v.packet_id==="string" && /^RC-\d{1,6}$/.test(v.packet_id))return {packet_id:v.packet_id};
}
function recordDetails(v:unknown,signed:string[]):PacketRecordDetails|undefined {
  if(!record(v) || typeof v.cell!=="string" || !/^\d{1,3}$/.test(v.cell) || v.document!=="commissioning checklist" ||
     typeof v.inventoryComplete!=="boolean" || !Array.isArray(v.inventory) || v.inventory.length>8)return;
  const inventory:{revision:string;signed:boolean}[]=[];
  for(const row of v.inventory){
    if(!record(row) || !revision(row.revision) || typeof row.signed!=="boolean")return;
    inventory.push({revision:row.revision,signed:row.signed});
  }
  if(JSON.stringify(inventory.filter(row=>row.signed).map(row=>row.revision))!==JSON.stringify(signed))return;
  return {cell:v.cell,document:v.document,inventoryComplete:v.inventoryComplete,inventory};
}
export function packetEvidence(value:unknown):PacketEvidence|undefined {
  if(!record(value) || value.kind!=="commissioning-packet")return;
  if(value.status==="not_found")return {kind:"commissioning-packet",status:"not_found"};
  const {packetId,requiredSignedRevision,signedRevisions}=value;
  if(value.status!=="found" || typeof packetId!=="string" || !/^RC-\d{1,6}$/.test(packetId) ||
     !revision(requiredSignedRevision) || !Array.isArray(signedRevisions) || signedRevisions.length>8 || !signedRevisions.every(revision))return;
  const details=recordDetails(value.record,signedRevisions);
  if(value.record!==undefined && !details)return;
  return {kind:"commissioning-packet",status:"found",packetId,requiredSignedRevision,signedRevisions:[...signedRevisions],...(details && {record:details})};
}
function turnRefs(v:unknown,returned:boolean,ownerKey?:string):ToolRef[]|undefined {
  if(!Array.isArray(v) || v.length>8)return;
  const refs:ToolRef[]=[], seen=new Set<string>();
  for(const row of v){
    if(!record(row) || !isPublicTool(row.tool) || typeof row.callId!=="string" || !identifier.test(row.callId) ||
       !label(row.callId,ownerKey) || seen.has(row.callId) || (returned && typeof row.error!=="boolean"))return;
    seen.add(row.callId);
    refs.push({tool:row.tool,callId:row.callId,...(returned && {error:row.error})});
  }
  return refs;
}
export interface Projection {event:Wire & {event:string};evidence?:Wire}
export function publicEvent(raw:unknown,ownerKey?:string):Projection | undefined {
  if(!record(raw) || typeof raw.event!=="string")return;
  const event:Projection["event"]={event:raw.event};
  if(typeof raw.timestamp==="number" && raw.timestamp>=0 && raw.timestamp<=253402300799)event.timestamp=raw.timestamp;
  if(count(raw.turn) && raw.turn>0)event.turn=raw.turn;
  if(typeof raw.duration==="number" && raw.duration>=0 && raw.duration<86400)event.duration=raw.duration;
  if(raw.event==="agent.handoff"){
    if(raw.tool!=="delegate_ledger_review" || !event.turn || typeof raw.tool_call_id!=="string" ||
       !identifier.test(raw.tool_call_id) || !label(raw.tool_call_id,ownerKey))return;
    const handoff=publicHandoff(raw.handoff);
    if(!handoff || (ownerKey && JSON.stringify(handoff).includes(ownerKey)))return;
    return {event:{...event,tool:raw.tool,tool_call_id:raw.tool_call_id,handoff}};
  }
  if(["tool.started","tool.completed","tool.failed"].includes(raw.event)){
    if(!isPublicTool(raw.tool) || typeof raw.tool_call_id!=="string" || !identifier.test(raw.tool_call_id) || !label(raw.tool_call_id,ownerKey))return;
    event.tool=raw.tool;event.tool_call_id=raw.tool_call_id;
    const request=raw.event==="tool.started" && (raw.tool==="lookup_packet" || commissioningTools.some(name=>name===raw.tool))?packetRequest(raw.request):undefined;
    if(request && !(ownerKey && request.packet_id.includes(ownerKey)))event.request=request;
    if(raw.event==="tool.completed" || raw.event==="tool.failed"){
      if(typeof raw.error!=="boolean")return;
      event.error=raw.error;
    }
    const section = raw.event==="tool.completed" && event.error===false ? sectionEvidence(raw.tool,raw.section) : undefined;
    if (section && !(ownerKey && JSON.stringify(section).includes(ownerKey))) event.section=section;
    return {event,evidence:raw.event==="tool.completed" && raw.tool==="lookup_packet" && event.error===false?packetEvidence(raw.evidence):undefined};
  }
  if(raw.event==="model.started" || raw.event==="model.completed"){
    if(!event.turn)return;
    const served=runtime(raw.runtime,ownerKey),tokens=usage(raw.usage);
    if(served)event.runtime=served;
    if(tokens)event.usage=tokens;
    if(raw.event==="model.completed"){
      if(typeof raw.stop_reason==="string" && ["stop","length","toolUse","error","aborted"].includes(raw.stop_reason)){
        event.stop_reason=raw.stop_reason;
      }
      if(record(raw.thinking)){
        const observed=raw.thinking.observed===true;
        const measured=raw.thinking.tokens;
        if(observed || count(measured)){
          event.thinking={...(observed && {observed:true}),...(count(measured) && {tokens:measured})};
        }
      }
      const offered=offeredTools(raw.offered_tools);
      if(offered)event.offered_tools=offered;
      const received=turnRefs(raw.received_tool_results,true,ownerKey),requested=turnRefs(raw.requested_tools,false,ownerKey);
      if(received)event.received_tool_results=received;
      if(requested)event.requested_tools=requested;
      const note=raw.public_note;
      if(record(note) && note.source==="assistant-commentary" && typeof note.text==="string" && note.text.trim() &&
         note.text.length<=320 && publicAgentMetadata(note.text) &&
         !(ownerKey && note.text.includes(ownerKey))){
        event.public_note={source:"assistant-commentary",text:note.text.trim()};
      }
    }
    return {event};
  }
  if(raw.event==="retry.started" || raw.event==="retry.completed"){
    if(!count(raw.attempt) || raw.attempt<1)return;
    event.attempt=raw.attempt;
    if(typeof raw.success==="boolean")event.success=raw.success;
    return {event};
  }
  return undefined;
}
export function publicAnswer(raw:unknown,ownerKey?:string):Wire {
  if(!record(raw) || typeof raw.output!=="string" || !raw.output.trim() || Buffer.byteLength(raw.output)>256*1024)
    throw Error("Pi did not return a complete public answer within the response limit.");
  if(hasPrivateChannelMarker(raw.output))throw Error("Pi returned an answer containing a private channel marker.");
  const answer:Wire={output:raw.output},served=runtime(raw.runtime,ownerKey),tokens=usage(raw.usage);
  if(served)answer.runtime=served;
  if(tokens)answer.usage=tokens;
  if(record(raw.public_rationale) && raw.public_rationale.source==="final-answer" && (raw.public_rationale.field==="rationale" || raw.public_rationale.field==="handoff")){
    try{
      const parsed:unknown=JSON.parse(raw.output);
      const field=raw.public_rationale.field;
      const value=record(parsed)?parsed[field]:undefined;
      if(typeof value==="string" && value.trim())answer.public_rationale={source:"final-answer",field};
    }catch{/* Plain-text answers have no public JSON rationale pointer. */}
  }
  return answer;
}
