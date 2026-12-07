import type { AgentEndpoints } from "./agent-endpoints.cjs";
import { localAgentSamples, readSampleProfileKey, sampleAddress } from "./sample-owner-key.mjs";

const pairing = new WeakSet<Pick<AgentEndpoints, "connect">>();

/** Each bundled sample has a fixed destination. Only the agent registration ID crosses IPC. */
export async function connectLocalPiSample(endpoints: Pick<AgentEndpoints, "connect">, readKey = readSampleProfileKey, sample: typeof localAgentSamples.pi | typeof localAgentSamples.finance = localAgentSamples.pi): Promise<string> {
  if (pairing.has(endpoints)) throw Error("The local Pi sample is already connecting. Wait for discovery to finish.");
  pairing.add(endpoints);
  try {
    const key = await readKey(sample);
    return await endpoints.connect({ provider: sample.provider, baseUrl: sampleAddress(sample), key });
  } finally {
    pairing.delete(endpoints);
  }
}
