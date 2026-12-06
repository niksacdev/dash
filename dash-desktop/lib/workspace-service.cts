import * as path from "node:path";
import {Bench} from "./bench.cjs";
import {acquireWorkspaceOwnership} from "./workspace-ownership.cjs";
import {createWorkspaceService} from "./workspace-runtime.cjs";
import type {WorkspaceOptions,WorkspaceService} from "./workspace-contract.cjs";
export {workspaceOperations,isWorkspaceOperation} from "./workspace-contract.cjs";
export type {WorkspaceCommands,WorkspaceArguments,WorkspaceOperation,WorkspaceReply,WorkspaceOptions,WorkspaceService,WorkspaceHost} from "./workspace-contract.cjs";

/** Acquire ownership before opening SQLite: Bench startup reconciles unfinished runs. */
export function openWorkspace(options:WorkspaceOptions):WorkspaceService {
  if(typeof options.profileDirectory!=="string" || !options.profileDirectory.trim() || options.profileDirectory.includes("\0"))
    throw Error("Choose a workspace profile directory.");
  const ownership=acquireWorkspaceOwnership(options.profileDirectory);
  const profileDirectory=ownership.profileDirectory;
  let bench:Bench|undefined;
  try {
    bench=new Bench(path.join(profileDirectory,"dash.sqlite"),options.adapters);
    const database=bench.db;
    return createWorkspaceService(bench,{...options,profileDirectory},()=>{
      try {database.close();} finally {ownership.close();}
    });
  } catch(error) {
    try {bench?.db.close();} finally {ownership.close();}
    throw error;
  }
}
