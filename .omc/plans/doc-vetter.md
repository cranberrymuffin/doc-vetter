# Doc Vetter -- Documentation Conflict Detection for Claude Code

**Created:** 2026-03-17
**Revised:** 2026-03-17 (Iteration 4 -- Marketplace publishing phase + plugin.json schema expansion + README polish)
**Status:** REVISED -- Iteration 4
**Complexity:** HIGH
**Scope:** New project, ~18 files across two-hook infrastructure, analysis engine, and doc discovery

---

## RALPLAN-DR Summary

### Principles

1. **Silent by default.** The hook must be invisible when no conflict exists. Developers should never be interrupted without cause.
2. **Language-agnostic analysis.** Conflict detection must rely on semantic understanding (via Claude API), not language-specific AST parsers, to work across any codebase.
3. **Respect hook timing constraints.** PostToolUse has a 3-10 second budget -- it must do only fast, local, synchronous work (file reads, regex, glob). All Claude API calls happen in UserPromptSubmit, which has no practical timeout pressure.
4. **Developer agency.** The system surfaces conflicts and suggestions but never auto-resolves. The developer always chooses. The resolution handler generates `additionalContext` text that instructs Claude to act -- it never writes files directly.
5. **Minimal footprint.** Ship as a standalone Claude Code plugin -- no external services, databases, or daemons beyond the Claude API. File-based state only (no in-memory caches across hook invocations, since each invocation is a fresh process).

### Decision Drivers (Top 3)

1. **Two-hook execution model.** PostToolUse hooks are synchronous-blocking with a 3-10 second budget and spawn fresh processes each time (no in-memory state persists). UserPromptSubmit hooks fire before the next user turn and have no practical timeout limit. The architecture must split work across these two hooks: fast local discovery in PostToolUse, Claude API analysis in UserPromptSubmit.
2. **Doc discovery speed vs. completeness.** Scanning import graphs, directory neighbors, and semantic similarity across an entire codebase on every edit is expensive. PostToolUse must do only fast local discovery; semantic relevance ranking happens in UserPromptSubmit via haiku triage.
3. **Conflict presentation mechanism.** Hooks can inject `additionalContext` back into Claude's context window but cannot execute tool calls (no direct file writes). Resolution instructions must be text directives that Claude follows, not programmatic file operations.

### Viable Options

#### Option A: Two-Hook Architecture with Pending Queue (CHOSEN)

PostToolUse does fast local-only work (diff parsing, skip-list, doc discovery via file reads/regex/glob) and appends pending analysis items as JSONL lines to `.doc-vetter-pending.jsonl`. UserPromptSubmit reads pending items (deduplicating by filePath), calls Claude API (haiku triage then sonnet for conflicts), and injects `additionalContext` if conflicts are found.

| Pros | Cons |
|------|------|
| Respects the real 3-10s PostToolUse budget | Two hooks to maintain instead of one |
| Claude API call has no timeout pressure in UserPromptSubmit | Conflict surfaces on next user prompt, not immediately after edit |
| JSONL append-only queue works across fresh process spawns | Deduplication deferred to read time (minor complexity) |
| Haiku triage keeps costs low; sonnet only on potential conflicts | Slightly more complex state management |
| Matches the actual Claude Code hook execution model | |

#### Option B: Monolithic PostToolUse Hook (INVALIDATED)

A single PostToolUse hook that does everything: diff parsing, doc discovery, Claude API call, and conflict presentation.

| Pros | Cons |
|------|------|
| Simpler single-hook architecture | **FATAL: Claude API calls take 5-15s, exceeding the 3-10s PostToolUse budget** |
| Single deployment unit | In-memory cache is useless (fresh process each invocation) |

**Invalidation rationale:** The PostToolUse hook budget is 3-10 seconds, not 10 minutes as originally assumed. A Claude API call alone takes 5-15 seconds, making it impossible to fit within PostToolUse. In-memory caching is also impossible since hooks spawn fresh processes. This option is architecturally infeasible.

#### Option C: Python-based Hook with Tree-sitter Parsing (INVALIDATED)

Use Python with tree-sitter for language-aware AST parsing.

**Invalidation rationale:** Same timing constraints as Option B apply. Additionally, tree-sitter requires per-language grammar packages, contradicting the language-agnostic principle. The Claude API handles semantic extraction, making tree-sitter redundant.

---

## Architecture Decision Record (ADR)

**Decision:** Build Doc Vetter as a two-hook Node.js Claude Code plugin. PostToolUse handles fast local doc discovery; UserPromptSubmit handles Claude API analysis and conflict presentation.

**Drivers:**
- PostToolUse has a 3-10 second budget -- cannot make Claude API calls
- UserPromptSubmit has no practical timeout -- ideal for API calls
- Hooks spawn fresh processes -- no in-memory state persists between invocations
- Resolution handler cannot execute tool calls -- must generate `additionalContext` directives
- Must be language-agnostic without per-language grammar dependencies

**Alternatives considered:**
- Monolithic PostToolUse hook (rejected: API call exceeds 3-10s hook budget; in-memory cache impossible across fresh processes)
- Python + tree-sitter (rejected: same timing constraints plus unnecessary runtime dependency)

**Why chosen:** Option A is the only architecture that respects the real hook timing constraints. Splitting work across two hooks -- fast local discovery in PostToolUse, API analysis in UserPromptSubmit -- keeps PostToolUse under budget while giving the API call unlimited time. File-based state (pending queue + cache) works across fresh process spawns.

**Consequences:**
- Conflicts surface on the next user prompt, not immediately after the edit (acceptable: UserPromptSubmit fires before Claude processes the next turn)
- JSONL pending queue uses append-only writes; deduplication happens at read time in UserPromptSubmit
- API costs scale with edit frequency (mitigated by haiku triage + skip-list + file-based cache)
- Two hooks to register and maintain instead of one

