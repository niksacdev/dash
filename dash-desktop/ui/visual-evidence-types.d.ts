interface UiVisualFrame {sha256:string;width?:number;height?:number;timestampMs?:number;camera?:string}
interface UiVisualEvidence {alpamayoFrameIssue?:string|null;evidenceId:string;kind:"images"|"sampled-video";frames:UiVisualFrame[]}
interface UiVisualCapture {kind:"images"|"sampled-video";frames:{bytes:Uint8Array;timestampMs?:number;camera?:string}[]}
interface UiState {visualEvidenceVersion?:1}
interface DashBridge {
  reviseVisualEvidence(evidenceId:string,frames:readonly {index:number;timestampMs?:number;camera?:string}[]):Promise<UiVisualEvidence>;
  saveVisualEvidence(capture:UiVisualCapture):Promise<UiVisualEvidence>;
  readVisualEvidence(evidenceId:string):Promise<UiVisualEvidence>;
  readVisualFrame(evidenceId:string,index:number):Promise<string>;
}
