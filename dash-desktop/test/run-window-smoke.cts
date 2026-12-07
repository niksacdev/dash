import assert from "node:assert/strict";
import {mock} from "node:test";
import {Bench} from "../../packages/service/dist/lib/bench.cjs";

export async function checkLargeRunWindow(bench:Bench,js:(source:string)=>Promise<unknown>,wait:(source:string)=>Promise<void>) {
  const id="window-large-run",created="2090-01-01T00:00:00Z",caseIds=Array.from({length:503},(_,i)=>"case-"+i),candidate="lane/one";
  const manifest={id,format:2,created,title:"Large manufacturing inspection",mode:"dataset",fixture:false,industry:"Manufacturing",
    candidates:[{id:candidate,model:"Recorded model",provider:"lmstudio",kind:"model"}],caseIds,pack:null,graders:[],prompt:null,
    datasetId:null,datasetVersion:null,split:null,policyHash:null,promptHash:"window-test",caseSetHash:"window-test",parameters:{},animation:false,
    device:{platform:"test",arch:"test",release:"test"}};
  const insert=bench.db.prepare("INSERT INTO runs VALUES(?,?,?,?)");
  insert.run(id,created,"completed",JSON.stringify(manifest));
  const result={candidateId:candidate,caseId:"case-502",output:"Use the recorded inspection disposition.",error:null,
    trace:{id:"indexed-trace",runId:id,candidateId:candidate,caseId:"case-502",started:created,steps:[]},
    score:{pass:true,reasons:[]},telemetry:null};
  bench.db.prepare("INSERT INTO results VALUES(?,?,?,?)").run(id,candidate,result.caseId,JSON.stringify(result));
  const original=Bench.prototype.detail;
  let fullReads=0;
  const spy=mock.method(Bench.prototype,"detail",function(this:Bench,key:string){
    if(key===id){fullReads++;throw Error("Unexpected full run read in paged history");}
    return original.call(this,key);
  });
  try{
    await js("location.hash='history'");
    await wait("!!document.querySelector('#history-run a.history-choice[href^=\"#run/window-large-run/\"]')");
    await js("document.querySelector('#history-run a.history-choice[href^=\"#run/window-large-run/\"]').click()");
    await wait("document.querySelector('[data-window-page]')?.dataset.windowPage==='0'");
    assert.equal(await js("document.querySelectorAll('[data-window-content] tbody tr').length"),25);
    await js("document.querySelector('[data-case-pages] a').click()");
    await wait("document.querySelector('[data-window-page]')?.dataset.windowPage==='1'");
    await js("document.querySelector('[data-window-jump] input').value='21';document.querySelector('[data-window-jump]').requestSubmit()");
    await wait("document.querySelector('[data-window-content] tbody')?.textContent.includes('case-502')");
    assert.equal(await js("document.querySelectorAll('[data-window-content] tbody tr').length"),3);
    await js("document.querySelector('[data-window-content] tbody a').click()");
    await wait("document.querySelector('.er-answer-section')?.textContent.includes('Use the recorded inspection disposition.')");
    await js("document.querySelector('#screen a[href^=\"#run/window-large-run/window/20\"]').click()");
    await wait("document.querySelector('[data-window-page]')?.dataset.windowPage==='20'");
    for(const route of ["run/"+id+"/0","run/"+id+"/trace-indexed-trace"]){
      await js("location.hash="+JSON.stringify(route));
      await wait("document.querySelector('.er-answer-section')?.textContent.includes('Use the recorded inspection disposition.')");
    }
    assert.equal(fullReads,0,"Paging, trace inspection and old case links avoid whole-report loads");
  }finally{
    spy.mock.restore();bench.db.prepare("DELETE FROM results WHERE run=?").run(id);
    bench.db.prepare("DELETE FROM runs WHERE id=?").run(id);
  }
}
