import assert from "node:assert/strict";
import type { InferenceResult, InferenceTelemetry, LocalCandidate, RuntimeInventory } from "../lib/runtime-types.cjs";
import type { startPower } from "../lib/power.cjs";

export function present<T>(value: T | null | undefined): T {
  assert.ok(value !== undefined && value !== null, "Expected a value");
  return value;
}

export function inventory(models: LocalCandidate[], provider: RuntimeInventory["provider"] = models[0]?.provider ?? "lmstudio"): RuntimeInventory {
  return { provider, models, online: true, instances: null, title: provider,
    address: "http://127.0.0.1", checkedAt: "2026-01-01T00:00:00Z" };
}

export function reply(output: string, telemetry: Partial<InferenceTelemetry> = {}, finishReason: string | null = null): InferenceResult {
  return { output, finishReason, telemetry: {
    latency_ms: 1, first_token_ms: null, output_tokens: null, input_tokens: null, ...telemetry,
  } };
}

export const withoutPower: typeof startPower = async () => async () => ({
  source: null, scope: "Whole device", interval_ms: 1000, samples: [],
  average_w: null, peak_w: null, sampled_seconds: 0, estimated_energy_j: null,
});


/** Select a saved snapshot when a test intentionally runs existing fixture data. */
export async function useSavedDataset(
  js:(expression:string)=>Promise<unknown>,wait:(expression:string)=>Promise<void>,
) {
  await wait("!!document.querySelector('[data-guided-run=dataset]') && !!document.querySelector('[data-use-saved-dataset],#ds,#wf-objective,#wf-prompt,[data-pending-dataset-graders]')");
  if(!await js("!!document.querySelector('[data-use-saved-dataset]')"))return;
  await js("document.querySelector('[data-use-saved-dataset]').click()");
  await wait("document.querySelector('select[data-saved-snapshot]')?.checkVisibility()");
  await js(`(()=>{
    const field=document.querySelector('select[data-saved-snapshot]');
    const fixture=state.datasets.find(dataset=>dataset.pack==="earnings");
    if(!fixture || !Array.from(field.options).some(option=>option.value===fixture.id))throw Error("Saved earnings fixture unavailable");
    field.value=fixture.id;field.dispatchEvent(new Event("change",{bubbles:true}));
  })()`);
}
