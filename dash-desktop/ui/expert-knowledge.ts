"use strict";

type KnowledgeWords=Pick<UiExpertKnowledge,"principle"|"appliesWhen"|"evidence">;
const knowledgeLabels={principle:"Guidance",appliesWhen:"When it applies",evidence:"Evidence to check"} as const;
const knowledgeFields=["principle","appliesWhen","evidence"] as const;
const knowledgeDrafts=new Map<string,KnowledgeWords>();
interface KnowledgeSource {collection:UiGdpvalCollection;task:UiGdpvalTask}
interface KnowledgePanel {domain:string;sources:KnowledgeSource[];rows:UiExpertKnowledge[]}
const knowledgePanels=new WeakMap<HTMLDetailsElement,KnowledgePanel>();
const openKnowledgeDomains=new Set<string>();

function knowledgeEntry(domain:string){
  if(domain!=="Manufacturing" && domain!=="Financial Services")return "";
  return '<details class="wf-panel expert-knowledge" data-own-open data-knowledge-domain="'+esc(domain)+'"'+(openKnowledgeDomains.has(domain)?" open":"")+'><summary aria-label="Occupational knowledge for '+esc(domain)+'">Occupational knowledge</summary>'+
    '<p>Review guidance drawn from expert-authored GDPval tasks. Adopt a hypothesis to make it available to this industry expert.</p>'+
    '<div data-knowledge-body></div></details>';
}
function knowledgeStatus(host:Element,message:string){
  const target=host.querySelector<HTMLElement>("[data-knowledge-status]");
  if(target)target.textContent=message;
}
function knowledgeRole(domain:string){return state.domainRoles.find(r=>r.domain===domain && r.role==="expert");}
function knowledgeText(words:KnowledgeWords){
  return '<dl class="knowledge-words">'+knowledgeFields.map(name=>'<dt>'+knowledgeLabels[name]+'</dt><dd>'+esc(words[name])+'</dd>').join("")+'</dl>';
}
function knowledgeRecord(row:UiExpertKnowledge){
  const adopted=row.status==="adopted",pending=row.status==="proposed";
  const original=row.original;
  const edited=knowledgeFields.some(field=>row[field]!==original[field]);
  const words=knowledgeDrafts.get(row.id) ?? row;
  const marker=pending?"Pending review":adopted?"Adopted · "+(row.occupationalVersion?"specialist v"+row.occupationalVersion:"industry expert v"+row.roleVersion):"Dismissed";
  const source='<details class="knowledge-provenance"><summary>Source and authorship</summary><dl class="knowledge-words">'+
    '<dt>Development task</dt><dd>'+esc(row.sourceTitle)+' · '+esc(row.taskId)+'</dd><dt>Pinned source</dt><dd>'+knowledgeSourceLink(row.sourceUrl,row.revision)+' · '+esc(row.revision)+'</dd>'+
    '<dt>Source criteria</dt><dd>'+esc(row.itemIds.join(", "))+'</dd><dt>Authoring model</dt><dd>'+esc(row.model.provider+" · "+row.model.model+(row.model.revision?" · "+row.model.revision:""))+'</dd>'+
    '<dt>Extractor</dt><dd>'+esc(row.extractor.id+" v"+row.extractor.version+" · "+row.extractor.hash)+'</dd>'+
    (row.occupationalVersion?'<dt>Adopted specialist version</dt><dd>'+esc(row.occupation+" · v"+row.occupationalVersion+(row.occupationalHash?" · "+row.occupationalHash:""))+'</dd>':'')+'</dl>'+
    '<button type="button" class="quiet" data-knowledge-source>Inspect cited source criteria</button><div data-knowledge-proof></div></details>';
  return '<details class="knowledge-record" data-knowledge-id="'+esc(row.id)+'"><summary><span>'+esc(row.principle)+'</span><small>'+esc(marker)+'</small></summary>'+
    '<p class="wf-hint">'+esc(row.occupation)+' · '+esc(row.sourceTitle)+'</p>'+source+
    (pending?'<form data-knowledge-review>'+knowledgeFields.map(name=>'<label class="field"><span>'+knowledgeLabels[name]+'</span><textarea rows="2" minlength="12" maxlength="360" name="'+name+'" required>'+esc(words[name])+'</textarea></label>').join("")+
      '<p class="wf-hint">Use 12–360 characters per field. Edits take effect when you adopt this guidance. Leaving it pending keeps it out of the expert’s instructions.</p>'+
      '<div class="row"><button type="submit" value="adopt">Adopt guidance</button><button type="button" class="quiet" data-knowledge-keep>Keep pending</button>'+
      '<button type="submit" class="quiet" value="dismiss" formnovalidate>Dismiss</button></div><p role="status" data-knowledge-status></p></form>':
      (adopted?'<p class="wf-hint">'+(edited?'Operator-edited guidance':'Adopted as proposed')+'</p>':'')+knowledgeText(row)+
      (edited?'<details><summary>Original model proposal</summary>'+knowledgeText(original)+'</details>':''))+'</details>';
}

