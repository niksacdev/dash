import type {UiAnswerKeyProposal} from "../contracts/index.cjs";
import {z} from "zod";
import type {AgentDefinition} from "../agents/registry.cjs";
import type {ApprovedPrompt} from "./outcome-contracts.cjs";
import {PlanningRoute,selectLocalPlanner,type PlannerAdapters} from "./planner-routing.cjs";
import {simulationSource} from "./quick-simulation.cjs";
import {randomUUID} from "node:crypto";

const reply=z.strictObject({
  status:z.enum(["draft","missing"]),text:z.string().trim().min(1).max(3000),
  quotes:z.array(z.string().trim().min(5).max(500)).max(4),
});
const schema=z.toJSONSchema(reply);
const insufficient="The original task has no separate case evidence to check. Enter the verified answer from your source record, or add the record to the task and approve a new version.";

export async function draftCaseAnswer(approved:ApprovedPrompt,adapters:PlannerAdapters,agent:AgentDefinition,signal:AbortSignal,traces?:import("./platform-traces.cjs").PlatformTraces,requestId:string=randomUUID()):Promise<UiAnswerKeyProposal> {
  if(approved.mode!=="quick")throw Error("Use the reference on each dataset row for a dataset evaluation.");
  const original=simulationSource(approved.objective,approved.objective,!!approved.outputSchema);
  const publicRecord=original.verifiedSource ?? original.source;
  if(!publicRecord.trim())return {status:"missing",missing:insufficient};
  const model=selectLocalPlanner(await adapters.discover().catch(()=>[]));
  signal.throwIfAborted();
  if(!model)throw Error("Load a local LFM3 chat model in Local runtimes to draft a sample, or enter the verified answer yourself.");
  const route=new PlanningRoute(adapters,model,{platformTraces:traces},signal,()=>{},requestId).forOccupationalModel(undefined,{id:agent.id,version:String(agent.version),hash:agent.hash});
  try {
    const result=await route.ask("Sample answer",agent.instructions,{
      originalTask:original.brief,publicRecord,approvedMeasures:approved.metricCriteria ?? [],
    },schema,780,raw=>{
      const content=reply.parse(raw);
      if(content.status==="missing" && content.text.length<=500)return content;
      if(content.status==="draft" && content.quotes.length &&
          content.quotes.every(quote=>publicRecord.includes(quote)))return content;
      throw Error("A draft needs exact quotations from the public record. Request missing evidence when the record cannot establish the answer.");
    });
    return result.status==="missing"?{status:"missing",missing:result.text}:
      {status:"draft",answer:result.text,quotes:result.quotes,model:model.model,agentVersion:agent.version};
  }catch(error){
    if(signal.aborted)throw signal.reason;
    throw Error("The local model could not produce a source-backed sample. Check the case record and local runtime, then retry or enter the verified answer yourself.");
  }
}
