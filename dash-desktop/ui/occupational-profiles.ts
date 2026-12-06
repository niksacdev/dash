"use strict";

let occupationalSearch="";
const openedOccupationalProfiles=new Set<string>();
const occupationalSearchTerms=(query:string)=>query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
function matchingOccupationalProfile(profile:UiOccupationalProfile,terms:string[]){
  const learned=knowledgeRole(profile.domain)?.knowledge?.filter(k=>k.occupation===profile.occupation).map(k=>k.principle).join(" ") || "";
  const text=[profile.occupation,profile.domain,profile.instructions,learned].join(" ").toLocaleLowerCase();
  return terms.every(term=>text.includes(term));
}
function occupationalHeadline(profile:UiOccupationalProfile){
  const text=(profile.instructions || "").replace(/^Occupational perspective:[^\n]*\n/i,"").trim();
  return text.match(/^[^.!?\n]+[.!?]?/)?.[0] || "";
}
function occupationalVersion(profile:UiOccupationalProfile){
  return "v"+profile.version+" · "+(profile.origin==="local"?"Local version":profile.knowledge?"Shipped instructions with reviewed guidance":"Shipped version");
}
function occupationalVersionSource(profile:UiOccupationalProfile){
  return '<dl class="knowledge-words"><dt>Agent ID</dt><dd>'+esc(profile.id)+'</dd><dt>Instruction source</dt><dd>'+esc(profile.path)+'</dd>'+
    '<dt>Version hash</dt><dd>'+esc(profile.hash)+'</dd>'+(profile.bundle?'<dt>Shipped origin</dt><dd>'+esc(profile.bundle.id+" · v"+profile.bundle.version+" · "+profile.bundle.hash)+'</dd>':'')+'</dl>';
}
function occupationalEditor(profile:UiOccupationalProfile){
  if(typeof profile.instructions!=="string" || typeof api.saveOccupationalProfile!=="function"){
    return '<p>Quit and reopen DASH to customize this specialist with the updated runner.</p>';
  }
  const local=models().filter(m=>m.loaded && !m.loadIssue && !m.needsKey && (m.provider==="ollama" || m.provider==="lmstudio"));
  const chosen=profile.modelId ?? "";
  const options=opt("","Use the planning model",chosen)+(chosen && !local.some(m=>m.id===chosen)?opt(chosen,chosen+" · unavailable",chosen):"")+
    local.map(m=>opt(m.id,m.model+" · "+m.provider,chosen)).join("");
  return '<form data-occupational-editor data-version="'+esc(profile.version)+'" id="occupation-form-'+esc(profile.id)+'">'+
    '<label class="field"><span>Specialist instructions</span><textarea rows="5" name="instructions" required maxlength="12000">'+esc(profile.instructions)+'</textarea></label>'+
    '<label class="field"><span>Local specialist model</span><select name="modelId">'+options+'</select></label>'+
    '<label class="choice"><input type="checkbox" name="allowGdpvalSearch" '+(profile.allowGdpvalSearch?'checked':'')+'>Allow verified GDPval source lookup</label>'+
    '<div class="row"><button type="submit">Save specialist version</button></div><p role="status" data-profile-status></p></form>';
}
function occupationalGuidance(profile:UiOccupationalProfile){
  const rows=knowledgeRole(profile.domain)?.knowledge?.filter(item=>item.occupation===profile.occupation) ?? [];
  return '<details data-own-open><summary>Adopted guidance · '+rows.length+'</summary>'+
    (rows.length?rows.map(row=>knowledgeText(row)).join(""):'<p>This specialist has no adopted occupational guidance yet.</p>')+
    '<a class="link" data-profile-sources href="#roles/industry/'+esc(encodeURIComponent(profile.id))+'">Review '+esc(profile.domain)+' source tasks</a></details>';
}
function occupationalCard(profile:UiOccupationalProfile,terms:string[]){
  const id=esc(profile.id),occupation=esc(profile.occupation);
  return '<article class="occupational-card" data-occupational-card="'+id+'"'+(matchingOccupationalProfile(profile,terms)?"":" hidden")+'>'+
    '<div class="occupational-card-head"><h4>'+occupation+'</h4><small data-profile-version>'+esc(occupationalVersion(profile))+'</small></div>'+
    '<div class="occupational-tags"><span data-profile-tag="industry">Industry · '+esc(profile.domain)+'</span><span data-profile-tag="occupation">Occupation · '+occupation+'</span></div>'+
    '<p class="occupational-purpose" data-profile-purpose>'+esc(occupationalHeadline(profile))+'</p>'+
    '<details data-own-open data-profile-edit'+(openedOccupationalProfiles.has(profile.id)?" open":"")+'><summary aria-label="Customize '+occupation+'">Customize specialist</summary>'+occupationalEditor(profile)+'</details>'+
    '<div data-profile-guidance>'+occupationalGuidance(profile)+'</div><details data-own-open data-profile-history><summary aria-label="Version history for '+occupation+'">Version history</summary><div data-profile-revisions></div></details></article>';
}
function occupationalDirectory(){
  const profiles=state.occupationalExperts;
  const header='<section class="wf-page">'+heading("Domain agents","Occupational experts","Find a specialist by occupation, expertise or industry. Open a specialist to review its instructions, model and saved versions.");
  const settings=link("Industry settings","roles/industry","link");
  if(!profiles?.length){
    const reason=profiles ? "No occupational specialists are available in this workspace." : "Quit and reopen DASH to load occupational specialists with the updated runner.";
    return header+'<p role="status">'+reason+'</p>'+settings+'</section>';
  }
  const domains=[...new Set(profiles.map(p=>p.domain))],terms=occupationalSearchTerms(occupationalSearch);
  const shown=profiles.filter(p=>matchingOccupationalProfile(p,terms)).length;
  return header+'<section class="occupational-directory" aria-labelledby="occupational-heading"><h2 id="occupational-heading" class="visually-hidden">Specialists by industry</h2>'+
    '<label class="field"><span>Search occupational experts</span><input id="occupational-search" type="search" value="'+esc(occupationalSearch)+'" placeholder="Name, expertise or industry"></label>'+
    '<p class="wf-hint" role="status" data-profile-count>'+esc(occupationalCount(shown,profiles.length))+'</p>'+
    domains.map(domain=>{
      const group=profiles.filter(p=>p.domain===domain);
      return '<section data-profile-industry="'+esc(domain)+'"'+(group.some(p=>matchingOccupationalProfile(p,terms))?'':' hidden')+'><h3>'+esc(domain)+'</h3>'+
        '<div class="occupational-grid">'+group.map(p=>occupationalCard(p,terms)).join("")+'</div></section>';
    }).join("")+'</section>'+settings+'</section>';
}
function occupationalCount(matches:number,total:number){
  return matches?matches+" of "+total+" specialists":"No matching specialists. Try another name, expertise or industry.";
}
function filterOccupationalCards(){
  const terms=occupationalSearchTerms(occupationalSearch),profiles=state.occupationalExperts ?? [];
  let matches=0;
  for(const card of document.querySelectorAll<HTMLElement>("[data-occupational-card]")){
    const p=profiles.find(row=>row.id===card.dataset.occupationalCard);
    card.hidden=!p || !matchingOccupationalProfile(p,terms);
    if(!card.hidden)matches++;
  }
  for(const group of document.querySelectorAll<HTMLElement>("[data-profile-industry]")){
    group.hidden=!group.querySelector("[data-occupational-card]:not([hidden])");
  }
  const count=document.querySelector("[data-profile-count]");if(count)count.textContent=occupationalCount(matches,profiles.length);
}
function profileForCard(card:HTMLElement){return state.occupationalExperts?.find(p=>p.id===card.dataset.occupationalCard);}
function refreshOccupationalCards(){
  for(const card of document.querySelectorAll<HTMLElement>("[data-occupational-card]")){
    const profile=profileForCard(card);if(!profile)continue;
    requireElement("[data-profile-version]",HTMLElement,card).textContent=occupationalVersion(profile);
    requireElement("[data-profile-purpose]",HTMLElement,card).textContent=occupationalHeadline(profile);
    const guidance=requireElement("[data-profile-guidance]",HTMLElement,card);
    const visible=guidance.querySelector("details")?.open ?? false;
    guidance.innerHTML=occupationalGuidance(profile);requireElement("details",HTMLDetailsElement,guidance).open=visible;
    const form=card.querySelector<HTMLFormElement>("[data-occupational-editor]");
    if(form && Number(form.dataset.version)!==profile.version && !form.hasAttribute("data-nav-saving")){
      if(form.querySelector("[data-nav-edited]")){
        requireElement("[data-profile-status]",HTMLElement,form).textContent="Version "+profile.version+" is now current. Keep a copy of your edit before reloading this page.";
      }else form.outerHTML=occupationalEditor(profile);
    }
    const history=card.querySelector<HTMLDetailsElement>("[data-profile-history]");
    if(history?.open)void readOccupationalHistory(card,history);
  }
  filterOccupationalCards();
}
const occupationalHistoryReads=new WeakMap<Element,symbol>();
async function readOccupationalHistory(card:HTMLElement,details:HTMLDetailsElement){
  const p=profileForCard(card),target=details.querySelector<HTMLElement>("[data-profile-revisions]");if(!target || !p)return;
  if(typeof api.occupationalProfileHistory!=="function"){target.textContent="Quit and reopen DASH to read specialist versions.";return;}
  const token=Symbol();occupationalHistoryReads.set(target,token);target.setAttribute("aria-busy","true");
  if(!target.hasChildNodes())target.textContent="Reading saved versions…";
  try{
    const revisions=await api.occupationalProfileHistory(p.id);
    if(!target.isConnected || occupationalHistoryReads.get(target)!==token)return;
    target.innerHTML=revisions.map(row=>'<details data-own-open data-profile-revision="'+esc(row.version)+'"><summary>'+esc(occupationalVersion(row))+'</summary>'+
      '<p class="occupational-instructions">'+esc(row.instructions)+'</p><p>Model · '+esc(row.modelId || "Planning model")+'<br>Verified GDPval lookup · '+
      (row.allowGdpvalSearch?"Allowed":"Off")+'</p>'+occupationalVersionSource(row)+'</details>').join("") || "<p>No saved specialist versions.</p>";
  }catch(error){if(target.isConnected && occupationalHistoryReads.get(target)===token)target.innerHTML='<p role="alert">'+esc(errorText(error))+'</p><button type="button" data-profile-history-retry>Retry version history</button>';}
  finally{if(occupationalHistoryReads.get(target)===token)target.removeAttribute("aria-busy");}
}
async function saveOccupationalProfile(card:HTMLElement,form:HTMLFormElement){
  const profile=profileForCard(card);if(!profile || form.hasAttribute("data-nav-saving"))return;
  const instructions=requireElement('[name="instructions"]',HTMLTextAreaElement,form);
  const model=requireElement('[name="modelId"]',HTMLSelectElement,form),lookup=requireElement('[name="allowGdpvalSearch"]',HTMLInputElement,form);
  const data={instructions:instructions.value,modelId:model.value || null,allowGdpvalSearch:lookup.checked};
  const button=requireElement('[type="submit"]',HTMLButtonElement,form),status=requireElement("[data-profile-status]",HTMLElement,form);
  button.disabled=true;form.dataset.navSaving="";form.setAttribute("aria-busy","true");status.textContent="Saving specialist version…";
  try{
    const saved=await api.saveOccupationalProfile({id:profile.id,expectedVersion:Number(form.dataset.version),...data});
    state.occupationalExperts=state.occupationalExperts?.map(p=>p.id===saved.id?saved:p);
    if(!form.isConnected)return;
    form.dataset.version=String(saved.version);
    if(instructions.value===data.instructions)instructions.value=saved.instructions;
    navSavedValues.set(instructions,saved.instructions);navSavedValues.set(model,saved.modelId || "");lookup.defaultChecked=saved.allowGdpvalSearch;
    for(const field of [instructions,model,lookup])field.toggleAttribute("data-nav-edited",navFieldChanged(field));
    status.textContent="Saved v"+saved.version+" for "+saved.occupation+"."+(form.querySelector("[data-nav-edited]")?" Later edits remain unsaved.":"");
    refreshOccupationalCards();
  }catch(error){if(form.isConnected)status.textContent=errorText(error);}
  finally{button.disabled=false;delete form.dataset.navSaving;form.removeAttribute("aria-busy");}
}
document.addEventListener("input",event=>{
  if(event.target instanceof HTMLInputElement && event.target.id==="occupational-search"){occupationalSearch=event.target.value;filterOccupationalCards();}
});
document.addEventListener("toggle",event=>{
  const details=event.target;if(!(details instanceof HTMLDetailsElement))return;
  const card=details.closest<HTMLElement>("[data-occupational-card]");
  if(!card || !card.dataset.occupationalCard)return;
  if(details.hasAttribute("data-profile-edit")){
    if(details.open)openedOccupationalProfiles.add(card.dataset.occupationalCard);else openedOccupationalProfiles.delete(card.dataset.occupationalCard);
  }
  if(details.open && details.hasAttribute("data-profile-history"))void readOccupationalHistory(card,details);
},true);
function openOccupationalSources(encodedProfileId:string){
  const profile=state.occupationalExperts?.find(row=>encodeURIComponent(row.id)===encodedProfileId);
  if(!profile)return;
  const panel=document.querySelector<HTMLDetailsElement>('[data-knowledge-domain="'+CSS.escape(profile.domain)+'"]');
  if(!panel)return;
  panel.dataset.forOccupation=profile.occupation;
  panel.open=true;
  if(knowledgePanels.has(panel))selectKnowledgeOccupation(panel);
  panel.querySelector("summary")?.focus();
  panel.scrollIntoView({block:"start"});
}
document.addEventListener("click",event=>{
  const button=event.target instanceof Element && event.target.closest("[data-profile-history-retry]");
  if(!button)return;
  const card=button.closest<HTMLElement>("[data-occupational-card]"),history=card?.querySelector<HTMLDetailsElement>("[data-profile-history]");
  if(card && history)void readOccupationalHistory(card,history);
});
document.addEventListener("submit",event=>{
  const form=event.target;if(!(form instanceof HTMLFormElement) || !form.hasAttribute("data-occupational-editor"))return;
  event.preventDefault();
  const card=form.closest<HTMLElement>("[data-occupational-card]");if(card)void saveOccupationalProfile(card,form);
});
