export const judgeReadinessReasons = {
  unavailable: "Judge model unavailable. Its runtime did not list the pinned judge. Reconnect the runtime or choose another grader version.",
  unloaded: "Judge model on disk. Load the pinned judge in Local runtimes, then try again.",
  unverified: "Judge readiness unverified. DASH could not prepare a chat turn with the pinned judge. Check the runtime and its chat template.",
  native: "Native decision judge unavailable or unverified. Check the decision server, protocol and pinned checkpoint.",
} as const;
export type JudgeIssue = keyof typeof judgeReadinessReasons;

export interface JudgeWarning { model:string; graders:string[]; issue:JudgeIssue }
