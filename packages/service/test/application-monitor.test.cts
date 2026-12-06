import assert from "node:assert/strict";
import {createServer,type Server} from "node:http";
import {once} from "node:events";
import test from "node:test";
import {setTimeout as delay} from "node:timers/promises";
import {z} from "zod";
import {ApplicationMonitor} from "../lib/application-monitor.cjs";

const object=z.record(z.string(),z.unknown());
function items(payloads:unknown[],resources:string,scopes:string,entries:string):unknown[] {
  return payloads.flatMap(p=>z.array(object).parse(object.parse(p)[resources]))
    .flatMap(r=>z.array(object).parse(r[scopes]))
    .flatMap(s=>z.array(z.unknown()).parse(s[entries]));
}
async function listen(server:Server):Promise<string> {
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const address=server.address();
  assert.ok(address && typeof address==="object");
  return "http://127.0.0.1:"+address.port;
}
async function close(server:Server):Promise<void> {
  if(!server.listening)return;
  const stopped=once(server,"close");
  server.close();
  server.closeAllConnections();
  await stopped;
}

test("local counts and parentage preserve sync timing, concurrent promises, exceptions and cancellation",async()=>{
  const monitor=new ApplicationMonitor();
  const sentinel={private:"TEST_PRIVATE_VALUE"};
  const error=new Error("TEST_PRIVATE_ERROR");
  let unblock!:()=>void;
  const gate=new Promise<void>(resolve=>{unblock=resolve;});
  const one=monitor.async("run.execute",async()=>{
    try {await gate;return monitor.sync("case.checkpoint",()=>sentinel);}
    finally {monitor.sync("expert.review",()=>undefined,()=>{throw error;});}
  });
  const two=monitor.async("run.execute",async()=>{await gate;throw error;});
  assert.equal(monitor.snapshot().rows.find(r=>r.operation==="run.execute")?.active,2);
  unblock();
  assert.equal(await one,sentinel);
  await assert.rejects(two,e=>e===error);
  assert.throws(()=>monitor.sync("run.admit",()=>{throw error;}),e=>e===error);
  const signal=AbortSignal.abort();
  await assert.rejects(monitor.async("model.infer",async()=>{throw error;},undefined,signal),e=>e===error);
  assert.equal(monitor.sync("grader.evaluate",()=>null,()=> "failed"),null);
  const snapshot=monitor.snapshot();
  const run=snapshot.rows.find(r=>r.operation==="run.execute")!;
  assert.deepEqual([run.active,run.completed,run.failed],[0,1,1]);
  assert.equal(snapshot.rows.find(r=>r.operation==="model.infer")?.canceled,1);
  assert.equal(snapshot.rows.find(r=>r.operation==="grader.evaluate")?.failed,1);
  const successful=snapshot.recent.find(e=>e.operation==="run.execute" && e.outcome==="success")!;
  assert.equal(snapshot.recent.find(e=>e.operation==="case.checkpoint")?.parent,successful.sequence);
  assert.doesNotMatch(JSON.stringify(snapshot),/TEST_PRIVATE/);
  for(let i=0;i<80;i++)monitor.sync("catalog.refresh",()=>true);
  assert.equal(monitor.snapshot().recent.length,64);
  assert.equal(monitor.snapshot().rows.find(r=>r.operation==="catalog.refresh")?.completed,80);
  await monitor.stop();
});

test("collector activation rejects credentials, query strings, fragments and public plaintext",async()=>{
  for(const endpoint of ["https://TOKEN@host","https://host/path?TOKEN","https://host/#TOKEN","http://example.com","file:///tmp/private"]){
    const monitor=new ApplicationMonitor();
    await monitor.start({endpoint});
    assert.equal(monitor.snapshot().exportStatus,"invalid");
    assert.doesNotMatch(JSON.stringify(monitor.snapshot()),/TOKEN|example\.com|private/);
    await monitor.stop();
  }
});

