# multi-agent-runner (`mar`)

`mar` is a local CLI. You give it a goal; an orchestrator (a planner call) splits the goal into a DAG of tasks, in phases for big goals, and runs those tasks on the `claude` (Claude Code) and `codex` (Codex CLI) agent CLIs, each in an isolated git worktree. Agents share a small blackboard instead of long transcripts, optional verify gates check each task's work, finished work is combined on an integration branch, and a local web UI shows the graph, events and blackboard live. Every run is stored per repository so you can resume it or browse it later with `mar history`.

How it differs from running one long agent session:

- Token frugal: one planner call for a small goal, one-shot worker sessions, and each task sees only the blackboard slices it asks for.
- Nothing is merged or pushed for you. Work lands on `mar/<runId>/...` branches; your branch and working tree are never touched.
- Both runtimes in one plan: the planner picks `claude` or `codex` and a model tier per task.

## Quick start

```bash
pnpm install && pnpm build && pnpm pack:cli
npm i -g ./multi-agent-runner-0.1.0.tgz
cd path/to/your-repo                      # a git repo with a clean tree
mar run "add input validation to the signup form"
# open the printed  UI: http://127.0.0.1:4317/?run=<runId>
mar history
```

## Requirements

- Node.js >= 22 (the installed package). Running from a checkout needs >= 22.7 (`bin/mar.mjs` runs the TypeScript sources with `--experimental-transform-types`).
- `git`. The target repo needs at least one commit and a clean working tree (`mar`'s own `.mar/` and `.mar.json` do not count as changes).
- `claude` and `codex` CLIs on `PATH` and logged in. Preflight checks that both run (`--version`); it does not check login, so an unauthenticated CLI fails on its first real call.
- pnpm, only to build or develop from a checkout.

## Install

`mar` is not published to npm. Build a tarball from a checkout and install it globally:

```bash
pnpm install
pnpm build && pnpm pack:cli                    # writes ./multi-agent-runner-0.1.0.tgz
npm i -g ./multi-agent-runner-0.1.0.tgz
mar --version
```

- Update: pull, rebuild (`pnpm build && pnpm pack:cli`) and reinstall the new tarball with `npm i -g`.
- Uninstall: `npm rm -g multi-agent-runner`.
- The package is one bundled file plus the built UI; only `better-sqlite3` and `ws` are installed as dependencies.
- With nvm (or similar), global packages belong to the active Node version: install again after switching versions.

### Develop from a checkout

```bash
pnpm install
pnpm --filter @mar/ui build   # optional: builds the UI into packages/ui/dist
pnpm mar run "<goal>" --repo .
```

Without `packages/ui/dist` a run still works; `mar` prints a note and serves no UI.

## Usage

```bash
mar run "<goal>" [--repo <path>] [--repos <a,b>] [--port <n>] [--unsafe] [--budget <tokens>] [--phases <n>]
mar resume <runId> [same flags]
mar history [<runId>] [--repo <path>] [--limit <n>] [--json] [--task <id>] [--ui] [--port <n>]
mar --help | --version
```

### `mar run` and `mar resume`

| Flag | Meaning |
| --- | --- |
| `--repo <path>` | Repository to work on (default `.`). A folder that is not a git repo but has git repos as immediate subfolders is a workspace (see below) |
| `--repos <a,b>` | Workspace only: restrict the run to these repo folders; overrides `repos` in `.mar.json` |
| `--port <n>` | UI/event server port, 1 to 65535 (default `4317`) |
| `--budget <n>` | Default per-task token budget; overrides `defaultBudgetTokens` |
| `--phases <n>` | Max planning phases for this invocation, 1 to 10; overrides `maxPhases` |
| `--unsafe` | Pass `--dangerously-skip-permissions` to Claude (dangerous; Codex is unaffected) |
| `-h`, `--help`, `-v`, `--version` | Usage / version |

`run` takes exactly one quoted goal (max 20,000 characters). `resume` takes a run id.

What is printed: the UI URL (`UI: http://127.0.0.1:<port>/?run=<runId>`); for each phase a header (`== Phase N (max M) ==`) and a plan table; each task's status and branch (read-only tasks have none); the integration result with `git merge` hints; a stop reason if the run ended early; the full answer (the report of each final task, falling back to its blackboard summary); and `Saved: <path>` lines for the stored reports. Output is stripped of terminal escape sequences and control characters.

Exit codes: `0` only if every task is done (or its failure was superseded by a finished recovery phase, see below), the planner said the goal is done, and the integration (when it ran) is healthy; `1` for failures and early stops (including preflight failure, an unknown run id on resume, and an aborted run); `2` for usage errors; `130` when a second signal forces exit.

### One mode, automatic phases

There is no separate plan command and nothing waits for approval.

1. The planner sizes the goal and plans the first phase: up to `maxTasks` tasks plus `remaining`, a short text of the work left (`""` when the phase completes the goal). Small goals and exploration questions produce one phase and cost one planner call.
2. After a phase, if `remaining` is not empty, the planner is called again with the goal, the previous `remaining` and a compact history (task statuses, blackboard summaries/decisions/open questions, failure reasons, integration result and `git diff --stat`, capped at about 8,000 characters). Tasks of phase N have ids `p<N>-...`, may read finished tasks of earlier phases through `needs` (e.g. `p1-api/summary`), and start from the integration branch tip.
3. The loop stops when the planner returns no tasks (done), `maxPhases` is reached, `maxTotalTokens` is exceeded (checked before each phase), the run is aborted, a phase finishes no task, or a recovery stalls (below). On an early stop `mar` prints why, the `remaining` text and how to continue, and exits non-zero.

`mar resume <runId>` continues an interrupted run: it re-runs the unfinished tasks of the first unfinished phase (done tasks are kept; a phase that already has a recovery phase after it is not re-run) and keeps planning. A stored run whose last phase had failures and `remaining: ""` resumes into a recovery phase. To go past a phase limit: `mar resume <runId> --phases 8`. A finished run just reprints its result.

`maxTotalTokens` sums input and output tokens of all `usage` events of the run, workers and planner calls (planner usage counts when the planner CLI reports it). Planner file reads see your checkout, not the integration branch.

#### Recovery re-planning

The planner often says a phase completes the goal (`remaining: ""`) and then a task fails, is blocked, or the integration stops at a merge conflict or a failed verify. `mar` does not end the run there: after a phase with any `failed` or `blocked` task, or whose latest integration (per repo) is a conflict, a failed verify or an error, it calls the planner again even though `remaining` is empty, within the same limits (`maxPhases`, `maxTotalTokens`, abort, `no_progress`). A run whose tasks are all done, with `remaining: ""` and a healthy integration, still ends with no extra planner call.

The recovery planner is told to plan only the work needed to finish the goal and gets, besides the usual history: the reason of every failed or blocked task; for failed writers the branch `mar/<runId>/<id>` (partial work is committed there; inspect it with `git diff <base>...<branch>` or `git show`); every done writer branch that is not part of the integration branch (the integration stopped at a conflict, or never ran) with the conflicting files; the files of dependency-merge conflicts; and the predicted conflicts (below). Its tasks start from the integration branch tip.

Loop protection: the run stops with `recovery_stalled` when a recovery phase finishes no task, when a failed task of a recovery phase is goal-equivalent (same goal, or same repo and `paths`) to a failed task of the recovery phase before it, or when the planner returns no tasks although failures remain. It never exceeds `maxPhases`. When a recovery phase finishes every task and the integration is healthy, the failures of earlier phases count as superseded: the run is complete, exits `0`, and `mar history` shows it as `done`. `mar history` shows a stalled recovery as `failed (recovery_stalled)`.

#### Conflict reporting and shared files

- A task whose dependency branches cannot be merged into its worktree fails with `dependency <dep>: merge conflict in <files>` (not a generic git error), nothing is left half-merged, and a `dependency_merge_conflict` event `{task, dependency, files}` (at most 50 files, plus `repo` for a cross-repo sibling view) is recorded.
- When two parallel writers (same repo, no dependency path between them) change the same file outside their declared `paths`, or one changes a file inside the other's `paths`, a `predicted_conflict` event `{tasks, files}` is recorded once per pair. It is informational; it feeds the recovery history.
- With `ownership: "warn"`, the end-of-run output of `mar run` and the detail view of `mar history <runId>` print an `Ownership warnings:` block (task -> files outside its declared `paths`, at most 10 lines).
- The planner is told that files several tasks would change (shared test files such as e2e specs, global stylesheets, app wiring such as `App.tsx` or index files, `package.json`, lockfiles, config) belong to exactly one task; parallel tasks put new tests and styles in their own new files, and whatever wires the parallel results together is a later task that depends on them. Plan validation additionally rejects two parallel writers that both list one of `package.json`, `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `tsconfig*.json` or `README.md` (it says "shared file; give it to one task or order them"). Only declared `paths` are checked, so a writer that strays into a shared file is caught afterwards by the ownership events above.
- For runs with several parallel writers in one repo, set `"ownership": "enforce"` in `.mar.json`: a writer that strays outside its `paths` then fails with `failed:ownership` (retried with that feedback when `maxAttempts` allows) instead of silently creating a conflict later.

### `mar history`

Read-only; never writes to the repo or `<repo>/.mar`.

```bash
mar history                              # the 20 newest runs of this repo
mar history --limit 50 --repo ../app
mar history r1abc                        # details and full answer (unique prefix, 3+ characters)
mar history r1abc --task impl > impl.md  # one task's full report
mar history --json | jq '.[] | select(.status != "done")'
mar history --ui                         # replay the newest run in the web UI
```

| Flag | Meaning |
| --- | --- |
| `<runId>` | Show one run. Ambiguous prefix lists the matches and exits 2; unknown id exits 1 |
| `--repo <path>` | Repository whose `.mar/mar.db` to read (default `.`) |
| `--limit <n>` | Runs to list, 1 to 200 (default 20) |
| `--json` | List as a JSON array; list mode only |
| `--task <id>` | Print only that task's full report (its blackboard summary if it has none); needs a run id |
| `--ui` | Serve the stored run in the web UI, read-only, until Ctrl-C; `--port` applies; not combinable with `--json` or `--task` |

`mar history` reads a private snapshot copy of the database, so the DB, repo and worktrees are never modified. Status is derived from stored data (a run whose final recovery phase finished everything is `done`): `done`, `failed`, `blocked`, `incomplete` (work remained or tasks never started), `planning-failed`, `running` (heuristic: newest event under 2 minutes old with a running task) and `stopped` (anything else).

## How a run works

1. Preflight: git checks (work tree, at least one commit, clean tree) and that `claude` and `codex` run.
2. Plan: the planner gets the goal and a repo map and returns tasks (role, runtime, tier, `dependsOn`, `needs`, `paths`). The plan is validated as a DAG.
3. Worktrees: under `<repo>/.mar/worktrees/<runId>/` (`.mar/` is added to `.git/info/exclude`).
4. Run tasks, up to `concurrency` in parallel. Read-only tasks (researcher/reviewer with no writer upstream) share one detached worktree and create no branches. Writers (implementer/tester, and tasks depending on them) get their own worktree on branch `mar/<runId>/<taskId>`.
5. Verify gate: if `verify` is set, each writer must pass it in its worktree before dependents see its output (`failed:verify` otherwise).
6. Ownership: a writer that changes files outside its declared `paths` is recorded (`warn`) or failed (`enforce`).
7. Integration: done writer branches are merged into `mar/<runId>/integration` (never your branch) and verified again. The branch accumulates across phases.
8. Re-plan the next phase if work remains (see above), then print the answer.

### Safety stance

- `mar` never touches your checked-out branch and never pushes. It prints `git merge <branch>` hints; merging is up to you, preferably on a feature branch.
- Tools by role: implementer and tester get `Read, Glob, Grep, Edit, Write, Bash`; other roles get `Read, Glob, Grep`. Claude runs with `--permission-mode acceptEdits`; Codex with `--sandbox workspace-write` (editing tasks) or `read-only`.
- Workers are isolated from your setup: Claude runs with `--strict-mcp-config --setting-sources ""`; Codex with `--ignore-user-config`.
- A deny list blocks push and network shell commands, and workers get a minimal child environment instead of yours.
- Output is redacted (known token formats, private keys, URL credentials, bearer tokens, values of keys named like `secret`/`token`/`password`) before it is stored or relayed.
- The event server binds `127.0.0.1` only and rejects requests whose `Host` or `Origin` is not loopback on the configured port.
- Residual risk: this is defence in depth, not a sandbox. Bash is not OS-sandboxed and can read files outside the worktree (for example `~/.ssh` or other repos). For real isolation run `mar` in a container or VM.

## Reverse engineering goals

A goal that asks to reverse engineer, decompile or disassemble something (or names Hopper, Ghidra or IDA) is planned around [REA](https://github.com/morluto/rea), our fork of which is the git submodule `vendor/rea` ([mstephenn/rea](https://github.com/mstephenn/rea)). `mar` runs the vendored copy when it is built, else a `rea` on `PATH` (`npm i -g rea-agents`), else it plans without REA and prints a note.

- The planner is told to plan one `claude` researcher task per target that runs REA and reports evidence and limitations, with implementer tasks depending on it (or reading it through `needs` in a later phase) and building only from that evidence.
- Researchers then get one extra tool: shell access limited to the exact REA command (`Bash(node <repo>/vendor/rea/scripts/rea.mjs:*)` or `Bash(rea:*)`). Because that is a shell tool, such a researcher runs in its own worktree instead of the shared read-only one. Other roles and the deny list are unchanged.
- Set `"reverseEngineering": "off"` in `.mar.json` to disable the feature.
- The vendored copy exists in a checkout only: clone with `git clone --recurse-submodules` (or run `git submodule update --init --depth 1`), then `pnpm rea:build` (REA's own `npm ci && npm run build:cached`). The build needs Node `^22.23.4 || ^24.22.1 || >=26.12.1` and fails with `EBADENGINE` on anything older, so switch first (for example `nvm install 24 && nvm use 24`); `mar` itself only needs Node >= 22.7, and in our test the built copy also ran on 24.13.1. An installed `mar` package does not ship it and uses `rea` on `PATH`. A checkout path containing spaces or other shell characters falls back to `PATH`.
- Update REA: `git -C vendor/rea fetch upstream` after `git -C vendor/rea remote add upstream https://github.com/morluto/rea.git`, merge, push to the fork, then commit the new submodule pointer here.
- Native analysis needs a Hopper, Ghidra or IDA provider on your machine; static JavaScript/Electron analysis does not. Analyse only software you are allowed to.

## Repository knowledge base

`mar` keeps a small, repo-derived knowledge base (KB) so planners and workers do not have to rediscover the project on every run. It is on by default; set `"kbEnabled": false` in `.mar.json` to turn it off.

**Location.** `<repo>/.mar/knowledge/`: one markdown file per entry plus `index.json`, which records each entry's id, section, title, file, content hash, source (`scan` or `manual`) and timestamps. The KB lives in the repo root, not in the task worktrees.

**Entries.**

- `structure` (section `structure`): the repo map in a fenced block, capped at 6,000 characters; omitted when the repo is not a git repo.
- `stack` (`stack`): detected languages and config files (`package.json`, `tsconfig.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `Dockerfile`, ...), the package manager from its lockfile, and up to 40 dependency names.
- `conventions` (`conventions`): lint, formatter, test and TypeScript config files, ES module use, and pointers to `CONTRIBUTING.md`, `CLAUDE.md` or `AGENTS.md` when present.
- `commands` (`commands`): `package.json` scripts, `Makefile` targets, and `cargo`/`go` commands.
- `task-<hash>` (`conventions`, titled "Completed task knowledge"): one per verified task that changed files or recorded decisions, holding its summary, files changed (never `.mar/knowledge/` itself) and decisions.

**When it updates.**

- At the start of every `mar run` and `mar resume`, the repo is scanned and the scan entries are merged. If the refresh fails, `mar` logs `Knowledge refresh failed: ...` and the run continues without the KB.
- After each task passes its verify gate, the task's checkout is scanned before the worktree is removed, and its per-task entry is written. A task that only produced a summary changes nothing.
- A scan entry is rewritten only when its content changes; its `createdAt` is kept. Entries that a later scan no longer produces are left in place, never deleted. Identical input performs no writes, including to `index.json`.
- Knowledge bookkeeping is best effort: a KB error never fails a successful task.

**Manual-edit protection.** Each entry stores the hash of its file as last written. If you edit a file, its hash no longer matches, so the next scan leaves it alone and marks the entry `source: "manual"`. Manual entries are never overwritten. To keep a value, edit the file; to let `mar` manage an entry again, delete its entry from `index.json` and its file, and the next run recreates it from the scan. If `index.json` is missing or invalid, `mar` rebuilds it from the `.md` files in the directory; each recovered file becomes a manual `conventions` entry, so nothing hand-written is lost.

**Redaction.** Every entry body passes through the same redaction as run output (known token formats, private keys, URL credentials, bearer tokens, values of keys named like `secret`/`token`/`password`) before it is hashed or written. The digest injected into prompts is redacted again.

**Prompt injection.** The planner and every worker prompt get a read-only digest of the KB: sections in the order above, then by id, capped at about 8,000 characters with a `[Knowledge base truncated]` marker. Missing or invalid KB files are skipped silently.

**Gitignore.** `mar` adds `.mar/` to the repo's `.git/info/exclude` (a local file, not shared), so the KB, worktrees and `mar.db` stay out of commits by default. Keep that as is; it is the advice for most projects. `mar` re-adds the line whenever it is missing, so do not replace it with `.mar/*` and `!.mar/knowledge/` expecting it to stick. To share the KB, force-add it once with `git add -f .mar/knowledge` and commit the files, then re-add them with `git add -f` after `mar` changes them. Tracking the KB this way means reviewing its diffs like any other change, and redaction is the only protection against secrets in it.

## Configuration (`.mar.json`)

Optional file in the repo root. Unknown keys are rejected.

| Key | Type / range | Default | Meaning |
| --- | --- | --- | --- |
| `concurrency` | int 1 to 16 | `3` | Tasks run in parallel |
| `maxAttempts` | int 1 to 3 | `1` | Attempts per task (1 = no retry) |
| `defaultBudgetTokens` | positive int | `200000` | Per-task token budget when a task sets none; `--budget` overrides |
| `taskTimeoutMinutes` | int 1 to 240 | `20` | Per-task wall-clock limit; longer tasks are aborted |
| `maxBudgetUsdPerTask` | positive number | unset | Per-task USD cap, passed to Claude as `--max-budget-usd`; Codex has no USD guard |
| `allowOpus` | boolean | `false` | Opus models in `plannerModel`/`tiers` are rejected unless `true` |
| `plannerModel` | string | `claude-sonnet-5-5` | Model for planning calls |
| `maxTasks` | int 1 to 16 | `8` | Tasks per phase (planner prompt and validation) |
| `maxPhases` | int 1 to 10 | `5` | Phases per run; `--phases` overrides per invocation |
| `maxTotalTokens` | positive int | 5 x `defaultBudgetTokens` | Cap on all tokens of the run, checked before each phase |
| `reverseEngineering` | `"auto"` or `"off"` | `"auto"` | See [Reverse engineering goals](#reverse-engineering-goals) |
| `repoMapChars` | int 2000 to 100000 | `20000` | Size of the repo map given to the planner (flat file list if it fits, else key files, a directory tree with counts and a summary line) |
| `verify` | list of commands | `[]` | Commands (split into arguments, no shell) each implementer/tester must pass in its worktree, re-run on the integration branch; `[]` turns the gate off |
| `verifyTimeoutMinutes` | int 1 to 60 | `10` | Timeout per verify run |
| `linkPaths` | list of repo-relative paths | `[]` | Paths (single-segment `*` globs such as `node_modules`, `packages/*/node_modules`) symlinked from your repo into writer worktrees so verify can run without reinstalling; secrets (`.env*`, keys), `.git` and `.mar` are refused |
| `ownership` | `"warn"` or `"enforce"` | `"warn"` | Writer touched files outside its `paths`: record an event (and print an `Ownership warnings:` block), or fail the task (`failed:ownership`). Recommended `"enforce"` when several writers run in parallel in one repo |
| `integrate` | boolean | `true` | Build `mar/<runId>/integration` |
| `kbEnabled` | boolean | `true` | Keep the repository knowledge base in `.mar/knowledge/` and inject it into planner and worker prompts. `false` skips the refresh, the post-task updates and the injection (see [Repository knowledge base](#repository-knowledge-base)) |
| `tiers` | `{claude?, codex?}` each with partial `low`/`mid`/`high` (string or null) | claude: `claude-haiku-5-5` / `claude-sonnet-5-5` / `claude-sonnet-5-5`; codex: all `null` | Model per runtime and tier; `null` uses that CLI's built-in default (Codex runs with `--ignore-user-config`, so your own Codex config is not used) |
| `repos` | list of folder names | unset | Workspace only: restrict the run to these repos; `--repos` wins |

Example:

```json
{ "verify": ["pnpm typecheck", "pnpm test"], "linkPaths": ["node_modules"], "ownership": "enforce", "maxBudgetUsdPerTask": 2 }
```

Repo-scoped vs run-level: in a workspace, the parent folder's `.mar.json` holds all keys. A child repo's own `.mar.json` may set only `verify`, `verifyTimeoutMinutes`, `linkPaths`, `ownership` and `integrate`; precedence is built-in defaults, then the parent file, then the child file. Run-level keys in a child file are ignored with one note per file.

## Multi-repo workspaces

One project can span several git repositories side by side in a parent folder (for example `shop/api`, `shop/web`). Run `mar` from the parent, or pass `--repo shop`; there is no extra command.

- Discovery: if `--repo` is inside a git work tree, nothing changes (single-repo mode, including from a child repo). Otherwise the immediate child folders containing `.git` form the workspace. Dot-folders, `node_modules`, symlinks and files are skipped; folder names must match `[A-Za-z0-9._-]+` (others are skipped with a note). No child repo is an error; one child repo is a workspace of one.
- Scope: `--repos api,web` (on `run` and `resume`) or `"repos"` in the parent `.mar.json`; the flag wins. An unknown name is an error listing the discovered repos. Out-of-scope repos are never touched and may be dirty.
- Planning: the planner sees one repo map per repo (`repoMapChars` split evenly) and gives every writer task a `repo`. A cross-repo feature becomes one writer task per repo ordered with `dependsOn`; contracts travel through `decisions`/`summary` and `needs`. `paths` are relative to the task's repo. Read-only tasks may omit `repo`.
- Branches: a writer works in `<parent>/.mar/worktrees/<run>/<task>/<repo>` on `mar/<run>/<task>`, which exists only in that repo. After each phase every repo with done writers gets its own `mar/<run>/integration`, verified with that repo's `verify`. `mar` prints `git -C <repo> merge mar/<run>/integration` hints.
- State (`.mar/mar.db`, worktrees, reports) lives in the parent folder, outside every repo; use `mar history --repo <parent>`.
- Sibling read access: a writer in `api` also sees the other repos read-only at `../web`. After the task `mar` checks them; a modified sibling is reverted and reported as a `sibling_modified` event (the task fails only with `"ownership": "enforce"`). Claude receives each sibling via `--add-dir` (edits through it are not blocked by Claude, hence the check). Codex needs no flag: its `workspace-write` sandbox allows reads of `../web` and denies writes outside the cwd. Under `/tmp` and other temp directories that sandbox treats the temp dir as writable, so a sibling write can succeed there; the post-hoc check still reverts it.
- Limits: one repo per writer task; immediate children only (no nested workspaces); every in-scope repo must be clean with at least one commit.

## The UI

`mar` serves the UI on the printed URL while a run is live; `mar history --ui` serves a stored run.

- Header (one line, wraps when narrow): run selector, the goal clamped to one line (click to expand, hover for the full text), a status summary such as `Phase 2/5 · 4 of 6 done · 2 running · $0.14 · ~2 min left`, the workspace repos (more than three collapse into an `N repos` button with a popover), the live / reconnecting pill and Stop. The phase comes from the latest `phase_started` event; the remaining-work text next to it opens a popover with the full text and the history of earlier phases. Cost and the ETA (a serial estimate from the finished tasks) show `n/a` when unknown; once the run has ended the ETA is replaced by `Done`, `Failed` or `Stopped: <reason>`. Token totals sit at the end of the line; a thin bar under the header shows them against the run's `maxTotalTokens` when the limit is known. The server does not record that limit or a stop reason yet, so for now the bar stays hidden and the stop reason is derived from the events (aborted tasks, the phase limit).
- Problems strip (only when something is wrong): failed and blocked tasks with the reason, the conflicting files of a `dependency_merge_conflict`, concise warnings for `sibling_modified`, `ownership_violation` and `predicted_conflict`, and a run-level line when the run stopped early. Each task has an Open button that selects it. The strip is collapsible and scrolls inside at most a quarter of the viewport.
- Tabs: `Board | Answer | Graph | Timeline | Blackboard (N)` (arrow keys, Home and End switch; the choice is remembered). `Answer` appears only when reports exist.
- Board (default): one row per task, grouped by phase when the run has more than one (collapsible headers with a summary such as `Phase 2 · 2 running · 1 done`), sorted running, failed, blocked, pending, done. Each row shows status, task id, repo (`All repos` for `*`), runtime / tier / role, a "Now" column (the latest step of a running task, such as `Read src/app.js (lines 1–80)` or `Bash: node --test`; the first sentence of the summary or `Report ready` for a done task; the reason for a failed one; `waiting on <deps>` for a blocked one; `queued` for a pending one), elapsed or duration, and tokens (`reported when done` while running). Rows are buttons (Enter selects). A search box and All / Running / Failed / Done chips with counts filter the list; the Failed chip includes blocked tasks. Low-priority columns drop away as the panel narrows.
- Answer: the reports of the final tasks (nothing depends on them), as plain text with a Copy button, never rendered as HTML or markdown. When a run finishes and has an answer, a dismissible "Answer ready" notice offers to open it.
- Details panel for the selected task (right side; an overlay at 900px and below; drag the left edge to resize): a summary (status, runtime, elapsed or duration, branch, verify result, Open report) above four tabs, Context (what the task was given), Activity, Output and Usage. The tab it opens on follows the status (running: Activity, done: Output, otherwise Context) and your choice is remembered per task for the session. A failed or blocked task shows its reason at the top, including conflicting files.
- Activity: one row per step, with each tool call paired to its result (a call without a result shows as running). Filters: All, Messages, Tools, Errors, with counts. Click a row for its input and the full output (up to the 2,000 characters the runner stores), with a Copy button; errors start expanded. The feed follows the latest step only while you are at the bottom, otherwise a "Jump to latest" button appears. Content is rendered as plain text. Output shows the task's report (plain text) and its blackboard entries.
- Graph: dependency layers inside each phase, left to right, and in workspace runs one swimlane per repository that has tasks (`All repos` for tasks that span them). Cards stay readable: Fit never zooms out below 0.6, so a big graph is panned (scroll or drag; Ctrl/Cmd + scroll zooms) instead of shrunk. A flow edge (a blackboard read) carries a small marker; its key label appears on hover, focus or when the edge is selected. The `⋯` button opens zoom in/out, Fit, the minimap (off by default) and filters (only running/failed, one phase, one repo).
- Timeline: one shared time axis for the replay scrubber and one lane per agent, with bars per attempt, markers for start/finish/fail and blackboard writes and reads, and a tooltip with status and duration. Replay: drag the scrubber or click the axis or a lane, or press Play at 1x, 2x, 4x or 8x (a run replays in about 20 seconds at 1x); Live returns to the end. Every tab shows the state as of the replay position.
- Blackboard: every entry with its key, version, kind, author and readers.
- Keyboard shortcuts (press `?` for the overlay): `?` help, `Esc` close help, a popover or the details panel, `J`/`K` select the next/previous task (in board order on the Board tab), `F` fit the graph, `M` toggle the minimap (both on the Graph tab). They are ignored while typing in a form control.
- If the live connection drops, the header gets a dashed warning edge, a "Connection lost" banner appears and the main area is dimmed until it reconnects. Loading and empty runs show a spinner or a short explanation.
- History mode (`mar history --ui`): read-only snapshot, Stop button hidden, a `History (read-only)` badge, and `POST /api/runs/:id/stop` answers 405. The UI does not poll for changes.
- Reduced-motion preferences are respected.

## Token-saving design

- The planner runs once for a small goal (Sonnet by default); a phased run adds one re-plan call per phase. Plans are stored and reused by `resume`.
- Tasks are tiered (`low`/`mid`/`high`), each mapped to a model in `tiers`.
- A task receives only the blackboard slices listed in its `needs` (e.g. `a/summary`), not the whole history. Blackboard entries are capped at about 1,200 characters.
- Every agent call is one-shot (Claude runs with `--no-session-persistence`); no long sessions are carried.
- Per-task token budget (checked as usage arrives), `taskTimeoutMinutes`, and the optional `maxBudgetUsdPerTask` guard.
- Long task reports (up to 100,000 characters, redacted) are stored in their own SQLite table and saved to `<repo>/.mar/reports/<runId>/<taskId>.md`; they are never put on the blackboard, so they add nothing to other agents' context.
- Malformed task output gets one cheap repair call (low-tier Claude, read-only) before the task fails.
- If the selected CLI fails, `mar` retries that operation with the other CLI (planning, workers, JSON repair) using the alternate runtime's tier model. Worker tasks with `maxBudgetUsdPerTask` set do not switch CLIs, because Codex cannot enforce the USD cap.

## Project layout

| Path | Contents |
| --- | --- |
| `packages/cli` | The `mar` command: argument parsing, config, preflight, history, output rendering, build script |
| `packages/orchestrator` | Planner, phases, scheduler, worktrees, verify, integration, blackboard, redaction, repo map, workspace discovery |
| `packages/adapters` | Claude Code and Codex CLI adapters, child environment, sanitising |
| `packages/core` | Shared schemas (tasks, results, events), DAG validation, path globs |
| `packages/server` | SQLite store and the loopback HTTP/WebSocket event server |
| `packages/ui` | Web UI (React, Vite) and its Playwright e2e test |
| `docs` | Design and plan notes |

## Tests

GitHub Actions runs `pnpm install --frozen-lockfile`, `pnpm typecheck`, and `pnpm test` on pushes to `main` and on pull requests, using Node.js 22 and pnpm 10 with a cached pnpm store. Use the stable job name `CI` as the required status check in branch protection. Browser e2e and live tests remain opt-in.

```bash
pnpm typecheck
pnpm exec vitest run           # unit and integration tests (also: pnpm test)
pnpm test:e2e                  # browser e2e (Playwright); builds the UI first
pnpm test:live                 # opt-in, spends tokens
```

- `pnpm test:e2e` needs a browser once: `pnpm --filter @mar/ui exec playwright install chromium`.
- `pnpm test:live` runs `MAR_LIVE=1 vitest run packages/cli/test/live.test.ts` against real `claude` and `codex` in a throwaway temp git repo, and spends real tokens. Without `MAR_LIVE=1` it is skipped.

## Known limitations

- Bash is not OS-sandboxed; a worker can read files outside its worktree. Use a container or VM for untrusted goals.
- The Claude token budget is checked as usage arrives, so a long step can overshoot; `maxBudgetUsdPerTask` and `taskTimeoutMinutes` are the mid-run guards. Codex has no USD guard.
- No preflight auth check: login is not verified up front, so an unauthenticated CLI fails on its first call.
- There is no confirmed-merge step: `mar` only prints `git merge` hints.
- Accounts are whatever the CLIs are logged in as; there is no rotation.
- History is per repository, in `<repo>/.mar` (in the parent folder for workspaces), and disappears if that folder is deleted.
- Verify gates only run when `verify` is configured; otherwise nothing checks that a task's changes build or pass tests.
- Codex tier models default to Codex's built-in default until set in `.mar.json`; your own Codex config is ignored.
- In workspace mode, a task's read-only view of another repo reflects the finished work of the tasks it depends on in that repo; tasks with no such dependency see that repo as it was when the run (or phase) started. Sibling repos are for reading contracts only: workers are told not to import from them, and a worker that modifies a sibling checkout has the change detected and reverted.
- Ownership defaults to `warn`, so parallel writers that stray into the same file are only reported (events, the `Ownership warnings:` block); the conflict then surfaces when their branches are merged, and recovery re-planning has to repair it. Use `ownership: "enforce"` to prevent it. Shared-file discipline in the plan is up to the planner; `mar` only validates exact matches of a few well-known files (`package.json`, lockfiles, `tsconfig*.json`, `README.md`) and identical or overlapping declared `paths`.
- Recovery re-planning is bounded by `maxPhases`, `maxTotalTokens` and the stall rules, and depends on the planner producing a workable repair; goal-equivalence of failed tasks is a text/`paths` comparison, not a semantic one.
- The live path (real Claude and Codex) is not exercised in CI; `pnpm test:live` is manual and opt-in.
- Under `/tmp` and other temp directories the Codex sandbox treats the temp dir as writable (see workspaces).

## License

MIT. See [LICENSE](LICENSE). The dependencies this project ships (better-sqlite3, ws, React, React Flow, anime.js, zod) are MIT licensed too.
