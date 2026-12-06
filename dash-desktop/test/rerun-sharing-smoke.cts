import assert from "node:assert/strict";
import {mock} from "node:test";
import {z} from "zod";
import type {Bench} from "../../packages/service/dist/lib/bench.cjs";
import type {AgentCandidate,LocalCandidate} from "../../packages/service/dist/lib/runtime-types.cjs";
import {inventory,present,reply} from "../../packages/service/dist/test/runtime-fixtures.cjs";

type Js=(source:string)=>Promise<unknown>;
/** Native window, main process, runner and enrollment trigger; only inference/network are synthetic. */
export async function checkRerunSharing(bench:Bench,js:Js,wait:(check:string)=>Promise<void>) {
  const model:LocalCandidate={id:"test/receiving-model",model:"Receiving classifier",kind:"model",provider:"ollama",loaded:true};
  const agent:AgentCandidate={id:"hermes/receiving-review",model:"Receiving reviewer",provider:"hermes",kind:"agent",toolEvents:true,
    endpoint:"http://127.0.0.1:18644/v1",keyRequired:false,needsKey:false};
  const calls:string[]=[];
  const catalog=mock.method(bench.agentEndpoints,"list",()=>[agent]);
  const adapters={...bench.adapters};
  try{
    bench.adapters.discover=async()=>[inventory([model])];
    bench.adapters.invoke=async c=>{calls.push(c.id);return reply("Hold.");};
    bench.adapters.invokeAgent=async(c,_request,options)=>{
      calls.push(c.id);return {...reply("Hold."),agent:{provider:c.provider,sessionKey:options.sessionKey,remoteRunId:"test-"+options.sessionKey,
        status:"completed",traceCoverage:"complete",actions:[]}};
    };
    delete bench.adapters.checkAgent;
    await bench.refresh();
    await js("window.dash.setAutomaticOpik(false)");
    const records=["part-A","part-B"].map(case_id=>JSON.stringify({case_id,dataset_version:"1",split:"development",
      prompt:"Retain or release?",reference:"Hold.",sme_rationale:"Retain for inspection."})).join("\n");
    const datasetId=bench.import("reference","Receiving rerun disclosure",records,{industry:"Manufacturing",family:"Receiving",category:"Inspection"});
    const enrolled=(id:string)=>!!bench.db.prepare("SELECT run FROM opik_auto_jobs WHERE run=?").get(id);
    const parents=[];
    for(const candidate of [model,agent]){
      const id=bench.start({mode:"dataset",candidateIds:[candidate.id],candidateScope:candidate.kind==="agent"?"agents":"models",datasetId,
        datasetScorer:"exact-reference",graderIds:[],animation:false});
      await present(bench.active).done;
      assert.equal(bench.detail(id).manifest.fixture,false);
      assert.equal(bench.detail(id).results.length,2);assert.equal(enrolled(id),false);
      parents.push({candidate,id});
    }
    const count=()=>Number(bench.db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n);
    for(const {candidate,id} of parents){
      await js("window.dash.setAutomaticOpik(false)");
      const trace=bench.detail(id).results[0].trace.id;
      await js("location.hash="+JSON.stringify("run/"+id+"/"+(candidate.kind==="agent"?"trace-"+trace:"0")));
      const scope="document.querySelector('[data-case-rerun] [data-launch-scope]')";
      await wait(scope+"?.innerText.includes('sync is off')");
      const click=()=>js("document.querySelector('[data-case-rerun] button[data-act=rerun]').click()");
      const before=count(),beforeCalls=calls.length;
      await js("window.dash.setAutomaticOpik(true)"); // changed after the case was opened
      await click();
      await wait("document.querySelector('[data-case-rerun] [role=alert]')?.innerText.includes('sharing settings changed')");
      assert.equal(count(),before);assert.equal(calls.length,beforeCalls);
      const text=z.string().parse(await js(scope+".innerText"));
      for(const part of ["http://127.0.0.1:18492/api","rerun-workspace / rerun-tests","full pinned dataset","held-out references","SME guidance","even when evaluating one case"])
        assert.ok(text.includes(part),part);
      assert.equal(await js("document.querySelector('[data-case-rerun] button').getAttribute('aria-describedby')"),"launch-sharing-scope");
      await click();
      await wait("location.hash.startsWith('#run/') && !location.hash.includes("+JSON.stringify(id)+")");
      const child=z.string().parse(await js("location.hash.slice(5)"));
      if(bench.active)await bench.active.done;
      const saved=bench.detail(child);
      assert.equal(saved.manifest.fixture,false);assert.equal(saved.manifest.parentId,id);
      assert.deepEqual(saved.manifest.candidates.map(c=>c.id),[candidate.id]);assert.deepEqual(saved.manifest.caseIds,["part-A"]);
      assert.equal(saved.results[0].output,"Hold.");assert.equal(calls.length,beforeCalls+1);assert.equal(enrolled(child),true);
      assert.equal(enrolled(id),false);
    }
  }finally{
    await js("window.dash.setAutomaticOpik(false)");
    Object.assign(bench.adapters,adapters);catalog.mock.restore();
  }
}
