import assert from "node:assert/strict";
import {fork} from "node:child_process";
import {once} from "node:events";
import {chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {test, type TestContext} from "node:test";
import {acquireWorkspaceOwnership, WorkspaceBusyError, WorkspaceProfileError} from "../lib/workspace-ownership.cjs";

function tempFolder(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), "dash-ownership-"));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  return root;
}

test("each profile can have one owner and still write and read its workspace in WAL mode", t => {
  const root = tempFolder(t);
  const profile = join(root, "first");
  const owner = acquireWorkspaceOwnership(profile);
  const second = acquireWorkspaceOwnership(join(root, "second"));
  try {
    assert.throws(() => acquireWorkspaceOwnership(profile), WorkspaceBusyError);
    const file = join(profile, "dash.sqlite");
    assert.equal(existsSync(file), false);
    const writer = new DatabaseSync(file);
    try {
      assert.equal(writer.prepare("PRAGMA journal_mode=WAL").get()?.journal_mode, "wal");
      writer.exec("CREATE TABLE cases(id INTEGER PRIMARY KEY)");
      const reader = new DatabaseSync(file, {readOnly: true});
      try {
        reader.exec("BEGIN");
        assert.equal(reader.prepare("SELECT count(*) AS n FROM cases").get()?.n, 0);
        writer.exec("INSERT INTO cases VALUES(1)");
        reader.exec("COMMIT");
        assert.equal(reader.prepare("SELECT id FROM cases").get()?.id, 1);
      } finally {
        reader.close();
      }
    } finally {
      writer.close();
    }
  } finally {
    owner.close();
    second.close();
  }

  const reopened = acquireWorkspaceOwnership(profile);
  try {
    owner.close();
    assert.throws(() => acquireWorkspaceOwnership(profile), WorkspaceBusyError);
  } finally {
    reopened.close();
  }
});

test("a competing process is refused until the owner dies, preserving the existing workspace", async t => {
  const profile = tempFolder(t);
  const file = join(profile, "dash.sqlite");
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE runs(id TEXT PRIMARY KEY, status TEXT); INSERT INTO runs VALUES('saved', 'running')");
  } finally {
    db.close();
  }
  const before = readFileSync(file);
  const child = fork(join(__dirname, "workspace-owner-child.cjs"), [profile], {
    execArgv: [], timeout: 10000, killSignal: "SIGKILL",
  });
  const exited = once(child, "exit");
  try {
    const [state] = await Promise.race([once(child, "message"), exited]);
    assert.equal(state, "owned");
    const start = performance.now();
    assert.throws(() => acquireWorkspaceOwnership(profile), (error: unknown) =>
      error instanceof WorkspaceBusyError && error.code === "DASH_WORKSPACE_BUSY" && /Close the other DASH process/.test(error.message));
    assert.ok(performance.now() - start < 2000, "a busy workspace should return immediately");
  } finally {
    child.kill("SIGKILL");
    await exited;
  }

  if (process.platform === "win32" && child.signalCode === null) {
    assert.notEqual(child.exitCode, null);
    assert.notEqual(child.exitCode, 0);
  } else {
    assert.equal(child.signalCode, "SIGKILL");
  }
  acquireWorkspaceOwnership(profile).close();
  assert.deepEqual(readFileSync(file), before);
});

test("a damaged ownership file preserves the underlying error and leaves workspace data untouched", t => {
  const profile = tempFolder(t);
  writeFileSync(join(profile, "dash-owner.sqlite"), "damaged ownership database");
  assert.throws(() => acquireWorkspaceOwnership(profile), {code: "ERR_SQLITE_ERROR", errcode: 26});
  assert.equal(existsSync(join(profile, "dash.sqlite")), false);
});

test("mutable POSIX profiles and files fail before open while legacy read permissions are preserved",
  {skip: process.getuid === undefined}, t => {
    const root = tempFolder(t);
    const profile = join(root, "private");
    mkdirSync(profile, {mode: 0o700});
    chmodSync(root, 0o777);
    try {
      assert.throws(() => acquireWorkspaceOwnership(profile), WorkspaceProfileError);
      assert.equal(existsSync(join(profile, "dash-owner.sqlite")), false);
    } finally {
      chmodSync(root, 0o700);
    }
    chmodSync(profile, 0o775);
    assert.throws(() => acquireWorkspaceOwnership(profile), WorkspaceProfileError);
    assert.equal(existsSync(join(profile, "dash-owner.sqlite")), false);
    chmodSync(profile, 0o755);
    const database = join(profile, "dash.sqlite");
    writeFileSync(database, "existing bytes");
    chmodSync(database, 0o664);
    assert.throws(() => acquireWorkspaceOwnership(profile), WorkspaceProfileError);
    assert.equal(existsSync(join(profile, "dash-owner.sqlite")), false);
    chmodSync(database, 0o644);
    acquireWorkspaceOwnership(profile).close();
    assert.equal(statSync(profile).mode & 0o777, 0o755);
    assert.equal(statSync(database).mode & 0o777, 0o644);
    assert.equal(readFileSync(database, "utf8"), "existing bytes");
  });

test("profile links and aliased SQLite data, locks and journals fail before either database opens", t => {
  const root = tempFolder(t);
  const profile = join(root, "direct");
  mkdirSync(profile, {mode: 0o700});
  const directoryLink = join(root, "linked-profile");
  symlinkSync(profile, directoryLink, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => acquireWorkspaceOwnership(directoryLink), WorkspaceProfileError);
  const original = join(root, "existing-data");
  writeFileSync(original, "retain these bytes");
  for (const base of ["dash.sqlite", "dash-owner.sqlite"]) {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      const target = join(profile, base + suffix);
      linkSync(original, target);
      try {
        assert.throws(() => acquireWorkspaceOwnership(profile), WorkspaceProfileError);
        if (base + suffix !== "dash-owner.sqlite") assert.equal(existsSync(join(profile, "dash-owner.sqlite")), false);
      } finally {
        unlinkSync(target);
      }
    }
  }
  if (process.platform !== "win32") {
    symlinkSync(original, join(profile, "dash.sqlite"));
    assert.throws(() => acquireWorkspaceOwnership(profile), WorkspaceProfileError);
  }
  assert.equal(readFileSync(original, "utf8"), "retain these bytes");
});

test("a publicly traversable existing profile is rejected before creating any database", {skip:process.getuid===undefined}, t=>{
  // /tmp is publicly traversable on the supported POSIX hosts, unlike a per-user TMPDIR.
  const directory=mkdtempSync("/tmp/dash-public-profile-");
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  chmodSync(directory,0o755);
  const data=join(directory,"dash.sqlite");
  writeFileSync(data,"synthetic marker",{mode:0o644});
  assert.throws(()=>acquireWorkspaceOwnership(directory),WorkspaceProfileError);
  assert.equal(readFileSync(data,"utf8"),"synthetic marker");
  assert.equal(existsSync(join(directory,"dash-owner.sqlite")),false);
});
