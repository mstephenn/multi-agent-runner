import { describe, it, expect, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { findRea, vendoredReaScript } from "../src/rea.js";
import type { Runner } from "../src/preflight.js";

const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
const checkout = (withVendor: boolean, name = "mar-rea-") => {
  const root = mkdtempSync(join(tmpdir(), name)); roots.push(root);
  const here = join(root, "packages", "cli", "src"); mkdirSync(here, { recursive: true });
  const script = join(root, "vendor", "rea", "scripts", "rea.mjs");
  if (withVendor) { mkdirSync(join(root, "vendor", "rea", "scripts"), { recursive: true }); writeFileSync(script, ""); }
  return { here, script };
};
const runner = (ok: (cmd: string, args: string[]) => boolean): Runner => async (cmd, args) => ({ code: ok(cmd, args) ? 0 : 1, out: "" });

describe("findRea", () => {
  it("finds the vendored script by walking up from the source dir", () => {
    const c = checkout(true);
    expect(vendoredReaScript(c.here)).toBe(c.script);
    expect(vendoredReaScript(checkout(false).here)).toBeUndefined();
  });
  it("prefers the vendored copy when it runs", async () => {
    const c = checkout(true);
    expect(await findRea(c.here, runner(() => true))).toBe(`node ${c.script}`);
  });
  it("falls back to rea on PATH when the vendored copy is not built", async () => {
    const c = checkout(true);
    expect(await findRea(c.here, runner((cmd) => cmd === "rea"))).toBe("rea");
  });
  it("uses rea on PATH outside a checkout, and returns undefined when neither runs", async () => {
    const c = checkout(false);
    expect(await findRea(c.here, runner((cmd) => cmd === "rea"))).toBe("rea");
    expect(await findRea(c.here, runner(() => false))).toBeUndefined();
  });
  it("does not use a vendored path the permission rule cannot express safely", async () => {
    const c = checkout(true, "mar rea ");
    expect(await findRea(c.here, runner(() => true))).toBe("rea");
  });
});
