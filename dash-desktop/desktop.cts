import {app,BrowserWindow,clipboard,dialog,ipcMain,nativeImage,session,shell} from "electron";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import {constants} from "node:fs";
import {randomUUID} from "node:crypto";
import {pathToFileURL} from "node:url";
import type {Bench} from "./lib/bench.cjs";
import {appMonitor} from "./lib/application-monitor.cjs";
import {desktopFailure} from "./lib/desktop-errors.cjs";
import {startOperationsLog} from "./lib/operations-log.cjs";
import {createDeviceSampler} from "./lib/device-stats.cjs";
import {judgeReadinessReasons} from "./lib/judge-readiness.cjs";
import {openWorkspace,workspaceOperations,type WorkspaceHost,type WorkspaceService} from "./lib/workspace-service.cjs";
import {createWorkspaceService} from "./lib/workspace-runtime.cjs";

const page=path.join(__dirname,"ui","index.html");
const pageUrl=pathToFileURL(page).href;
let win:BrowserWindow|null=null;
let workspace:WorkspaceService|undefined;
let monitoringStarted=false;
let monitoringDirectory:string|undefined;

function owner():BrowserWindow {
  if(!win || win.isDestroyed())throw Error("The DASH window was closed.");
  return win;
}

function startDesktopMonitoring(profileDirectory:string):void {
  if(monitoringStarted)return;
  monitoringStarted=true;
  monitoringDirectory=path.join(profileDirectory,"logs");
  void appMonitor.start({sink:startOperationsLog(monitoringDirectory)});
  let draining=false,drained=false;
  app.on("before-quit",event=>{
    if(drained)return;
    event.preventDefault();
    if(draining)return;
    draining=true;
    const finish=()=>{
      if(drained)return;
      drained=true;
      clearTimeout(deadline);
      app.quit();
    };
    const deadline=setTimeout(finish,5000);
    // Finish the runner's durable writes first. Monitoring shares the existing quit deadline.
    void workspace?.close().then(finish,finish);
  });
}

function desktopHost(profileDirectory:string):WorkspaceHost {
  return {
    openExternal:url=>shell.openExternal(url),
    stopMonitoring:()=>appMonitor.stop(),
    async openMonitoringFolder(){
      if(!monitoringDirectory)throw Error("The operations log folder is unavailable.");
      try {
        if((await fs.lstat(monitoringDirectory)).isDirectory() && !await shell.openPath(monitoringDirectory))return;
      } catch { /* The OS may include the private folder path in its error. */ }
      throw Error("The operations log folder could not be opened. Check that your profile is available and try again.");
    },
    writeClipboard:text=>clipboard.writeText(text),
    normalizeVisual(bytes,width,height){
      const image=nativeImage.createFromBuffer(bytes),size=image.getSize();
      if(image.isEmpty() || size.width!==width || size.height!==height)throw Error("The visual frame could not be decoded.");
      return image.toJPEG(90);
    },
    sampleDevice:createDeviceSampler({userData:profileDirectory,getAppMetrics:()=>app.getAppMetrics()}),
    async decideJudgeReadiness(warnings){
      const detail=warnings.map(w=>w.model+" · "+w.graders.join(", ")+"\n"+judgeReadinessReasons[w.issue]).join("\n\n");
      const choice=await dialog.showMessageBox(owner(),{type:"warning",title:"Judge readiness",message:"Some graders cannot score this evaluation.",
        detail:detail+"\n\nContinue to collect candidate responses and run the remaining checks. The affected scores will be missing.",
        buttons:["Fix setup","Continue without these scores"],defaultId:0,cancelId:0,noLink:true});
      return choice.response===1;
    },
    async chooseDatasetFile(){
      const selection=await dialog.showOpenDialog(owner(),{title:"Import a versioned dataset",properties:["openFile"],filters:[{name:"JSON Lines",extensions:["jsonl"]}]});
      if(selection.canceled || !selection.filePaths.length)return null;
      const file=selection.filePaths[0],selected=await fs.lstat(file);
      const limit=2_000_000, invalid=()=>Error("Choose a JSONL file under 2 MB.");
      if(!selected.isFile() || selected.size>limit)throw invalid();
      const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
      try {
        const stat=await handle.stat();
        if(!stat.isFile() || stat.dev!==selected.dev || stat.ino!==selected.ino || stat.size>limit)throw invalid();
        const buffer=Buffer.allocUnsafe(limit+1);
        let size=0;
        while(size<buffer.length){
          const {bytesRead}=await handle.read(buffer,size,buffer.length-size,null);
          if(!bytesRead)break;
          size+=bytesRead;
        }
        if(size>limit)throw invalid();
        return {name:path.basename(file),text:buffer.toString("utf8",0,size)};
      } finally {await handle.close();}
    },
    async saveRunExport(defaultName,contents){
      const target=await dialog.showSaveDialog(owner(),{title:"Export this run",defaultPath:defaultName,filters:[{name:"JSON",extensions:["json"]}]});
      if(target.canceled || !target.filePath)return false;
      const temp=path.join(path.dirname(target.filePath),".dash-"+randomUUID()+".tmp");
      const file=await fs.open(temp,"wx",0o600);
      try {
        try {await file.writeFile(contents());}
        finally {await file.close();}
        await fs.rename(temp,target.filePath);
      } catch(error) {
        await fs.rm(temp,{force:true}).catch(()=>{});
        throw error;
      }
      return true;
    },
  };
}

