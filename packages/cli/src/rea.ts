import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Runner } from "./preflight.js";

/** The vendored REA fork (git submodule at `vendor/rea`), found by walking up from `from`; undefined outside a checkout. */
export function vendoredReaScript(from: string): string | undefined {
  let dir = resolve(from);
  for (let i = 0; i < 5; i++) {
    const script = join(dir, "vendor", "rea", "scripts", "rea.mjs");
    if (existsSync(script)) return script;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return undefined;
}

// The worker permission rule is a prefix match on the command line, so a path with spaces, quotes or shell characters
// (and Windows backslashes) cannot be expressed safely: such a checkout falls back to `rea` on PATH.
const SAFE_PATH = /^[A-Za-z0-9_./:@+=,%~-]+$/;

/**
 * The command that runs REA: the vendored copy when it is built (`node <path>/rea.mjs`), else `rea` on PATH,
 * else undefined. `from` is a directory inside the mar checkout (or install).
 */
export async function findRea(from: string, run: Runner): Promise<string | undefined> {
  const script = vendoredReaScript(from);
  if (script && SAFE_PATH.test(script) && (await run("node", [script, "--version"])).code === 0) return `node ${script}`;
  return (await run("rea", ["--version"])).code === 0 ? "rea" : undefined;
}
