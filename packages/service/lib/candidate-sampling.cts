import {z} from "zod";
import type {Candidate} from "./runtime-types.cjs";

export const samplingSchema=z.strictObject({
  temperature:z.number().min(0).max(1).optional(),
  topP:z.number().positive().max(1).optional(),
  topK:z.number().int().positive().max(2_147_483_647).optional(),
});
export type CandidateSampling=z.infer<typeof samplingSchema>;
export const samplingKeys=["temperature","topP","topK"] as const;
export type SamplingKey=typeof samplingKeys[number];

export function supportedSampling(candidate:Pick<Candidate,"provider">):SamplingKey[] {
  return candidate.provider==="lmstudio" || candidate.provider==="ollama" ? [...samplingKeys] : [];
}

export function savedSampling(parameters:CandidateSampling):CandidateSampling {
  const {temperature,topP,topK}=parameters;
  return {...(temperature!==undefined && {temperature}),...(topP!==undefined && {topP}),...(topK!==undefined && {topK})};
}

export function checkSampling(candidates:Candidate[],sampling:CandidateSampling) {
  for(const candidate of candidates) {
    const allowed=supportedSampling(candidate);
    for(const key of samplingKeys) {
      if(sampling[key]!==undefined && !allowed.includes(key))
        throw Error(candidate.model+" has no verified support for the "+key+" override on this connection. Reset the inference settings or select another model.");
    }
  }
}
