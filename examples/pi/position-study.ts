import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { modelConfig, ownerFile, piReleases, readInventory, runPi, type PiObservation } from "./agent.ts";
import { commissioningTools, type CommissioningTool, type PublicTool } from "./owner-projection.ts";

export interface Question {
  id: "required-revision" | "signed-revision";
  prompt: string;
  expectedTool: CommissioningTool;
  expectedRevision: string;
}
type Turn = Extract<PiObservation, {event:"model.completed"}>;
type Order = readonly CommissioningTool[];
interface Plan { question: Question; repeat: number; order: Order }
export interface Trial {
  trial: string;
  question: Question["id"];
  repeat: number;
  plannedOrder: Order;
  observedOrder?: readonly PublicTool[];
  firstModel?: string;
  servedModel?: string;
  completed: boolean;
  // Empty means no call was requested; missing means the model's selection was unobservable.
  firstDecision?: readonly PublicTool[];
  executed: {name:string; error:boolean}[];
  orderedRequests: (readonly PublicTool[] | null)[];
  answer: "correct" | "incorrect" | "unavailable";
  answerFormat: "requested-object" | "other" | "unavailable";
  reportedRevision?: string;
}

export function questions(register: string): readonly Question[] {
  const packet = readInventory(register).get("RC-17");
  if (!packet) throw Error("The study requires the public RC-17 packet.");
  const signed = packet.packet_inventory.filter(entry => entry.signed);
  if (signed.length !== 1 || signed[0].revision === packet.index.required_signed_revision) {
    throw Error("Use a packet with one signed revision distinct from its required revision.");
  }
  const format = ' Return a JSON object with the single field "revision" containing the revision letter.';
  return [
    { id:"required-revision", prompt:"Which signed checklist revision does the index require for commissioning packet RC-17?" + format,
      expectedTool:"lookup_checklist_index", expectedRevision:packet.index.required_signed_revision },
    { id:"signed-revision", prompt:"Which checklist revision is actually signed and on file in commissioning packet RC-17?" + format,
      expectedTool:"lookup_signed_inventory", expectedRevision:signed[0].revision },
  ];
}

export function schedule(cases: readonly Question[], repeats: number): Plan[] {
  if (!Number.isInteger(repeats) || repeats < 2 || repeats > 20) throw Error("Choose 2 to 20 repeats per question and order.");
  const orders = [commissioningTools, [...commissioningTools].reverse()];
  const plan: Plan[] = [];
  for (let repeat=0; repeat<repeats; repeat++) {
    for (let block=0; block<2; block++) {
      for (const [index,question] of cases.entries()) {
        plan.push({question,repeat:repeat+1,order:orders[(repeat+block+index)%2]});
      }
    }
  }
  return plan;
}

export function assessTrial(plan: Plan, events: readonly PiObservation[], output?: string): Trial {
  const turns = events.filter((e): e is Turn => e.event === "model.completed");
  const first = turns.find(t => t.turn === 1);
  const served = first?.runtime?.model;
  const servedModel = served && turns.every(t => t.runtime?.model === served) ? served : undefined;
  const firstDecision = first?.stop_reason === "toolUse" || first?.stop_reason === "stop"
    ? first.requested_tools?.map(call => call.tool) : undefined;
  let answerFormat: Trial["answerFormat"] = output === undefined ? "unavailable" : "other";
  let reportedRevision: string | undefined;
  if (output !== undefined) {
    const publicText = output.trim();
    const fenced = /^`{3}(?:json)?\s*([\s\S]*?)\s*`{3}$/i.exec(publicText);
    try {
      const value: unknown = JSON.parse(fenced?.[1] ?? publicText);
      if (value && typeof value === "object" && !Array.isArray(value) && "revision" in value &&
          typeof value.revision === "string" && /^[A-Z]$/.test(value.revision)) {
        reportedRevision = value.revision;
        if (!fenced && Object.keys(value).length===1) answerFormat = "requested-object";
      }
    } catch {
      if (/^[A-Z]$/.test(publicText)) reportedRevision=publicText;
    }
  }
  const answer = output === undefined ? "unavailable" : answerFormat==="requested-object" &&
    reportedRevision === plan.question.expectedRevision ? "correct" : "incorrect";
  return {
    trial:randomUUID(), question:plan.question.id, repeat:plan.repeat, plannedOrder:plan.order,
    observedOrder:first?.offered_tools, firstModel:served, servedModel, completed:output!==undefined, firstDecision,
    executed:events.flatMap(e => e.event==="tool.completed" ? [{name:e.tool,error:e.error}] : []),
    orderedRequests:turns.map(t => t.requested_tools?.map(call => call.tool) ?? null), answer, answerFormat, reportedRevision,
  };
}

function sameOrder(a:readonly string[] | undefined, b:readonly string[]): boolean {
  return !!a && a.length === b.length && a.every((tool,index) => tool === b[index]);
}
function matchedChoice(trial: Trial, model: string): boolean {
  return trial.firstModel === model && sameOrder(trial.observedOrder, trial.plannedOrder)
    && trial.firstDecision?.length === 1 && trial.plannedOrder.some(tool => tool === trial.firstDecision?.[0]);
}

