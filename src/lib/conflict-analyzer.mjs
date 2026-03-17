// src/lib/conflict-analyzer.mjs
import Anthropic from '@anthropic-ai/sdk';

function getClient() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('Missing required environment variable: ANTHROPIC_API_KEY');
  return new Anthropic({ apiKey });
}

/**
 * Tier 1: haiku triage — identify which docs are potentially relevant.
 * Input: lightweight doc metadata (title + firstLine) + diff summary.
 * Returns indices of relevant docs (relevance > 0.5).
 */
async function triageDocs(client, diff, docs, config) {
  const model = config.triageModel || 'claude-haiku-4-5';
  const docList = docs.map((d, i) =>
    `[${i}] ${d.title}: ${d.firstLine || '(no preview)'}`
  ).join('\n');

  const prompt = `A code change was made to \`${diff.filePath}\`:

\`\`\`
${diff.new.slice(0, 500)}
\`\`\`

Here are the available documentation files:
${docList}

Which of these documents could be affected by this code change (relevance > 0.5)?
Respond with ONLY a JSON array of indices, e.g. [0, 2, 3]. If none are relevant, respond with [].`;

  const triageTimeout = Math.min(config.apiTimeout || 25000, 8000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), triageTimeout);
  try {
    const response = await client.messages.create(
      { model, max_tokens: 256, messages: [{ role: 'user', content: prompt }] },
      { signal: controller.signal }
    );
    clearTimeout(timer);
    const text = response.content[0]?.text || '[]';
    const match = text.match(/\[[\d,\s]*\]/);
    if (!match) return [];
    try {
      const indices = JSON.parse(match[0]);
      return indices.filter(i => typeof i === 'number' && i >= 0 && i < docs.length);
    } catch {
      return [];
    }
  } catch (err) {
    clearTimeout(timer);
    return []; // on timeout, treat all docs as irrelevant (safe default)
  }
}

/**
 * Tier 2: sonnet conflict analysis — find semantic conflicts.
 * Input: full code diff + full content of haiku-selected docs.
 * Returns structured conflict data.
 */
async function analyzeConflicts(client, diff, relevantDocs, config) {
  const model = config.apiModel || 'claude-sonnet-4-5';
  const timeout = config.apiTimeout || 25000;

  const docSections = relevantDocs.map(d =>
    `### ${d.title} (${d.source}: ${d.path})\n${d.content.slice(0, 3000)}`
  ).join('\n\n---\n\n');

  const prompt = `You are a documentation consistency checker. Analyze whether this code change conflicts with existing documentation.

## Code Change
File: \`${diff.filePath}\`
Tool: ${diff.toolType}

### Before (old code):
\`\`\`
${diff.old.slice(0, 2000) || '(new file)'}
\`\`\`

### After (new code):
\`\`\`
${diff.new.slice(0, 2000)}
\`\`\`

## Related Documentation
${docSections}

## Task
Identify any semantic conflicts between the new code behavior and the documentation.
A conflict exists when:
- A comment/docstring describes behavior the new code no longer implements
- A function/variable name implies behavior the new code contradicts
- A test description documents behavior the code no longer provides
- External docs describe functionality that has changed

Respond with ONLY valid JSON in this exact format:
{
  "has_conflict": boolean,
  "conflicts": [
    {
      "doc_source": "inline|directory|import|project",
      "doc_path": "path/to/doc",
      "doc_text": "the specific doc text that conflicts",
      "code_behavior": "what the new code actually does",
      "why_conflict": "brief explanation of the mismatch",
      "suggested_doc_update": "rewritten doc text that would be accurate",
      "severity": "high|medium|low"
    }
  ],
  "cascade": [
    {
      "path": "path/to/affected/doc",
      "section": "section name or line",
      "reason": "why this doc is affected"
    }
  ]
}

Only include conflicts where the severity is "high" or "medium" unless minSeverity is "low".
If no conflicts exist, return {"has_conflict": false, "conflicts": [], "cascade": []}.`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await client.messages.create(
      {
        model,
        max_tokens: 2000,
        messages: [{ role: 'user', content: prompt }],
      },
      { signal: controller.signal }
    );
    clearTimeout(timer);

    const text = response.content[0]?.text || '{}';
    // Extract JSON even if wrapped in markdown fences
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { has_conflict: false, conflicts: [], cascade: [] };
    const parsed = JSON.parse(jsonMatch[0]);
    return {
      has_conflict: Boolean(parsed.has_conflict),
      conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [],
      cascade: Array.isArray(parsed.cascade) ? parsed.cascade : [],
    };
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      return { has_conflict: false, conflicts: [], cascade: [], timedOut: true };
    }
    throw err;
  }
}

/**
 * Main entry point: two-tier conflict analysis.
 * Returns { has_conflict, conflicts, cascade } or { has_conflict: false } on any error.
 */
export async function detectConflicts(pendingItem, config) {
  const { diff, discoveredDocs } = pendingItem;
  if (!discoveredDocs || discoveredDocs.length === 0) {
    return { has_conflict: false, conflicts: [], cascade: [] };
  }

  const minSeverity = config.minSeverityToSurface || 'medium';

  let client;
  try {
    client = getClient();
  } catch {
    return { has_conflict: false, conflicts: [], cascade: [] };
  }

  try {
    // Tier 1: haiku triage
    const relevantIndices = await triageDocs(client, diff, discoveredDocs, config);
    if (relevantIndices.length === 0) {
      return { has_conflict: false, conflicts: [], cascade: [] };
    }

    const relevantDocs = relevantIndices.map(i => discoveredDocs[i]);

    // Tier 2: sonnet analysis
    const result = await analyzeConflicts(client, diff, relevantDocs, config);

    // Filter by minimum severity
    const severityOrder = { high: 3, medium: 2, low: 1 };
    const minLevel = severityOrder[minSeverity] || 2;
    result.conflicts = result.conflicts.filter(
      c => (severityOrder[c.severity] || 0) >= minLevel
    );
    result.has_conflict = result.conflicts.length > 0;

    return result;
  } catch {
    // Never block on analysis failure
    return { has_conflict: false, conflicts: [], cascade: [] };
  }
}
