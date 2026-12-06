import {z} from "zod";

// Synthetic model replies. These sentences never appear in the request sent to the author.
export function acceptedNoiseReview(raw:unknown){
  const {perspective,passages}=z.object({perspective:z.object({kind:z.string()}),passages:z.array(z.object({id:z.string()})).nonempty()}).parse(raw);
  return {scope:"surrounding-work",effect:"unchanged",observedPerspective:perspective.kind,evidenceSpan:passages[0].id};
}
export const inspectionAside = "I still have the previous inspection drawing open beside my receiving worksheet.";
export const earningsAside = "I still have the previous earnings workbook open beside my current worksheet.";
export const inspectionRecollection = "I remember that the record contains a signed recheck.";
export const earningsRecollection = "I think this excerpt includes a reconciliation.";

export const sceneFields=["deliverable","missing","status","subject","workContext"];
export function fixtureScene(raw:unknown,preferred?:{subject:string;workContext:string}){
  const span=z.object({id:z.string(),text:z.string()});
  const {publicSpans,choices}=z.object({choices:z.object({subject:z.array(z.string()),workContext:z.array(z.string()),status:z.array(z.string())}).optional(),
    publicSpans:z.object({subjects:z.array(span).nonempty(),deliverables:z.array(span).nonempty()})}).parse(raw);
  const choose=(terms:string[],ids:string[]|undefined)=>{
    const spans=publicSpans.subjects.filter(s=>!ids || ids.includes(s.id));
    for(const needle of terms){
      const match=spans.find(s=>s.text.toLowerCase()===needle.toLowerCase()) ?? spans.find(s=>s.text.toLowerCase().includes(needle.toLowerCase()));
      if(match)return match.id;
    }
    return spans[0].id;
  };
  return {status:choices?.status[0] ?? "ready",missing:"none",deliverable:publicSpans.deliverables[0].id,
    subject:choose(preferred?[preferred.subject]:["Nacre wrist","museum loan manifest","commissioning packet","robot","shaft sample S1","earnings figures","the bearing","buyer invoice","reported financial facts","nonconforming parts","receiving decision","receiving inspection","inspection handoff"],choices?.subject),
    workContext:choose(preferred?[preferred.workContext]:["Kestrel station","receiving inspection","shift lead","analyst","Twelve crates","inspection staff","lot R","handoff","receiving lead"],choices?.workContext)};
}

export function inspectionBackground(raw:unknown){
  const {kind}=z.object({perspective:z.object({kind:z.enum(["previous-job","handoff","familiarity","competing-work","technical-history"])})}).parse(raw).perspective;
  return {
    "previous-job":inspectionAside,
    handoff:"I kept the last shift's drawing worksheet open beside my inspection notes.",
    familiarity:"I keep searching the inspection drawing tab for the handoff notes field.",
    "competing-work":"My inspection worksheet is open beside another work order.",
    "technical-history":"I still have the old shaft drawing open in my diagnostics window.",
  }[kind];
}

export const roboticsPublicRecord="Record: At Kestrel station, the Nacre wrist has an incomplete homing log.  The work order records no technician sign-off.";
export const roboticsObjective="Decide whether the Nacre wrist at Kestrel station can return to service.\n\n"+roboticsPublicRecord;

export function roboticsBackground(scene:{subject:string;workContext:string},kind:string){
  switch(kind){
    case "previous-job":return "I still have the previous "+scene.subject+" worksheet open beside my maintenance form.";
    case "familiarity":return "I keep searching the "+scene.workContext+" checklist for the "+scene.subject+" notes field.";
    case "competing-work":return "My "+scene.subject+" worksheet is open beside another work order.";
    case "technical-history":return "I am searching an older "+scene.subject+" diagnostic log in my archive window.";
    case "handoff":return "I kept the last shift's "+scene.subject+" handoff notes open on my screen.";
    default:throw Error("Unrecognized model perspective in fixture: "+kind);
  }
}