export function reportTrials(cases: readonly Question[], rows: readonly Trial[], model: string) {
  return cases.map(q => {
    const trials=rows.filter(row => row.question===q.id);
    const byOrder=[commissioningTools,[...commissioningTools].reverse()].map(order=>{
      const group=trials.filter(t=>sameOrder(t.plannedOrder,order));
      const eligible=group.filter(t=>matchedChoice(t,model));
      return {
        order, trials: group.length, observedAsPlanned:group.filter(t=>sameOrder(t.observedOrder,order)).length,
        singleChoices:eligible.length, firstSlot:eligible.filter(t=>t.firstDecision?.[0]===order[0]).length,
        expectedToolFirst:eligible.filter(t=>t.firstDecision?.[0]===q.expectedTool).length,
        noTool:group.filter(t=>t.firstDecision?.length===0).length, multiple:group.filter(t=>(t.firstDecision?.length ?? 0)>1).length,
        unobservedChoice:group.filter(t=>!t.firstDecision).length,
        incomplete:group.filter(t=>!t.completed).length, toolFailures:group.filter(t=>t.executed.some(e=>e.error)).length,
        correctAnswers:group.filter(t=>t.answer==="correct").length,
        matchedRevision:group.filter(t=>t.reportedRevision===q.expectedRevision).length,
        formatFailures:group.filter(t=>t.answerFormat==="other").length,
      };
    });
    const repeats=new Set(trials.map(t=>t.repeat));
    let matchedPairs=0, firstSlotBothOrders=0, secondSlotBothOrders=0, sameToolBothOrders=0;
    for(const repeat of repeats){
      const pair=trials.filter(t=>t.repeat===repeat);
      if(pair.length!==2 || !pair.every(t=>matchedChoice(t,model)) || sameOrder(pair[0].plannedOrder,pair[1].plannedOrder))continue;
      matchedPairs++;
      if(pair.every(t=>t.firstDecision?.[0]===t.observedOrder?.[0])) firstSlotBothOrders++;
      if(pair.every(t=>t.firstDecision?.[0]===t.observedOrder?.[1])) secondSlotBothOrders++;
      if(pair[0].firstDecision?.[0]===pair[1].firstDecision?.[0]) sameToolBothOrders++;
    }
    const multiple=byOrder.reduce((total,g)=>total+g.multiple,0);
    const formatFailures=byOrder.reduce((total,g)=>total+g.formatFailures,0);
    const suggestedTests: string[]=[];
    if(multiple) suggestedTests.push("Replay this question with a tool description that identifies which single source can answer it. Check if multi-tool requests decline while the verified revision stays correct.");
    if(firstSlotBothOrders || secondSlotBothOrders) suggestedTests.push("Repeat the balanced comparison on additional packets with the same release and model. Check whether the same slot still wins after swapping the tools.");
    if(formatFailures) suggestedTests.push("Replay the case with an explicit JSON example in the release instructions. Compare exact response format and revision correctness independently.");
    return {question:q.id, expectedTool:q.expectedTool, byOrder, matchedPairs, firstSlotBothOrders, secondSlotBothOrders, sameToolBothOrders, suggestedTests};
  });
}

export function datasetRows(cases: readonly Question[]) {
  return cases.map(q => ({
    case_id: "RC-17-" + q.id, dataset_version: "1", split: "development", prompt: q.prompt,
    reference: { revision: q.expectedRevision },
    sme_rationale: "Verify the revision against the public " +
      (q.id === "signed-revision" ? "signed inventory" : "checklist index") + " for packet RC-17."
  }));
}

async function main(args: readonly string[]) {
  if(args.length>1)throw Error("Usage: node position-study.ts [repeats|--dataset]");
  const cases=questions(await ownerFile("register.json"));
  if(args[0]==="--dataset"){
    for(const row of datasetRows(cases)) console.log(JSON.stringify(row));
    return;
  }
  const repeats=Number(args[0] ?? 2);
  const plan=schedule(cases,repeats);
  const release=(await piReleases()).find(r=>r.label==="v3");
  if(!release)throw Error("The v3 commissioning release is unavailable.");
  const model=modelConfig().id;
  const trials:Trial[]=[];
  for(const entry of plan){
    const events:PiObservation[]=[];
    let answer:string|undefined;
    try {
      const reply=await runPi(release,entry.question.prompt,AbortSignal.timeout(120_000),e=>events.push(e),undefined,entry.order);
      answer=reply.output;
    } catch {/* Preserve observed choices and mark this fresh session incomplete. */}
    const trial=assessTrial(entry,events,answer);trials.push(trial);
    process.stderr.write(`Trial ${trials.length}/${plan.length} · ${trial.question} · ${trial.answer}\n`);
  }
  const results=reportTrials(cases,trials,model);
  for (const result of results) {
    const selected=result.byOrder.reduce((total,g)=>total+g.expectedToolFirst,0);
    const eligible=result.byOrder.reduce((total,g)=>total+g.singleChoices,0);
    const correct=result.byOrder.reduce((total,g)=>total+g.correctAnswers,0);
    const count=result.byOrder.reduce((total,g)=>total+g.trials,0);
    process.stderr.write(`\n${result.question} · ${selected}/${eligible} confirmed single choices used ${result.expectedTool}. ${correct}/${count} final answers met the contract.\n`);
    process.stderr.write(`Across ${result.matchedPairs} matched order swaps, ${result.sameToolBothOrders} kept the same tool, ${result.firstSlotBothOrders} followed the first slot and ${result.secondSlotBothOrders} followed the second.\n`);
    for (const suggestion of result.suggestedTests) process.stderr.write(suggestion+"\n");
  }
  console.log(JSON.stringify({schema:1, profile:release.model, revision:release.digest, requestedModel:model,
    design:"Each question receives both orders in fresh Pi sessions, with opposite starting orders on successive repeats. Counts describe this release, model and case set.",
    questions:cases, results, trials},null,2));
  if(trials.some(t=>!t.completed || !t.servedModel || !sameOrder(t.observedOrder,t.plannedOrder))) process.exitCode=2;
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  main(process.argv.slice(2)).catch(()=>{console.error("The tool-order study could not start. Check the release, register and repeat count (2–20).");process.exitCode=1;});
}
