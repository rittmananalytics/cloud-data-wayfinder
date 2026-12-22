import { FlowRun, FlowStepState } from "../api";

export const STEP_WORDS: Record<FlowStepState, string> = {
  waiting: "Waiting", starting: "Starting", running: "Running", succeeded: "Done", failed: "Failed", skipped: "Skipped",
};

export const RUN_WORDS: Record<FlowRun["state"], string> = {
  running: "Running", succeeded: "Done", failed: "Failed", stopped: "Stopped",
};

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
