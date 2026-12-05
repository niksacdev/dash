import { DatabaseSync } from "node:sqlite";

const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const revision = /^[A-Z]$/;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

// This is the only output contract that the packet owner publishes. Never send
// hook arguments, model text, or the underlying tool response through this route.
function publicPacket(value: unknown) {
  if (!record(value) || value.kind !== "commissioning-packet") return;
  if (value.status === "not_found") return {kind:"commissioning-packet",status:"not_found"};
  if (value.status !== "found" || typeof value.packetId !== "string" || !/^RC-\d{1,6}$/.test(value.packetId) ||
      typeof value.requiredSignedRevision !== "string" || !revision.test(value.requiredSignedRevision) ||
      !Array.isArray(value.signedRevisions) || value.signedRevisions.length > 8 ||
      !value.signedRevisions.every((v:unknown) => typeof v === "string" && revision.test(v))) return;
  return {kind:"commissioning-packet",status:"found",packetId:value.packetId,
    requiredSignedRevision:value.requiredSignedRevision,signedRevisions:value.signedRevisions};
}

/** Private, bounded side channel between this owner and its local post_tool_call hook. */
export class PacketEvidenceStore {
  private readonly db:DatabaseSync;
  private disabled = false;
  constructor(path:string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=500;
      CREATE TABLE admissions(session TEXT PRIMARY KEY, digest TEXT NOT NULL, run TEXT, ambiguous INTEGER DEFAULT 0);
      CREATE INDEX admitted_run ON admissions(digest,run);
      CREATE TABLE calls(session TEXT, call TEXT, evidence TEXT, PRIMARY KEY(session,call));`);
  }
  close() { this.db.close(); }

  reserve(session:string,digest:string):void {
    try {
      // Even an idempotent re-submission makes the association conservative.
      // Never evict a claim and then accept a later run under the same session.
      const changed = this.db.prepare("UPDATE admissions SET ambiguous=1 WHERE session=?").run(session).changes;
      if (!changed) this.db.prepare(`INSERT INTO admissions(session,digest)
        SELECT ?,? WHERE (SELECT count(*) FROM admissions)<2048`).run(session,digest);
    } catch { this.disabled=true; }
  }
  admitted(session:string,digest:string,run:unknown) {
    if (typeof run !== "string" || !identifier.test(run)) return;
    try { this.db.prepare("UPDATE admissions SET run=? WHERE session=? AND digest=? AND ambiguous=0 AND run IS NULL").run(run,session,digest); }
    catch { this.disabled=true; }
  }
  receipt(digest:string,run:string) {
    if (this.disabled) return;
    const rows = this.db.prepare("SELECT session FROM admissions WHERE digest=? AND run=? AND ambiguous=0 LIMIT 2").all(digest,run);
    const session = rows[0]?.session;
    if (rows.length!==1 || typeof session!=="string" || !identifier.test(session)) return;
    const actions = this.db.prepare("SELECT call,evidence FROM calls WHERE session=? AND evidence IS NOT NULL LIMIT 32").all(session)
      .flatMap(row => {
        if (typeof row.call !== "string" || !identifier.test(row.call) || typeof row.evidence !== "string" || row.evidence.length>1024) return [];
        try {
          const evidence=publicPacket(JSON.parse(row.evidence));
          return evidence ? [{tool:"lookup_packet",callId:row.call,evidence}] : [];
        } catch { return []; }
      });
    return {schema:1,digest,runId:run,sessionId:session,actions};
  }
}
