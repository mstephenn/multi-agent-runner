import { describe, it, expect } from "vitest";
import type { TaskSpec } from "@mar/core";
import { reaTool, reverseEngineeringRules, wantsReverseEngineering } from "../src/reverse.js";
import { usesSharedWorktree } from "../src/readonly.js";

describe("wantsReverseEngineering", () => {
  it.each([
    "reverse engineer how the Notes app does search",
    "Reverse-engineering the clipboard bridge, then build one",
    "decompile this binary and explain the license check",
    "disassemble the updater",
    "do a binary analysis of the installer",
    "open it in Ghidra and find the parser",
  ])("matches %j", (g) => { expect(wantsReverseEngineering(g)).toBe(true); });
  it.each([
    "add input validation to the signup form",
    "engineer a reverse proxy for the API",
    "analyse this codebase and add a feature",
    "",
  ])("does not match %j", (g) => { expect(wantsReverseEngineering(g)).toBe(false); });
});

describe("REA tool", () => {
  it("allows only the given command", () => {
    expect(reaTool()).toBe("Bash(rea:*)");
    expect(reaTool("node /x/vendor/rea/scripts/rea.mjs")).toBe("Bash(node /x/vendor/rea/scripts/rea.mjs:*)");
  });
  it("rules name the command and tell implementers to build from the evidence", () => {
    const r = reverseEngineeringRules("node /x/rea.mjs");
    expect(r).toMatch(/researcher/);
    expect(r).toMatch(/node \/x\/rea\.mjs analyze-javascript-application/);
    expect(r).toMatch(/evidence/);
  });
  it("a researcher whose tools include a restricted Bash never shares the read-only worktree", () => {
    const t = { id: "r", role: "researcher", runtime: "claude", tier: "low", goal: "g", dependsOn: [], needs: [] } as unknown as TaskSpec;
    const m = new Map([[t.id, t]]);
    expect(usesSharedWorktree(t, m, () => ["Read", "Glob", "Grep"])).toBe(true);
    expect(usesSharedWorktree(t, m, () => ["Read", "Glob", "Grep", reaTool()])).toBe(false);
  });
});
