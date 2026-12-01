// Reverse-engineering support: goals that ask to understand how existing software works are planned around the
// optional `rea` CLI (https://github.com/morluto/rea). `rea` is an external tool on PATH, like `claude` and `codex`.

/** The only shell command a researcher gets when reverse engineering is on: `cmd` is `rea`, or `node <path>/rea.mjs` for a vendored copy. */
export const reaTool = (cmd = "rea"): string => `Bash(${cmd}:*)`;

// Deliberately conservative: only explicit reverse-engineering vocabulary, so ordinary goals never trigger it.
const PATTERNS: readonly RegExp[] = [
  /\breverse[\s-]?engineer\w*/i,
  /\bdecompil\w*/i,
  /\bdisassembl\w*/i,
  /\bbinary analysis\b/i,
  /\b(?:hopper|ghidra|ida pro)\b/i,
];

/** Whether the goal asks to reverse engineer or analyse existing software. */
export const wantsReverseEngineering = (goal: string): boolean => PATTERNS.some((p) => p.test(goal));

/** Planner instructions added when reverse engineering is on and `rea` is installed. */
export const reverseEngineeringRules = (cmd = "rea"): string => `Reverse engineering: this goal needs understanding how existing software (an app, binary, website or feature of one) works, and the REA CLI is installed. Plan ONE "researcher" task with runtime "claude" per target that runs REA and reports the evidence and its limitations. Its Bash access is limited to this exact command prefix: \`${cmd}\` (write it out in the task goal); tell it to start with \`${cmd} --help\` (for an extracted JavaScript/Electron app or ASAR: \`${cmd} analyze-javascript-application <absolute path> --json\`; native analysis needs a Hopper, Ghidra or IDA provider and may be unavailable). Implementer tasks depend on that task (or, in a later phase, list it in "needs", for example "p1-re/summary") and build only from its evidence: they must not guess behaviour that REA could not confirm. Analyse only targets the goal names.`;
