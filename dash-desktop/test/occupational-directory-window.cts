import assert from "node:assert/strict";
import type {Bench} from "../../packages/service/dist/lib/bench.cjs";

export async function checkOccupationalDirectory(bench:Bench,js:(code:string)=>Promise<unknown>,wait:(code:string)=>Promise<void>){
  const exists=(selector:string)=>"!!document.querySelector("+JSON.stringify(selector)+")";
  const click=(selector:string)=>js("document.querySelector("+JSON.stringify(selector)+").click()");
  const sidebar='#workspace-sidebar a[href="#roles"]',card="[data-occupational-card]";
  const profiles=bench.workflow.occupationalProfiles.list(),roles=bench.workflow.roles();

  await wait(exists(sidebar));
  await click(sidebar);
  // The full smoke may enter from a working draft.
  const discard=".navigation-decision[open] button[value=leave]";
  await wait(exists(card)+" || "+exists(discard));
  if(await js(exists(discard)))await click(discard);
  await wait(exists(card));
  assert.equal(await js("document.querySelector('#screen h1').textContent"),"Occupational experts");
  assert.equal(await js(exists("[data-wf-role],#planner-fallback,[data-knowledge-domain]")),false);

  const displayed=await js("Array.from(document.querySelectorAll('[data-occupational-card]'),card=>[card.dataset.occupationalCard,card.querySelector('h4').textContent,card.closest('[data-profile-industry]').querySelector('h3').textContent]).sort()");
  assert.deepEqual(displayed,profiles.map(p=>[p.id,p.occupation,p.domain]).sort(),"Each saved specialist appears under its own industry");
  assert.ok(profiles.some(p=>p.occupation==="Buyers and Purchasing Agents" && p.domain==="Manufacturing"));

  await click('#screen a[href="#roles/industry"]');
  await wait(exists("#planner-fallback"));
  assert.equal(await js("document.querySelector('#screen h1').textContent"),"Industry settings");
  const editors=await js("Array.from(document.querySelectorAll('[data-wf-role]'),form=>[form.dataset.domain,form.dataset.role,Number(form.dataset.version)]).sort()");
  assert.deepEqual(editors,roles.map(r=>[r.domain,r.role,r.version]).sort());
  await click('#screen a[href="#roles"]');
  await wait(exists(card));
  assert.deepEqual(bench.workflow.occupationalProfiles.list(),profiles);
  assert.deepEqual(bench.workflow.roles(),roles);
}
