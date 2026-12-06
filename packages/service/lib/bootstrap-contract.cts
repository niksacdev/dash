import {createHash} from "node:crypto";
import type {PackSource} from "./dataset-input.cjs";

// These lists are the complete public inputs, in reproducible insertion order.
export const bootstrapPackIds=["earnings","manufacturing","support"] as const;
export const bootstrapDataKeys=["domain-starters","gdpval-launch","gdpval-knowledge","grader-catalog"] as const;
export type BootstrapDataKey=typeof bootstrapDataKeys[number];
export const bootstrapSchemaVersion=1;
export const bootstrapApplicationId=0x44415348; // DASH

export const bootstrapFailureCode="DASH_BOOTSTRAP_CATALOG";
export const bootstrapRecovery="DASH could not read the bundled bootstrap catalog. From a source checkout, run npm run bootstrap --workspace @dash/service. With an installed service package, reinstall the package. Then reopen the workspace.";
export class BootstrapCatalogError extends Error {
  readonly code=bootstrapFailureCode;
  constructor(cause:unknown) {super(bootstrapRecovery,{cause});}
}

export function sha256(text:string):string {
  return createHash("sha256").update(text,"utf8").digest("hex");
}
export function packDigest(source:PackSource):string {
  return sha256(JSON.stringify([source.id,source.config,source.cases,source.replay]));
}