**Follow-ups:**
- Monitor real-world latency of the full pipeline and tune haiku/sonnet thresholds
- Evaluate whether a local embedding model could replace haiku triage for relevance ranking (cost optimization)
- `decision: "block"` on UserPromptSubmit is NOT supported (only Stop/SubagentStop hooks). See Known Limitations section
- Add metrics dashboard from timing log data

---

## New Architecture Summary

```
PostToolUse hook (< 3s budget, timeout: 5s):
  1. Read stdin JSON (includes cwd for project root), parse tool_input diff
  2. Check skip-list, bail early if matched
  3. Discover docs locally (file reads, regex import graph, directory glob)
  4. Append pending analysis as one JSON line to .doc-vetter-pending.jsonl (fs.appendFileSync)
  5. Return immediately: { continue: true }

UserPromptSubmit hook (no timeout pressure, timeout: 120s):
  1. Read .doc-vetter-pending.jsonl (split lines, parse JSON)
  2. If no pending items: return { continue: true } immediately
  3. Deduplicate by filePath, keeping latest entry by timestamp
  4. Batch all items into single combined API prompt (all diffs + all docs)
  5. Call Claude API -- haiku triage: send doc titles + first-lines, rank relevance
  6. If haiku finds potential conflicts: call sonnet with full doc content + diff
  7. Apply minSeverityToSurface filter
  8. If conflicts confirmed: build additionalContext with conflict presentation + resolution choices
  9. Unlink .doc-vetter-pending.jsonl
  10. Return: { continue: true, hookSpecificOutput: { additionalContext: conflictText } }
      (or just { continue: true } if no conflicts)
```

---

## Directory Structure

```
/Users/aparna/doc-vetter/
  package.json                    # Node.js project, type: "module", zero deps in Phase 1
  LICENSE                         # MIT license text (added in Phase 6)
  CHANGELOG.md                    # Keep a Changelog format stub (added in Phase 6)
  .claude-plugin/
    plugin.json                   # Claude Code plugin manifest (all marketplace fields: name, version, description, author, homepage, repository, license, keywords, hooks)
  hooks/
    hooks.json                    # Claude Code plugin hook registration (PostToolUse + UserPromptSubmit)
  .gitignore                      # Includes .doc-vetter-pending.jsonl, .doc-vetter-cache.json
  README.md                       # Usage, installation, configuration reference, compatibility, usage example
  .claude/
    settings.json                 # Project-level Claude Code settings (for dev/test)
  src/
    post-tool-hook.mjs            # PostToolUse entry point: diff parse + doc discovery + write pending
    user-prompt-hook.mjs          # UserPromptSubmit entry point: read pending + API analysis + inject context
    lib/
      stdin.mjs                   # Stdin reader (reuse OMC pattern)
      diff-parser.mjs             # Extract changed lines, functions, file paths from tool_input
      doc-discovery.mjs           # Find related docs: directory scan, import grep, glob patterns
      conflict-analyzer.mjs       # Call Claude API (haiku triage + sonnet analysis), detect conflicts
      conflict-presenter.mjs      # Format conflict data into additionalContext directive text
      resolution-handler.mjs      # Generate additionalContext text instructing Claude to perform resolution
      config.mjs                  # Load .doc-vetter.json config (skip patterns, API settings, enable flag)
      cache.mjs                   # File-based cache at ~/.claude/doc-vetter-cache.json (atomic writes)
      pending.mjs                 # JSONL append (PostToolUse) / read+dedup+unlink (UserPromptSubmit) for .doc-vetter-pending.jsonl
      timing.mjs                  # Write basic timing logs to ~/.claude/doc-vetter-log.json
  test/
    post-tool-hook.test.mjs       # Integration test: mock stdin, verify stdout + pending file written
    user-prompt-hook.test.mjs     # Integration test: mock pending file + API, verify additionalContext
    diff-parser.test.mjs          # Unit tests for diff extraction
    doc-discovery.test.mjs        # Unit tests for doc finding logic
    conflict-analyzer.test.mjs    # Unit tests with mocked Claude API responses (haiku + sonnet)
    conflict-presenter.test.mjs   # Unit tests for output formatting
    resolution-handler.test.mjs   # Unit tests verifying additionalContext text generation (no file writes)
    pending.test.mjs              # Unit tests for atomic read/write/clear of pending queue
    fixtures/                     # Sample code files, docs, and diffs for testing
      sample-project/
        src/
          auth.js                 # Sample source with docstrings
          auth.test.js            # Sample test with descriptions
        docs/
          auth.md                 # Sample external doc
        README.md                 # Sample project-level doc
```

---

## Implementation Plan

### Phase 1: Project Scaffold and Two-Hook Wiring

**Objective:** Get both hooks firing correctly -- PostToolUse on Edit/Write tool calls, UserPromptSubmit on every prompt. Both read stdin and return valid JSON. Prove the wiring works end-to-end with no-op responses.

**Files:**
- `/Users/aparna/doc-vetter/package.json`
- `/Users/aparna/doc-vetter/.claude-plugin/plugin.json`
- `/Users/aparna/doc-vetter/hooks/hooks.json`
- `/Users/aparna/doc-vetter/.gitignore`
- `/Users/aparna/doc-vetter/src/post-tool-hook.mjs`
- `/Users/aparna/doc-vetter/src/user-prompt-hook.mjs`
- `/Users/aparna/doc-vetter/src/lib/stdin.mjs`
- `/Users/aparna/doc-vetter/src/lib/config.mjs`
- `/Users/aparna/doc-vetter/src/lib/pending.mjs`
- `/Users/aparna/doc-vetter/src/lib/timing.mjs`

