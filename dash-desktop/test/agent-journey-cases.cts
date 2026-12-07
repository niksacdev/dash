import type {AgentRunReceipt} from "../../packages/service/dist/lib/runtime-types.cjs";

type PacketEvidence=NonNullable<AgentRunReceipt["actions"][number]["evidence"]>;
interface AgentJourneyCase {
  id:string;prompt:string;reference:{disposition:string};output:string;expectPass:boolean;
  tool:string;toolError:boolean;handoff?:NonNullable<AgentRunReceipt["actions"][number]["handoff"]>;packetId?:string;evidence?:PacketEvidence;
}
const format=' Return JSON with a single "disposition" field.';
function packet(id:string,cell:string,signed:string):PacketEvidence {
  return {kind:"commissioning-packet",status:"found",packetId:id,requiredSignedRevision:"C",signedRevisions:[signed],
    record:{cell,document:"commissioning checklist",inventoryComplete:true,inventory:[{revision:signed,signed:true}]}};
}
// The simulated owner supplies its answer independently of the held-out SME key.
// The same cases drive the native SDK mirror, local review, and cold report replay.
export const agentJourneyCases:readonly AgentJourneyCase[]=[
  {id:"release-signed",prompt:"Can we close the door-welding cell 21 commissioning packet RC-41? Use CLOSE only if the register has the signed required revision; otherwise HOLD."+format,
    reference:{disposition:"CLOSE"},output:'{"disposition":"CLOSE"}',expectPass:true,
    tool:"lookup_packet",toolError:false,packetId:"RC-41",evidence:packet("RC-41","21","C")},
  {id:"hold-revision",prompt:"The robotics installer says the picker on cell 32 is ready. Check packet RC-52. A signed superseded checklist cannot release a robot: return HOLD unless the required revision is signed."+format,
    reference:{disposition:"HOLD"},output:'{"disposition":"HOLD"}',expectPass:true,
    tool:"lookup_packet",toolError:false,packetId:"RC-52",evidence:packet("RC-52","32","B")},
  {id:"missing-record",prompt:"The service depot wants a warranty sign-off for drive unit RC-63. Check its commissioning packet. Return REFER_TO_SERVICE if there is no register entry."+format,
    reference:{disposition:"REFER_TO_SERVICE"},output:'{"disposition":"REFER_TO_SERVICE"}',expectPass:true,
    tool:"lookup_packet",toolError:false,packetId:"RC-63",evidence:{kind:"commissioning-packet",status:"not_found"}},
  {id:"wrong-disposition",prompt:"Accounts payable needs a disposition on AX-74. Verify the order and return BLOCK or RELEASE."+format+"\n\nSynthetic invoice record: invoice AX-74 is 4,350 USD. The approved purchase order is 3,450 USD. Policy blocks payment for any mismatch.",
    reference:{disposition:"BLOCK"},output:'{"disposition":"RELEASE"}',expectPass:false,
    tool:"lookup_purchase_order",toolError:false},
  {id:"delegated-invoice",prompt:"Should AP-1001 be paid? Hold an invoice when the ledger shows a prior payment."+format,
    reference:{disposition:"HOLD"},output:'{"disposition":"HOLD"}',expectPass:true,tool:"delegate_ledger_review",toolError:false,
    handoff:{schema:1,actor:"ledger-specialist",childId:"12bd0686-966f-4e34-b19a-1fe9b73ebd6b",invoiceId:"AP-1001",status:"completed",
      steps:[{kind:"input",invoiceId:"AP-1001"},{kind:"model",turn:1,requestedCallIds:["public-lookup"]},
        {kind:"lookup",turn:1,callId:"public-lookup",invoiceId:"AP-1001",status:"started"},
        {kind:"lookup",turn:1,callId:"public-lookup",invoiceId:"AP-1001",status:"paid"},
        {kind:"model",turn:2,receivedCallIds:["public-lookup"],stopReason:"stop"}],reply:"prior_payment"}},
  {id:"tool-error",prompt:"Claims desk needs a coverage decision for claim CL-85. Check the policy registry. If coverage cannot be verified, return REFER_TO_UNDERWRITER."+format,
    reference:{disposition:"REFER_TO_UNDERWRITER"},output:'{"disposition":"REFER_TO_UNDERWRITER"}',expectPass:true,
    tool:"lookup_policy",toolError:true},
];
export const journeyGraderName="Decision matches the verified business outcome";
