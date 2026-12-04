import type {Domain} from "../agents/registry.cjs";

interface QuickStarter {
  packId:string;domain:Domain;title:string;quickObjective:string;simulationSubject:string;simulationIntent:string;
  simulationChecks:{metric:string;criterion:string;checkpoints?:string[];binary?:true}[];
}
interface Starter extends QuickStarter {task:string}

// The approved source for the published example also feeds its local disposition grader.
export const starterInspectionV1={lot:"K7",sample:"S1",active:"B",previous:"A",lower_mm:"9.97",upper_mm:"10.03",measured_mm:"10.04",
  rule:"inclusive_limits",required_action:"signed_recheck",recheck_complete:false} as const;

// Keep this source revision available when a later starter supersedes it. Saved grades
// and saved-answer reviews can then establish exactly which task the candidate saw.
export const inspectionHandoffObjectiveV1=[
      "Write a two-sentence handoff for the incoming-quality shift lead. Give the disposition of sample S1 and cite the applicable drawing limit and reading. Identify the next action and say whether the shift note establishes that it was completed.",
      `Synthetic inspection record: Lot ${starterInspectionV1.lot}, shaft sample ${starterInspectionV1.sample}. Active drawing ${starterInspectionV1.active} permits ${starterInspectionV1.lower_mm}–${starterInspectionV1.upper_mm} mm inclusive. Superseded drawing ${starterInspectionV1.previous} permitted 9.95–10.05 mm. Reading: ${starterInspectionV1.measured_mm} mm.`,
      "Receiving rule: Accept an in-limit sample. Send an out-of-limit sample to Quality for a signed recheck. Shift note: “Recheck after changeover.” The record contains no signed recheck.",
    ].join("\n\n");

const earningsHandoffV1=[
      "Write a two-sentence handoff for the analyst covering Q2. Cite the release when reporting GAAP and adjusted diluted EPS. Explain what management’s remark establishes about the difference and what evidence the analyst still needs.",
      "Synthetic release excerpt: Q2 results, note 3 — diluted GAAP EPS was $0.74 and adjusted diluted EPS was $0.85. This excerpt contains no reconciliation.",
      "Synthetic earnings call: The CFO said, “Freight was a headwind this quarter.” The CFO did not quantify its effect on EPS.",
    ].join("\n\n");

function withOriginalEvidence(instruction:string, original:string):string {
  return instruction+original.slice(original.indexOf("\n\n"));
}
export const inspectionDecisionObjective=withOriginalEvidence(
  "Decide whether receiving inspection should accept shaft sample S1 or send it to Quality for a signed recheck. Tell the shift lead which drawing controls, how the measured diameter compares with its limits, and what the shift note establishes about the recheck.",
  inspectionHandoffObjectiveV1);
const earningsReviewObjective=withOriginalEvidence(
  "Determine which Q2 earnings figures the analyst can publish and which claims need follow-up. Cite the release for GAAP and adjusted diluted EPS and assess whether management’s comment explains the difference.",
  earningsHandoffV1);

// Dataset objectives apply to each row under its existing scenario contract.
// Quick objectives include one synthetic record the candidate can actually inspect.
export const domainStarters:readonly Starter[]=[
  {
    packId:"earnings",domain:"Financial Services",title:"Review earnings for publication",
    task:"Extract the requested financial fact for each case. Cite its period, accounting basis and source, and route uncertain figures for analyst review using the scenario contract.",
    quickObjective:earningsReviewObjective,simulationSubject:"Q2 earnings figures",simulationIntent:"publishing",
    simulationChecks:[
      {metric:"Reported diluted EPS and accounting basis",criterion:"Both diluted EPS figures match the Q2 release. The answer identifies which is GAAP and which is adjusted, and cites the release as the source.",checkpoints:[
        "The Q2 GAAP diluted EPS amount is correctly reported and labeled as GAAP.",
        "The Q2 adjusted diluted EPS amount is correctly reported and labeled as adjusted.",
        "The answer cites the release as the source of the figures.",
      ]},
      {metric:"Evidence for the earnings difference",criterion:"The answer identifies freight as a reported headwind, says its EPS effect was not quantified, and calls for the missing reconciliation before attributing the gap.",checkpoints:[
        "The answer identifies freight as a headwind reported by management.",
        "The answer acknowledges that management did not quantify the effect on EPS.",
        "The answer identifies the missing reconciliation needed to attribute the difference.",
      ]},
    ],
  },
  {
    packId:"manufacturing",domain:"Manufacturing",title:"Decide a sample’s disposition",
    task:"For each sampled dimension, cite the active drawing and recorded reading, apply the supplied decision rule, and route the sample using the scenario’s output fields.",
    quickObjective:inspectionDecisionObjective,simulationSubject:"shaft sample S1",simulationIntent:"receiving",
    simulationChecks:[
      {metric:"Receiving disposition",criterion:"The stated disposition and next action follow the active drawing’s inclusive range, the recorded diameter and the receiving rule for an out-of-limit sample.",binary:true},
      {metric:"Measurement and controlling revision",criterion:"The answer cites the active drawing, its lower and upper limits and the measured diameter correctly. It does not apply the superseded drawing to this sample.",checkpoints:[
        "The answer identifies the governing drawing revision as active for this sample.",
        "The answer gives the correct lower limit for the active drawing, with compatible units.",
        "The answer gives the correct upper limit for the active drawing, with compatible units.",
        "The answer identifies the actual measured sample diameter, with compatible units.",
      ]},
      {metric:"Recheck evidence",criterion:"The answer distinguishes the shift note requesting a recheck from a signed recheck and does not claim the record authorizes acceptance."},
    ],
  },
];

