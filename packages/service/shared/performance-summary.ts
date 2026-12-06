"use strict";
type UiPerformanceCandidate = Pick<import("../contracts/index.cjs").UiCandidateMetrics, "id" | "model" | "provider">;

interface UiMeasurementRow {
  candidate: string;
  error?: string | boolean | number | null;
  pass?: boolean | number | null;
  review?: boolean | number | null;
  latency?: number | null;
  startEvidence?: unknown;
  input?: number | null;
  output?: number | null;
  watts?: number | null;
  energy?: import("../contracts/index.cjs").UiDeviceEnergy | null;
}

function measuredDeviceEnergy(power?:import("../contracts/index.cjs").UiDeviceEnergy|null):number|null {
  const joules=power?.estimated_energy_j;
  return power?.scope==="Whole device" && typeof power.sampled_seconds==="number" && Number.isFinite(power.sampled_seconds) &&
    power.sampled_seconds>0 && typeof joules==="number" && Number.isFinite(joules) && joules>=0 ? joules : null;
}

function startGroup(evidence:unknown):import("../contracts/index.cjs").UiStartGroup {
  switch (evidence) {
    case "loaded-instance": case "inventory-loaded": return "warm";
    case "runtime-load": return "cold";
    case "inventory-unloaded": return "unloaded";
    default: return "unknown";
  }
}

function candidateMetrics(candidates: UiPerformanceCandidate[], records: UiMeasurementRow[]): import("../contracts/index.cjs").UiCandidateMetrics[] {
  const sorted = (values: (number | null | undefined)[]) => values.filter((x): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0).sort((a,b)=>a-b);
  const percentile = (values: number[], p: number) => values.length ? values[Math.ceil(values.length*p)-1] : null;
  const average = (values: number[]) => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
  return candidates.map(c=>{
    const cases = records.filter(r=>r.candidate===c.id);
    const scored = cases.filter(r=>r.pass!=null);
    const times=sorted(cases.map(r=>r.latency)), out=sorted(cases.map(r=>r.output)), inp=sorted(cases.map(r=>r.input));
    const watts=sorted(cases.map(r=>r.watts)), energy=sorted(cases.map(r=>measuredDeviceEnergy(r.energy)));
    const groups = new Map<import("../contracts/index.cjs").UiStartGroup,number[]>();
    for (const row of cases) {
      if (typeof row.latency !== "number" || !Number.isFinite(row.latency) || row.latency < 0) continue;
      const state = startGroup(row.startEvidence);
      const group = groups.get(state) ?? [];
      group.push(row.latency);
      groups.set(state,group);
    }
    const starts = Array.from(groups,([state, samples])=>{
      samples.sort((a,b)=>a-b);
      return {state, count:samples.length, median:samples[Math.ceil(samples.length/2)-1], p95:samples[Math.ceil(samples.length*.95)-1]};
    });
    return { starts, id:c.id,model:c.model,provider:c.provider,recorded:cases.length,errors:cases.filter(r=>r.error).length,
      scored:scored.length,passed:scored.filter(r=>r.pass).length,review:scored.filter(r=>r.review).length,
      timed:times.length,p50:percentile(times,.5),p95:percentile(times,.95),input:average(inp),inputCount:inp.length,
      output:average(out),outputCount:out.length,watts:average(watts),powerCount:watts.length,energy:average(energy),energyCount:energy.length };
  });
}
// SQLite history and the legacy renderer fallback use the same aggregation.
if (typeof module !== "undefined") module.exports = { candidateMetrics };
