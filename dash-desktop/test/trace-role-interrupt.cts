// Isolated child used to verify loss of the whole reviewer process while its next model call is pending.
import {Bench} from "../lib/bench.cjs";
import {TraceReviewWorker} from "../lib/trace-review-worker.cjs";
import type {TraceReviewerReceipt} from "../lib/trace-reviewers.cjs";
import {setTimeout as wait} from "node:timers/promises";

const [file,run,trace]=process.argv.slice(2);
if(!file || !run || !trace || !process.send)throw Error("This fixture requires an isolated test run and an IPC parent.");
const completed:TraceReviewerReceipt={reviewer:"trace-grounding-reviewer",version:1,hash:"child-test",groundingInputHash:"c".repeat(64),model:"child-model",
  provider:"ollama",revision:"test",status:"reviewed"};
const bench=new Bench(file);
const worker=new TraceReviewWorker(bench.db,bench.expertLog,{readRun:id=>bench.detail(id),review:async(_run,r,_signal,_remote,_skip,progress)=>{
  if(r.trace.id!==trace)return {status:"reviewed",reviewers:[],findings:[]};
  if(!progress)throw Error("Missing checkpoint before the second role.");
  progress.save(completed);
  process.send?.("second-role-started");
  await wait(20_000);throw Error("Expected the parent to terminate this isolated reviewer.");
}});
worker.admit(run);worker.kick();
