import type {Bench} from "./bench.cjs";
import {AutomaticOpik} from "./automatic-opik.cjs";
import {OpikExperiments} from "./opik-experiments.cjs";
import {OpikTraceReview} from "./opik-trace-review.cjs";
import {reviewTraceCase} from "./trace-reviewers.cjs";
import {readTraceReviewRun} from "./trace-review-input.cjs";
import {TraceReviewWorker} from "./trace-review-worker.cjs";

export function startPostRunServices(bench:Bench,opik:OpikExperiments,backgroundProcessing=true){
  const automatic=new AutomaticOpik(bench.db,opik);
  const reviewers=new TraceReviewWorker(bench.db,bench.expertLog,{
    readRun:id=>readTraceReviewRun(bench.db,id),
    busy:()=>Boolean(bench.active || bench.designing || bench.modelLoading),
    review:async(run,result,signal,remote,skip,progress)=>{
      const fresh=bench.servers.length && bench.servers.some(s=>Date.now()-Date.parse(s.checkedAt)<60000);
      const servers=fresh?bench.servers:await bench.refresh().catch(()=>[]);
      signal.throwIfAborted();
      return reviewTraceCase(run,result,bench.adapters,servers,signal,remote,skip,progress);
    },
  });
  const native=new OpikTraceReview(bench.db,opik,(run,trace,facts)=>reviewers.enqueueOpik(run,trace,facts),()=>automatic.settings().enabled);
  const wake=()=>{
    void automatic.wake().catch(()=>{/* Publication resumes from the durable queue on the next poll. */});
    reviewers.kick();
    native.wake();
  };
  bench.postRun={admit:id=>reviewers.admit(id),wake:()=>{if(backgroundProcessing)wake();}};
  if(backgroundProcessing){automatic.start();wake();}
  return {automatic,reviewers,native,
    analyze(id:string){
      const run=readTraceReviewRun(bench.db,id);
      if(run.manifest.fixture || ["running","queued"].includes(run.status) || !run.results.some(row=>row.trace.id && !row.dispatchState))
        throw Error("Choose a finished evaluation with a recorded case trace.");
      reviewers.admit(id);native.retry(id,true);wake();
    },
    stop(){
      reviewers.stop();
      return Promise.allSettled([reviewers.whenIdle(),automatic.stop(),native.stop()]).then(()=>undefined);
    }
  };
}
