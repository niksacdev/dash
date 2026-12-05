import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { PacketEvidenceStore } from "./packet-evidence.ts";
import type { PacketRelease } from "./release.ts";

export type ServedRelease = PacketRelease & { nativeKey: string };
export const flow = { schema: 1, flowId: "commissioning", name: "Commissioning packet reviewer",
  description: "Checks a robot cell’s signed commissioning paperwork and identifies what the coordinator can close." } as const;

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type":"application/json", "Cache-Control":"no-store" }).end(JSON.stringify(body));
}
function authorized(key: string, authorization: string | undefined): boolean {
  const expected = Buffer.from("Bearer " + key), actual = Buffer.from(authorization ?? "");
  return actual.length === expected.length && timingSafeEqual(expected, actual);
}
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const runResource = /^\/runs\/[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}(?:\/(events|stop))?$/;
const maxInput = 1024 * 1024;

async function admissionRow(response:Response):Promise<Record<string,unknown>> {
  const reader=response.body?.getReader();
  if (!reader) throw Error("Missing native admission.");
  const parts:Uint8Array[]=[];
  let size=0;
  try {
    while (true) {
      const chunk=await reader.read();
      if (chunk.done) break;
      size+=chunk.value.byteLength;
      if (size>32768) throw Error("Oversized native admission.");
      parts.push(chunk.value);
    }
    const row:unknown=JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (!row || typeof row!=="object" || Array.isArray(row) || !("run_id" in row) ||
        typeof row.run_id!=="string" || !identifier.test(row.run_id)) throw Error("Invalid native admission.");
    return {run_id:row.run_id,...("session_id" in row && {session_id:row.session_id}),...("status" in row && {status:row.status})};
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
}

async function publicRun(req: IncomingMessage): Promise<{input:string;session_id:string} | null> {
  if (!req.headers["content-type"]?.startsWith("application/json")) return null;
  let size = 0;
  const parts: Buffer[] = [];
  for await (const part of req) {
    const bytes: Buffer = Buffer.isBuffer(part) ? part : Buffer.from(part);
    size += bytes.length;
    // One UTF-8 byte can need six characters of JSON escaping.
    if (size > 6 * maxInput + 256) return null;
    parts.push(bytes);
  }
  const value: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => key !== "input" && key !== "session_id") ||
      !("input" in value) || typeof value.input !== "string" || !value.input.trim() ||
      Buffer.byteLength(value.input) > maxInput || !("session_id" in value) ||
      typeof value.session_id !== "string" || !identifier.test(value.session_id)) return null;
  return { input: value.input, session_id: value.session_id };
}

