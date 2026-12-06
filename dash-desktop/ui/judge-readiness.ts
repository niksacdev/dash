"use strict";

let judgeDecisionFocus:{workflow:UiWorkflow;choice:string}|undefined;
function restoreJudgeDecisionFocus(workflow:UiWorkflow):void {
  if(judgeDecisionFocus?.workflow!==workflow)return;
  const {choice}=judgeDecisionFocus;
  judgeDecisionFocus=undefined;
  if(!showCurrentWorkflow(workflow))return;
  const surface=document.querySelector<HTMLElement>(`[data-guided-run="${workflow.mode}"]`);
  const target=choice==="fix"?surface?.querySelector<HTMLElement>('.run-stages [data-stage-target="graders"]')
    :surface?.querySelector<HTMLElement>('.go-button:not(:disabled),[data-picker-submit]:not(:disabled)');
  target?.focus({preventScroll:false});
}

window.dash?.onJudgeReadinessDismissed?.(choice=>{
  const mode=workflowMode(),workflow=mode && workflows[mode];
  if(!workflow || workflow.busy!=="start")return;
  if(choice==="fix")workflow.runStage="graders";
  judgeDecisionFocus={workflow,choice};
});