function knowledgeGroups(rows:UiExpertKnowledge[]){
  return (["proposed","adopted","dismissed"] as const).map(status=>{
    const items=rows.filter(row=>row.status===status);
    if(!items.length)return "";
    const title=status==="proposed"?"Pending hypotheses":status==="adopted"?"Adopted guidance":"Dismissed hypotheses";
    return '<section data-knowledge-group="'+status+'"><h4>'+title+' ('+items.length+')</h4>'+items.map(knowledgeRecord).join("")+'</section>';
  }).join("") || '<p class="wf-hint">No occupational guidance has been proposed for this expert yet.</p>';
}
function updateKnowledgeList(panel:HTMLDetailsElement,rows:UiExpertKnowledge[]){
  const list=requireElement("[data-knowledge-list]",HTMLElement,panel);
  const template=document.createElement("template");template.innerHTML=knowledgeGroups(rows);
  const active=document.activeElement;
  // Preserve independent edits, expanded citations and the operator's focus on other observations.
  for(const previous of list.querySelectorAll<HTMLDetailsElement>("[data-knowledge-id]")){
    const id=previous.dataset.knowledgeId,status=previous.closest<HTMLElement>("[data-knowledge-group]")?.dataset.knowledgeGroup;
    if(!id || !status)continue;
    template.content.querySelector('[data-knowledge-group="'+CSS.escape(status)+'"] [data-knowledge-id="'+CSS.escape(id)+'"]')?.replaceWith(previous);
  }
  list.replaceChildren(template.content);
  if(active instanceof HTMLElement && list.contains(active))active.focus({preventScroll:true});
}
function showKnowledgePanel(panel:HTMLDetailsElement,view:KnowledgePanel) {
  const body=requireElement("[data-knowledge-body]",HTMLElement,panel);
  const authors=models().filter(m=>m.loaded && !m.needsKey && !m.loadIssue && (m.provider==="lmstudio" || m.provider==="ollama"));
  const options=view.sources.map(({collection,task})=>'<option value="'+esc(task.id)+'">'+esc(collection.title+" · "+task.occupation)+'</option>').join("");
  body.innerHTML=(options?'<form data-knowledge-extract><div class="cols"><label class="field"><span>Occupation and source task</span><select name="source">'+options+'</select></label>'+
    '<label class="field"><span>Local authoring model</span><select name="author">'+(authors.length?authors.map(m=>'<option value="'+esc(m.id)+'">'+esc(m.model+" · "+m.provider)+'</option>').join(""):'<option value="">No loaded local models</option>')+'</select></label></div>'+
    '<div data-knowledge-current-source></div><p class="wf-hint">Extraction uses the verified request and selected published rubric criteria. These are development examples. Performance on unseen work requires a separate evaluation.</p>'+
    '<div class="row"><button type="submit" '+(authors.length?'':'disabled')+'>Extract hypotheses</button>'+
    (authors.length?'':link("Connect a local model","providers","link"))+'</div><p role="status" data-knowledge-status></p></form>':
    '<p>No verified GDPval occupations are available for this domain.</p>')+'<div data-knowledge-list>'+knowledgeGroups(view.rows)+'</div>';
  showKnowledgeSource(panel);selectKnowledgeOccupation(panel);
}
function selectKnowledgeOccupation(panel:HTMLDetailsElement){
  const occupation=panel.dataset.forOccupation,select=panel.querySelector<HTMLSelectElement>('[name="source"]');
  if(!occupation || !select)return;
  const source=knowledgePanels.get(panel)?.sources.find(s=>s.task.occupation===occupation);
  if(source){select.value=source.task.id;showKnowledgeSource(panel);}
  else{knowledgeStatus(panel,"There is no pinned development task for "+occupation+". The list shows other occupations in this industry.");}
  delete panel.dataset.forOccupation;
}
function showKnowledgeSource(panel:HTMLDetailsElement){
  const el=panel.querySelector<HTMLElement>("[data-knowledge-current-source]"),view=knowledgePanels.get(panel);
  const id=panel.querySelector<HTMLSelectElement>('[name="source"]')?.value;
  const item=view?.sources.find(s=>s.task.id===id);
  if(el && item)el.innerHTML='<p><strong>'+esc(item.task.title)+'</strong><br>OpenAI GDPval · '+esc(item.task.sector)+' · '+esc(item.task.id)+'</p>'+
    '<p class="wf-hint">DASH retrieves the pinned source on first use and keeps a local copy.</p>';
}
async function readKnowledgePanel(panel:HTMLDetailsElement){
  const body=requireElement("[data-knowledge-body]",HTMLElement,panel),domain=panel.dataset.knowledgeDomain;
  if(!domain || body.dataset.loading || knowledgePanels.has(panel))return;
  if(typeof api.expertKnowledge!=="function" || typeof api.gdpvalCatalog!=="function"){
    body.textContent="Quit and reopen DASH to review occupational knowledge with the updated runner.";return;
  }
  body.dataset.loading="true";body.innerHTML='<p role="status">Reading saved guidance…</p>';
  try{
    const [catalog,rows]=await Promise.all([api.gdpvalCatalog(),api.expertKnowledge(domain)]);
    if(!panel.isConnected)return;
    const view={domain,sources:catalog.filter(collection=>collection.industry===domain).flatMap(collection=>collection.tasks.filter(t=>t.status==="ready").map(task=>({collection,task}))),rows};
    knowledgePanels.set(panel,view);showKnowledgePanel(panel,view);
  }catch(error){
    body.innerHTML='<p role="alert">'+esc(errorText(error))+'</p><button type="button" data-knowledge-retry>Retry reading guidance</button>';
  }finally{delete body.dataset.loading;}
}
async function extractKnowledge(panel:HTMLDetailsElement,form:HTMLFormElement){
  const view=knowledgePanels.get(panel);if(!view || form.hasAttribute("data-nav-saving"))return;
  const modelId=formText(form,"author"),source=view.sources.find(item=>item.task.id===formText(form,"source"));
  if(!modelId || !source)return;
  const release=lockNavigationWrite(form);
  knowledgeStatus(form,"Reading the verified task and drafting hypotheses…");
  try{
    const proposals=await api.extractExpertKnowledge({collectionId:source.collection.id,taskId:source.task.id,modelId});
    const rows=await api.expertKnowledge(view.domain);
    if(!form.isConnected || knowledgePanels.get(panel)!==view)return;
    view.rows=rows;
    updateKnowledgeList(panel,rows);
    knowledgeStatus(form,proposals.length?proposals.length+" "+(proposals.length===1?"hypothesis":"hypotheses")+" returned. Review the pending list below.":"The model found no reusable guidance in this source.");
  }catch(error){if(form.isConnected)knowledgeStatus(form,errorText(error));}
  finally{release();}
}
async function reviewKnowledge(panel:HTMLDetailsElement,form:HTMLFormElement,row:UiExpertKnowledge,decision:"adopt"|"dismiss"){
  const view=knowledgePanels.get(panel),role=knowledgeRole(row.domain);
  if(!view || !role || form.hasAttribute("data-nav-saving"))return;
  const words={principle:formText(form,"principle"),appliesWhen:formText(form,"appliesWhen"),evidence:formText(form,"evidence")};
  const release=lockNavigationWrite(form);knowledgeStatus(form,decision==="adopt"?"Adopting this wording…":"Dismissing this hypothesis…");
  try{
    const specialist=state.occupationalExperts?.find(item=>item.domain===row.domain && item.occupation===row.occupation);
    const base={id:row.id,expectedVersion:role.version,...(specialist && {expectedOccupationalVersion:specialist.version})};
    const reviewed=await api.reviewExpertKnowledge(decision==="adopt"?{...base,decision,...words}:{...base,decision});
    knowledgeDrafts.delete(row.id);
    const latest=await api.list().catch(()=>null);
    if(latest){state.domainRoles=latest.domainRoles;state.occupationalExperts=latest.occupationalExperts;refreshOccupationalCards();}
    if(!panel.isConnected || knowledgePanels.get(panel)!==view)return;
    const changed=knowledgeRole(row.domain);
    const editor=document.querySelector<HTMLFormElement>('form[data-wf-role][data-domain="'+CSS.escape(row.domain)+'"][data-role="expert"]');
    if(latest && changed && editor && !roleEdits.has(row.domain+"/expert"))editor.outerHTML=roleEditor(changed);
    else if(editor && reviewed.roleVersion && Number(editor.dataset.version)!==reviewed.roleVersion){
      const note=editor.querySelector<HTMLElement>("[data-knowledge-version-note]") ?? document.createElement("p");
      note.dataset.knowledgeVersionNote="";note.className="wf-hint";note.setAttribute("role","status");
      note.textContent="Guidance was adopted in expert v"+reviewed.roleVersion+". Your instruction edit still uses v"+editor.dataset.version+".";
      if(!note.isConnected)editor.append(note);
    }
    view.rows=view.rows.map(r=>r.id===reviewed.id?reviewed:r);
    const restoreFocus=form.contains(document.activeElement) || document.activeElement===document.body;
    updateKnowledgeList(panel,view.rows);
    const updated=panel.querySelector<HTMLDetailsElement>('[data-knowledge-id="'+CSS.escape(row.id)+'"]');
    if(updated){updated.open=true;if(restoreFocus)updated.querySelector("summary")?.focus({preventScroll:true});}
    const status=panel.querySelector<HTMLElement>("[data-knowledge-extract] [data-knowledge-status]");
    if(status)status.textContent=(decision==="adopt"?"Guidance adopted by the "+row.domain+" expert.":"Hypothesis dismissed.")+
      (latest?"":" Reopen Domain agents to refresh its version.");
  }catch(error){if(form.isConnected)knowledgeStatus(form,errorText(error));}
  finally{release();}
}
async function inspectKnowledgeSource(panel:HTMLDetailsElement,button:HTMLButtonElement,row:UiExpertKnowledge){
  const output=button.parentElement?.querySelector<HTMLElement>("[data-knowledge-proof]");
  if(!output)return;
  const source=knowledgePanels.get(panel)?.sources.find(item=>item.task.id===row.taskId && item.collection.id===row.collectionId);
  if(!source || row.revision!==source.collection.revision){output.textContent="The installed catalogue has a different source revision. Use the pinned citation above.";return;}
  button.disabled=true;output.setAttribute("role","status");output.textContent="Reading cited criteria…";
  try{
    const task=await api.previewGdpvalTask({collectionId:row.collectionId,taskId:row.taskId});
    if(!button.isConnected)return;
    const criteria=(task.rubricItems || []).filter(item=>row.itemIds.includes(item.id));
    if(task.id!==row.taskId || criteria.length!==row.itemIds.length)throw Error("The saved criteria could not be matched to this source.");
    output.innerHTML='<ul>'+criteria.map(item=>'<li>'+esc(item.criterion)+' <small>'+esc(item.id)+'</small></li>').join("")+'</ul>';
  }catch(error){if(button.isConnected)output.textContent=errorText(error);}
  finally{if(button.isConnected)button.disabled=false;}
}
document.addEventListener("toggle",event=>{
  const panel=event.target;
  if(panel instanceof HTMLDetailsElement && panel.dataset.knowledgeDomain){
    if(panel.open){openKnowledgeDomains.add(panel.dataset.knowledgeDomain);void readKnowledgePanel(panel);}
    else openKnowledgeDomains.delete(panel.dataset.knowledgeDomain);
  }
},true);
document.addEventListener("input",event=>{
  const field=event.target;if(!(field instanceof HTMLTextAreaElement) || !field.form?.matches("[data-knowledge-review]"))return;
  const id=field.closest<HTMLElement>("[data-knowledge-id]")?.dataset.knowledgeId,form=field.form;
  if(id)knowledgeDrafts.set(id,{principle:formText(form,"principle"),appliesWhen:formText(form,"appliesWhen"),evidence:formText(form,"evidence")});
});
document.addEventListener("change",event=>{
  const field=event.target;if(!(field instanceof HTMLSelectElement) || field.name!=="source")return;
  const panel=field.closest<HTMLDetailsElement>("[data-knowledge-domain]");if(panel)showKnowledgeSource(panel);
});
document.addEventListener("submit",event=>{
  const form=event.target;if(!(form instanceof HTMLFormElement))return;
  const panel=form.closest<HTMLDetailsElement>("[data-knowledge-domain]");if(!panel)return;
  event.preventDefault();
  if(form.matches("[data-knowledge-extract]")){void extractKnowledge(panel,form);return;}
  const id=form.closest<HTMLElement>("[data-knowledge-id]")?.dataset.knowledgeId;
  const row=knowledgePanels.get(panel)?.rows.find(r=>r.id===id);
  const decision=event.submitter instanceof HTMLButtonElement?event.submitter.value:"";
  if(row?.status==="proposed" && (decision==="adopt" || decision==="dismiss"))void reviewKnowledge(panel,form,row,decision);
});
document.addEventListener("click",event=>{
  const button=event.target instanceof Element && event.target.closest<HTMLButtonElement>("button");
  const panel=button && button.closest<HTMLDetailsElement>("[data-knowledge-domain]");
  if(!button || !panel)return;
  if(button.hasAttribute("data-knowledge-retry")){void readKnowledgePanel(panel);return;}
  const card=button.closest<HTMLDetailsElement>("[data-knowledge-id]");
  const row=knowledgePanels.get(panel)?.rows.find(r=>r.id===card?.dataset.knowledgeId);
  if(!row || !card)return;
  if(button.hasAttribute("data-knowledge-source")){void inspectKnowledgeSource(panel,button,row);return;}
  if(button.hasAttribute("data-knowledge-keep")){
    card.open=false;card.querySelector("summary")?.focus();
    const status=panel.querySelector<HTMLElement>("[data-knowledge-extract] [data-knowledge-status]");
    if(status)status.textContent="Hypothesis kept pending. Unadopted wording stays in this window.";
  }
});

