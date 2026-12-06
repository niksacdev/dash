import type {UiApproved} from "./gdpval-types.cjs";
import type {UiMode} from "./workbench-types.cjs";

export interface UiVisualRef {caseId:string;evidenceId:string}
export interface UiVisualFrame {sha256:string;width?:number;height?:number;timestampMs?:number;camera?:string}
export interface UiVisualEvidence {alpamayoFrameIssue?:string|null;evidenceId:string;kind:"images"|"sampled-video";frames:UiVisualFrame[]}
export interface UiVisualCapture {kind:"images"|"sampled-video";frames:{bytes:Uint8Array;timestampMs?:number;camera?:string}[]}
export type UiAutomotiveExample =
  | {mode:"quick";approved:UiApproved;expectedAnswer:string;visualEvidence:UiVisualRef[];graderIds:string[]}
  | {mode:"dataset";datasetId:string;visualEvidence:UiVisualRef[];graderIds:string[]};
export interface VisualEvidenceCommands {
  automotiveExample(mode:UiMode,contextNoise?:boolean):Promise<UiAutomotiveExample>;
  reviseVisualEvidence(evidenceId:string,frames:readonly {index:number;timestampMs?:number;camera?:string}[]):Promise<UiVisualEvidence>;
  saveVisualEvidence(capture:UiVisualCapture):Promise<UiVisualEvidence>;
  readVisualEvidence(evidenceId:string):Promise<UiVisualEvidence>;
  readVisualFrame(evidenceId:string,index:number):Promise<string>;
}
