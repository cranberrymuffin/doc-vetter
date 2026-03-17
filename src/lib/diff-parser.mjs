// src/lib/diff-parser.mjs
import { readFileSync } from 'fs';

const FUNC_PATTERNS = [
  /(?:^|\s)(?:export\s+)?(?:async\s+)?function\s+(\w+)/gm,
  /(?:^|\s)(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?\(/gm,
  /(?:^|\s)(?:export\s+)?class\s+(\w+)/gm,
  /(?:^|\s)def\s+(\w+)\s*\(/gm,           // Python
  /(?:^|\s)(?:pub\s+)?fn\s+(\w+)\s*[(<]/gm, // Rust
  /(?:^|\s)func\s+(\w+)\s*\(/gm,           // Go
];

function extractNames(text) {
  const names = new Set();
  for (const pattern of FUNC_PATTERNS) {
    pattern.lastIndex = 0;
    let m;
    while ((m = pattern.exec(text)) !== null) {
      if (m[1]) names.add(m[1]);
    }
  }
  return [...names];
}

function truncate(text, maxTokens) {
  // Rough estimate: 1 token ≈ 4 chars
  const maxChars = maxTokens * 4;
  if (text.length <= maxChars) return text;
  const truncated = text.slice(0, maxChars);
  const linesRemoved = text.slice(maxChars).split('\n').length - 1;
  return truncated + `\n... [truncated ${linesRemoved} more lines]`;
}

export function parseDiff(toolName, toolInput, maxDiffTokens = 4000) {
  if (!toolInput) return null;

  if (toolName === 'Write') {
    const content = toolInput.content || '';
    return {
      filePath: toolInput.file_path || '',
      old: '',
      new: truncate(content, maxDiffTokens),
      context: '',
      names: extractNames(content),
      toolType: 'Write',
    };
  }

  if (toolName === 'Edit') {
    const old = toolInput.old_string || '';
    const newStr = toolInput.new_string || '';
    // Try to get surrounding context from the file
    let context = '';
    try {
      const full = readFileSync(toolInput.file_path, 'utf8');
      const idx = full.indexOf(old);
      if (idx !== -1) {
        const start = Math.max(0, idx - 200);
        const end = Math.min(full.length, idx + old.length + 200);
        context = full.slice(start, end);
      }
    } catch { /* file might not exist yet */ }
    return {
      filePath: toolInput.file_path || '',
      old: truncate(old, maxDiffTokens / 2),
      new: truncate(newStr, maxDiffTokens / 2),
      context: truncate(context, maxDiffTokens / 2),
      names: extractNames(old + '\n' + newStr),
      toolType: 'Edit',
    };
  }

  if (toolName === 'MultiEdit') {
    const edits = toolInput.edits || [];
    const combined = edits.map(e => `--- old ---\n${e.old_string || ''}\n+++ new +++\n${e.new_string || ''}`).join('\n\n');
    const allNames = extractNames(combined);
    return {
      filePath: toolInput.file_path || '',
      old: '',
      new: truncate(combined, maxDiffTokens),
      context: '',
      names: allNames,
      toolType: 'MultiEdit',
    };
  }

  return null;
}
