/** Native hosts supply user interaction and platform measurements to the workspace. */
export {appMonitor} from "./lib/application-monitor.cjs";
export {startOperationsLog} from "./lib/operations-log.cjs";
export {createDeviceSampler} from "./lib/device-stats.cjs";
export {judgeReadinessReasons} from "./contracts/judge-readiness.cjs";
export {maxDatasetFileBytes} from "./lib/workspace-contract.cjs";