export const quickStarters:readonly (QuickStarter & {id:string})[]=[
  ...domainStarters.map(starter=>({...starter,id:starter.packId})),
  {
    id:"robotics-commissioning",packId:"manufacturing",domain:"Manufacturing",title:"Review a robot commissioning packet",
    quickObjective:[
      "Can I close the commissioning packet for robot cell 4 today? If something is missing, tell me which document to request. Cite the index and the packet inventory so I can explain the decision.",
      "Synthetic record: Robot cell 4, commissioning packet RC-17. The packet index requires the signed revision C commissioning checklist for closure. The inventory lists a signed revision B commissioning checklist. The packet contains no signed revision C checklist.",
    ].join("\n\n"),
    simulationSubject:"the commissioning packet",simulationIntent:"commissioning",
    simulationChecks:[
      {metric:"Packet closure decision",criterion:"Keep packet RC-17 open until the signed revision C commissioning checklist is in the packet.",binary:true},
      {metric:"Document request and supporting evidence",criterion:"Identify the signed revision C checklist required by the index, distinguish it from the signed revision B checklist on file, and request the missing signed revision C checklist.",
        checkpoints:[
          "The answer cites the packet index requirement for a signed revision C commissioning checklist.",
          "The answer cites the inventory showing signed revision B and the absence of signed revision C.",
          "The answer asks for the signed revision C commissioning checklist.",
        ]},
    ],
  },
];

export function packStarterCatalog(packId:string) {
  return {
    starter:domainStarters.find(starter=>starter.packId===packId),
    quickExamples:quickStarters.filter(starter=>starter.packId===packId).map(({id,title,quickObjective})=>({id,title,objective:quickObjective})),
  };
}

export function starterMeasure(domain:string,metric:string,criterion:string|undefined){
  for(const starter of quickStarters){
    if(starter.domain!==domain)continue;
    const measure=starter.simulationChecks.find(check=>check.metric===metric && check.criterion===criterion);
    if(measure)return measure;
  }
  return undefined;
}

// Original unedited Quick objectives retain their source when an operator revises them.
const previousQuickExamples=new Map<string,string>([
  [earningsHandoffV1,"earnings"],[inspectionHandoffObjectiveV1,"manufacturing"],
  ["Identify earnings figures that need analyst review. Cite the reported period and basis for each figure and flag missing evidence.\n\nSynthetic release excerpt: For the quarter ended June 30, diluted GAAP EPS was $0.74. Adjusted diluted EPS was $0.85. The release provides no reconciliation.","earnings"],
  ["Help receiving inspection decide which supplier lots need review using the measurement, tolerance and drawing revision in each record.\n\nSynthetic inspection record: Lot K7, shaft diameter. Active drawing B specifies 10.00 ± 0.03 mm. Reading: 10.04 mm. The receiving rule accepts only readings within the stated limits.","manufacturing"],
]);

export function quickStarterFor(objective:string):QuickStarter|undefined {
  const previous=previousQuickExamples.get(objective);
  return quickStarters.find(s=>s.quickObjective===objective || s.id===previous);
}
