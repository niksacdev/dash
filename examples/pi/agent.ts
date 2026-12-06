import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { hasPrivateChannelMarker, publicAgentMetadata, publicSuffix } from "./public-text.ts";
import {thinkingParts,type RecordReasoning} from "./owner-reasoning.ts";
import {identifier, packetEvidence, packetRequest, type PacketEvidence, type ToolRef, type ToolResultRef} from "./owner-projection.ts";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import type { Model } from "@earendil-works/pi-ai";
import { streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { obj, str } from "@earendil-works/pi-schema";

export interface PiRelease {
  label: "v1" | "v2";
  model: string;
  digest: string;
  description: string;
}
export interface PiUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
}
interface Runtime { provider: string; model: string }
export type PiObservation =
  | { event: "model.started"; timestamp: number; turn: number }
  | { event: "model.completed"; timestamp: number; turn: number; duration: number; stop_reason?:"stop"|"length"|"toolUse"|"error"|"aborted"; runtime?: Runtime; usage?: PiUsage; thinking?: { observed:true; tokens?:number } | { observed?:true; tokens:number }; received_tool_results?:ToolResultRef[]; requested_tools?:ToolRef[]; public_note?: { source: "assistant-commentary"; text: string } }
  | { event: "tool.started"; timestamp: number; turn: number; tool: string; tool_call_id: string; request?:{packet_id:string} }
  | { event: "tool.completed"; timestamp: number; turn: number; tool: string; tool_call_id: string; error: boolean; evidence?: PacketEvidence }
  | { event: "retry.started" | "retry.completed"; timestamp: number; attempt: number; success?: boolean };
export interface PiAnswer {
  output: string;
  runtime?: Runtime;
  usage?: PiUsage;
  public_rationale?: { source: "final-answer"; field: "handoff" | "rationale" };
}

const ownerFile = (name: string) => readFile(new URL(name, import.meta.url), "utf8");
const releaseNotes = {
  v1: "Brief paperwork disposition and next action.",
  v2: "Cites the required checklist revision and the signed inventory before recommending closure.",
};
const packetKey = /^RC-\d{1,6}$/;
const validModel = /^[a-zA-Z0-9][a-zA-Z0-9./_:+-]{0,191}$/;
const validRevision = (x: unknown): x is string => typeof x === "string" && /^[A-Z]$/.test(x);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const schema = obj({ packet_id: str({ minLength: 1, maxLength: 64 }) });
const maxTurns = 5;
const maxToolCalls = 8;

type ThinkingSetting="provider-default"|"off"|"low"|"medium"|"high";
function thinkingSetting():ThinkingSetting {
  const level=process.env.DASH_PI_THINKING_LEVEL ?? "provider-default";
  if (level==="provider-default" || level==="off" || level==="low" || level==="medium" || level==="high") return level;
  throw new Error("Choose provider-default, off, low, medium or high for DASH_PI_THINKING_LEVEL.");
}