test("opted-in exporter correlates all three signals without private inputs, errors, registry or ambient resources",async()=>{
  const received=new Map<string,unknown[]>();
  const server=createServer((req,res)=>{
    let text="";
    req.on("data",chunk=>{text+=chunk;});
    req.on("end",()=>{
      const payload=JSON.parse(text) as unknown;
      const path=req.url!;
      const list=received.get(path) ?? [];
      list.push(payload);
      received.set(path,list);
      res.writeHead(200,{"content-type":"application/json"}).end("{}");
    });
  });
  const endpoint=await listen(server);
  const monitor=new ApplicationMonitor();
  const previous=process.env.OTEL_RESOURCE_ATTRIBUTES;
  process.env.OTEL_RESOURCE_ATTRIBUTES="private_source=TEST_PRIVATE_ENV";
  try {
    const {Effect,Metric}=await import("effect");
    await Effect.runPromise(Metric.update(Metric.counter("TEST_PRIVATE_GLOBAL_METRIC"),1));
    await monitor.start({endpoint});
    assert.equal(monitor.snapshot().exportStatus,"enabled");
    const error=new Error("TEST_PRIVATE_PROVIDER_ERROR");
    await monitor.async("run.execute",async()=>{
      assert.throws(()=>monitor.sync("case.checkpoint",()=>{throw error;}),e=>e===error);
      await monitor.async("model.infer",async()=>{await delay(8);return "TEST_PRIVATE_ANSWER";});
    });
    await monitor.stop();
    const spans=z.array(z.object({name:z.string(),spanId:z.string(),traceId:z.string(),parentSpanId:z.string().optional(),status:z.object({code:z.number()}),
      attributes:z.array(z.object({key:z.string(),value:z.object({stringValue:z.string().optional()})}))})).parse(
      items(received.get("/v1/traces") ?? [],"resourceSpans","scopeSpans","spans"));
    const parent=spans.find(s=>s.name==="run.execute")!;
    assert.ok(parent);
    const failed=spans.find(s=>s.name==="case.checkpoint")!;
    assert.ok(failed);
    assert.equal(monitor.snapshot().recent.find(e=>e.operation==="case.checkpoint")?.traceId,failed.traceId);
    assert.equal(monitor.snapshot().recent.find(e=>e.operation==="case.checkpoint")?.spanId,failed.spanId);
    assert.equal(failed.traceId,parent.traceId);
    assert.equal(failed.parentSpanId,parent.spanId);
    assert.equal(failed.status.code,2);
    assert.equal(failed.attributes.find(a=>a.key==="dash.outcome")?.value.stringValue,"failed");
    const logs=z.array(object).parse(items(received.get("/v1/logs") ?? [],"resourceLogs","scopeLogs","logRecords"));
    assert.ok(logs.some(log=>log.traceId===failed.traceId && log.spanId===failed.spanId));
    const metrics=z.array(object).parse(items(received.get("/v1/metrics") ?? [],"resourceMetrics","scopeMetrics","metrics"));
    assert.ok(metrics.some(metric=>metric.name==="dash.operation.count"));
    assert.ok(metrics.some(metric=>metric.name==="dash.operation.duration_ms"));
    assert.doesNotMatch(JSON.stringify([...received]),/TEST_PRIVATE|127\.0\.0\.1|node_modules/);
  } finally {
    if(previous===undefined)delete process.env.OTEL_RESOURCE_ATTRIBUTES;
    else process.env.OTEL_RESOURCE_ATTRIBUTES=previous;
    await monitor.stop();
    await close(server);
  }
});

