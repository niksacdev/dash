import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { packetToolsReady } from "./tool-scope.ts";

test("a slow read can retry, an authoritative tool or credential failure cannot", async () => {
  let state: "slow" | "ready" | "unexpected" = "slow";
  const server = createServer((req, res) => {
    if (req.headers.authorization !== "Bearer fixture") { res.writeHead(401).end(); return; }
    if (state === "slow") return;
    const tools = state === "ready" ? ["lookup_packet"] : ["lookup_packet", "shell"];
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [{ name: "packet_register", enabled: true, tools }] }));
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    assert.equal(await packetToolsReady(origin, "fixture", 25), false);
    state = "ready";
    assert.equal(await packetToolsReady(origin, "fixture", 5000), true);
    await assert.rejects(packetToolsReady(origin, "invalid", 5000), /HTTP 401/);
    state = "unexpected";
    await assert.rejects(packetToolsReady(origin, "fixture", 5000), /only the synthetic packet lookup/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
