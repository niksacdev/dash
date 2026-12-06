import assert from "node:assert/strict";
import type {Bench} from "../../packages/service/dist/lib/bench.cjs";

export async function checkDatasetSourceEntry(bench:Bench,js:(code:string)=>Promise<unknown>,wait:(code:string)=>Promise<void>) {
  const q=JSON.stringify;
  const click=async(selector:string)=>{
    await wait("!!document.querySelector("+q(selector)+") && !document.querySelector("+q(selector)+").disabled");
    await js("document.querySelector("+q(selector)+").click()");
  };
  const checkFresh=async()=>{
    await wait("document.querySelectorAll('[data-gdpval-mode=dataset] [data-gdpval-sample]').length>=3");
    assert.deepEqual(await js("Array.from(document.querySelectorAll('[data-gdpval-sample]'),b=>[b.dataset.collection,b.querySelector('strong').textContent,b.querySelector('small').textContent])"),[
      ["manufacturing","Industrial Engineers","Manufacturing · 1 published case"],
      ["automotive","Buyers and Purchasing Agents","Automotive · 2 published cases"],
      ["financial-services","Financial and Investment Analysts","Financial Services · 2 published cases"],
    ]);
    assert.match(String(await js("document.querySelector('[data-gdpval-score-scope]').textContent")),/selected published criteria.*text response/);
    assert.equal(await js("dataset()?.id ?? null"),null);
    assert.equal(await js("document.querySelector('[data-stage-target=candidates]').disabled"),true);
    assert.equal(await js("!!document.querySelector('[data-picker-submit], #dataset-run-form, #ds')"),false);
    assert.equal(await js("document.querySelector('[data-saved-snapshot]').value"),"");
  };
  const name="Source-entry operator import";
  const id=bench.importRows("reference",name,[{case_id:"operator-case",dataset_version:"1",split:"holdout",prompt:"Give the verified answer.",reference:"Hold."}],
    {industry:"Manufacturing",family:name,category:"Review",tags:[],source:"Operator import",changeNote:"",parentId:null});
  await js("localStorage.setItem('dash.overviewTour.seen','1');location.hash='home'");
  await wait("!!document.querySelector('.overview-work')");
  await click("#new-run-trigger");await click('[data-new-run="dataset"]');
  await checkFresh();
  await click("[data-use-saved-dataset]");
  assert.equal(await js("Array.from(document.querySelector('[data-saved-snapshot]').options).some(o=>o.text.includes('DASH synthetic fixture') && o.text.includes('development'))"),true);
  assert.equal(await js("Array.from(document.querySelector('[data-saved-snapshot]').options).find(o=>o.value==="+q(id)+").text.includes('synthetic fixture')"),false);
  await js("(()=>{const s=document.querySelector('[data-saved-snapshot]');s.value="+q(id)+";s.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await wait("document.querySelector('#ds')?.value==="+q(id));
  await click('[data-save-run-draft="dataset"]');
  await wait("document.querySelector('[data-saved-time]')?.textContent.includes('Saved draft')");
  await js("location.reload()");
  await wait("document.querySelector('#ds')?.value==="+q(id));
  await js("location.hash='home'");await click('#work a[href="#new"]');
  await wait("document.querySelector('#ds')?.value==="+q(id)+" && !!document.querySelector('[data-gdpval-sample]')");
  assert.deepEqual(await js("(()=>{const panels=document.querySelectorAll('[data-gdpval-mode=dataset]');const saved=document.querySelector('.dataset-case-setup');return [panels.length,!!(panels[0].compareDocumentPosition(saved)&Node.DOCUMENT_POSITION_FOLLOWING)];})()"),
    [1,true],"The sidebar shows one public source picker before the retained saved setup");
  await js("location.hash='home'");await click('a[href="#new/gdpval"]');
  await wait("!!document.querySelector('[data-gdpval-mode=dataset] [data-gdpval-sample]')");
  assert.equal(await js("dataset().id"),id,"Opening the public catalogue preserves the pinned import until approval");
  assert.equal(await js("document.querySelector('[data-gdpval-mode]').closest('[data-stage-surface]').hidden"),false);
  await click("#new-run-trigger");await click("[data-new-agent-bench]");await click('[data-agent-launch="dataset"]');
  await checkFresh();
  assert.equal(await js("activeScopes.dataset"),"agents");
}
