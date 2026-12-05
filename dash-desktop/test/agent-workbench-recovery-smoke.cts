import assert from "node:assert/strict";

interface RecoveryWindow {
  route:(name:string)=>Promise<void>;
  wait:(check:()=>unknown,message:string)=>Promise<void>;
  fill:(selector:string,value:string)=>Promise<void>;
  click:(selector:string)=>Promise<void>;
  js:(source:string)=>Promise<unknown>;
  reload:()=>Promise<void>;
  holdQuickGraders:()=>{pending:()=>boolean;release:()=>void};
}

export async function verifyDelayedGraderScope(ui:RecoveryWindow,promptId:string,answer:string,action:string){
  const q=JSON.stringify;
  await ui.route("compare");
  await ui.wait(()=>ui.js("activeScopes.quick==='models' && !!document.querySelector('#quick-models')"),"Open the model setup on the shared approved prompt");
  await ui.fill('[data-qc-measure="0"] [data-qc-field=choice]',"saved:"+answer);
  await ui.click('[data-save-run-draft="quick"]');
  await ui.wait(()=>ui.js("!mountedIsDirty('quick')"),"Save the model workbench's selected grader");
  await ui.route("prompts");
  await ui.wait(()=>ui.js("!!document.querySelector('[data-wf-use]')"),"Load the shared prompt library without an editing form");
  const key="dash.attachedGraders.v1.prompt:"+promptId;
  const settings=(id:string)=>JSON.stringify({ids:[id],generic:false,mapped:[{index:0,id}]});
  await ui.js("localStorage.setItem("+q(key)+","+q(settings(answer))+");localStorage.setItem("+q(key+".agents")+","+q(settings(action))+")");
  const held=ui.holdQuickGraders();
  try{
    await ui.js("(()=>{const p=workflows.quick.approved;if(p?.id!=="+q(promptId)+")throw Error('Wrong approved task');"+
      "quickGradingPlans.delete(p.id);window.delayedGradeCompleted=false;"+
      "void loadQuickGrading(p).finally(()=>{window.delayedGradeCompleted=true});})()");
    await ui.wait(held.pending,"Model grader options are waiting in IPC");
    await ui.route("eval-agent/single");
    await ui.wait(()=>ui.js("activeScopes.quick==='agents'"),"Open the agent workspace before the model grader response returns");
  }finally{held.release();}
  await ui.wait(()=>ui.js("window.delayedGradeCompleted"),"Original model IPC response completed");
  assert.equal(await ui.js("workbenchViews.get('quick/models').quickGrades.get("+q(promptId)+").measures.size"),0,
    "A late response cannot install the active agent workspace's choices in the parked model draft");
  await ui.route("compare");
  await ui.wait(()=>ui.js("quickGradingPlans.get("+q(promptId)+")?.measures.values().next().value?.choice==="+q("saved:"+answer)),
    "Returning to the model setup restores its own saved grader mapping");
}

export async function verifyLegacyGrading(ui:RecoveryWindow,prompt:string,snapshot:string,agent:string,answer:string,action:string){
  const q=JSON.stringify;
  await ui.route("agents");
  await ui.wait(()=>ui.js("!!document.querySelector('[data-agent-catalog]')"),"Inspect legacy setup receipts from outside a draft");
  const mixed="legacy-mixed-"+prompt,variant="legacy-variant-"+prompt,modelOnly="model-"+prompt;
  const model="lmstudio/qa-ledger-2b",quick="dash.quick-lineups.v1",dataset="dash.dataset-setup.v1";
  const attach="dash.attachedGraders.v1.",weight="dash.weights.1.";
  const source:Record<string,unknown>={
    [quick]:{active:prompt,lineups:[{promptId:prompt,lanes:[agent,null],rubrics:[]},{promptId:mixed,lanes:[model,agent],rubrics:[]},{promptId:modelOnly,lanes:[model,null],rubrics:[]},{promptId:variant,lanes:[model,null],rubrics:[]}]},
    [dataset]:{snapshot,variant,lanes:[agent,null],scorer:"selected-graders",judge:"",inputCap:"",outputCap:""}
  };
  const expected:Record<string,unknown>={};
  const subjects=[["prompt:"+prompt,"agents"],["prompt:"+mixed,"legacy-mixed"],["dataset:"+snapshot,"agents"],["prompt:"+variant,"agents"],["prompt:"+modelOnly,"models"]];
  for(const [subject,scope] of subjects){
    const settings={ids:[answer,action],generic:false,mapped:[{index:0,id:answer},{index:1,id:action}]};
    const weights={enabled:true,rows:[{key:"grader:"+action,weight:70,mandatory:true},{key:"grader:"+answer,weight:30,mandatory:false}]};
    source[attach+subject]=settings;source[weight+subject]=weights;
    const suffix=scope==="models"?"":"."+scope;
    expected[attach+subject+suffix]=settings;expected[weight+subject+suffix]=weights;
  }
  expected[attach+"prompt:"+variant]=source[attach+"prompt:"+variant];
  expected[weight+"prompt:"+variant]=source[weight+"prompt:"+variant];
  const preserved=weight+"prompt:"+variant+".agents";
  source[preserved]=expected[preserved]={enabled:false,rows:[]};
  await ui.js("(()=>{for(const key of "+q([...Object.keys(expected),quick+".agents",quick+".legacy-mixed",dataset+".agents"])+")localStorage.removeItem(key);"+
    "for(const [key,value] of Object.entries("+q(source)+"))localStorage.setItem(key,JSON.stringify(value));})()");
  await ui.reload();
  await ui.wait(()=>ui.js("!!document.querySelector('[data-agent-catalog]')"),"Open the upgraded window on the seeded saved receipts");
  const persisted=await ui.js("Object.fromEntries("+q(Object.keys(expected))+".map(key=>[key,JSON.parse(localStorage.getItem(key))]))");
  assert.deepEqual(persisted,expected,"Restore the associated grader mappings and criteria weights for each upgraded receipt");
  const agentOnly=["prompt:"+prompt,"prompt:"+mixed,"dataset:"+snapshot].flatMap(subject=>[attach+subject,weight+subject]);
  assert.deepEqual(await ui.js(q(agentOnly)+".filter(key=>localStorage.getItem(key)!==null)"),[],"The model workspace cannot inherit agent-only and mixed grading");
  assert.equal(await ui.js("JSON.parse(localStorage.getItem("+q(dataset+".agents")+")).variant"),variant);
  assert.deepEqual(await ui.js("JSON.parse(localStorage.getItem("+q(quick)+")).lineups.map(row=>row.promptId)"),[modelOnly,variant]);
}