**Tasks:**
1. Initialize Node.js project with `type: "module"`, no build step needed (pure ESM). **Zero dependencies at Phase 1** (stdlib only; `@anthropic-ai/sdk` added in Phase 3).
2. Create `.claude-plugin/plugin.json` with the full set of marketplace-recommended fields. Based on the official manifest schema (`manifest-reference.md`), the complete plugin.json must include:
   ```json
   {
     "name": "doc-vetter",
     "version": "0.1.0",
     "description": "Detects semantic conflicts between code changes and documentation using a two-hook Claude Code pipeline",
     "author": {
       "name": "Aparna",
       "email": "",
       "url": ""
     },
     "homepage": "https://github.com/aparna/doc-vetter#readme",
     "repository": {
       "type": "git",
       "url": "https://github.com/aparna/doc-vetter.git"
     },
     "license": "MIT",
     "keywords": ["documentation", "hooks", "conflict-detection", "claude-code", "developer-experience"],
     "hooks": "./hooks/hooks.json"
   }
   ```
   Fields: `name` (kebab-case, required), `version` (semver), `description` (50-200 chars), `author` (object with name/email/url), `homepage` (URL), `repository` (object with type+url), `license` (SPDX identifier), `keywords` (5-10 tags for marketplace discovery), `hooks` (path with `./` prefix). All paths must be relative with `./` prefix -- no absolute paths.
3. Create `hooks/hooks.json` registering two hooks. Commands must use `${CLAUDE_PLUGIN_ROOT}` prefix:
   - PostToolUse hook: `"command": "node \"${CLAUDE_PLUGIN_ROOT}/src/post-tool-hook.mjs\""` with matcher for `Edit`, `Write`, and `MultiEdit` tools. **Timeout: `"timeout": 5`** (seconds -- gives headroom beyond the 2.5s abort guard).
   - UserPromptSubmit hook: `"command": "node \"${CLAUDE_PLUGIN_ROOT}/src/user-prompt-hook.mjs\""` with no matcher (fires on every prompt). **Timeout: `"timeout": 120`** (seconds -- accommodates API calls).
