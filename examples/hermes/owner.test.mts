import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtemp, cp, rm, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { PacketEvidenceStore } from "./packet-evidence.ts";
import { ownerServer } from "./owner.ts";
import { packetRevisions, releaseDigest, releaseNote } from "./release.ts";

async function listen(server: Server) {
  await new Promise<void>((resolve,reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return "http://127.0.0.1:" + address.port;
}
async function close(server: Server) {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}

test("release identity follows the served behavior and a newly added instruction version is discoverable", async () => {
  const source = fileURLToPath(new URL(".", import.meta.url));
  const fixture = await mkdtemp(join(tmpdir(), "packet-revisions-"));
  try {
    for (const file of ["Dockerfile","serve.ts","tool-scope.ts","owner.ts","packet-evidence.ts","release.ts","packet-review-v1.md","packet-review-v2.md","packet-register"])
      await cp(join(source,file),join(fixture,file),{recursive:true});
    const digest = (label = "v1", model = "owner-model", harness = "owner-commit") =>
      releaseDigest(fixture, label, { model }, harness);
    const original = await digest();
    assert.match(original,/^[0-9a-f]{64}$/);
    assert.notEqual(await digest("v2"), original);
    assert.notEqual(await digest("v1", "new-model"), original);
    assert.notEqual(await digest("v1", "owner-model", "new-harness"), original);
    await writeFile(join(fixture,"packet-review-v12.md"), "New version");
    assert.deepEqual(await packetRevisions(fixture), ["v12","v2","v1"]);
    assert.equal(await releaseNote(fixture,"v12"), undefined);
    await writeFile(join(fixture,"packet-review-v1.note.md"), "A shorter handoff.\n");
    assert.equal(await releaseNote(fixture,"v1"), "A shorter handoff.");
    assert.deepEqual(await packetRevisions(fixture), ["v12","v2","v1"]);
    assert.equal(await digest(), original);
    await writeFile(join(fixture,"packet-review-v12.note.md"), "x".repeat(641));
    await assert.rejects(releaseNote(fixture,"v12"), /catalogue note/);
    await writeFile(join(fixture,"packet-register/helper.py"), "# packaged helper");
    assert.notEqual(await digest(), original);
    for (const file of ["packet-review-v1.md","packet-register/plugin.yaml","packet-register/__init__.py","serve.ts","Dockerfile"]) {
      const before = await digest();
      await appendFile(join(fixture,file), "\n# changed");
      assert.notEqual(await digest(),before);
    }
  } finally { await rm(fixture,{recursive:true,force:true}); }
});

test("the owner key opens the release catalogue, and each pinned native request uses only that profile’s credential", async () => {
  const releases = [
    { label:"v2", model:"packet-review-v2", description:"Cites the inventory.", digest:"b".repeat(64), nativeKey:"native-two" },
    { label:"v1", model:"packet-review-v1", digest:"a".repeat(64), nativeKey:"native-one" },
  ];
  const received: {path: string; key: string; id?: string; data?: string; injected?: string | string[]}[] = [];
  const native = createServer(async (req,res) => {
    let body = "";
    for await (const part of req) body += part.toString();
    received.push({path:req.url!,key:req.headers.authorization!,id:req.headers["idempotency-key"]?.toString(),data:body,injected:req.headers["x-inject"]});
    res.setHeader("Content-Type","application/json");
    if (req.url?.endsWith("/capabilities")) res.end(JSON.stringify({object:"hermes.api_server.capabilities",platform:"hermes-agent"}));
    else if (req.url?.endsWith("/events")) {
      res.setHeader("Content-Type","text/event-stream");
      res.end("event: run.completed\ndata: {}\n\n");
    } else res.end(JSON.stringify({run_id:"native-run", output:"reply"}));
  });
  const nativeUrl = await listen(native);
  const owner = ownerServer(nativeUrl, "operator", releases);
  const url = await listen(owner);
  const headers = {Authorization:"Bearer operator"};
  try {
    const denied = await fetch(url+"/v1/capabilities");
    assert.equal(denied.status,401);
    assert.equal((await fetch(url+"/p/"+releases[1].digest+"/v1/models",{headers:{Authorization:"Bearer native-one"}})).status,401);
    assert.equal(received.length,0);
    const catalog = await (await fetch(url+"/v1/capabilities",{headers})).json();
    assert.deepEqual(catalog.dash_agent_versions.versions,releases.map(({label,digest,model,description})=>({label,digest,model,...(description && {description})})));
    assert.doesNotMatch(JSON.stringify(catalog),/native-one|native-two|operator/);
    for (const r of releases) {
      const base = url + "/p/" + r.digest + "/v1";
      const marker = await (await fetch(base+"/capabilities",{headers})).json();
      assert.deepEqual(marker.dash_agent_version,{schema:1,flowId:"commissioning",digest:r.digest});
      const request = {input:"Look up RC-17",session_id:"case-"+r.label};
      const resp = await fetch(base+"/runs",{method:"POST",headers:{...headers,"Content-Type":"application/json",
        "Idempotency-Key":"case-key-"+r.label,"X-Inject":"cannot-forward"},body:JSON.stringify(request)});
      assert.equal(resp.headers.get("x-dash-agent-version"),r.digest);
      const last=received.at(-1);
      assert.equal(last?.key,"Bearer "+r.nativeKey);
      assert.equal(last?.path,"/p/"+r.model+"/v1/runs");
      assert.equal(last?.id,"case-key-"+r.label);
      assert.deepEqual(JSON.parse(last!.data!),request);
      assert.equal(last?.injected,undefined);
      assert.match(await (await fetch(base+"/runs/native-run/events",{headers})).text(),/run.completed/);
    }
    const requests = received.length;
    for (const path of ["/v1/runs","/p/"+releases[0].digest+"/v1/jobs","/p/"+"c".repeat(64)+"/v1/models"]) {
      assert.equal((await fetch(url+path,{method:"POST",headers})).status,404);
    }
    const override=await fetch(url+"/p/"+releases[0].digest+"/v1/runs",{method:"POST",headers:{...headers,
      "Content-Type":"application/json","Idempotency-Key":"new"},body:JSON.stringify({input:"public",session_id:"case",model:"another"})});
    assert.equal(override.status,400);
    assert.equal(received.length,requests);
  } finally {await close(owner);await close(native);}
});

test("public evidence rejects reused sessions and unbound runs, survives optional read failures, and never crosses a release",async () => {
  const store = new PacketEvidenceStore(":memory:");
  const digest = "a".repeat(64), other = "b".repeat(64);
  store.reserve("sample",digest);
  store.admitted("sample",digest,"run-1");
  assert.deepEqual(store.receipt(digest,"run-1")?.actions,[]);
  assert.equal(store.receipt(other,"run-1"),undefined);
  store.reserve("sample",other);
  store.admitted("sample",other,"run-2");
  assert.equal(store.receipt(digest,"run-1"),undefined);
  assert.equal(store.receipt(other,"run-2"),undefined);
  const native = createServer((_req,res)=>res.end("{}"));
  const origin = await listen(native);
  const host = ownerServer(origin,"sample-key",[{digest,label:"v1",model:"packet-review-v1",nativeKey:"native"}],store);
  const base = await listen(host), path=base+"/p/"+digest+"/v1/runs/run-1/tool-evidence";
  try {
    assert.equal((await fetch(path)).status,401);
    store.close();
    const response=await fetch(path,{headers:{Authorization:"Bearer sample-key"}});
    assert.equal(response.status,503);
    assert.doesNotMatch(await response.text(),/sqlite|closed|SELECT/i);
    assert.equal((await fetch(base+"/health")).status,200);
  } finally {await close(host);await close(native);}
});
