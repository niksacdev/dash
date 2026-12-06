import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {createServer,type Server} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {app} from "electron";
import {z} from "zod";

const profile=mkdtempSync(join(tmpdir(),"dash-effect-compatibility-"));
app.setPath("userData",profile);
app.dock?.hide();

const object=z.record(z.string(),z.unknown());
function records(payloads:unknown[],resources:string,scopes:string,items:string):unknown[] {
  return payloads.flatMap(payload=>object.array().parse(object.parse(payload)[resources]))
    .flatMap(resource=>object.array().parse(resource[scopes]))
    .flatMap(scope=>z.array(z.unknown()).parse(scope[items]));
}
function stopReceiver(server:Server):Promise<void> {
  if(!server.listening)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    server.close(error=>error?reject(error):resolve());
    server.closeAllConnections();
  });
}

async function verify() {
  await app.whenReady();
  const [{Effect,Layer,Metric},{FetchHttpClient},{Otlp}]=await Promise.all([
    import("effect"),import("effect/http"),import("effect/observability"),
  ]);
  const signals=new Map<string,unknown[]>([["/v1/traces",[]],["/v1/logs",[]],["/v1/metrics",[]]]);
  const receiver=createServer(async (req,res)=>{
    const payloads=signals.get(req.url ?? "");
    if(req.method!=="POST" || !payloads){res.writeHead(404).end();return;}
    try {
      const chunks:Buffer[]=[];
      let size=0;
      for await(const chunk of req){
        assert.ok(Buffer.isBuffer(chunk));
        size+=chunk.length;
        assert.ok(size<=1024*1024,"Synthetic OTLP request exceeded 1 MiB.");
        chunks.push(chunk);
      }
      const payload:unknown=JSON.parse(Buffer.concat(chunks).toString("utf8"));
      payloads.push(payload);
      res.writeHead(200,{"Content-Type":"application/json"}).end("{}");
    }catch{res.writeHead(400).end();}
  });
  const filename=join(profile,"checkpoints.sqlite");
  const db=new DatabaseSync(filename);
  try {
    receiver.listen(0,"127.0.0.1");
    await once(receiver,"listening");
    const address=receiver.address();
    assert.ok(address && typeof address==="object");
    const layer=Otlp.layerJson({
      baseUrl:"http://127.0.0.1:"+address.port,resource:{serviceName:"dash-framework-check"},
      maxBatchSize:32,maxQueueSize:64,concurrency:1,shutdownTimeout:"5 seconds",loggerMergeWithExisting:false,
    }).pipe(Layer.provide(FetchHttpClient.layer));
    db.exec("CREATE TABLE cases(id TEXT PRIMARY KEY, outcome TEXT NOT NULL)");
    const insert=db.prepare("INSERT INTO cases VALUES(?,?)");
    const counter=Metric.counter("dash.case.saved");
    const checkpoint=(id:string,outcome:string)=>Effect.gen(function*(){
      yield* Effect.sync(()=>insert.run(id,outcome));
      yield* Effect.yieldNow;
      yield* Effect.logInfo("Case saved");
      yield* Metric.update(counter,1);
    }).pipe(Effect.annotateLogs({case_id:id}),Effect.withSpan("sqlite.checkpoint"),Effect.withSpan("eval."+id));

    await Effect.runPromise(Effect.all([checkpoint("one","release"),checkpoint("two","hold")],
      {concurrency:2}).pipe(Effect.provide(layer)));
    const spans=z.array(z.object({name:z.string(),traceId:z.string().min(1),spanId:z.string().min(1),
      parentSpanId:z.string().optional()})).parse(records(signals.get("/v1/traces") ?? [],"resourceSpans","scopeSpans","spans"));
    const logs=z.array(z.object({body:z.object({stringValue:z.literal("Case saved")}),traceId:z.string(),spanId:z.string(),
      attributes:z.array(z.object({key:z.string(),value:z.object({stringValue:z.string().optional()})}))}))
      .parse(records(signals.get("/v1/logs") ?? [],"resourceLogs","scopeLogs","logRecords"));
    const metrics=records(signals.get("/v1/metrics") ?? [],"resourceMetrics","scopeMetrics","metrics").map(metric=>object.parse(metric));
    for(const id of ["one","two"]){
      const parent=spans.find(span=>span.name==="eval."+id);
      assert.ok(parent,"Missing root span for "+id);
      const child=spans.find(span=>span.name==="sqlite.checkpoint" && span.parentSpanId===parent.spanId && span.traceId===parent.traceId);
      assert.ok(child,"Missing checkpoint span for "+id);
      const log=logs.find(row=>row.attributes.some(attr=>attr.key==="case_id" && attr.value.stringValue===id));
      assert.ok(log,"Missing annotated log for "+id);
      assert.equal(log.traceId,parent.traceId);assert.equal(log.spanId,child.spanId);
    }
    assert.equal(logs.length,2);assert.equal(new Set(logs.map(log=>log.traceId)).size,2);
    const metric=metrics.find(item=>item.name==="dash.case.saved");
    const sum=z.object({dataPoints:z.array(z.object({asDouble:z.number().optional(),
      asInt:z.union([z.string().regex(/^\d+$/),z.number()]).optional()})).length(1)}).parse(metric?.sum);
    const [point]=sum.dataPoints;
    assert.equal(Number(point.asDouble ?? point.asInt),2);
    await stopReceiver(receiver);
    await Effect.runPromise(checkpoint("three","review").pipe(Effect.provide(layer)));
  }finally {
    db.close();
    await stopReceiver(receiver);
  }
  const reopened=new DatabaseSync(filename,{readOnly:true});
  try {
    const outcomes=reopened.prepare("SELECT id,outcome FROM cases ORDER BY id").all().map(row=>[row.id,row.outcome]);
    assert.deepEqual(outcomes,[["one","release"],["three","review"],["two","hold"]]);
  }finally{reopened.close();}
  console.log("Effect compatibility passed in Electron "+process.versions.electron+" on "+process.platform+
    " with two correlated traces, a counter of two and three reopened SQLite checkpoints.");
}

// A stalled exporter or Electron shutdown must eventually fail the smoke on every CI host.
const deadline=setTimeout(()=>{console.error("Electron compatibility smoke timed out.");app.exit(1);},60000);
app.once("quit",()=>{
  clearTimeout(deadline);
  try{rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
  catch(error){console.error("Could not remove the temporary Electron profile.",error);}
});
void verify().then(()=>app.quit()).catch(error=>{console.error(error);app.exit(1);});
