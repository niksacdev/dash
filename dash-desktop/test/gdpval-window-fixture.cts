import {gdpvalRevision,gdpvalSourceUrl,type GdpvalTask,type GdpvalTaskPin} from "../../packages/service/dist/lib/gdpval-source.cjs";

export const industrialCriterion="The process identifies the exception handoff and the role receiving it.";
export function industrialWindowTask(pin:GdpvalTaskPin):GdpvalTask {
  const rubric=pin.rubricItemIds.map((id,i)=>({id,criterion:i?"The source describes a complementary release control.":industrialCriterion,weight:2}));
  const publishedRubric=Array.from({length:pin.originalRubricCount},(_,i)=>{
    const item=rubric[i];
    return item?{id:item.id,criterion:item.criterion,points:item.weight}:
      {id:"00000000-0000-4000-8000-"+i.toString().padStart(12,"0"),criterion:"Render the accompanying facility diagram "+i+".",points:1};
  });
  return {...pin,prompt:"Review exception handling for a synthetic dispatch process.",referenceFiles:[],deliverableFiles:[],
    rubric,publishedRubric,
    revision:gdpvalRevision,sourceUrl:gdpvalSourceUrl};
}
