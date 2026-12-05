import assert from "node:assert/strict";
import {test} from "node:test";
import {boundedReasoning,thinkingParts} from "./owner-reasoning.ts";

test("only nonredacted typed SDK thinking is eligible, with no signature, ordinary text or synthetic fallback",()=>{
  const parts=thinkingParts([{type:"thinking",thinking:"",thinkingSignature:"opaque"},
    {type:"thinking",thinking:"redacted placeholder",redacted:true,thinkingSignature:"protected"},
    {type:"text",text:"<think>raw tags are not an SDK thinking block</think>"},
    {type:"thinking",thinking:"observed first",thinkingSignature:"opaque"},{type:"thinking",thinking:"observed second"}]);
  assert.deepEqual(parts,["observed first","observed second"]);
  assert.deepEqual(boundedReasoning(2,parts,"owner-key"),{turn:2,text:"observed first\n\nobserved second",truncated:false});
  for(const reason of ["foo\uD834","\uDD1Ebad","A\0B","KEY=Bearer private", "api_key: 'value'","sk-0000000000000","owner-key"]){
    assert.equal(boundedReasoning(1,["a".repeat(9000),reason],"owner-key"),undefined);
  }
  assert.deepEqual(boundedReasoning(3,["a".repeat(8190)+"😀"],"owner-key"),{turn:3,text:"a".repeat(8190)+"😀",truncated:false});
});