function expertOccupationControl(w:UiWorkflow){
  const dataset=w.mode==="dataset"?state.datasets.find(d=>d.id===w.datasetId):undefined;
  if(gdpvalSnapshot(dataset))return '<p class="wf-hint">Occupational expert · assigned from the verified GDPval task.</p>';
  const domain=dataset?.metadata.industry || w.domain;
  const experts=(state.occupationalExperts ?? []).filter(row=>!domain || row.domain===domain);
  if(!experts.length && !w.expertOccupation)return "";
  const groups=[...new Set(experts.map(e=>e.domain))].map(name=>'<optgroup label="'+esc(name)+'">'+experts.filter(e=>e.domain===name)
    .map(e=>opt(e.occupation,e.occupation+" · v"+e.version,w.expertOccupation || "")).join("")+'</optgroup>').join("");
  return '<label class="field"><span>Occupational expert</span><select name="expertOccupation">'+opt("","Choose from task",w.expertOccupation || "")+groups+'</select></label>'+
    '<small>Choose an occupation to override automatic selection. Approved guidance applies to its occupation.</small>';
}
function knowledgeSourceLink(url:string,revision:string){
  if(!/^[a-f0-9]{40}$/.test(revision) || typeof api.openGdpvalSource!=="function")return esc(url);
  const tree="https://huggingface.co/datasets/openai/gdpval/tree/"+revision;
  let row:string|undefined;
  if(url!==tree){
    let remote:URL;
    try{remote=new URL(url);}catch{return esc(url);}
    const offset=remote.searchParams.get("offset") ?? "";
    const parameters=new URLSearchParams({dataset:"openai/gdpval",config:"default",split:"train",revision,offset,length:"1"});
    if(!/^(?:0|[1-9]\d{0,5})$/.test(offset) || url!=="https://datasets-server.huggingface.co/rows?"+parameters)return esc(url);
    row=offset;
  }
  return '<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer" data-knowledge-link="'+esc(revision)+'"'+
    (row!==undefined?' data-knowledge-row="'+row+'"':'')+'>OpenAI GDPval '+(row!==undefined?"row "+row:"source")+' · '+esc(revision.slice(0,12))+'</a>';
}
function expertLookupEvidence(p:Pick<UiPrompt,"expertLookup"|"occupationalExpert"|"expertOccupation">){
  const lookup=p.expertLookup;
  const selection=p.occupationalExpert;
  const origin=selection && {task:"Task and industry",source:"Verified source occupation",operator:"Operator selection"}[selection.source];
  const occupation=selection?'<p>Occupational expert · <strong>'+esc(selection.occupation)+'</strong> · '+esc(origin)+' · v'+esc(selection.version)+'</p>'+
    '<details><summary>Expert version and adopted guidance</summary><dl class="knowledge-words"><dt>Agent</dt><dd>'+esc(selection.id)+'</dd>'+
    (selection.origin?'<dt>Profile</dt><dd>'+esc(selection.origin==="local"?"Local specialist version":"Shipped specialist version")+'</dd>':'')+
    (selection.modelId?'<dt>Specialist model</dt><dd>'+esc(selection.modelId)+'</dd>':'')+
    (selection.allowGdpvalSearch!==undefined?'<dt>Verified GDPval lookup</dt><dd>'+(selection.allowGdpvalSearch?'Allowed':'Off')+'</dd>':'')+
    '<dt>Instruction source</dt><dd>'+esc(selection.path)+'</dd><dt>Source hash</dt><dd>'+esc(selection.hash)+'</dd>'+
    (selection.knowledge?'<dt>Guidance revision</dt><dd>'+esc(selection.knowledge.revision)+'</dd><dt>Adopted observations</dt><dd>'+esc(selection.knowledge.lessonIds.join(", "))+(selection.knowledge.appliedLessonIds?"</dd><dt>Included in this task</dt><dd>"+esc(selection.knowledge.appliedLessonIds.length)+" of "+esc(selection.knowledge.lessonIds.length):"")+'</dd>':'')+'</dl></details>':
    p.expertOccupation?'<p>Requested occupational expert · '+esc(p.expertOccupation)+'</p>':"";
  if(!lookup)return occupation;
  const status=lookup.status==="found"?"Matched published sources":lookup.status==="no-match"?"No matching source was found.":"The source lookup was unavailable.";
  return occupation+'<details class="wf-options"><summary>Expert source lookup</summary><p><strong>'+status+'</strong></p>'+
    (lookup.sources.length?'<ul>'+lookup.sources.map(s=>'<li>'+esc(s.occupation)+' · '+esc(s.sector)+' · '+esc(s.taskId)+'<br>'+
      knowledgeSourceLink(s.sourceUrl,s.revision)+' · '+(s.retrievedFrom==="cache"?"local cache":"retrieved from source")+'</li>').join("")+'</ul>':'')+'</details>';
}
document.addEventListener("click",async event=>{
  const target=event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[data-knowledge-link]");
  if(!target)return;
  event.preventDefault();
  try{await api.openGdpvalSource(target.dataset.knowledgeLink || "",target.dataset.knowledgeRow===undefined?undefined:Number(target.dataset.knowledgeRow));}catch{message("The verified source link could not be opened.");}
});
