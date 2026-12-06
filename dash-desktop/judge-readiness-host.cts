import {app,MessageChannelMain,type WebContents,type WebFrameMain} from "electron";
import {AsyncLocalStorage} from "node:async_hooks";
import type {WorkspaceHost} from "@dash/service";
import {judgeReadinessReasons} from "@dash/service/desktop";

const requestingDocument=new AsyncLocalStorage<{frame:WebFrameMain;signal:AbortSignal}>();

/** Keep consent with the document that invoked start, including while judge preflight awaits its runtime. */
export async function withLaunchDocument<T>(contents:WebContents,frame:WebFrameMain,launch:()=>Promise<T>):Promise<T> {
  const life=new AbortController();
  const cancel=()=>life.abort();
  const navigate=(details:Electron.Event<Electron.WebContentsDidStartNavigationEventParams>)=>{if(details.isMainFrame)cancel();};
  contents.on("did-start-navigation",navigate);
  contents.once("render-process-gone",cancel);
  contents.once("destroyed",cancel);
  app.once("before-quit",cancel);
  try {return await requestingDocument.run({frame,signal:life.signal},launch);}
  finally {
    cancel();
    contents.off("did-start-navigation",navigate);
    contents.off("render-process-gone",cancel);
    contents.off("destroyed",cancel);
    app.off("before-quit",cancel);
  }
}

export const decideJudgeReadiness:NonNullable<WorkspaceHost["decideJudgeReadiness"]>=async warnings=>{
  const origin=requestingDocument.getStore();
  if(!origin || origin.signal.aborted || origin.frame.detached)return false;
  const items=warnings.map(({model,graders,issue})=>({model,graders,reason:judgeReadinessReasons[issue]}));
  const {port1,port2}=new MessageChannelMain();
  return new Promise(resolve=>{
    const finish=(allow:boolean)=>{
      origin.signal.removeEventListener("abort",cancel);
      port2.removeAllListeners();
      port2.close();
      resolve(allow);
    };
    const cancel=()=>finish(false);
    origin.signal.addEventListener("abort",cancel,{once:true});
    port2.once("close",cancel);
    port2.once("message",event=>finish(event.data===true && !origin.signal.aborted));
    port2.start();
    try {origin.frame.postMessage("dash:judgeReadiness",items,[port1]);}
    catch {port1.close();cancel();}
  });
};
