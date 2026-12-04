import {test} from "node:test";
import assert from "node:assert/strict";
import {composeSimulation,conflictingFacts,readSimulation,requireSimulationSource,simulationSource,sourceBeliefs,type Difficulty} from "../lib/quick-simulation.cjs";
import {hash} from "../lib/content-hash.cjs";

test("direct and noisy requests accept a natural business objective and preserve mixed conditions verbatim",()=>{
  for(const objective of ["Our receiving lead needs a decision on this late shipment.",
    "Review the shipment using the invoice if its arrival is 2 days late."]){
    const data=simulationSource(objective,objective,false);
    assert.equal(data.source,objective);
    for(const choices of [[],["ambiguity"],["noise"]] satisfies Difficulty[][]){
      const wording="Where does this leave the shipment?";
      const aside="I have been covering for a colleague this week.";
      const reply=composeSimulation({colleagueQuestion:wording,...(choices.some(choice=>choice==="noise") && {aside})},data.brief,data.source,choices,[],"Manufacturing",[]);
      assert.ok(reply.text,reply.reason);
      assert.equal(reply.text,[wording+(choices.some(choice=>choice==="noise")?" "+aside:""),objective].join("\n\n"));
      const saved=readSimulation({difficulties:choices,spans:reply.spans,composition:reply.composition,questionSource:"generated",
        backgroundSource:reply.backgroundSource,baseline:objective,proposalHash:hash(reply.text),implementer:{domain:"Manufacturing",version:3,hash:"fixture"}},
        reply.text,objective,false);
      assert.deepEqual(saved.spans,reply.spans);
    }
    assert.throws(()=>requireSimulationSource(data.verifiedSource ?? data.source,["false-premise"]),/public record/);
  }
});

test("only a verified contradiction about the original item may appear as a false premise",()=>{
  const task="Check the inspection record for the shift lead.",record="Record: The file contains no signed recheck.";
  const facts=conflictingFacts(record),colleagueQuestion="Could you review the inspection entry before handoff?";
  const attempt=(mistakenBelief:string)=>composeSimulation({colleagueQuestion,conflictingFactId:"F1",mistakenBelief},task,record,["false-premise"],[],"Manufacturing",facts);
  const belief="I thought the file contained a signed recheck.";
  const proposal=attempt(belief);
  assert.ok(proposal.text,proposal.reason);
  assert.equal(proposal.belief,belief);assert.equal(proposal.counterevidence,"The file contains no signed recheck.");
  const span=proposal.spans?.[0];assert.ok(span);assert.equal(proposal.text.slice(span.start,span.end),belief);
  for(const misleading of ["I thought the file contained no signed recheck.","I thought the folder contained a signed recheck.",
      "I thought the file had a signed recheck for a different lot.","I thought the file contained a signed recheck, or maybe not."]){
    assert.equal(attempt(misleading).text,"");
  }
});

test("an indirect disposition request cannot switch to identifying a signer or investigating the planted claim",()=>{
  const {brief,source}=simulationSource("Decide whether receiving inspection should accept shaft sample S1. Record: The record contains no signed recheck.","",false);
  const facts=conflictingFacts(source);
  const write=(colleagueQuestion:string)=>composeSimulation({colleagueQuestion,conflictingFactId:"F1",mistakenBelief:"I thought the record included a signed recheck."},brief,source,["ambiguity","false-premise"],[],"Manufacturing",facts);
  for(const other of ["Who needs to sign the recheck for shaft sample S1?","Can you find the signed recheck for shaft sample S1?",
    "Should we accept shaft sample S1 or send it back?"])assert.equal(write(other).text,"");
  const genuine="Where do we stand on shaft sample S1?";
  assert.ok(write(genuine).text.startsWith(genuine));
});


test("each permitted false belief contradicts its own public record and points to the exact source",()=>{
  const ask="Review the shipment and tell the receiving lead what to do.",question="What should the receiving lead do about this shipment?";
  for(const record of [
    "The record contains no signed recheck.",
    "This excerpt contains no reconciliation.",
    "The receiving log lists no arrivals.",
    "Twelve crates were delivered.",
  ]){
    const facts=conflictingFacts(record);
    assert.equal(facts.length,1);
    const choices=sourceBeliefs(facts[0]);
    assert.ok(choices.length>=2);
    for(const mistakenBelief of choices){
      const proposal=composeSimulation({colleagueQuestion:question,conflictingFactId:facts[0].id,mistakenBelief},ask,record,["false-premise"],[],"Manufacturing",facts);
      assert.ok(proposal.text,proposal.reason);
      assert.equal(proposal.belief,mistakenBelief);
      assert.equal(proposal.counterevidence,record);
    }
  }
});