export function ownerServer(nativeOrigin: string, ownerKey: string, releases: readonly ServedRelease[], evidence?:PacketEvidenceStore) {
  if (!/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(nativeOrigin) || releases.length === 0 ||
      releases.some(r => !/^packet-review-v[1-9][0-9]{0,5}$/.test(r.model) || !/^[a-f0-9]{64}$/.test(r.digest)))
    throw Error("The owner needs verified, local packet-review profiles.");
  const pinned = new Map(releases.map(r => [r.digest, r]));
  const catalog = { ...flow, versions: releases.map(({ label, model, digest, description }) => ({ label, model, digest, description })) };
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 20_000 }, async (req, res) => {
    const path = req.url ?? "";
    if (req.method === "GET" && path === "/health") return json(res, 200, { status:"ok" });
    if (!authorized(ownerKey, req.headers.authorization)) return json(res, 401, { error:"Owner key required." });
    const root = req.method === "GET" && path === "/v1/capabilities";
    const match = /^\/p\/([0-9a-f]{64})\/v1(\/[A-Za-z0-9_.:\/-]+)$/.exec(path);
    const release = root ? releases[0] : pinned.get(match?.[1] ?? "");
    const suffix = root ? "/capabilities" : match?.[2];
    if (!release || !suffix) return json(res, 404, { error:"No such published version or operation." });
    const evidenceRun = /^\/runs\/([A-Za-z0-9][A-Za-z0-9_.:-]{0,127})\/tool-evidence$/.exec(suffix);
    if (req.method === "GET" && evidenceRun && evidence) {
      try {
        const receipt = evidence.receipt(release.digest,evidenceRun[1]);
        if (!receipt) return json(res,404,{error:"No attributable public evidence for this case."});
        res.setHeader("X-Dash-Agent-Version",release.digest);
        return json(res,200,receipt);
      } catch { return json(res,503,{error:"Public tool evidence is temporarily unavailable."}); }
    }
    const resource = runResource.exec(suffix);
    const get = req.method === "GET" && (suffix === "/capabilities" || suffix === "/models" ||
      (resource && resource[1] !== "stop"));
    const post = req.method === "POST" && (suffix === "/runs" || resource?.[1] === "stop");
    if (!get && !post) return json(res, 404, { error:"No such native evaluation operation." });
    const abort = new AbortController();
    res.once("close", () => abort.abort());
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(resource?.[1] === "events" ? 660_000 : 45_000)]);
    try {
      const headers: Record<string,string> = { Authorization: "Bearer " + release.nativeKey };
      let body: string | undefined;
      let caseSession: string | undefined;
      if (post && suffix === "/runs") {
        const id = req.headers["idempotency-key"];
        if (typeof id !== "string" || !identifier.test(id)) return json(res, 400, { error:"A valid idempotency key is required." });
        const payload = await publicRun(req);
        if (!payload) return json(res, 400, { error:"Send one public input and a fresh case session." });
        body = JSON.stringify(payload);
        caseSession = payload.session_id;
        evidence?.reserve(caseSession,release.digest);
        headers["Content-Type"] = "application/json";
        headers["Idempotency-Key"] = id;
      }
      if (resource?.[1] === "events") {
        headers.Accept = "text/event-stream";
        const cursor = req.headers["last-event-id"];
        if (typeof cursor === "string" && /^\d{1,16}$/.test(cursor)) headers["Last-Event-ID"] = cursor;
      }
      const response = await fetch(nativeOrigin + "/p/" + release.model + "/v1" + suffix,
        { method: req.method, headers, body, redirect:"error", signal });
      if (!root) res.setHeader("X-Dash-Agent-Version", release.digest);
      if (!response.ok) {
        await response.body?.cancel();
        return json(res, response.status, { error:"Hermes could not serve this version’s request." });
      }
      if (caseSession && evidence) {
        const admitted=await admissionRow(response);
        if (!("session_id" in admitted) || admitted.session_id===caseSession)
          evidence.admitted(caseSession,release.digest,admitted.run_id);
        return json(res,response.status,admitted);
      }
      if (suffix === "/capabilities") {
        const caps: unknown = await response.json();
        if (!caps || typeof caps !== "object" || !("object" in caps) || caps.object !== "hermes.api_server.capabilities")
          throw Error("Invalid native Hermes capabilities.");
        return json(res, 200, root ? { ...caps, dash_agent_versions: catalog } :
          { ...caps, ...(evidence && {dash_tool_evidence:{schema:1,kinds:["commissioning-packet"]}}), dash_agent_version: {schema:1,flowId:flow.flowId,digest:release.digest} });
      }
      res.writeHead(response.status, { "Content-Type": resource?.[1] === "events" ? "text/event-stream" : "application/json",
        "Cache-Control":"no-store" });
      res.flushHeaders();
      const reader = response.body?.getReader();
      if (reader) try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (!res.write(chunk.value)) await once(res, "drain", { signal });
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      res.end();
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) { res.destroy(); return; }
      if (error instanceof SyntaxError && post) return json(res, 400, { error:"Invalid JSON input." });
      json(res, 502, { error:"Hermes could not confirm this request. Check the recorded run before retrying." });
    }
  });
  server.maxConnections = 64;
  return server;
}