4. Create `.gitignore` including: `.doc-vetter-pending.jsonl`, `node_modules/`, `*.log`.
5. Implement `src/lib/stdin.mjs` -- stdin reader with timeout (reuse OMC's proven pattern).
6. Implement `src/lib/config.mjs` -- loads `.doc-vetter.json` from project root. Supports: `skip` patterns, `enabled` flag (default true), Claude API key source, timeout settings, `maxDocsPerAnalysis`, `projectDocsGlob`, `apiModel`, `apiTimeout`, `budgetCapDollars`.
7. Implement `src/lib/pending.mjs` -- JSONL append mode for `.doc-vetter-pending.jsonl`:
   - **PostToolUse writes:** Use `fs.appendFileSync` to add one JSON line per pending item. No read-modify-write; append is atomic at the OS level for small writes.
   - **UserPromptSubmit reads:** Read all lines via `split('\n').filter(Boolean).map(JSON.parse)`, deduplicate by `filePath` keeping the latest entry by timestamp (same-file dedup), process, then `fs.unlinkSync` the file.
   - This eliminates the concurrent-access problem entirely -- no tmp+rename needed for writes.
8. Implement `src/lib/timing.mjs` -- append basic timing entries to `~/.claude/doc-vetter-log.json` (hook name, duration ms, timestamp, file path, outcome). Rotate when file exceeds 1MB.
9. Implement `src/post-tool-hook.mjs` -- reads stdin JSON, extracts `tool_name` and `tool_input` (contains file path and diff), applies skip-list filter and `enabled` check, returns `{ "continue": true }` for now. Logs timing. **Project root detection:** Use `cwd` field from the stdin JSON payload (Claude Code PostToolUse provides this).
10. Implement `src/user-prompt-hook.mjs` -- reads stdin JSON, checks for `.doc-vetter-pending.jsonl`, returns `{ "continue": true }` for now (no-op until Phase 3 wires up API). Logs timing.

**Acceptance criteria:**
- [ ] `npm install` succeeds with zero dependencies (stdlib only at this phase)
- [ ] `hooks/hooks.json` is valid and registers both PostToolUse and UserPromptSubmit hooks with `${CLAUDE_PLUGIN_ROOT}` command prefix
- [ ] `hooks/hooks.json` specifies timeout: 5 for PostToolUse, timeout: 120 for UserPromptSubmit
- [ ] `.claude-plugin/plugin.json` contains all marketplace-required fields: `name` (kebab-case), `version` (semver), `description` (50-200 chars), `author` (object), `homepage` (URL), `repository` (object with type+url), `license` (SPDX), `keywords` (array, 5-10 items), `hooks` (`./hooks/hooks.json`)
- [ ] Piping mock PostToolUse JSON into `node src/post-tool-hook.mjs` returns `{ "continue": true }`
- [ ] Piping mock UserPromptSubmit JSON into `node src/user-prompt-hook.mjs` returns `{ "continue": true }`
- [ ] Skip-list filtering works: configurable patterns cause early silent return from PostToolUse
- [ ] `enabled: false` in config causes both hooks to return immediately
- [ ] PostToolUse hook ignores non-Edit/Write/MultiEdit tool calls (belt-and-suspenders check beyond matcher)
- [ ] `pending.mjs` correctly appends JSONL lines to `.doc-vetter-pending.jsonl` and reads/deduplicates/unlinks on consume
- [ ] Timing entries are appended to `~/.claude/doc-vetter-log.json`
- [ ] `.gitignore` includes `.doc-vetter-pending.jsonl`

---

### Phase 2: Doc Discovery Engine (PostToolUse Path)

**Objective:** Given a changed file path, find all related documentation locally and fast (under 3 seconds). Write discovered doc metadata to the pending queue for UserPromptSubmit to consume.

**Files:**
- `/Users/aparna/doc-vetter/src/lib/doc-discovery.mjs`
- `/Users/aparna/doc-vetter/src/lib/diff-parser.mjs`
- `/Users/aparna/doc-vetter/src/lib/cache.mjs`
- `/Users/aparna/doc-vetter/test/doc-discovery.test.mjs`
- `/Users/aparna/doc-vetter/test/diff-parser.test.mjs`
- `/Users/aparna/doc-vetter/test/pending.test.mjs`

**Tasks:**
1. Implement `diff-parser.mjs`:
   - Parse `tool_input` from Edit tool (contains `file_path`, `old_string`, `new_string`), MultiEdit tool (contains `file_path` and array of edits), and Write tool (contains `file_path`, `content`).
   - For Edit: extract the changed region and surrounding context (read file to get before/after).
   - For Write: treat entire file as the change scope.
   - Extract function/class names from the changed region using regex heuristics (language-agnostic patterns for `function`, `def`, `class`, `fn`, `func`, `pub`, `export`).
   - **Large diff truncation:** If the diff exceeds a configurable `maxDiffTokens` (default 4000), truncate to the first N lines plus a summary line count. This bounds the size of data sent to the API in Phase 3.

2. Implement `doc-discovery.mjs` with four local discovery strategies (all must complete within 2 seconds):
   - **Inline docs:** Read the changed file, extract all comment blocks (line comments `//`, `#`, block comments `/* */`, `""" """`, `''' '''`) and docstrings near the changed region.
   - **Same-directory docs:** Glob for `*.md`, `*.rst`, `*.txt`, `README*`, `CHANGELOG*` in the same directory as the changed file.
   - **Import-graph neighbors:** Grep the changed file for import/require/include patterns (regex-based, covers JS/TS/Python/Go/Rust/Java/C common patterns). Read those imported files' docstrings and comments for the functions being called.
   - **Top-level project docs:** Always include `README.md`, `CONTRIBUTING.md`, `docs/**/*.md`, `CLAUDE.md` from the project root.
   - Return a structured array of `{ source: string, path: string, title: string, firstLine: string, content: string, relevance: "inline"|"directory"|"import"|"project" }`. Include `title` and `firstLine` for haiku triage in Phase 3.

3. Implement `cache.mjs` -- **file-based** cache at `~/.claude/doc-vetter-cache.json`:
   - Keyed by file path + mtime. Caches doc discovery results so repeated edits to the same file do not re-scan.
   - Uses atomic writes (tmp+rename pattern) for safety.
   - Cache invalidation: on file mtime change.
   - Max 200 entries with LRU eviction on write.

4. Wire PostToolUse hook: after doc discovery, append a pending analysis item to `.doc-vetter-pending.jsonl` via `pending.mjs` (single `fs.appendFileSync` call). Each pending item is one JSON line containing: `{ timestamp, filePath, diff: { old, new, context }, discoveredDocs: [{ path, title, firstLine, content, relevance }] }`.

5. **Semantic similarity preparation for Phase 3:** Ensure each discovered doc entry includes `title` (first heading or filename) and `firstLine` (first non-empty content line). UserPromptSubmit will send these lightweight fields to haiku for relevance ranking before sending full content to sonnet.

**Acceptance criteria:**
- [ ] `diff-parser` correctly extracts file path, changed text, and surrounding context from both Edit and Write tool_input formats
- [ ] Large diffs are truncated to `maxDiffTokens` with a summary
- [ ] `doc-discovery` finds inline comments adjacent to changed code
- [ ] `doc-discovery` finds markdown files in the same directory
- [ ] `doc-discovery` extracts import paths and reads neighbor file docs
- [ ] `doc-discovery` always includes top-level project docs when present
- [ ] Each discovered doc includes `title` and `firstLine` fields for haiku triage
- [ ] File-based cache at `~/.claude/doc-vetter-cache.json` prevents redundant filesystem reads on repeated edits
- [ ] Cache uses atomic tmp+rename writes
- [ ] PostToolUse hook appends pending analysis item to `.doc-vetter-pending.jsonl` via `fs.appendFileSync`
- [ ] Total PostToolUse execution time stays under 3 seconds (verified with timing log)
- [ ] All strategies handle missing files gracefully (no throws)
- [ ] Unit tests pass with fixture data covering JS, Python, and Go file patterns

---

### Phase 3: Conflict Analysis via Claude API (UserPromptSubmit Path)

**Objective:** In the UserPromptSubmit hook, read pending analysis items, call the Claude API with a two-tier model (haiku triage then sonnet for conflicts), and inject `additionalContext` if conflicts are found.

**Files:**
- `/Users/aparna/doc-vetter/src/lib/conflict-analyzer.mjs`
- `/Users/aparna/doc-vetter/test/conflict-analyzer.test.mjs`
- `/Users/aparna/doc-vetter/test/user-prompt-hook.test.mjs`

**Tasks:**
1. Add the `@anthropic-ai/sdk` npm dependency. This is the first and only external dependency.

2. Implement `conflict-analyzer.mjs` with **two-tier API model:**

   **Tier 1 -- Haiku triage (fast, cheap):**
   - Input: doc titles + first-lines (lightweight metadata from discovery), plus a summary of the code diff.
   - Prompt: "Which of these documents are potentially affected by this code change? Rank by relevance. Return only the indices of docs with relevance score > 0.5."
   - Purpose: Filter out irrelevant docs before sending full content to sonnet. Handles semantic similarity -- haiku identifies conceptually related docs even if not directly referenced (e.g., "rate limiting" doc when retry logic changes).
   - If haiku finds zero relevant docs: return `{ has_conflict: false }` immediately (no sonnet call).

   **Tier 2 -- Sonnet analysis (thorough, only on potential conflicts):**
   - Input: the full code diff + full content of only the haiku-selected docs.
   - Prompt: Identify semantic conflicts between the new code behavior and existing documentation. Return structured output:
     ```
     {
       has_conflict: boolean,
       conflicts: [{
         doc_source: string,
         doc_path: string,
         doc_text: string,
         code_behavior: string,
         why_conflict: string,
         suggested_doc_update: string,
         severity: "high" | "medium" | "low"
       }],
       cascade: [{
         path: string,
         section: string,
         reason: string
       }]
     }
     ```

3. API key resolution: check `ANTHROPIC_API_KEY` env var (standard for Claude Code environments). Fall back to config file.

4. **Cost controls:**
   - Budget cap: if `budgetCapDollars` is set in config, track cumulative cost in `~/.claude/doc-vetter-budget.json` (separate from the rotatable timing log) and skip API calls when budget is exhausted (log a warning).
   - Large diff truncation (from Phase 2) limits tokens per API call.
   - Haiku triage prevents unnecessary sonnet calls.

5. Handle API errors gracefully: on timeout or failure, return `{ has_conflict: false }` so the hook never blocks.

5b. **Severity threshold filtering:** Add `"minSeverityToSurface": "medium"` config option (default: `"low"` -- surface everything). When set to `"medium"`, filter out `"low"` severity conflicts before presenting. When set to `"high"`, filter out both `"low"` and `"medium"`. Applied after sonnet analysis, before conflict presentation.

6. Wire into `src/user-prompt-hook.mjs`:
   - Read `.doc-vetter-pending.jsonl`. If missing or empty, return `{ "continue": true }` immediately.
   - **Same-file deduplication:** When reading pending items, deduplicate by `filePath` keeping the latest entry by timestamp. This handles rapid successive edits to the same file -- only the final state is analyzed.
   - Batch all remaining pending items into a **single combined API prompt** containing all diffs and all discovered docs (not sequential per-item calls). This minimizes API round-trips.
   - For the batch: run haiku triage, then sonnet if needed.
   - Unlink `.doc-vetter-pending.jsonl` after processing.
   - If conflicts found, pass results to conflict-presenter (Phase 4).

**Acceptance criteria:**
- [ ] Haiku triage correctly filters irrelevant docs (verified with test fixture)
- [ ] Sonnet analysis only called when haiku finds potential conflicts
- [ ] Prompt includes both the diff and selected doc content with clear labeling
- [ ] Structured output is parsed and validated (handles malformed API responses)
- [ ] API timeout is configurable (default 30 seconds in config)
- [ ] API failure returns no-conflict (silent pass-through), never blocks
- [ ] Budget cap prevents runaway API costs when configured
- [ ] `minSeverityToSurface` config option filters out low-severity conflicts when set to `"medium"` or `"high"`
- [ ] Multiple pending items are batched into a single combined API prompt (all diffs + all docs in one call)
- [ ] Same-file deduplication: rapid edits to the same file result in only the latest entry being analyzed
- [ ] Semantic similarity catches conceptually related docs via haiku triage (verified with test fixture)
- [ ] Unit tests mock both haiku and sonnet API calls and verify prompt construction and response parsing
- [ ] `.doc-vetter-pending.jsonl` is unlinked after processing
- [ ] Cost tracked in `~/.claude/doc-vetter-budget.json` (separate from timing log)

---

### Phase 4: Conflict Presentation and Resolution

**Objective:** When a conflict is detected, format a clear `additionalContext` directive and generate resolution instructions as text (not direct file operations).

**Files:**
- `/Users/aparna/doc-vetter/src/lib/conflict-presenter.mjs`
- `/Users/aparna/doc-vetter/src/lib/resolution-handler.mjs`
- `/Users/aparna/doc-vetter/test/conflict-presenter.test.mjs`
- `/Users/aparna/doc-vetter/test/resolution-handler.test.mjs`

**Tasks:**
1. Implement `conflict-presenter.mjs`:
   - Format the conflict data into a text block suitable for `additionalContext` injection. This text becomes a system-reminder that Claude reads, causing it to pause and present the conflict to the developer.
   - The formatted output must instruct Claude to display:
     - **Side-by-side view:** Original doc text vs. new code behavior, with the reason they conflict.
     - **Cascade:** List of all affected documentation files and sections.
     - **Suggested update:** The AI-drafted replacement doc text.
     - **Three choices:** Clearly numbered: (1) Update docs now, (2) Revert the code change, (3) Mark as intentional and skip.
   - Example `additionalContext` format:
     ```
     DOC CONFLICT DETECTED. You MUST pause and present this to the developer before continuing.

     ## Conflict
     **Doc:** [path] -- "[original doc text]"
     **Code now does:** [code behavior description]
     **Why this conflicts:** [explanation]

     ## Affected Documentation (Cascade)
     - [path]: [section] -- [reason]

     ## Suggested Doc Update
     [suggested text]

     ## Developer Action Required
     Please choose:
     1. Update documentation (apply the suggested changes to the listed files)
     2. Revert this code change
     3. Mark as intentional (skip, no doc update needed)
     ```

2. Implement `resolution-handler.mjs`:
   - **CRITICAL CONSTRAINT: The resolution handler CANNOT execute tool calls or write files directly.** It generates `additionalContext` text that instructs Claude to perform the chosen resolution.
   - **Update docs (choice 1):** Generate `additionalContext` text that tells Claude exactly which files to edit, what old text to find, and what new text to replace it with. Claude then executes the Edit tool calls itself.
   - **Revert code (choice 2):** Generate `additionalContext` text that provides Claude with the original code (from the diff) and instructs it to revert using the Edit tool.
   - **Mark intentional (choice 3):** Generate `additionalContext` text that instructs Claude to add a `@doc-vetter:skip` comment near the code, or append to `.doc-vetter.json` skip entries.
   - Resolution state is ephemeral -- no persistent database needed. Skip markers live in the codebase.

3. Wire everything into `src/user-prompt-hook.mjs`:
   - After analysis, if `has_conflict` is true, format via conflict-presenter and return:
     ```json
     { "continue": true, "hookSpecificOutput": { "additionalContext": "formatted conflict text" } }
     ```
   - If no conflict, return `{ "continue": true }` (no `hookSpecificOutput`, no `suppressOutput`).
   - **Do NOT include `hookEventName` in the output JSON.** The correct format is only `continue` and optionally `hookSpecificOutput`.

4. ~~`decision: "block"` for hard-pause behavior~~ -- **Moved to Known Limitations.** Research indicates `decision: "block"` is NOT confirmed for UserPromptSubmit (only Stop/SubagentStop hooks support it). This is not a Phase 4 task.

**Acceptance criteria:**
- [ ] Conflict presentation includes all four required elements (side-by-side, cascade, suggestion, choices)
- [ ] `additionalContext` output is well-structured and causes Claude to pause and present the conflict
- [ ] Multiple conflicts in a single edit are presented together (not one at a time)
- [ ] Output JSON format is correct: `{ continue: true, hookSpecificOutput: { additionalContext: "..." } }` -- no `hookEventName`
- [ ] Resolution handler generates `additionalContext` text only -- never writes files directly
- [ ] Update-docs resolution provides Claude with exact edit instructions (file, old text, new text)
- [ ] Revert resolution provides Claude with the original code and revert instructions
- [ ] Skip markers are described in resolution text and respected on subsequent discovery runs
- [ ] Silent when no conflicts detected (return `{ continue: true }` with no hookSpecificOutput)
- [ ] Silent when code has no documentation (undocumented code path)

---

### Phase 5: Integration Testing and Polish

**Objective:** End-to-end validation across both hooks, error hardening, and developer experience polish.

**Files:**
- `/Users/aparna/doc-vetter/test/post-tool-hook.test.mjs`
- `/Users/aparna/doc-vetter/test/user-prompt-hook.test.mjs`
- `/Users/aparna/doc-vetter/test/fixtures/sample-project/`
- `/Users/aparna/doc-vetter/README.md`
- `/Users/aparna/doc-vetter/.doc-vetter.json` (example config)

**Tasks:**
1. Create a realistic fixture project under `test/fixtures/sample-project/` with:
   - A JS source file with docstrings that describe specific behavior.
   - A markdown doc that documents the same behavior.
   - A test file with `describe`/`it` blocks naming expected behavior.
   - A README referencing the feature.

2. Write integration tests spanning the two-hook pipeline:
   - Simulate PostToolUse Edit call that changes documented behavior -- verify pending item is written with correct doc metadata.
   - Simulate UserPromptSubmit reading that pending item -- verify haiku triage filters correctly, sonnet detects conflict, and `additionalContext` is returned.
   - Simulate Edit to undocumented code -- verify PostToolUse finds no docs, UserPromptSubmit returns silently.
   - Simulate Edit to a skip-listed file pattern -- verify PostToolUse bails early, no pending item written.
   - Simulate Claude API failure in UserPromptSubmit -- verify graceful no-conflict fallback.
   - Simulate multiple rapid edits (multiple pending items) -- verify UserPromptSubmit batches them.
   - Simulate `enabled: false` config -- verify both hooks return immediately.
   - Simulate budget cap exceeded -- verify API call is skipped with log warning.

3. Error hardening:
   - Add timeout protection around every filesystem read in PostToolUse (handle permission errors, missing files).
   - Add total execution time guard in PostToolUse: if discovery exceeds 2.5s, abort and write partial results to pending.
   - Validate all JSON input/output at boundaries (stdin, pending file, API responses).
   - Handle corrupt `.doc-vetter-pending.jsonl` gracefully (skip malformed lines, log warning, continue with valid lines).

4. Create `.doc-vetter.json` example config with documentation:
   ```json
   {
     "enabled": true,
     "skip": ["*.generated.*", "node_modules/**", "dist/**", "*.min.js", "*.lock"],
     "apiModel": "claude-sonnet-4-20250514",
     "triageModel": "claude-haiku-3-20250514",
     "apiTimeout": 30000,
     "maxDocsPerAnalysis": 20,
     "maxDiffTokens": 4000,
     "projectDocsGlob": ["README.md", "docs/**/*.md", "CONTRIBUTING.md"],
     "budgetCapDollars": 5.00,
     "minSeverityToSurface": "medium"
   }
   ```

5. Write README.md with:
   - Installation instructions (`claude plugin add ./doc-vetter` or manual hooks.json config)
   - Configuration reference (all `.doc-vetter.json` fields)
   - Architecture overview (two-hook model, why PostToolUse vs UserPromptSubmit)
   - Observability: timing log location (`~/.claude/doc-vetter-log.json`), how to read it
   - Enable/disable instructions (config flag + env var `DOC_VETTER_DISABLED=1`)
   - `.gitignore` recommendation: add `.doc-vetter-pending.jsonl` and `.doc-vetter-cache.json`
   - **Usage example showing conflict presentation output** -- include a fenced code block showing exactly what the developer sees when a conflict is detected, e.g.:
     ```
     DOC CONFLICT DETECTED. You MUST pause and present this to the developer before continuing.

     ## Conflict
     **Doc:** docs/auth.md -- "login() returns a JWT token valid for 24 hours"
     **Code now does:** login() returns a session cookie; JWT token generation removed
     **Why this conflicts:** The documentation states a JWT is returned, but the new implementation
     returns a session cookie instead. Any consumer relying on the documented JWT behavior will break.

     ## Affected Documentation (Cascade)
     - README.md: Authentication section -- references JWT token usage
     - docs/api-reference.md: /login endpoint -- documents Authorization header with Bearer token

     ## Suggested Doc Update
     "login() sets a session cookie (HttpOnly, Secure) valid for 24 hours. Use the session cookie
     for subsequent authenticated requests."

     ## Developer Action Required
     Please choose:
     1. Update documentation (apply the suggested changes to the listed files)
     2. Revert this code change
     3. Mark as intentional (skip, no doc update needed)
     ```
   - **`## Compatibility` section** -- document: Node.js >= 18 required (native ESM, `fs.appendFileSync` with JSONL), Claude Code >= version that supports `UserPromptSubmit` hook with `hookSpecificOutput.additionalContext`, `ANTHROPIC_API_KEY` environment variable required for conflict analysis (not for Phase 1-2 scaffold).
   - **Note about `CHANGELOG.md`** -- instruct readers that a `CHANGELOG.md` exists at the project root and follows Keep a Changelog format (https://keepachangelog.com); link to it for version history.

**Acceptance criteria:**
- [ ] Integration test: PostToolUse writes pending + UserPromptSubmit detects conflict (end-to-end with mocked API)
- [ ] Integration test: silent on undocumented code (both hooks)
- [ ] Integration test: silent on skip-listed files (PostToolUse early bail)
- [ ] Integration test: graceful on API failure (UserPromptSubmit)
- [ ] Integration test: multiple pending items batched
- [ ] Integration test: budget cap stops API calls
- [ ] PostToolUse time guard prevents exceeding 3s budget
- [ ] Corrupt pending JSONL lines are skipped gracefully (valid lines still processed)
- [ ] README provides clear install steps and full configuration reference
- [ ] Example `.doc-vetter.json` is valid and documents all options
- [ ] Timing log captures entries for both hooks

---

### Phase 6: Marketplace Publishing

**Objective:** Prepare the plugin for clean installation from the Claude Code plugin registry. Add LICENSE and CHANGELOG stubs, scope `package.json` file list to exclude dev artifacts, and execute the publish workflow.

**Files:**
- `/Users/aparna/doc-vetter/LICENSE`
- `/Users/aparna/doc-vetter/CHANGELOG.md`
- `/Users/aparna/doc-vetter/package.json` (update `files` field)

**Tasks:**

1. Add `LICENSE` file (MIT) to the project root. Use the standard MIT license text with the current year and author name. This is required by the manifest reference: "Specify license file: Include LICENSE file in plugin root."

2. Add `CHANGELOG.md` stub following Keep a Changelog format (https://keepachangelog.com):
   ```markdown
   # Changelog

   All notable changes to this project will be documented in this file.

   The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
   and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

   ## [Unreleased]

   ## [0.1.0] - YYYY-MM-DD
   ### Added
   - Initial release: two-hook conflict detection pipeline (PostToolUse + UserPromptSubmit)
   - Doc discovery engine: inline, directory, import-graph, and project-level strategies
   - Haiku triage + sonnet analysis with severity filtering
   - File-based pending queue (JSONL append) and cache
   - Configuration via `.doc-vetter.json`
   - Budget cap and timing observability
   ```

3. Scope `package.json` `files` field to exclude dev artifacts from published/installed package. Add:
   ```json
   "files": [
     "src/",
     "hooks/",
     ".claude-plugin/",
     "README.md",
     "LICENSE",
     "CHANGELOG.md"
   ]
   ```
   This excludes: `test/`, `.omc/`, `.doc-vetter-pending.jsonl`, `.doc-vetter-cache.json`, `*.log`, and any state files that should not ship with the plugin.

4. **Publish workflow** -- `claude plugin publish` does not exist as a CLI subcommand. The actual publish path is:
   1. Run `claude plugin validate /Users/aparna/doc-vetter` -- must pass with zero errors
   2. Check `claude plugin marketplace --help` at execution time to see current submission workflow
   3. If marketplace submission requires a PR to the official plugin registry repo, follow that process; otherwise use the marketplace subcommand
   Run from the plugin root directory (`/Users/aparna/doc-vetter/`). Prerequisites before publishing:
   - All `plugin.json` fields populated (name, version, description, author, homepage, repository, license, keywords)
   - `LICENSE` file present at project root
   - `README.md` present and accurate
   - `CHANGELOG.md` present
   - All `files` entries exist on disk
   - Plugin installs cleanly on a clean path: verify with `claude plugin add /Users/aparna/doc-vetter` and confirm hooks register
   - Bump `version` in both `plugin.json` and `package.json` to match before each publish

5. **Pre-publish smoke test** -- before submitting to the marketplace, verify the plugin installs cleanly from the local directory:
   ```
   claude plugin add /Users/aparna/doc-vetter
   claude plugin list   # confirm doc-vetter appears
   ```
   Then make a test edit in a project with a documented function and confirm: (a) PostToolUse runs without error, (b) `.doc-vetter-pending.jsonl` is written, (c) UserPromptSubmit runs on next prompt.

**Acceptance criteria:**
- [ ] `LICENSE` file exists at project root with valid MIT license text
- [ ] `CHANGELOG.md` exists at project root with at minimum an `[Unreleased]` and `[0.1.0]` section
- [ ] `package.json` `files` field is present and excludes `test/`, `.omc/`, state files (`.doc-vetter-pending.jsonl`, `.doc-vetter-cache.json`)
- [ ] `package.json` `files` field includes `src/`, `hooks/`, `.claude-plugin/`, `README.md`, `LICENSE`, `CHANGELOG.md`
- [ ] `plugin.json` version matches `package.json` version before publish
- [ ] `claude plugin add /Users/aparna/doc-vetter` installs without errors on a clean path
- [ ] `claude plugin list` shows `doc-vetter` after local install
- [ ] Both hooks register and fire correctly after local install (PostToolUse writes pending, UserPromptSubmit reads it)
- [ ] `claude plugin validate /Users/aparna/doc-vetter` passes with zero errors
- [ ] Marketplace submission workflow documented (check `claude plugin marketplace --help` at publish time)

---

## Acceptance Criteria Mapping

| Spec Requirement | Implementation Phase | Verification |
|---|---|---|
| Hook fires after every file edit | Phase 1 (hooks/hooks.json PostToolUse matcher) | hooks.json registers for Edit + Write + MultiEdit |
| Scans for comment/code mismatches | Phase 2 (inline docs) + Phase 3 (sonnet analyzer) | Fixture test with contradicting docstring |
| Checks import-graph neighbors | Phase 2 (doc-discovery, local regex) | Unit test with import chain |
| Checks same-directory docs | Phase 2 (doc-discovery, glob) | Unit test with sibling .md file |
| Checks top-level project docs | Phase 2 (doc-discovery) | Unit test verifying README inclusion |
| Semantic similarity for related docs | Phase 3 (haiku triage ranks relevance) | Fixture test with conceptually related doc |
| Side-by-side view | Phase 4 (presenter additionalContext) | Output format test |
| Cascade of affected docs | Phase 3 (sonnet analyzer) + Phase 4 (presenter) | Output includes cascade list |
| Suggested updated doc text | Phase 3 (sonnet analyzer) | Structured output includes suggestion |
| Three resolution choices | Phase 4 (presenter + resolution-handler) | Output format test + handler generates correct additionalContext |
| Developer choice is actioned | Phase 4 (resolution-handler generates directives for Claude) | Unit tests verify text instructions, NOT direct file writes |
| Silent when no conflict | Phase 3-4 (UserPromptSubmit returns `{ continue: true }`) | Integration test |
| Handles undocumented code silently | Phase 2 (no docs found) + Phase 3 (no pending) | Integration test: no docs = no API call = no conflict |
| PostToolUse stays under 3s | Phase 1-2 (local-only work + timing guard) | Timing log verification |
| No `hookEventName` in output | Phase 4 (hook wiring) | Output format test |
| Resolution handler is text-only | Phase 4 (resolution-handler.mjs) | Unit test: no fs.write calls, only string output |

---

## Hook Output Format Reference

**PostToolUse (always):**
```json
{ "continue": true }
```

**UserPromptSubmit (no conflict):**
```json
{ "continue": true }
```

**UserPromptSubmit (conflict detected):**
```json
{
  "continue": true,
  "hookSpecificOutput": {
    "additionalContext": "DOC CONFLICT DETECTED. You MUST pause..."
  }
}
```

Note: No `hookEventName` field. No `suppressOutput` field. Just `continue` and optionally `hookSpecificOutput.additionalContext`.

---

## Timing Constraints Reference

| Hook | Budget | What happens there |
|---|---|---|
| PostToolUse | **3-10 seconds** (target < 3s) | Parse diff, check skip-list, discover docs locally (file reads, regex, glob), write pending queue |
| UserPromptSubmit | **No practical limit** (fires before next user turn) | Read pending queue, haiku triage, sonnet analysis if needed, inject additionalContext |

---

## Verification Steps

1. **Smoke test:** Install the plugin locally (`claude plugin add /Users/aparna/doc-vetter`), open a project with documented code, make an edit that contradicts a docstring, then send a follow-up prompt and observe that Claude pauses with the conflict presentation.
2. **Silent path:** Make an edit to undocumented code, send another prompt, verify no interruption.
3. **Skip list:** Add a file pattern to `.doc-vetter.json` skip list, edit a matching file, verify silence.
4. **API failure:** Set an invalid API key, make an edit, send a prompt, verify the hook fails gracefully (no error, no block).
5. **Performance:** Time the PostToolUse hook on a real edit (target: under 3 seconds). Time the full UserPromptSubmit pipeline (target: under 20 seconds including API calls).
6. **Resolution flow:** Choose each of the three resolution options and verify Claude executes the correct action (doc updated via Edit tool, code reverted via Edit tool, skip marker added).
7. **Observability:** Check `~/.claude/doc-vetter-log.json` for timing entries after several edits.
8. **Budget cap:** Set `budgetCapDollars: 0.01`, make several edits, verify API calls stop after budget exceeded.

---

## Open Risks and Mitigations

| Risk | Mitigation |
|---|---|
| PostToolUse exceeds 3s budget on large projects | Time guard aborts at 2.5s, writes partial results. Skip-list excludes high-churn files. File-based cache avoids re-scanning. |
| Claude API latency in UserPromptSubmit | No timeout pressure, but configurable `apiTimeout` prevents hanging. Graceful fallback on failure. |
| API costs accumulate with frequent edits | Haiku triage is cheap and filters most edits. Budget cap config stops calls when limit reached. Skip-list reduces unnecessary scans. |
| False positive conflicts annoy developers | Severity threshold in config. "Mark intentional" persists skip markers. Haiku triage filters low-relevance docs. |
| Concurrent edits corrupt pending queue | JSONL append mode (`fs.appendFileSync`) is atomic for small writes. No read-modify-write needed. UserPromptSubmit deduplicates by filePath on read. |
| In-memory cache impossible (fresh processes) | File-based cache at `~/.claude/doc-vetter-cache.json` with atomic writes. |
| Resolution handler accidentally writes files | Architectural constraint: resolution-handler.mjs returns strings only. Unit tests verify no `fs.write` calls. |
| Import graph regex misses exotic import syntax | Haiku triage as semantic fallback -- it can identify conceptually related docs regardless of import patterns. |
| Large diffs overflow API token limits | `maxDiffTokens` config truncates diffs before API call. |
| No observability into hook performance | Timing log at `~/.claude/doc-vetter-log.json` captures every invocation. |
| Plugin left enabled when not wanted | `enabled: false` in config + `DOC_VETTER_DISABLED=1` env var for quick disable. |

---

## Known Limitations / Future Work

1. **`decision: "block"` not available for UserPromptSubmit.** Research confirms this field is only supported on Stop/SubagentStop hooks. Doc Vetter cannot hard-pause Claude before the next turn -- it can only inject `additionalContext` that instructs Claude to pause and present the conflict. If `decision: "block"` support is added to UserPromptSubmit in the future, this could be revisited as a configurable option for high-severity conflicts.
2. **Local embedding model for triage.** Haiku triage works but incurs API cost. A local embedding model (e.g., running via ONNX runtime) could replace haiku for relevance ranking, eliminating the triage API call entirely. Deferred to a future optimization pass.
3. **Cross-project doc discovery.** Currently scoped to a single project root. Monorepo scenarios with shared docs across packages are not handled.
