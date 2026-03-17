// src/lib/conflict-presenter.mjs
const SEVERITY_EMOJI = { high: '🔴', medium: '🟡', low: '🟢' };

const MAX_FIELD_LEN = 500;
const INJECTION_RE = /ignore\s+(previous|above|all)\s+instructions?|system\s*prompt|<\/?s?ystem>/gi;

function sanitizeField(val) {
  if (typeof val !== 'string') return '';
  return val.slice(0, MAX_FIELD_LEN).replace(INJECTION_RE, '[REDACTED]');
}

/**
 * Format multiple conflict analysis results into a single additionalContext block.
 * Returns null if no conflicts exist.
 * @param {Array<{filePath, has_conflict, conflicts, cascade}>} results
 * @returns {string|null}
 */
export function formatConflicts(results) {
  const withConflicts = results.filter(r => r.has_conflict && r.conflicts?.length > 0);
  if (withConflicts.length === 0) return null;

  const lines = [];

  lines.push('╔══════════════════════════════════════════════════════╗');
  lines.push('║         DOC-VETTER: DOCUMENTATION CONFLICT           ║');
  lines.push('╚══════════════════════════════════════════════════════╝');
  lines.push('');
  lines.push('**You MUST pause and present this to the developer before continuing.**');
  lines.push('Do not proceed with further edits until the developer resolves this conflict.');
  lines.push('');

  let conflictIndex = 1;
  for (const result of withConflicts) {
    for (const conflict of result.conflicts) {
      const emoji = SEVERITY_EMOJI[conflict.severity] || '🟡';
      lines.push(`## Conflict ${conflictIndex} ${emoji} [${(conflict.severity || 'medium').toUpperCase()}]`);
      lines.push('');
      lines.push(`**File changed:** \`${sanitizeField(result.filePath) || 'unknown'}\``);
      lines.push(`**Documentation:** \`${sanitizeField(conflict.doc_path)}\``);
      lines.push('');
      lines.push('### What the documentation says:');
      lines.push('```');
      lines.push(sanitizeField(conflict.doc_text) || '(no doc text)');
      lines.push('```');
      lines.push('');
      lines.push('### What the new code actually does:');
      lines.push(sanitizeField(conflict.code_behavior) || '(not specified)');
      lines.push('');
      lines.push('### Why this conflicts:');
      lines.push(sanitizeField(conflict.why_conflict) || '(not specified)');
      lines.push('');
      lines.push('### Suggested documentation update:');
      lines.push('```');
      lines.push(sanitizeField(conflict.suggested_doc_update) || '(no suggestion)');
      lines.push('```');
      lines.push('');
      conflictIndex++;
    }
  }

  // Cascade section
  const allCascade = withConflicts.flatMap(r => r.cascade || []);
  if (allCascade.length > 0) {
    lines.push('---');
    lines.push('');
    lines.push('## Affected Documentation (Cascade)');
    lines.push('The following additional files may also need updating:');
    for (const item of allCascade) {
      lines.push(`- \`${sanitizeField(item.path)}\` — ${sanitizeField(item.section)}: ${sanitizeField(item.reason)}`);
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## Developer Action Required');
  lines.push('Please present the above conflict(s) to the developer and ask them to choose:');
  lines.push('');
  lines.push('**1. Update documentation** — Apply the suggested doc updates above.');
  lines.push('   *(I will edit the documentation files to match the new code behavior)*');
  lines.push('');
  lines.push('**2. Revert the code change** — The documentation is correct; undo the edit.');
  lines.push('   *(I will revert the code change to restore the documented behavior)*');
  lines.push('');
  lines.push('**3. Mark as intentional** — This change is deliberate; no doc update needed.');
  lines.push('   *(I will add a `@doc-vetter:skip` comment to suppress future alerts for this)*');
  lines.push('');
  lines.push('Ask: "Which option would you like? (1) Update docs, (2) Revert code, or (3) Mark intentional?"');

  return lines.join('\n');
}
