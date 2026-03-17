# Open Questions

## doc-vetter - 2026-03-17

- [x] **Two-tier API model strategy:** Should the analyzer use claude-haiku for a cheap initial "is there likely a conflict?" triage, then escalate to claude-sonnet only when needed? -- Resolved: Yes, two-tier model adopted. See Phase 3 Tasks 2-3.
- [x] **Resolution handler write permissions:** When the developer chooses "Update docs," should the hook write files directly via `fs.writeFileSync`, or should it return instructions for Claude to execute the Edit tool? -- Resolved: Text-only resolution via `additionalContext`. See Phase 4, resolution-handler.mjs.
- [x] **Plugin vs. project-level hook distribution:** Should Doc Vetter be distributed as a Claude Code plugin (installable via `claude plugin add`) or as a project-level `.claude/settings.json` hook config? -- Resolved: Plugin with `.claude-plugin/plugin.json` layout. See Directory Structure.
- [x] **Debounce rapid edits:** If Claude makes 5 edits in quick succession to the same file, should the hook debounce and only analyze the final state? -- Partially resolved: JSONL append mode + same-file deduplication by filePath (keeping latest timestamp) in UserPromptSubmit. See Phase 1 Task 7 and Phase 3 Task 6. Note: this deduplicates at analysis time, not at write time -- all appends still happen, but only the latest per file is analyzed.
- [ ] **Semantic similarity scope cap:** How many files should the analyzer consider for semantic similarity? Sending an entire codebase to the API is not feasible. The current plan caps at 20 docs per analysis via config, but the right number depends on project size. -- Impacts analysis quality vs. cost/latency.
