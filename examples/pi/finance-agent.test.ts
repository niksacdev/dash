import assert from "node:assert/strict";
import {once} from "node:events";
import {createServer} from "node:http";
import {test} from "node:test";
import {financeReleases, runFinance} from "./finance-agent.ts";
import type {PiObservation} from "./agent.ts";
import type {FinanceHandoffEvent} from "./finance-receipt.ts";
import {publicEvent} from "./owner-projection.ts";

interface ChatRequest {
  messages: {role: string; content?: string; tool_call_id?: string}[];
  tools: {function: {name: string}}[];
}
const cases = [
  {id:"AP-1001", expected:"prior_payment", status:"paid"},
  {id:"AP-1002", expected:"no_prior_payment", status:"open"},
  {id:"AP-1003", expected:"no_record", status:"missing"}
] as const;
test("a finance case crosses both independent Pi agents, including an absent record, direct reply and unusable child", async t => {
  let broken = false;
  const http = createServer(async (req,res) => {
    let body = "";
    for await (const buf of req) body += buf;
    const request: ChatRequest = JSON.parse(body);
    const tool = request.tools[0].function.name;
    const input = JSON.stringify(request.messages.filter(m => m.role === "user").map(m=>m.content));
    const result = request.messages.find(m => m.role === "tool");
    const id = /AP-100[123]/.exec(input)?.[0];
    const direct = input.includes("What is the review procedure?");
    const child = tool === "lookup_invoice";
    const model = "finance-fixture-model";
    const chunk = (delta:object, stop:string|null) => "data: "+JSON.stringify({id:"chatcmpl-1",object:"chat.completion.chunk",
      created:1,model,choices:[{index:0,delta,finish_reason:stop}]})+"\n\n";
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    if (direct || result) {
      let content = "Follow normal review procedures.";
      if (!direct) {
        if (child) {
          const recorded = cases.find(row => row.id === id);
          assert.ok(recorded && JSON.stringify(result?.content).includes(recorded.status));
          content = broken ? "unusable private child response" : JSON.stringify({invoiceId:id,finding:recorded.expected});
          if (!broken && id === "AP-1002") content = "```json\n"+content+"\n```";
        } else {
          assert.ok(JSON.stringify(result?.content).includes(broken ? "could not verify" : cases.find(row => row.id === id)!.expected));
          content = broken ? "Request reconciliation." : "Disposition based on "+JSON.stringify(result?.content);
        }
      }
      res.write(chunk({role:"assistant", content},null));
      res.write(chunk({}, "stop"));
    } else {
      res.write(chunk({role:"assistant",tool_calls:[{index:0,id:"reused-local-call",type:"function",
        function:{name:tool,arguments:JSON.stringify({invoice_id:id})}}]},null));
      res.write(chunk({}, "tool_calls"));
    }
    res.write("data: "+JSON.stringify({id:"chatcmpl-1",model,choices:[],usage:{prompt_tokens:10,completion_tokens:3,total_tokens:13}})+"\n\n");
    res.end("data: [DONE]\n\n");
  });
  http.listen(0,"127.0.0.1");
  await once(http,"listening");
  t.after(() => {http.closeAllConnections();http.close();});
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const oldUrl = process.env.DASH_PI_MODEL_URL, oldModel = process.env.DASH_PI_MODEL;
  process.env.DASH_PI_MODEL_URL = "http://127.0.0.1:"+address.port+"/v1";
  process.env.DASH_PI_MODEL = "finance-fixture-model";
  t.after(() => {
    if (oldUrl===undefined) delete process.env.DASH_PI_MODEL_URL; else process.env.DASH_PI_MODEL_URL=oldUrl;
    if (oldModel===undefined) delete process.env.DASH_PI_MODEL; else process.env.DASH_PI_MODEL=oldModel;
  });
  const [release] = await financeReleases();
  for (const sample of cases) {
    const events: (PiObservation|FinanceHandoffEvent)[] = [];
    const answer = await runFinance(release, "Review "+sample.id, AbortSignal.timeout(5000), e=>events.push(e));
    assert.ok(answer.output.includes(sample.expected));
    assert.equal(answer.usage?.input_tokens,40);
    const handoffs = events.filter(e=>e.event==="agent.handoff");
    assert.equal(handoffs.length,1);
    const observed = handoffs[0];
    assert.equal(observed.turn,1);
    assert.equal(observed.handoff.reply,sample.expected);
    assert.equal(observed.handoff.status,"completed");
    assert.deepEqual(observed.handoff.steps,[
      {kind:"input",invoiceId:sample.id},
      {kind:"model",turn:1,stopReason:"toolUse",requestedCallIds:["reused-local-call"],receivedCallIds:[]},
      {kind:"lookup",turn:1,callId:"reused-local-call",status:"started",invoiceId:sample.id},
      {kind:"lookup",turn:1,callId:"reused-local-call",status:sample.status,invoiceId:sample.id},
      {kind:"model",turn:2,stopReason:"stop",requestedCallIds:[],receivedCallIds:["reused-local-call"]}
    ]);
    assert.deepEqual(publicEvent(observed)?.event.handoff,observed.handoff);
    assert.ok(events.findIndex(e=>e.event==="tool.started") < events.indexOf(observed));
    assert.ok(events.findIndex(e=>e.event==="tool.completed") > events.indexOf(observed));
    assert.ok(events.some(e=>e.event==="model.completed" && e.turn===2 &&
      e.received_tool_results?.some(ref=>ref.tool==="delegate_ledger_review" && ref.callId===observed.tool_call_id && !ref.error)));
    assert.equal(publicEvent({...observed, handoff:{...observed.handoff,steps:[{kind:"private", text:"secret"}]}}),undefined);
  }
  broken = true;
  const failed: (PiObservation|FinanceHandoffEvent)[] = [];
  const answer=await runFinance(release, "Review AP-1001", AbortSignal.timeout(5000), e=>failed.push(e));
  assert.equal(answer.usage?.input_tokens,40);
  assert.equal(answer.output,"Request reconciliation.");
  assert.ok(failed.some(e=>e.event==="agent.handoff" && e.handoff.status==="failed" && e.handoff.failureReason==="invalid_reply" && !e.handoff.reply));
  assert.ok(failed.some(e=>e.event==="model.completed" && e.received_tool_results?.some(ref=>ref.error)));
  assert.ok(!JSON.stringify(failed).includes("unusable private child response"));
  const direct: (PiObservation|FinanceHandoffEvent)[] = [];
  await runFinance(release, "What is the review procedure?", AbortSignal.timeout(5000), e=>direct.push(e));
  assert.ok(direct.every(e=>e.event!=="agent.handoff"));
});
