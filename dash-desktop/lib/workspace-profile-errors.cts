// Safe startup errors can be formatted before the SQLite runtime is loaded.
const busy = "This workspace is already open. Close the other DASH process using this profile, or open a different profile.";
const unsafe = "Choose a profile folder owned by your account, with unlinked database files and access restricted to your account. On macOS or Linux, use an owner-only profile folder or parent directory.";

export class WorkspaceBusyError extends Error {
  readonly code = "DASH_WORKSPACE_BUSY";
  constructor() { super(busy); this.name = "WorkspaceBusyError"; }
}

export class WorkspaceProfileError extends Error {
  readonly code = "DASH_UNSAFE_WORKSPACE";
  constructor() { super(unsafe); this.name = "WorkspaceProfileError"; }
}

export function workspaceOpenRecovery(error: unknown): string | undefined {
  if (!(error instanceof Error && "code" in error)) return undefined;
  if (error.code === "DASH_WORKSPACE_BUSY") return busy;
  if (error.code === "DASH_UNSAFE_WORKSPACE") return unsafe;
  return undefined;
}
