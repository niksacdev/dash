import assert from "node:assert/strict";
import {gdpvalKnowledgePins} from "../lib/gdpval-knowledge-catalog.cjs";
import {gdpvalRevision,gdpvalRowUrl} from "../lib/gdpval-source.cjs";

export const passages=new Map<number,string>([
  [87,"Your production manager has asked you to develop an operator/machine output dashboard in the form of a tracker spreadsheet."],
  [101,"You are an Industrial Engineer tasked with identifying a solution to enhance safety, automation, and visibility across a robotic Computer Numerical Control (CNC) work cell."],
  [18,"As part of the supplier nomination process, your manager has asked you to perform a Net Present Value (NPV) analysis to present to the Finance Controller."],
  [66,"In this role, you are responsible for creating a standardized reporting package for senior management that aims to ensure the consistent evaluation of overall business performance, as well as branch and regional performance."]
]);
export function rowAt(offset:number){
  const pin=gdpvalKnowledgePins.find(candidate=>candidate.row===offset);
  const excerpt=passages.get(offset);
  assert.ok(pin && excerpt,"Expected a pinned public test excerpt for "+offset);
  return {row_idx:offset,truncated_cells:["rubric_json"],row:{
    task_id:pin.id,occupation:pin.occupation,sector:pin.sector,
    prompt:" ".repeat(pin.start)+excerpt+" OUTSIDE_APPROVED_PASSAGE",
    rubric_json:"PRIVATE_RUBRIC",reference_files:["PRIVATE_REFERENCE"],deliverable_files:["PRIVATE_ANSWER"]
  }};
}
export function rowResponse(entry:ReturnType<typeof rowAt>,revision=gdpvalRevision){
  return Response.json({rows:[entry]},{headers:{"x-revision":revision}});
}
export function verifiedRows(offsets:number[]):typeof fetch {
  return async(input,options)=>{
    const url=new URL(String(input));
    const offset=Number(url.searchParams.get("offset"));
    assert.equal(url.href,gdpvalRowUrl(offset));
    assert.equal(options?.headers,undefined);
    assert.equal(options?.body,undefined);
    assert.equal(options?.credentials,"omit");
    assert.equal(options?.redirect,"error");
    assert.ok(options?.signal instanceof AbortSignal);
    offsets.push(offset);
    return rowResponse(rowAt(offset));
  };
}
