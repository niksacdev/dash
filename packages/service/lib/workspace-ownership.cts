import {lstatSync} from "node:fs";
import {join} from "node:path";
import {allowsOtherWrites,ensureOwnedDirectory} from "./owned-directory.cjs";
import {DatabaseSync} from "node:sqlite";

import {WorkspaceBusyError, WorkspaceProfileError} from "./workspace-profile-errors.cjs";
export {WorkspaceBusyError, WorkspaceProfileError};

export interface WorkspaceOwnership {
  readonly profileDirectory: string;
  close(): void;
}

function checkedProfile(requested: string): string {
  const {directory,privateBoundary}=ensureOwnedDirectory(requested,()=>new WorkspaceProfileError());
  const uid=process.getuid?.();
  // New SQLite files can inherit ordinary read bits. An owner-only traversal boundary protects all companions.
  if (uid !== undefined && !privateBoundary) throw new WorkspaceProfileError();
  for (const database of ["dash.sqlite", "dash-owner.sqlite"]) {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      const stat = lstatSync(join(directory, database + suffix), {throwIfNoEntry: false});
      if (stat && (!stat.isFile() || stat.nlink !== 1 || (uid !== undefined && stat.uid !== uid) || allowsOtherWrites(stat)))
        throw new WorkspaceProfileError();
    }
  }
  return directory;
}

export function acquireWorkspaceOwnership(profileDirectory: string): WorkspaceOwnership {
  const directory = checkedProfile(profileDirectory);

  // Keep the sidecar in place across opens. Unlinking it could give two owners locks on different inodes.
  const lock = new DatabaseSync(join(directory, "dash-owner.sqlite"));
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN IMMEDIATE");
  } catch (error) {
    lock.close();
    // SQLite's low byte identifies SQLITE_BUSY across extended result codes.
    if (error instanceof Error && "errcode" in error && typeof error.errcode === "number"
      && (error.errcode & 0xff) === 5) throw new WorkspaceBusyError();
    throw error;
  }

  let closed = false;
  return {
    profileDirectory: directory,
    close() {
      if (closed) return;
      lock.close();
      closed = true;
    },
  };
}
