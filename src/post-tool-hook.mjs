// src/post-tool-hook.mjs
import { resolve } from 'path';
import { readStdin } from './lib/stdin.mjs';
import { loadConfig } from './lib/config.mjs';
import { logTiming } from './lib/timing.mjs';
import { parseDiff } from './lib/diff-parser.mjs';
import { discoverDocs } from './lib/doc-discovery.mjs';
import { getCached, setCached } from './lib/cache.mjs';
import { appendPending } from './lib/pending.mjs';

const start = Date.now();

async function main() {
  const input = await readStdin();
  if (!input) {
    process.stdout.write(JSON.stringify({ continue: true }));
    return;
  }

  const { tool_name, tool_input, cwd } = input;
  const projectRoot = resolve(cwd || process.cwd());
  const config = loadConfig(projectRoot);

  // Check enabled
  if (!config.enabled || process.env.DOC_VETTER_DISABLED) {
    process.stdout.write(JSON.stringify({ continue: true }));
    return;
  }

  // Belt-and-suspenders: only process Edit, Write, MultiEdit
  const validTools = new Set(['Edit', 'Write', 'MultiEdit']);
  if (!validTools.has(tool_name)) {
    process.stdout.write(JSON.stringify({ continue: true }));
    return;
  }

  const filePath = tool_input?.file_path || '';

  // Check skip list
  if (isSkipped(filePath, config.skip)) {
    process.stdout.write(JSON.stringify({ continue: true }));
    return;
  }

  // Abort guard: if we've already used 2.5s, bail out
  if (Date.now() - start > 2500) {
    logTiming({ hook: 'PostToolUse', outcome: 'timeout_guard', filePath, durationMs: Date.now() - start });
    process.stdout.write(JSON.stringify({ continue: true }));
    return;
  }

  // Phase 2: parse diff, discover docs, append pending
  const diff = parseDiff(tool_name, tool_input, config.maxDiffTokens);
  if (!diff) {
    process.stdout.write(JSON.stringify({ continue: true }));
    return;
  }

  let docs = getCached(filePath);
  if (!docs) {
    docs = discoverDocs(filePath, projectRoot, config);
    setCached(filePath, docs);
  }

  try {
    appendPending(projectRoot, {
      filePath,
      tool: tool_name,
      diff,
      discoveredDocs: docs,
    });
  } catch {
    logTiming({ hook: 'PostToolUse', outcome: 'pending_write_error', filePath, durationMs: Date.now() - start });
    process.stdout.write(JSON.stringify({ continue: true }));
    return;
  }

  process.stdout.write(JSON.stringify({ continue: true }));
  logTiming({ hook: 'PostToolUse', outcome: 'pending_appended', filePath, docsCount: docs.length, durationMs: Date.now() - start });
}

function isSkipped(filePath, patterns) {
  if (!filePath || !patterns?.length) return false;
  const normalized = filePath.replace(/\\/g, '/');
  return patterns.some((pattern) => {
    // Convert glob to regex
    const escaped = pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&') // escape special regex chars (not * or ?)
      .replace(/\\\*/g, '*')  // un-escape * so we can handle ** and * separately
      .replace(/\\\?/g, '?'); // un-escape ?
    const regexStr = escaped
      .replace(/\*\*/g, '###GLOBSTAR###')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]')
      .replace(/###GLOBSTAR###/g, '.*');
    // Match anywhere in path (for patterns like node_modules/**)
    // or at start/after slash (for patterns like *.lock)
    const re = new RegExp(`(^|/)${regexStr}($|/)`);
    return re.test(normalized);
  });
}

main().catch(() => {
  process.stdout.write(JSON.stringify({ continue: true }));
});
