import type { ExecOutput } from "../shell/session";

export type RunAction = { type: "cmd"; line: string } | { type: "hint" };

export interface TranscriptEntry {
  prompt: string;
  line: string;
  output: ExecOutput;
}
