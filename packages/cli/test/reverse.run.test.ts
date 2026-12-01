import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { Store } from "../../server/src/store.js";
import { executeRun } from "../src/main.js";
import { loadConfig } from "../src/config.js";
import { fakeAdapter } from "../../orchestrator/test/fakeAdapter.js";
import type { AgentEvent } from "../../adapters/src/types.js";

const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
beforeAll(() => { process.env.GIT_CONFIG_GLOBAL = "/dev/null"; process.env.GIT_CONFIG_NOSYSTEM = "1"; });
const wt = { create: async (id: string) => `/wt/${id}`, remove: async () => {}, commit: async () => {}, branchFor: (id: string) => `mar/x/${id}` };
const plan = { tasks: [{ id: "p1-re", role: "researcher", runtime: "claude", tier: "mid", goal: "analyse the app with rea", dependsOn: [], needs: [], paths: [] }], remaining: "" };
const script = (i: { taskId: string }): AgentEvent[] => i.taskId === "planner"
  ? [{ type: "result", text: JSON.stringify(plan) }]
  : [{ type: "result", text: JSON.stringify({ summary: "done", filesChanged: [], decisions: [], openQuestions: [] }) }];

const run = async (goal: string, over: { rea?: string; config?: object } = {}) => {
  const repo = mkdtempSync(join(tmpdir(), "mar-rea-")); roots.push(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const store = new Store(":memory:");
  const f = fakeAdapter(script);
  const logs: string[] = [];
  const out = await executeRun({
    goal, repo, store, config: { ...loadConfig(repo), ...over.config }, adapters: { claude: f.adapter, codex: f.adapter },
    worktrees: wt, repoMapFn: () => "a.ts", log: (l) => logs.push(l), reaCommand: async () => ("rea" in over ? over.rea : "rea"),
  });
  return { out, calls: f.calls, logs };
};
const planner = (c: { taskId: string }[]) => c.find((x) => x.taskId === "planner") as unknown as { prompt: string };
const worker = (c: { taskId: string }[]) => c.find((x) => x.taskId === "p1-re") as unknown as { allowedTools: string[] };

describe("reverse engineering goals", () => {
  it("adds the rea rules to the planner prompt and the rea tool to researchers", async () => {
    const { out, calls, logs } = await run("reverse engineer how the Notes app does search");
    expect(out.reaCommand).toBe("rea");
    expect(planner(calls).prompt).toMatch(/Reverse engineering: this goal needs understanding/);
    expect(worker(calls).allowedTools).toEqual(["Read", "Glob", "Grep", "Bash(rea:*)"]);
    expect(logs.join("\n")).toMatch(/may run REA/);
  });
  it("plans as usual, with a note, when rea is not installed", async () => {
    const { out, calls, logs } = await run("reverse engineer the updater", { rea: undefined });
    expect(out.reaCommand).toBeUndefined();
    expect(planner(calls).prompt).not.toMatch(/Reverse engineering: this goal/);
    expect(worker(calls).allowedTools).toEqual(["Read", "Glob", "Grep"]);
    expect(logs.join("\n")).toMatch(/REA is not available/);
  });
  it("does nothing for ordinary goals", async () => {
    const { out, calls, logs } = await run("add input validation to the signup form");
    expect(out.reaCommand).toBeUndefined();
    expect(planner(calls).prompt).not.toMatch(/Reverse engineering: this goal/);
    expect(logs.join("\n")).not.toMatch(/reverse engineering/i);
  });
  it("uses the vendored command for the tool and the planner prompt", async () => {
    const cmd = "node /x/vendor/rea/scripts/rea.mjs";
    const { out, calls } = await run("reverse engineer the updater", { rea: cmd });
    expect(out.reaCommand).toBe(cmd);
    expect(planner(calls).prompt).toContain(`${cmd} --help`);
    expect(worker(calls).allowedTools).toEqual(["Read", "Glob", "Grep", `Bash(${cmd}:*)`]);
  });
  it('"reverseEngineering": "off" disables it', async () => {
    const { out, calls } = await run("reverse engineer the updater", { config: { reverseEngineering: "off" } });
    expect(out.reaCommand).toBeUndefined();
    expect(worker(calls).allowedTools).toEqual(["Read", "Glob", "Grep"]);
  });
});