function modelConfig(): Model<"openai-completions"> {
  const maxTokens=Number(process.env.DASH_PI_MAX_OUTPUT_TOKENS ?? 3072);
  if (!Number.isInteger(maxTokens) || maxTokens<128 || maxTokens>4096) throw new Error("DASH_PI_MAX_OUTPUT_TOKENS must be an integer from 128 to 4096.");
  const id = process.env.DASH_PI_MODEL ?? "google/gemma-4-26b-a4b-qat";
  const url = new URL(process.env.DASH_PI_MODEL_URL ?? "http://host.docker.internal:1234/v1");
  if (!validModel.test(id) || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error("Set a valid owner model name and a model API base URL without credentials or query parameters.");
  const provider = url.hostname === "model-runner.docker.internal" ? "docker-model-runner" :
    url.hostname === "host.docker.internal" && url.port === "1234" ? "lmstudio" : "openai-compatible";
  return { id, name: id, api: "openai-completions", provider, baseUrl: url.href.replace(/\/$/, ""),
    input: ["text"], reasoning: thinkingSetting() !== "provider-default", thinkingLevelMap:{off:"none"}, contextWindow: 8192, maxTokens,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: { supportsDeveloperRole: false, supportsStore: false, supportsReasoningEffort: thinkingSetting() !== "provider-default",
      supportsUsageInStreaming: true, maxTokensField: "max_tokens" } };
}

export const releaseFiles = ["agent.ts", "public-text.ts", "owner.ts", "owner-store.ts", "owner-projection.ts", "owner-reasoning.ts", "Dockerfile", "package-lock.json", "register.json"];
export async function piReleases(): Promise<readonly PiRelease[]> {
  const files = await Promise.all(releaseFiles.map(ownerFile));
  const model = modelConfig();
  return Promise.all((["v2", "v1"] as const).map(async label => {
    const prompt = await ownerFile("packet-review-" + label + ".md");
    const digest = createHash("sha256").update(JSON.stringify({version:1,label,model,thinking:thinkingSetting(),files,prompt})).digest("hex");
    return { label, digest, model: "packet-review-" + label, description: releaseNotes[label] };
  }));
}

interface InventoryItem { revision:string; signed:boolean }
interface PacketRecord {
  packet_id:string; cell:string; index:{document:"commissioning checklist";required_signed_revision:string};
  packet_inventory:InventoryItem[]; inventory_complete:true;
}
function readInventory(raw: string): Map<string, PacketRecord> {
  const value:unknown = JSON.parse(raw);
  if (!isObject(value) || Object.keys(value).length > 100) throw new Error("Invalid bundled register.");
  const records = new Map<string,PacketRecord>();
  for (const [id,row] of Object.entries(value)) {
    if (!packetKey.test(id) || !isObject(row) || row.packet_id !== id || row.cell !== "4" ||
        !isObject(row.index) || row.index.document !== "commissioning checklist" || !validRevision(row.index.required_signed_revision) ||
        row.inventory_complete !== true || !Array.isArray(row.packet_inventory) || row.packet_inventory.length > 8)
      throw new Error("Invalid register entry.");
    const items = row.packet_inventory.map((item: unknown) => {
      if (!isObject(item) || item.document !== "commissioning checklist" || !validRevision(item.revision) || typeof item.signed !== "boolean")
        throw new Error("Invalid signed inventory entry.");
      return { document:"commissioning checklist", revision:item.revision, signed:item.signed };
    });
    records.set(id, {packet_id:id,cell:"4",index:{document:"commissioning checklist",required_signed_revision:row.index.required_signed_revision},
      packet_inventory:items,inventory_complete:true});
  }
  return records;
}

function packetTool(records:Map<string,PacketRecord>): AgentTool<typeof schema,PacketEvidence> {
  return {
    name:"lookup_packet",label:"Read packet register",description:"Read the commissioning packet's document index and signed inventory by packet ID.",
    parameters:schema,executionMode:"sequential",
    async execute(_id, args, signal) {
      signal?.throwIfAborted();
      if (!args.packet_id.trim()) throw new Error("A packet identifier is required.");
      const row = records.get(args.packet_id);
      const details:PacketEvidence = row ? {kind:"commissioning-packet",status:"found",packetId:row.packet_id,
        requiredSignedRevision:row.index.required_signed_revision,signedRevisions:row.packet_inventory.filter(r=>r.signed).map(r=>r.revision),
        record:{cell:row.cell,document:row.index.document,inventoryComplete:row.inventory_complete,
          inventory:row.packet_inventory.map(({revision,signed})=>({revision,signed}))}}
        : {kind:"commissioning-packet",status:"not_found"};
      return {content:[{type:"text",text:JSON.stringify(row ?? {status:"not_found",message:"No entry for the requested packet in this register."})}],details};
    },
  };
}

interface ObservedTurn { receivedToolResults?:ToolResultRef[]; model?:string; modelChanged?:boolean; usage?:PiUsage; reasoningTokens?:number }
const count=(v:unknown):v is number=>typeof v==="number" && Number.isSafeInteger(v) && v>=0;
/** Pi normalizes absent fields to zero and may omit responseModel when it matches the request.
 * Read only the wire's scalar measurements through its supported observation hook. Never retain the event. */
function observeMetadata(event:unknown, observed:ObservedTurn):void {
  if (!isObject(event)) return;
  if (typeof event.model==="string" && validModel.test(event.model)) {
    if(observed.model && observed.model!==event.model) observed.modelChanged=true;
    observed.model=event.model;
  }
  const first=Array.isArray(event.choices) ? event.choices[0] : undefined;
  const u=isObject(event.usage) ? event.usage : isObject(first) && isObject(first.usage) ? first.usage : undefined;
  if(!u) return;
  const completion=isObject(u.completion_tokens_details) ? u.completion_tokens_details : {};
  const reasoning=completion.reasoning_tokens ?? u.reasoning_tokens;
  if(count(reasoning) && (!count(u.completion_tokens) || reasoning<=u.completion_tokens)) observed.reasoningTokens=reasoning;
  if(!count(u.prompt_tokens) || !count(u.completion_tokens)) return;
  const prompt=isObject(u.prompt_tokens_details) ? u.prompt_tokens_details : {};
  const read=prompt.cached_tokens ?? u.prompt_cache_hit_tokens ?? u.cached_tokens, write=prompt.cache_write_tokens;
  observed.usage={input_tokens:u.prompt_tokens,output_tokens:u.completion_tokens,
    ...(count(read) && read<=u.prompt_tokens && {cache_read_tokens:read}),
    ...(count(write) && write<=u.prompt_tokens && {cache_write_tokens:write})};
}
function totalUsage(turns:PiUsage[]):PiUsage {
  const total:PiUsage={input_tokens:0,output_tokens:0};
  for (const turn of turns) { total.input_tokens += turn.input_tokens; total.output_tokens += turn.output_tokens; }
  for (const key of ["cache_read_tokens","cache_write_tokens"] as const) {
    if (turns.every(turn=>turn[key] !== undefined)) total[key] = turns.reduce((n,turn)=>n + (turn[key] ?? 0),0);
  }
  return total;
}
/** Only a deliberately published sentence on an actual tool-calling message qualifies. */
function evidencePlan(content: readonly ({type:string; text?:string; name?:string})[]): {source:"assistant-commentary";text:string}|undefined {
  if (!content.some(b=>b.type==="toolCall" && b.name==="lookup_packet")) return;
  const blocks=content.filter(b=>b.type==="text" && b.text?.trim());
  if (blocks.length!==1) return;
  const note=/^Public evidence plan:[ \t]*([^\r\n]+)$/i.exec(blocks[0].text?.trim() ?? "")?.[1]?.trim();
  if (!note || note.length>320 || note.includes("```") || note.includes("~~~") || !publicAgentMetadata(note)) return;
  return {source:"assistant-commentary",text:note};
}
export function publicAnswer(text:string): Pick<PiAnswer,"output"|"public_rationale"> {
  const output=publicSuffix(text);
  if (!output || hasPrivateChannelMarker(output) || Buffer.byteLength(output)>65536)
    throw new Error("Pi did not return a bounded public final answer.");
  let result:unknown;
  try { result=JSON.parse(output); } catch { return {output}; }
  if (isObject(result)) {
    for (const field of ["rationale","handoff"] as const) {
      const sentence=result[field];
      if (typeof sentence==="string" && sentence.trim() && sentence.length<=1200)
        return {output,public_rationale:{source:"final-answer",field}};
    }
  }
  return {output};
}

export async function runPi(release:PiRelease,input:string,signal:AbortSignal,emit:(event:PiObservation)=>void,recordReasoning?:RecordReasoning):Promise<PiAnswer> {
  signal.throwIfAborted();
  if (!input.trim() || Buffer.byteLength(input)>32768) throw new Error("A bounded public case is required.");
  const current = (await piReleases()).find(r=>r.digest===release.digest && r.label===release.label && r.model===release.model);
  if (!current) throw new Error("The selected Pi release is unavailable.");
  const model=modelConfig();
  const [systemPrompt, rawRegister] = await Promise.all([ownerFile("packet-review-"+current.label+".md"),ownerFile("register.json")]);
  const tool = packetTool(readInventory(rawRegister));
  let turn=0, calls=0, turnStart=0, exceeded=false;
  const usages:PiUsage[]=[];
  let runtime:Runtime|undefined;
  let observed:ObservedTurn={};
  const setting=thinkingSetting();
  const agent=new Agent({initialState:{model,systemPrompt,tools:[tool],thinkingLevel:setting==="provider-default" ? "off" : setting},
    getApiKey:()=>"local", toolExecution:"sequential",
    // A failed provider request is visible on this attempt. Never resubmit ambiguous inference.
    streamFn:(_requested,context,options)=>{
      const results=context.messages.filter(msg=>msg.role==="toolResult");
      if(results.length<=maxToolCalls && results.every(msg=>msg.toolName===tool.name && identifier.test(msg.toolCallId) && typeof msg.isError==="boolean") &&
         new Set(results.map(msg=>msg.toolCallId)).size===results.length){
        observed.receivedToolResults=results.map(msg=>({tool:"lookup_packet",callId:msg.toolCallId,error:msg.isError}));
      }
      return streamSimple(model,context,{...options,maxTokens:model.maxTokens,temperature:0.1,maxRetries:0,
        onProviderStreamEvent:event=>observeMetadata(event,observed)});
    },
    beforeToolCall:async()=>{
      if (++calls>maxToolCalls) {
        exceeded=true;
        return {block:true,reason:"Packet lookup budget reached.",terminate:true};
      }
    },
    finishTurn:async({message})=>{
      if (message.stopReason==="toolUse" && turn>=maxTurns) exceeded=true;
      if (exceeded) return {action:"end"};
    },
  });
  const unsub=agent.subscribe(event=>{
    const timestamp=Date.now()/1000;
    if (event.type==="turn_start") {
      ++turn; observed={}; turnStart=performance.now(); emit({event:"model.started",turn,timestamp});
    } else if (event.type==="message_end" && event.message.role==="assistant") {
      const msg=event.message;
      const reported=observed.modelChanged ? undefined : observed.model;
      runtime=reported && validModel.test(reported) ? {provider:model.provider,model:reported} : undefined;
      const usage=observed.usage;
      if(usage) usages.push(usage);
      const blockObserved=msg.content.some(block=>block.type==="thinking");
      const thinking=observed.reasoningTokens!==undefined
        ? {tokens:observed.reasoningTokens,...(blockObserved && {observed:true as const})}
        : blockObserved ? {observed:true as const} : undefined;
      const reason=msg.stopReason;
      const stop_reason=reason==="stop" || reason==="length" || reason==="toolUse" || reason==="error" || reason==="aborted" ? reason : undefined;
      const calls=msg.content.filter(block=>block.type==="toolCall");
      const requested=calls.length<=maxToolCalls && calls.every(block=>block.name===tool.name && identifier.test(block.id))
        && new Set(calls.map(block=>block.id)).size===calls.length
        ? calls.map(block=>({tool:"lookup_packet" as const,callId:block.id})):undefined;
      emit({event:"model.completed",turn,timestamp,stop_reason,received_tool_results:observed.receivedToolResults,requested_tools:requested,duration:(performance.now()-turnStart)/1000,runtime,usage,thinking,public_note:evidencePlan(msg.content)});
      if(recordReasoning){
        try {
          const parts=thinkingParts(msg.content);
          if(parts.length)recordReasoning(turn,parts);
        }catch{/* Optional owner-local capture cannot interrupt the agent. */}
      }
    } else if (event.type==="tool_execution_start" && event.toolName===tool.name) {
      emit({event:"tool.started",turn,timestamp,tool:event.toolName,tool_call_id:event.toolCallId,request:packetRequest(event.args)});
    } else if (event.type==="tool_execution_end" && event.toolName===tool.name) {
      // Details are the structured projection generated by this owner tool on its real invocation.
      const details:unknown=event.result?.details;
      const evidence=event.isError?undefined:packetEvidence(details);
      emit({event:"tool.completed",turn,timestamp,tool:event.toolName,tool_call_id:event.toolCallId,error:event.isError,evidence});
    }
  });
  const abort=()=>agent.abort();
  signal.addEventListener("abort",abort,{once:true});
  try {
    signal.throwIfAborted();
    await agent.prompt(input);
    signal.throwIfAborted();
    const last=agent.state.messages.at(-1);
    if(exceeded || last?.role!=="assistant" || last.stopReason!=="stop") throw new Error("Pi did not complete the requested handoff.");
    const text=last.content.flatMap(b=>b.type==="text" ? [b.text] : []).join("");
    return {...publicAnswer(text),runtime,usage:usages.length===turn && turn>0 ? totalUsage(usages) : undefined};
  } finally {
    signal.removeEventListener("abort",abort);
    unsub();
  }
}
