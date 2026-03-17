// src/user-prompt-hook.mjs
import { readStdin } from './lib/stdin.mjs';
import { loadConfig } from './lib/config.mjs';
import { consumePending } from './lib/pending.mjs';
import { logTiming } from './lib/timing.mjs';
import { detectConflicts } from './lib/conflict-analyzer.mjs';
import { formatConflicts } from './lib/conflict-presenter.mjs';

const start = Date.now();

async function main() {
  const input = await readStdin();
  const projectRoot = (input && input.cwd) ? input.cwd : process.cwd();
  const config = loadConfig(projectRoot);

  if (!config.enabled || process.env.DOC_VETTER_DISABLED) {
    process.stdout.write(JSON.stringify({ continue: true }));
    return;
  }

  const pending = consumePending(projectRoot);

  if (pending.length === 0) {
    process.stdout.write(JSON.stringify({ continue: true }));
    logTiming({ hook: 'UserPromptSubmit', outcome: 'no_pending', durationMs: Date.now() - start });
    return;
  }

  // Phase 3: conflict analysis via Claude API (two-tier: haiku triage + sonnet analysis)
  const analysisResults = await Promise.all(
    pending.map(item => detectConflicts(item, config))
  );

  const formattedText = formatConflicts(analysisResults);

  if (formattedText) {
    process.stdout.write(JSON.stringify({
      continue: true,
      hookSpecificOutput: { additionalContext: formattedText },
    }));
    logTiming({
      hook: 'UserPromptSubmit',
      outcome: 'conflicts_found',
      pendingCount: pending.length,
      conflictCount: analysisResults.filter(r => r.has_conflict).length,
      durationMs: Date.now() - start,
    });
  } else {
    process.stdout.write(JSON.stringify({ continue: true }));
    logTiming({
      hook: 'UserPromptSubmit',
      outcome: 'no_conflicts',
      pendingCount: pending.length,
      durationMs: Date.now() - start,
    });
  }
}

main().catch(() => {
  process.stdout.write(JSON.stringify({ continue: true }));
});
