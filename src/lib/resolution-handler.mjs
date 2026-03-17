// src/lib/resolution-handler.mjs

/**
 * Resolution handler — generates additionalContext instructions for Claude to follow
 * when the developer chooses a resolution option from the conflict report.
 * These are injected by the hook when Claude needs to perform a resolution action.
 *
 * Usage: import in user-prompt-hook.mjs and inject when processing resolution responses.
 */

/**
 * Generate additionalContext instructions for updating documentation.
 * Claude will execute these Edit tool calls.
 */
export function buildUpdateDocsInstructions(conflicts, cascade) {
  const lines = [];
  lines.push('## Resolution: Update Documentation');
  lines.push('');
  lines.push('Please apply the following documentation updates:');
  lines.push('');

  for (const conflict of conflicts) {
    if (!conflict.suggested_doc_update) continue;
    lines.push(`### Update \`${conflict.doc_path}\``);
    lines.push('Replace:');
    lines.push('```');
    lines.push(conflict.doc_text || '');
    lines.push('```');
    lines.push('With:');
    lines.push('```');
    lines.push(conflict.suggested_doc_update);
    lines.push('```');
    lines.push('');
  }

  if (cascade && cascade.length > 0) {
    lines.push('Also review these cascade-affected files for consistency:');
    for (const item of cascade) {
      lines.push(`- \`${item.path}\` (${item.section || 'see conflict details'})`);
    }
  }

  return lines.join('\n');
}

/**
 * Generate additionalContext instructions for reverting code.
 */
export function buildRevertCodeInstructions(diff) {
  const lines = [];
  lines.push('## Resolution: Revert Code Change');
  lines.push('');
  lines.push(`Please revert the change to \`${diff?.filePath || 'the file'}\`.`);

  if (diff?.old && diff.old !== diff.new) {
    lines.push('');
    lines.push('Restore this content:');
    lines.push('```');
    lines.push(diff.old.slice(0, 2000));
    lines.push('```');
  }

  return lines.join('\n');
}

/**
 * Generate additionalContext for marking a conflict as intentional.
 * Instructs Claude to add a @doc-vetter:skip comment.
 */
export function buildMarkIntentionalInstructions(diff, conflicts) {
  const lines = [];
  lines.push('## Resolution: Mark as Intentional');
  lines.push('');
  lines.push(`Please add a \`@doc-vetter:skip\` comment near the relevant code in \`${diff?.filePath || 'the file'}\` to suppress future alerts.`);
  lines.push('');
  lines.push('Add a comment like:');
  lines.push('```');
  lines.push('// @doc-vetter:skip intentional change: <brief reason>');
  lines.push('```');
  lines.push('');
  lines.push('(Or for Python: `# @doc-vetter:skip intentional change: <brief reason>`)');

  return lines.join('\n');
}
