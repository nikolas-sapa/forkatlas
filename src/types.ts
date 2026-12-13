export type Verdict =
  | "pass"
  | "fail"
  | "rejected_test_tampering"
  | "invalid_fork"
  | "timeout"
  | "harness_error";

export type Arm = "diverse" | "unguided";

export type BranchTimestamps = {
  createdMs?: number;
  readyMs?: number;
  promptStartMs?: number;
  promptEndMs?: number;
  forkStartMs?: number;
  forkReadyMs?: number;
  verifyStartMs?: number;
  verifyEndMs?: number;
};

export type TokenUsage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

export type PatchStat = {
  files: number;
  insertions: number;
  deletions: number;
  patchText: string;
};

export type BranchRecord = {
  runId: string;
  task: string;
  arm: Arm;
  branchFactor: number;
  branchIndex: number;
  rep: number;
  strategy: string;
  sandboxId?: string;
  conversationId?: string;
  machineType: string;
  timestamps: BranchTimestamps;
  vmSeconds?: number;
  vmCostUsd?: number;
  tokens?: TokenUsage;
  initialHashMatch?: boolean;
  finalGitSha?: string;
  finalTreeHash?: string;
  finalServiceManifestHash?: string;
  patchStat?: PatchStat;
  verdict?: Verdict;
  verifyDetail?: string;
  eventsPath?: string;
  error?: string;
};

export type RunManifest = {
  runId: string;
  task: string;
  arm: Arm;
  branchFactor: number;
  rep: number;
  harness: string;
  model?: string;
  forkatlasGitSha: string;
  fixtureVersion: string;
  startedAt: string;
  operatorNotes?: string;
  branches: BranchRecord[];
};

export type FixtureDef = {
  name: string;
  dir: string;
  setupScript: string;
  promptFile: string;
  checkScript: string;
  verifyScript: string;
  strategies: Record<string, string>;
  appSubdir: string;
};

export type VerdictJson = {
  pass: boolean;
  detail: string;
};

export const MACHINE_RATES_USD_PER_HOUR: Record<string, number> = {
  small: 0.018,
  default: 0.036,
  large: 0.072,
  xlarge: 0.2,
};

export const SAFETY = {
  maxConcurrentSandboxes: 8,
  maxStartsPerUtcDay: 150,
  forkTtlSeconds: 1800,
  minPacingMsBetweenStarts: 6000,
  vmDailySpendCapUsd: 10,
  tokenTotalCeilingUsd: 75,
  tokenAbortThresholdUsd: 50,
  branchPromptTimeoutMs: 20 * 60 * 1000,
} as const;
