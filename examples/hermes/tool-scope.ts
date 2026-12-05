function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// A new gateway can bind the port before its native tool registry has warmed up.
// Only retry a read that returned no authoritative scope, then recheck listener ownership.
export async function packetToolsReady(origin: string, key: string, timeoutMs: number): Promise<boolean> {
  let toolsets: unknown;
  try {
    const response = await fetch(origin + "/v1/toolsets", {
      headers: { Authorization: "Bearer " + key }, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status === 503) return false;
    if (!response.ok) throw new Error("Hermes tool discovery returned HTTP " + response.status);
    toolsets = await response.json();
  } catch (error) {
    if (error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError")) return false;
    throw error;
  }
  const enabled = record(toolsets) && Array.isArray(toolsets.data)
    ? toolsets.data.filter((row: unknown) => record(row) && row.enabled === true) : [];
  const [group] = enabled;
  if (enabled.length !== 1 || !record(group) || group.name !== "packet_register" ||
      !Array.isArray(group.tools) || group.tools.length !== 1 || group.tools[0] !== "lookup_packet") {
    throw new Error("The external gateway must expose only the synthetic packet lookup.");
  }
  return true;
}
