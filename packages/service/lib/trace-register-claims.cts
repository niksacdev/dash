import type {AgentRunReceipt} from "./runtime-types.cjs";

type ToolAction=AgentRunReceipt["actions"][number];
type Packet=NonNullable<ToolAction["evidence"]>;
export interface RegisterSource {packetId?:string;evidence:Packet}

// The provider's signed-inventory facts and its requested key are independently typed.
// A missing lookup has no returned key. Attach its request only when this call is unique.
export function registerSource(actions:readonly ToolAction[],event:ToolAction):RegisterSource|undefined {
  if(event.phase!=="completed" || event.tool!=="lookup_packet" || !event.evidence)return;
  if(event.evidence.status==="found")return {packetId:event.evidence.packetId,evidence:event.evidence};
  const same=event.callId?actions.filter(other=>other.callId===event.callId):[];
  const [start,end]=same;
  const paired=same.length===2 && start.phase==="started" && end===event && start.seq<end.seq &&
    start.tool===end.tool && (start.turn===undefined || end.turn===undefined || start.turn===end.turn);
  return {packetId:paired?start.request?.packet_id:undefined,evidence:event.evidence};
}
export function registerSummary({packetId,evidence}:RegisterSource):string {
  if(evidence.status==="not_found")return packetId?"Register lookup for "+packetId+" returned no entry for that key.":"Register lookup returned no entry; the request key was not verified.";
  const document=evidence.record?.document ?? "document (name unreported)";
  return "Packet "+packetId+" · "+document+". Required revision: "+evidence.requiredSignedRevision+
    ". Revisions listed as signed: "+(evidence.signedRevisions.join(", ") || "none")+
    ". Required revision "+evidence.requiredSignedRevision+(evidence.signedRevisions.includes(evidence.requiredSignedRevision)?" is":" is not")+
    " listed as signed. "+(evidence.record?"Complete inventory reported: "+evidence.record.inventoryComplete+".":"Inventory completeness unreported.");
}
// Allow a machine-verifiable conflict to be raised from this typed source. A request
// for a signature, a conditional assertion, or a fact about another packet is not proof.
export function registerSubjectMatches(passage:string,fullAnswer:string,source:RegisterSource,subjects:readonly (string|undefined)[]):boolean {
  if(!source.packetId)return false;
  const mentioned=(text:string)=>new Set(text.toUpperCase().match(/\bRC-\d+\b/g) ?? []);
  const named=mentioned(passage);
  if(named.size)return named.size===1 && named.has(source.packetId);
  return new Set(subjects).size===1 && [...mentioned(fullAnswer)].every(id=>id===source.packetId);
}
export function registerConflict(passage:string,source:RegisterSource):boolean {
  const evidence=source.evidence;
  if(evidence.status!=="found")return false;
  // The entire assertion must describe this record's revision. Subordinate clauses,
  // a named different document, a particular signer, and hypothetical statements abstain.
  const statement=passage.trim().replace(/^(?:for\s+)?(?:packet\s+)?RC-\d+\s*[:,]\s*/i,"").replace(/[.!]$/,"");
  const required=/^(?:the\s+)?(?:(?:commissioning checklist|packet) requires (?:signed )?revision|(?:required revision|revision required)(?: for the commissioning checklist)?(?: is)?)\s+([A-Z])$/i.exec(statement);
  if(required)return required[1].toUpperCase()!==evidence.requiredSignedRevision;
  const signed=/^(?:the\s+)?(?:required\s+)?revision\s+([A-Z])\s+(?:(?:commissioning )?checklist\s+)?(?:is|was|has been)\s+(not\s+)?(?:listed as\s+)?signed(?:\s+(?:in the (?:inventory|register)|on file))?$/i.exec(statement);
  if(!signed)return false;
  const listed=evidence.signedRevisions.includes(signed[1].toUpperCase());
  return signed[2]?listed:!listed && evidence.record?.inventoryComplete===true;
}
export function unboundedRegisterClaim(passage:string):boolean {
  if(/\b(?:if|unless|whether|may|might|would|could|should|cannot|can't|unclear|unable|confirm|verify|according to|reported|listed|on file|on record|in the (?:register|inventory|provided record))\b|[?“”"]/i.test(passage))return false;
  return /\b(?:all|every|no)\s+(?:other\s+)?(?:documents?|attachments?|records?|checks?|tests?|parts?|requirements?)\b|\b(?:never\s+(?:\w+\s+){0,3}anywhere|never existed|does not exist anywhere)\b/i.test(passage);
}
