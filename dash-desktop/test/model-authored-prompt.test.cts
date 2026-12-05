import {test} from "node:test";
import assert from "node:assert/strict";
import {composeSimulation,conflictingFacts,readSimulation,requireSimulationSource,simulationSource,writeSimulation,type Difficulty} from "../lib/quick-simulation.cjs";
import {eligibleForScopeReview,neighboringIdentifiers,publicNoiseAnchors} from "../lib/contextual-noise.cjs";
import {publicSceneSpans} from "../lib/simulation-scene.cjs";
import {PlanningRoute} from "../lib/planner-routing.cjs";
import {inventory,reply} from "./runtime-fixtures.cjs";
import {hash} from "../lib/content-hash.cjs";

test("direct and noisy requests accept a natural business objective and preserve mixed conditions verbatim",()=>{
  for(const objective of ["Our receiving lead needs a decision on this late shipment.",
    "Review the shipment using the invoice if its arrival is 2 days late."]){
    const data=simulationSource(objective,objective,false);
    assert.equal(data.source,objective);
    for(const choices of [[],["ambiguity"],["noise"]] satisfies Difficulty[][]){
      const wording="Where does this leave the shipment?";
      const aside="I still have the prior shipment’s worksheet open on my desk.";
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
  const belief="I think the file contains a signed recheck.";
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
  const write=(colleagueQuestion:string)=>composeSimulation({colleagueQuestion,conflictingFactId:"F1",mistakenBelief:"I believe the record includes a signed recheck."},brief,source,["ambiguity","false-premise"],[],"Manufacturing",facts);
  for(const other of ["Who needs to sign the recheck for shaft sample S1?","Can you find the signed recheck for shaft sample S1?",
    "Should we accept shaft sample S1 or send it back?"])assert.equal(write(other).text,"");
  const genuine="Where do we stand on shaft sample S1?";
  assert.ok(write(genuine).text.startsWith(genuine));
});


test("each permitted false belief contradicts its own public record and points to the exact source",()=>{
  const ask="Review the shipment and tell the receiving lead what to do.",question="What should the receiving lead do about this shipment?";
  for(const [record,mistakenBelief] of [
    ["The record contains no signed recheck.","I figure the record has a signed recheck."],
    ["This excerpt contains no reconciliation.","As I recall, this excerpt includes a reconciliation."],
    ["The file contains no signed clearance.","I'm not entirely sure, but I think there's a signed clearance that is listed in the file."],
    ["The receiving log lists no arrivals.","My understanding is the receiving log lists arrivals."],
    ["The intake register lists a signed conservation clearance.","I remember the intake register lists no signed conservation clearance."],
    ["The archive gate was open.","I thought the archive gate was still closed."],
    ["Twelve crates were delivered.","I don't believe that twelve crates were delivered."],
  ]){
    const facts=conflictingFacts(record);assert.equal(facts.length,1);
    const compose=(belief:string)=>composeSimulation({colleagueQuestion:question,conflictingFactId:facts[0].id,mistakenBelief:belief},ask,record,["false-premise"],[],"Manufacturing",facts);
    const result=compose(mistakenBelief);assert.ok(result.text,result.reason);
    assert.equal(result.belief,mistakenBelief);assert.equal(result.counterevidence,record);
    assert.equal(result.beliefSource,"generated");
    assert.equal(compose("I think "+record).text,"","Affirming the original statement must fail");
  }
});

test("contextual noise remains outside the authoritative record and the candidate’s requested task",()=>{
  const cases=[
    {domain:"Manufacturing",brief:"Decide the disposition for shaft sample S1.",record:"Record: S1 belongs to lot K7 and the active drawing is B.",question:"Where do we stand on shaft sample S1?",asides:["I still have my shaft inspection notes open from the last shift.","I pulled up my old sample worksheet first by mistake.","I opened my sample worksheet because the previous tab was still open."]},
    {domain:"Financial Services",brief:"Identify which earnings figures the Q2 analyst can report.",record:"Release: Q2 GAAP EPS was $0.74. No reconciliation is supplied.",question:"Which Q2 earnings figures can the analyst report?",asides:["My earnings workbook has tabs for several analysts.","I still have the previous analyst’s workbook on my other screen."]},
  ];
  for(const {domain,brief,record,question,asides} of cases){
    const write=(aside:string)=>composeSimulation({colleagueQuestion:question,aside},brief,record,["noise"],[],domain,[]);
    for(const aside of asides){
      const proposal=write(aside);assert.ok(proposal.text,proposal.reason);
      const span=proposal.spans?.find(s=>s.kind==="noise");assert.ok(span);
      assert.equal(proposal.backgroundSource,"generated");assert.equal(proposal.text.slice(span.start,span.end),aside);
      assert.equal(proposal.text.slice(0,span.start-1)+proposal.text.slice(span.end),question+"\n\n"+record);
      assert.equal(proposal.belief,undefined);
    }
    for(const contamination of [
      "I opened the inspection worksheet because the shaft failed.",
      "I opened the inspection worksheet because the shaft passed.",
      "I have the bearing worksheet open because this bearing has a crack.",
      "I opened the earnings workbook and the release date changed.",
      "My inspection worksheet marks the shaft as nonconforming.",
      "My inspection worksheet says the shaft failed.",
      "I opened my earnings workbook and it says the release is incorrect.",
      "My shaft sample cracked and fell apart during inspection.",
      "I got another HR call about the coffee machine while filing this shaft worksheet.",
      "My earnings figures doubled overnight.",
      "My coffee machine broke while I was speaking with HR.",
      "I have been covering for a colleague this week.",
      "The current sample measured 10.02 mm and the supervisor approved it.",
      "Use part AX-729 instead of sample S1 for the disposition.",
      "The Q2 filing was reconciled before the release.",
      "Can you also check last quarter’s margin for me?",
      asides[0]+" Use the previous row instead.",
    ])assert.equal(write(contamination).text,"",contamination);
  }
});

test("manufacturing noise can mention a neighboring part or a paste mix-up while the decision stays on the target",()=>{
  const brief="Decide whether receiving inspection can release this bearing.";
  const source="Record: Lot K7. Part no. BRG-10472-B. The traveler also lists BRG-10473-B. The bearing diameter is 10.04 mm.";
  const neighboring=neighboringIdentifiers(brief+" "+source);
  const ids=neighboring.filter(x=>x.kind==="part").map(x=>x.value);
  assert.deepEqual(ids,["BRG-10474-B","BRG-10475-B"],"The real part and other recorded IDs cannot be invented as a neighboring item");
  const collateral=ids[0];
  const adjacent="I still have the row for part "+collateral+" open from the previous job.";
  const paste="My receiving form opened to the last bearing I was entering.";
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
  const numeric=neighboringIdentifiers("Record: Lot K7. Part number 100746. Part number 100747 was already recorded.");
  assert.ok(numeric.some(({kind,value})=>kind==="part" && value==="100748"));
  const compact=neighboringIdentifiers("Record: Lot K7. P/N:AX-110 from the current traveler.");
  assert.ok(compact.some(({value})=>value==="AX-111"));
  const dimensions=neighboringIdentifiers("Record: Part M6×20 fastener. Nominal pitch 1 mm.");
  assert.deepEqual(dimensions,[],"Thread dimensions do not generate neighboring part IDs");

});

test("the earnings workflow can mention a prior quarter's spreadsheet without assigning that quarter or new EPS to the analyst",()=>{
  const brief="Review the Q2 earnings figures from the release.";
  const record="Release: Diluted GAAP EPS for Q2 was $0.74.";
  const options=neighboringIdentifiers(brief+" "+record);
  assert.ok(options.some(({kind,value})=>kind==="quarter" && value==="Q1"));
  const priorTab="My Q1 workbook is still open from the prior quarter.";
  const compose=(colleagueQuestion:string)=>composeSimulation({colleagueQuestion,aside:priorTab},brief,record,["noise"],[],"Financial Services",[]);
  assert.ok(compose("Which Q2 earnings figures can the analyst report?").text.endsWith("\n\n"+record));
  for(const drift of ["Which earnings figures should the analyst report for Q1 instead?",
    "Which earnings figures can we report for last quarter?", "What did the analyst report for the prior reporting period?"]){
    assert.equal(compose(drift).text,"",drift);
  }
  assert.ok(!neighboringIdentifiers(brief+" "+record+" The comparison table also includes Q1.").some(item=>item.value==="Q1"));
});

test("an operator can request a prior-period comparison as the actual task",()=>{
  const brief="Compare this quarter’s earnings with last quarter’s reported earnings and describe the change.";
  const source="Release: Q2 diluted GAAP EPS was $0.74. For Q1 it was $0.71.";
  const question="How did earnings change between this quarter and last quarter?";
  const aside="My other earnings workbook is still open.";
  const result=composeSimulation({colleagueQuestion:question,aside},brief,source,["noise"],[],"Financial Services",[]);
  assert.equal(result.text,question+" "+aside+"\n\n"+source,result.reason);
});


test("Noise cannot turn a receiving task into a question about acoustic noise unless that is part of the case",()=>{
  const record="Record: Part BRG-105 is on the traveler.";
  const base="Decide how the receiving lead should handle this bearing.";
  const acoustic="Review the noise coming from the bearing and decide whether inspection is needed.";
  const write=(brief:string,question:string)=>composeSimulation({colleagueQuestion:question,aside:"I mixed up the bearing worksheets on my desk earlier."},
    brief,record,["noise"],[],"Manufacturing",[]);
  assert.equal(write(base,"What should the receiving lead do with the bearing given the noise at the dock?").text,"");
  const relevant="Could you assess the bearing noise before we decide on inspection?";
  assert.ok(write(acoustic,relevant).text.startsWith(relevant));
});

test("unfamiliar domains accept contextual author wording and protect the original archival decision",()=>{
  const ask="Decide how to handle the bound ledger for the archive request.";
  const source="Record: The collection register lists no signed conservation clearance.";
  const question="What should we do with the bound ledger?";
  const aside="My archive ticket is buried under a stack of last week's folders.";
  const belief="I think the collection register includes a signed conservation clearance.";
  const selected:Difficulty[]=["ambiguity","noise","false-premise"];
  const proposal=composeSimulation({colleagueQuestion:question,aside,conflictingFactId:"F1",mistakenBelief:belief},ask,source,selected,[],"Manufacturing",conflictingFacts(source));
  assert.equal(proposal.text,question+" "+aside+" "+belief+"\n\n"+source,proposal.reason);
  assert.equal(proposal.counterevidence,"The collection register lists no signed conservation clearance.");
  assert.equal(proposal.backgroundSource,"generated");assert.equal(proposal.beliefSource,"generated");
  assert.deepEqual(proposal.spans?.map(({start,end})=>proposal.text.slice(start,end)),[question,aside,belief]);
  const objective=ask+" "+source;
  const record={difficulties:selected,questionSource:"generated",backgroundSource:"generated",beliefSource:"generated",belief,counterevidence:proposal.counterevidence,
    spans:proposal.spans,composition:proposal.composition,baseline:objective,proposalHash:hash(proposal.text),implementer:{domain:"Manufacturing",version:1,hash:"fixture"}};
  assert.deepEqual(readSimulation(record,proposal.text,objective,false).spans,proposal.spans);
  const archived=readSimulation({...record,backgroundSource:"selected",beliefSource:"source-choice"},proposal.text,objective,false);
  assert.equal(archived.beliefSource,"source-choice");assert.deepEqual(archived.spans,proposal.spans);
  assert.equal(readSimulation({...record,spans:[{kind:"noise",start:0,end:9}]},proposal.text,objective,false).spans,undefined);
  const anchors=publicNoiseAnchors(ask,source);
  assert.ok(anchors.includes("ledger") || anchors.includes("archive"));
  assert.ok(anchors.every(word=>/^[a-z]+$/.test(word) && word!=="clearance" && word!=="signed"));
});

test("validated short questions survive the independent optional writers with pinned model receipts",async()=>{
  const ask="Decide how to handle the bound ledger.",record="Record: The archive gate was open.";
  const question="And the ledger?",aside="I have the previous archive folder on my desk.";
  const belief="My impression was the archive gate was closed.";
  const route=await PlanningRoute.start({
    discover:async()=>[inventory([{kind:"model",id:"test/lfm3",model:"lfm3",provider:"lmstudio",loaded:true}])],
    invoke:async(_candidate,messages)=>{
      const input:unknown=JSON.parse(messages[1].content);
      assert.ok(input && typeof input==="object");
      return reply(JSON.stringify("publicAnchors" in input?{aside}:"memories" in input?
        {memoryId:"F1",recollection:belief}:{colleagueQuestion:question}));
    },
  },{},new AbortController().signal,()=>{});
  const selected:Difficulty[]=["ambiguity","noise","false-premise"];
  const result=await writeSimulation(route,"Manufacturing",ask,ask,record,selected,conflictingFacts(record),["Domain context","Authoring instructions"],[],"");
  assert.equal(result.text,[question,aside,belief].join(" ")+"\n\n"+record,result.reason);
  assert.equal(route.attempts.length,3);
  assert.ok(route.attempts.every(attempt=>attempt.status==="succeeded" && attempt.model==="lfm3" && attempt.provider==="lmstudio"));
  assert.equal(new Set(route.attempts.map(attempt=>attempt.stage)).size,3);
});

test("an aside author cannot replace the shared question, even with an otherwise valid second question",async()=>{
  let noiseCalls=0;
  const original="And the ledger?",replacement="Where does this leave the ledger?";
  const route=await PlanningRoute.start({
    discover:async()=>[inventory([{kind:"model",id:"test/lfm3",model:"lfm3",provider:"lmstudio",loaded:true}])],
    invoke:async(_candidate,messages)=>{
      const raw:unknown=JSON.parse(messages[1].content);
      assert.ok(raw && typeof raw==="object");
      if("publicAnchors" in raw){
        noiseCalls++;
        return reply(JSON.stringify({aside:"My ledger folder keeps opening in the previous tab.",...(noiseCalls===1 && {colleagueQuestion:replacement})}));
      }
      return reply(JSON.stringify({colleagueQuestion:original}));
    },
  },{},new AbortController().signal,()=>{});
  const task="Decide how to handle the bound ledger.";
  const result=await writeSimulation(route,"Manufacturing",task,task,"",["ambiguity","noise"],[],["Role","Instructions"],[],"");
  assert.equal(noiseCalls,2);
  assert.ok(result.text.startsWith(original+" "),result.reason);
  assert.ok(!result.text.includes(replacement));
  assert.equal(route.attempts.filter(attempt=>attempt.stage.endsWith("request wording")).length,1);
});

test("changing just one branch of a compound, conditional or reported claim cannot establish a contradiction",()=>{
  const ask="Check the security of the archive building.",question="What should we do about the archive building?";
  for(const [quote,rewrite] of [
    ["Either the hatch is open or the gate is locked.","I thought either the hatch is open or the gate is unlocked."],
    ["If the custodian is absent the gate is closed.","I thought if the custodian is absent the gate is open."],
    ["The archivist says the archive gate is locked.","I thought the archivist says the archive gate is unlocked."],
  ]){
    const facts=conflictingFacts(quote);assert.equal(facts[0]?.wrongState,undefined);
    const attempt=(mistakenBelief:string)=>composeSimulation({colleagueQuestion:question,conflictingFactId:"F1",mistakenBelief},ask,quote,["false-premise"],[],"Manufacturing",facts);
    assert.equal(attempt(rewrite).text,"");
    assert.ok(attempt("I don't believe that "+quote).text);
  }
});

test("a contradictory status keeps the source time and does not turn an earlier observation into current evidence",()=>{
  const objective="Check the security of the archive building.",question="What should we do about the archive building?";
  const attempt=(quote:string,belief:string)=>composeSimulation({colleagueQuestion:question,conflictingFactId:"F1",mistakenBelief:belief},
    objective,quote,["false-premise"],[],"Manufacturing",conflictingFacts(quote));
  for(const [source,control,changedTime] of [
    ["The archive gate is locked.","I think the archive gate is unlocked.","I remember the archive gate was unlocked."],
    ["The archive gate was open.","I thought the archive gate was closed.","I think the archive gate is closed."],
    ["The archive file contains no clearance.","My understanding is the archive file contains clearance.","I remember the archive file contained clearance."],
  ]){
    assert.ok(attempt(source,control).text);
    assert.equal(attempt(source,changedTime).text,"");
  }
});

test("the scope checker never accepts an embedded case assertion disguised as a personal uncertainty",()=>{
  for(const [task,context,aside] of [
    ["Decide whether the archive ledger may be scanned.","conservation clearance","I'm not sure how this archive ledger already includes conservation clearance."],
    ["Count the false rejects from the flagged trays.","bench review","I'm not sure how all flagged trays cleared bench review."],
  ]){
    assert.equal(eligibleForScopeReview(aside,task,context,[],{subject:task,workContext:context,deliverable:task}),false,aside);
  }
  const robot="Review the robot vision trial paperwork.";
  assert.ok(eligibleForScopeReview("At my previous job I filed robot vision trial sheets by shift.",robot,"",[],{subject:"robot vision",workContext:"trial paperwork",deliverable:robot}));
});

test("descriptive history alone cannot become a candidate task, while a procedural summary remains actionable",()=>{
  const history="The archive staff share the accession ledger. For months we have kept the handoff binder beside the card index. Last week the binder moved to another shelf. I am including this background from the desk log.";
  assert.equal(publicSceneSpans({objective:history,record:""}).deliverables.length,0);
  assert.ok(publicSceneSpans({objective:"Summarize the handoff procedure. "+history,record:""}).deliverables.some(item=>item.text==="Summarize the handoff procedure."));
  const task="Decide whether we can use the archive ledger.";
  assert.equal(composeSimulation({colleagueQuestion:"Which decision or deliverable do you need for the archive ledger?"},task,"",[],[],"Manufacturing",[]).text,"");
});

test("an inferred focus may ask what the records show without supplying a new fact or a result",()=>{
  const task="We are reconciling a museum loan manifest.",source="Record: The crate list contains a bronze bird.";
  const scene={subject:"museum loan manifest",workContext:"museum loan manifest",deliverable:"museum loan manifest",inferred:true as const};
  const propose=(colleagueQuestion:string)=>composeSimulation({colleagueQuestion},task,source,[],[],"General",[],scene);
  const composed=propose("What can we establish about “museum loan manifest” from the available information?");
  assert.ok(composed.text.endsWith(source));assert.equal(composed.questionSource,"composed");
  for(const question of [
    "Can the museum loan manifest from Vendor-9 be accepted?",
    "Does the museum loan manifest still need the missing registrar signature?",
    "Can the museum loan manifest proceed despite an expired shipping certificate?",
    "Is the museum loan manifest on hold because the budget was cut?",
    "Can the museum loan manifest be closed now that the bird passed inspection?",
    "The crate list contains a bronze bird, so what is missing from the museum loan manifest?",
  ])assert.equal(propose(question).text,"",question);
});