test("collector redirects cannot forward operations, and shutdown is bounded against a hanging collector",async()=>{
  let forwarded=0;
  const other=createServer((_req,res)=>{forwarded++;res.end("{}");});
  const destination=await listen(other);
  let received=0;
  const server=createServer((req,res)=>{
    received++;
    if(req.url==="/v1/logs")res.writeHead(307,{location:destination}).end();
    // Leave remaining exporter requests pending to exercise abort and shutdown.
  });
  const monitor=new ApplicationMonitor();
  try {
    await monitor.start({endpoint:await listen(server)});
    let applications=0;
    monitor.sync("case.checkpoint",()=>{applications++;});
    const started=performance.now();
    await Promise.all([monitor.stop(),monitor.stop()]);
    assert.ok(performance.now()-started<3000,"telemetry blocked application shutdown");
    assert.equal(applications,1);
    assert.ok(received>0);
    assert.equal(forwarded,0);
  } finally {await monitor.stop();await close(server);await close(other);}
});


test("local sink failures are isolated from SQLite-style synchronous actions and caller errors",async()=>{
  const monitor=new ApplicationMonitor();
  const sentinel=new Error("TEST_PRIVATE_CHECKPOINT");
  let writes=0;
  let closes=0;
  await monitor.start({endpoint:"",sink:{available:true,dropped:0,
    write(event){writes++;assert.doesNotMatch(JSON.stringify(event),/TEST_PRIVATE/);throw new Error("file unavailable");},
    async close(){closes++;throw new Error("close failed");},
  }});
  assert.throws(()=>monitor.sync("case.checkpoint",()=>{throw sentinel;}),e=>e===sentinel);
  assert.equal(monitor.snapshot().localPersistence,"unavailable");
  assert.equal(monitor.snapshot().localDropped,1);
  assert.equal(writes,1);
  assert.equal(monitor.sync("case.checkpoint",()=>42),42);
  await Promise.all([monitor.stop(),monitor.stop()]);
  assert.equal(closes,1);
});


test("the app stays local when only a generic OTEL destination is configured",async()=>{
  const server=createServer((_req,res)=>{requests++;res.end("{}");});
  let requests=0;
  const monitor=new ApplicationMonitor();
  const appValue=process.env.DASH_OTLP_ENDPOINT;
  const genericValue=process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  try {
    delete process.env.DASH_OTLP_ENDPOINT;
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT=await listen(server);
    await monitor.start();
    monitor.sync("case.checkpoint",()=>undefined);
    assert.equal(monitor.snapshot().exportStatus,"local");
    await monitor.stop();
    assert.equal(requests,0);
  } finally {
    if(appValue===undefined)delete process.env.DASH_OTLP_ENDPOINT;
    else process.env.DASH_OTLP_ENDPOINT=appValue;
    if(genericValue===undefined)delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    else process.env.OTEL_EXPORTER_OTLP_ENDPOINT=genericValue;
    await close(server);
  }
});

test("an export burst counts dropped records and preserves every application completion",async()=>{
  const server=createServer((req,res)=>{req.resume();res.end("{}");});
  const monitor=new ApplicationMonitor();
  try {
    await monitor.start({endpoint:await listen(server)});
    for(let i=0;i<300;i++)monitor.sync("case.checkpoint",()=>i);
    const snapshot=monitor.snapshot();
    assert.ok(snapshot.dropped>=44);
    assert.equal(snapshot.rows.find(r=>r.operation==="case.checkpoint")?.completed,300);
  } finally {await monitor.stop();await close(server);}
});

test("queue delay stays in four local limit buckets with no identifiers or operation export",()=>{
  const monitor=new ApplicationMonitor();
  monitor.recordCaseQueueWait(2,13);monitor.recordCaseQueueWait(2,17);
  monitor.recordCaseQueueWait(1,0);monitor.recordCaseQueueWait(0,20);monitor.recordCaseQueueWait(5,20);
  monitor.recordCaseQueueWait(2,Number.POSITIVE_INFINITY);
  const snapshot=monitor.snapshot();
  assert.deepEqual(snapshot.caseQueue,[{limit:2,samples:2,totalWaitMs:30,maxWaitMs:17},{limit:1,samples:1,totalWaitMs:0,maxWaitMs:0}]);
  assert.equal(snapshot.recent.length,0);
  snapshot.caseQueue[0].samples=321;
  assert.equal(monitor.snapshot().caseQueue?.[0].samples,2);
});
