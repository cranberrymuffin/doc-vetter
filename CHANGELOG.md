# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-03-17

### Added
- PostToolUse hook: fast local doc discovery (inline comments, directory docs, import graph, project docs)
- UserPromptSubmit hook: two-tier Claude API conflict analysis (haiku triage + sonnet analysis)
- JSONL append-mode pending queue with same-file deduplication
- File-based LRU cache at `~/.claude/doc-vetter-cache.json`
- Conflict presenter with severity indicators and three resolution choices
- Resolution handler generating text directives for Claude
- Budget tracking at `~/.claude/doc-vetter-budget.json`
- Configurable skip patterns, severity threshold, and API model selection
