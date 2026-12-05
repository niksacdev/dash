/** Review text may contain line breaks and markup. Withhold recognizable credentials and terminal controls. */
export function unsafeReasoningText(value:string):boolean {
  return /\bbearer\s+\S|\bsk-[a-z\d_-]{10,}|\b(?:gh[pousr]_|github_pat_|xox[baprs]-)[a-z\d_-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_-]?key|access[_-]?token|password|authorization)\s*(?:["']\s*)?[:=]\s*\S|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/i.test(value);
}
