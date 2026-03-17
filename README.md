# doc-vetter

> A Claude Code plugin that automatically detects semantic conflicts between code changes and documentation.

Every time Claude edits a file, doc-vetter checks whether the change contradicts existing documentation — inline comments, README files, test descriptions, or naming conventions. When a conflict is found, Claude pauses and presents the developer with a clear summary and three resolution options.

## How it works

doc-vetter uses two Claude Code hooks:

1. **PostToolUse** (< 3s): After every file edit, quickly discovers related documentation using import graph analysis, directory scanning, and project-level docs. Writes a pending analysis item.
2. **UserPromptSubmit** (async): Before your next message is processed, runs a two-tier Claude API analysis — haiku for relevance triage, sonnet for semantic conflict detection. Injects a conflict report into Claude's context if issues are found.

## Example conflict report

When a conflict is detected, Claude will pause and show:

```
╔══════════════════════════════════════════════════════╗
║         DOC-VETTER: DOCUMENTATION CONFLICT           ║
╚══════════════════════════════════════════════════════╝

## Conflict 1 🔴 [HIGH]

**File changed:** `src/auth.js`
**Documentation:** `docs/auth.md`

### What the documentation says:
Returns null if credentials are invalid.

### What the new code actually does:
Throws an Error instead of returning null.

### Why this conflicts:
The doc says the function returns null on failure but the code now throws.

### Suggested documentation update:
Throws an Error if credentials are invalid.

---

## Developer Action Required
1. Update documentation
2. Revert the code change
3. Mark as intentional
```

## Installation

### As a Claude Code plugin (recommended)

```bash
claude plugin add /path/to/doc-vetter
```

Or install from the marketplace:
```bash
claude plugin install doc-vetter
```

### Manual installation

Add to your project's `.claude/settings.json`:
```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write|MultiEdit",
        "command": "node /path/to/doc-vetter/src/post-tool-hook.mjs",
        "timeout": 5
      }
    ],
    "UserPromptSubmit": [
      {
        "command": "node /path/to/doc-vetter/src/user-prompt-hook.mjs",
        "timeout": 120
      }
    ]
  }
}
```

## Configuration

Copy `doc-vetter.example.json` to `.doc-vetter.json` in your project root:

| Option | Default | Description |
|--------|---------|-------------|
| `enabled` | `true` | Enable/disable the plugin |
| `skip` | `["node_modules/**", ...]` | Glob patterns for files to ignore |
| `apiModel` | `claude-sonnet-4-5` | Model for conflict analysis |
| `triageModel` | `claude-haiku-4-5` | Model for relevance triage (cheap/fast) |
| `apiTimeout` | `25000` | API call timeout in ms |
| `maxDocsPerAnalysis` | `20` | Max documentation files to analyze |
| `maxDiffTokens` | `4000` | Max diff size sent to API |
| `budgetCapDollars` | `null` | Monthly API spend cap (null = unlimited) |
| `minSeverityToSurface` | `"medium"` | Minimum conflict severity to show (`low`, `medium`, `high`) |

## Disable temporarily

Set environment variable: `DOC_VETTER_DISABLED=1`

Or set `"enabled": false` in `.doc-vetter.json`.

## Compatibility

- **Claude Code**: Requires Claude Code with hook support (PostToolUse + UserPromptSubmit events)
- **Node.js**: >= 18.0.0
- **API**: Requires `ANTHROPIC_API_KEY` environment variable

## Privacy

doc-vetter sends code diffs and documentation snippets to the Anthropic API for analysis. Ensure your project's documentation does not contain sensitive data you don't want sent to external APIs.

## License

MIT
