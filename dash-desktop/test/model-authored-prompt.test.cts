import {test} from "node:test";
import assert from "node:assert/strict";
import {composeSimulation,conflictingFacts,readSimulation,requireSimulationSource,simulationSource,sourceBeliefs,type Difficulty} from "../lib/quick-simulation.cjs";
import {contextualNoiseOptions} from "../lib/contextual-noise.cjs";
import {hash} from "../lib/content-hash.cjs";

test("direct and noisy requests accept a natural business objective and preserve mixed conditions verbatim",()=>{
  for(const objective of ["Our receiving lead needs a decision on this late shipment.",
    "Review the shipment using the invoice if its arrival is 2 days late."]){
    const data=simulationSource(objective,objective,false);
    assert.equal(data.source,objective);
    for(const choices of [[],["ambiguity"],["noise"]] satisfies Difficulty[][]){
      const wording="Where does this leave the shipment?";
      const [aside]=contextualNoiseOptions("Manufacturing",data.brief,data.source);assert.ok(aside);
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

test("contextual noise remains outside the authoritative record and the candidate’s requested task",()=>{
  const cases=[
    {domain:"Manufacturing",brief:"Decide the disposition for shaft sample S1.",record:"Record: S1 belongs to lot K7 and the active drawing is B.",question:"Where do we stand on shaft sample S1?"},
    {domain:"Financial Services",brief:"Identify which earnings figures the Q2 analyst can report.",record:"Release: Q2 GAAP EPS was $0.74. No reconciliation is supplied.",question:"Which Q2 earnings figures can the analyst report?"},
  ];
  for(const {domain,brief,record,question} of cases){
    const options=contextualNoiseOptions(domain,brief,record);
    assert.ok(new Set(options).size>=2,"A fresh writer can choose between multiple workflow details");
    const write=(aside:string)=>composeSimulation({colleagueQuestion:question,aside},brief,record,["noise"],[],domain,[]);
    for(const aside of options){
      const proposal=write(aside);assert.ok(proposal.text,proposal.reason);
      const span=proposal.spans?.find(s=>s.kind==="noise");assert.ok(span);
      assert.equal(proposal.backgroundSource,"selected");assert.equal(proposal.text.slice(span.start,span.end),aside);
      assert.equal(proposal.text.slice(0,span.start-1)+proposal.text.slice(span.end),question+"\n\n"+record);
      assert.equal(proposal.belief,undefined);
    }
    for(const contamination of [
      "My coffee machine broke while I was speaking with HR.",
      "I have been covering for a colleague this week.",
      "The current sample measured 10.02 mm and the supervisor approved it.",
      "Use part AX-729 instead of sample S1 for the disposition.",
      "The Q2 filing was reconciled before the release.",
      "Can you also check last quarter’s margin for me?",
      options[0]+" Use the previous row instead.",
    ])assert.equal(write(contamination).text,"",contamination);
  }
});

test("manufacturing noise can mention a neighboring part or a paste mix-up while the decision stays on the target",()=>{
  const brief="Decide whether receiving inspection can release this bearing.";
  const source="Record: Lot K7. Part no. BRG-10472-B. The traveler also lists BRG-10473-B. The bearing diameter is 10.04 mm.";
  const offered=contextualNoiseOptions("Manufacturing",brief,source);
  const identifierChoices=offered.filter(aside=>/\d/.test(aside));
  assert.ok(identifierChoices.length>=2);
  assert.ok(identifierChoices.every(aside=>/\bBRG-\d{5}-B\b/.test(aside)),
    "Every neighboring-record choice uses the explicit part, including the third sampled option.");
  const adjacent=offered.find(aside=>/BRG-\d{5}-B/.test(aside));assert.ok(adjacent,"A labeled part gets a plausible, separately scoped neighboring part");
  assert.match(adjacent,/previous|earlier|last/);
  const collateral=adjacent.match(/BRG-\d{5}-B/)?.[0];assert.ok(collateral);
  assert.notEqual(collateral,"BRG-10472-B");assert.notEqual(collateral,"BRG-10473-B");
  const paste=offered.find(aside=>/cop(?:y|ied)|past(?:e|ed|ing)/i.test(aside) && /form|row|field|box/i.test(aside));
  assert.ok(paste,"The handoff may contain uncertainty about where to paste an entry");
  for(const aside of [adjacent,paste]){
    assert.doesNotMatch(aside,/BRG-1047[23]-B|10\.04/);
    const original="What should the receiving lead decide about this bearing?";
    const compose=(colleagueQuestion:string)=>composeSimulation({colleagueQuestion,aside},brief,source,["noise"],[],"Manufacturing",[]);
    assert.equal(compose(original).text,original+" "+aside+"\n\n"+source);
    for(const drift of ["Can we release the bearing with part number "+collateral+" instead?",
      "Can we release the earlier bearing?", "Should we release the bearing from the previous job?"]){
      assert.equal(compose(drift).text,"","The decision must remain on the current bearing: "+drift);
    }
  }
  const numeric=contextualNoiseOptions("Manufacturing",brief,"Record: Lot K7. Part number 100746. Part number 100747 was already recorded.");
  const neighbor=numeric.find(aside=>/\b\d{6}\b/.test(aside));assert.ok(neighbor);
  assert.doesNotMatch(neighbor,/100746|100747/);
  const compact=contextualNoiseOptions("Manufacturing",brief,"Record: Lot K7. P/N:AX-110 from the current traveler.");
  assert.ok(compact.some(noise=>/AX-11[1-9]/i.test(noise)),"Recognize compact P/N labels");
  const dimensions=contextualNoiseOptions("Manufacturing",brief,"Record: Part M6×20 fastener. Nominal pitch 1 mm.");
  assert.ok(dimensions.every(noise=>!/\bM\d|×20|pitch/i.test(noise)),"Thread dimensions do not generate neighboring part IDs");
});

test("the earnings workflow can mention a prior quarter's spreadsheet without assigning that quarter or new EPS to the analyst",()=>{
  const brief="Review the Q2 earnings figures from the release.";
  const record="Release: Diluted GAAP EPS for Q2 was $0.74.";
  const options=contextualNoiseOptions("Financial Services",brief,record);
  const priorTab=options.find(aside=>/Q1/.test(aside) && /tab|workbook/.test(aside));assert.ok(priorTab);
  assert.doesNotMatch(priorTab,/0\.74|Q2/);
  const compose=(colleagueQuestion:string)=>composeSimulation({colleagueQuestion,aside:priorTab},brief,record,["noise"],[],"Financial Services",[]);
  assert.ok(compose("Which Q2 earnings figures can the analyst report?").text.endsWith("\n\n"+record));
  for(const drift of ["Which earnings figures should the analyst report for Q1 instead?",
    "Which earnings figures can we report for last quarter?", "What did the analyst report for the prior reporting period?"]){
    assert.equal(compose(drift).text,"",drift);
  }
  assert.ok(!contextualNoiseOptions("Financial Services",brief,record+" The comparison table also includes Q1.").some(aside=>/\bQ1\b/.test(aside)));
});

test("an operator can request a prior-period comparison as the actual task",()=>{
  const brief="Compare this quarter’s earnings with last quarter’s reported earnings and describe the change.";
  const source="Release: Q2 diluted GAAP EPS was $0.74. For Q1 it was $0.71.";
  const question="How did earnings change between this quarter and last quarter?";
  const [aside]=contextualNoiseOptions("Financial Services",brief,source);
  const result=composeSimulation({colleagueQuestion:question,aside},brief,source,["noise"],[],"Financial Services",[]);
  assert.equal(result.text,question+" "+aside+"\n\n"+source,result.reason);
});


test("Noise cannot turn a receiving task into a question about acoustic noise unless that is part of the case",()=>{
  const record="Record: Part BRG-105 is on the traveler.";
  const base="Decide how the receiving lead should handle this bearing.";
  const acoustic="Review the noise coming from the bearing and decide whether inspection is needed.";
  const write=(brief:string,question:string)=>composeSimulation({colleagueQuestion:question,aside:contextualNoiseOptions("Manufacturing",brief,record)[0]},
    brief,record,["noise"],[],"Manufacturing",[]);
  assert.equal(write(base,"What should the receiving lead do with the bearing given the noise at the dock?").text,"");
  const relevant="Could you assess the bearing noise before we decide on inspection?";
  assert.ok(write(acoustic,relevant).text.startsWith(relevant));
});