function initialize(prepared?:Bench):WorkspaceService {
  if(workspace)return workspace;
  const profileDirectory=app.getPath("userData");
  const options={profileDirectory,host:desktopHost(profileDirectory),
    onPlanningStage:(stage:UiPlanningEvent)=>win?.webContents.send("dash:planningStage",stage)};
  // The smoke test supplies and retains its already populated runner.
  const service=prepared ? createWorkspaceService(prepared,options,()=>{}) : openWorkspace(options);
  workspace=service;
  startDesktopMonitoring(service.profileDirectory);
  session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
  for(const operation of workspaceOperations){
    ipcMain.handle("dash:"+operation,(event,...args:unknown[])=>{
      const frame=event.senderFrame;
      if(!win || win.isDestroyed() || !frame || event.sender!==win.webContents ||
          frame!==win.webContents.mainFrame || frame.url.split("#")[0]!==pageUrl)throw Error("Invalid sender.");
      return service.dispatch(operation,args);
    });
  }
  return service;
}

/** Trusted main-process entry used by the bundled demo before it opens its window. */
export function desktopWorkspace():WorkspaceService {
  try {return initialize();}
  catch(error){throw Error(desktopFailure("startup",error));}
}

export function currentWindow():BrowserWindow|null {return win;}
export function openWindow():Promise<BrowserWindow> { return openWorkspaceWindow(); }
export async function openWorkspaceWindow(prepared?:Bench):Promise<BrowserWindow> {
  if (win && !win.isDestroyed()) return win;
  return appMonitor.async("workspace.open",async()=>{
    initialize(prepared);
    const window=new BrowserWindow({
      title:"DASH",width:1310,height:910,minWidth:760,minHeight:590,backgroundColor:"#edf3f6",show:false,
      webPreferences:{preload:path.join(__dirname,"preload.cjs"),sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false},
    });
    win=window;
    window.removeMenu();
    window.webContents.setWindowOpenHandler(()=>({action:"deny"}));
    window.webContents.on("will-navigate",e=>e.preventDefault());
    window.once("ready-to-show",()=>window.show());
    window.on("closed",()=>{if (win===window) {workspace?.cancelPlanning();win=null;}});
    await window.loadFile(page,{hash:process.argv.includes("--developer") ? "developer" : "home"});
    return window;
  });
}
