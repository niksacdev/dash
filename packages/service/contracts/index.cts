export type * from "./draft-types.cjs";
export type {JudgeIssue,JudgeWarning} from "./judge-readiness.cjs";
export type * from "./expert-knowledge-types.cjs";
export type * from "./expert-log-types.cjs";
export type * from "./gdpval-types.cjs";
export type * from "./grader-plan-types.cjs";
export type * from "./platform-trace-types.cjs";
export type * from "./report-types.cjs";
export type * from "./run-series-types.cjs";
export type * from "./run-window-types.cjs";
import type {RunWindowCommands} from "./run-window-types.cjs";
export type * from "./visual-evidence-types.cjs";
export type * from "./workbench-types.cjs";

import type {ExpertKnowledgeCommands} from "./expert-knowledge-types.cjs";
import type {GdpvalCommands} from "./gdpval-types.cjs";
import type {PlatformTraceCommands} from "./platform-trace-types.cjs";
import type {VisualEvidenceCommands} from "./visual-evidence-types.cjs";
import type {WorkbenchCommands} from "./workbench-types.cjs";

/** Operations shared by the desktop transport and programmatic callers. */
export interface WorkspaceCommands extends RunWindowCommands, ExpertKnowledgeCommands, GdpvalCommands, PlatformTraceCommands, VisualEvidenceCommands, WorkbenchCommands {}
