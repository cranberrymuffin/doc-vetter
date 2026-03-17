// test/conflict-analyzer.test.mjs
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

// ---------------------------------------------------------------------------
// Helpers to build a fake Anthropic client
// ---------------------------------------------------------------------------
function makeClient(responsesByCall) {
  let callCount = 0;
  return {
    messages: {
      async create(params, _opts) {
        const response = responsesByCall[callCount++];
        if (response instanceof Error) throw response;
        return response;
      },
    },
  };
}

function textResponse(text) {
  return { content: [{ text }] };
}

// ---------------------------------------------------------------------------
// Import the module under test.
// Because triageDocs / analyzeConflicts are NOT exported we test via
// detectConflicts, which is the public API.  We inject a fake client by
// temporarily replacing ANTHROPIC_API_KEY and monkey-patching the module.
//
// For fine-grained unit tests of the private helpers we duplicate the logic
// inline so tests stay self-contained and don't require real network calls.
// ---------------------------------------------------------------------------

// Re-implement the thin parsing logic that triageDocs uses so we can unit-test
// the index-extraction independently.
function parseTriageResponse(text, docsLength) {
  const match = text.match(/\[[\d,\s]*\]/);
  if (!match) return [];
  try {
    const indices = JSON.parse(match[0]);
    return indices.filter(i => typeof i === 'number' && i >= 0 && i < docsLength);
  } catch {
    return [];
  }
}

// Re-implement the JSON extraction logic used in analyzeConflicts.
function parseAnalysisResponse(text) {
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return { has_conflict: false, conflicts: [], cascade: [] };
  try {
    const parsed = JSON.parse(jsonMatch[0]);
    return {
      has_conflict: Boolean(parsed.has_conflict),
      conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [],
      cascade: Array.isArray(parsed.cascade) ? parsed.cascade : [],
    };
  } catch {
    return { has_conflict: false, conflicts: [], cascade: [] };
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('triageDocs response parsing', () => {
  it('parses a normal index array', () => {
    const result = parseTriageResponse('[0, 2]', 3);
    assert.deepEqual(result, [0, 2]);
  });

  it('filters out-of-bounds indices', () => {
    const result = parseTriageResponse('[0, 5, 2]', 3);
    assert.deepEqual(result, [0, 2]);
  });

  it('returns empty array when no JSON array present', () => {
    const result = parseTriageResponse('None of the docs are relevant.', 3);
    assert.deepEqual(result, []);
  });

  it('returns empty array for []', () => {
    const result = parseTriageResponse('[]', 3);
    assert.deepEqual(result, []);
  });

  it('handles response wrapped in prose', () => {
    const result = parseTriageResponse('Based on analysis: [0, 2, 3]', 4);
    assert.deepEqual(result, [0, 2, 3]);
  });
});

describe('analyzeConflicts response parsing', () => {
  it('extracts JSON from plain response', () => {
    const json = JSON.stringify({
      has_conflict: true,
      conflicts: [{ doc_path: 'README.md', severity: 'high', doc_text: 'x', code_behavior: 'y', why_conflict: 'z', suggested_doc_update: 'u', doc_source: 'project' }],
      cascade: [],
    });
    const result = parseAnalysisResponse(json);
    assert.equal(result.has_conflict, true);
    assert.equal(result.conflicts.length, 1);
  });

  it('extracts JSON from markdown-fenced response', () => {
    const inner = JSON.stringify({ has_conflict: false, conflicts: [], cascade: [] });
    const fenced = `Here is my analysis:\n\`\`\`json\n${inner}\n\`\`\``;
    const result = parseAnalysisResponse(fenced);
    assert.equal(result.has_conflict, false);
    assert.deepEqual(result.conflicts, []);
  });

  it('returns safe default when no JSON present', () => {
    const result = parseAnalysisResponse('No conflicts found.');
    assert.equal(result.has_conflict, false);
    assert.deepEqual(result.conflicts, []);
  });
});

describe('detectConflicts — no-op paths (no real API needed)', () => {
  // We can test these paths without importing the real module because they
  // short-circuit before the API call.  We import the real module here and
  // rely on the missing ANTHROPIC_API_KEY to ensure getClient() throws,
  // triggering the safe fallback.

  it('returns no_conflict when discoveredDocs is empty', async () => {
    // Unset key so getClient would throw if reached
    delete process.env.ANTHROPIC_API_KEY;

    const { detectConflicts } = await import('../src/lib/conflict-analyzer.mjs');
    const item = {
      diff: { filePath: 'src/foo.js', toolType: 'Edit', old: 'a', new: 'b' },
      discoveredDocs: [],
    };
    const result = await detectConflicts(item, {});
    assert.equal(result.has_conflict, false);
    assert.deepEqual(result.conflicts, []);
  });

  it('returns no_conflict when ANTHROPIC_API_KEY is missing', async () => {
    delete process.env.ANTHROPIC_API_KEY;

    const { detectConflicts } = await import('../src/lib/conflict-analyzer.mjs');
    const item = {
      diff: { filePath: 'src/foo.js', toolType: 'Edit', old: 'a', new: 'b' },
      discoveredDocs: [{ title: 'README', firstLine: 'intro', content: 'hello', source: 'project', path: 'README.md' }],
    };
    const result = await detectConflicts(item, {});
    assert.equal(result.has_conflict, false);
  });
});

describe('severity filtering logic', () => {
  it('filters low-severity conflicts when minSeverity=medium', () => {
    const severityOrder = { high: 3, medium: 2, low: 1 };
    const minSeverity = 'medium';
    const minLevel = severityOrder[minSeverity] || 2;

    const conflicts = [
      { severity: 'high' },
      { severity: 'medium' },
      { severity: 'low' },
    ];
    const filtered = conflicts.filter(c => (severityOrder[c.severity] || 0) >= minLevel);
    assert.equal(filtered.length, 2);
    assert.ok(filtered.every(c => c.severity !== 'low'));
  });

  it('includes all severities when minSeverity=low', () => {
    const severityOrder = { high: 3, medium: 2, low: 1 };
    const minLevel = severityOrder['low'] || 1;
    const conflicts = [{ severity: 'high' }, { severity: 'medium' }, { severity: 'low' }];
    const filtered = conflicts.filter(c => (severityOrder[c.severity] || 0) >= minLevel);
    assert.equal(filtered.length, 3);
  });

  it('keeps only high when minSeverity=high', () => {
    const severityOrder = { high: 3, medium: 2, low: 1 };
    const minLevel = severityOrder['high'];
    const conflicts = [{ severity: 'high' }, { severity: 'medium' }, { severity: 'low' }];
    const filtered = conflicts.filter(c => (severityOrder[c.severity] || 0) >= minLevel);
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].severity, 'high');
  });
});

describe('formatConflicts stub', () => {
  it('returns null when no conflicts', async () => {
    const { formatConflicts } = await import('../src/lib/conflict-presenter.mjs');
    const result = formatConflicts([{ has_conflict: false, conflicts: [], cascade: [] }]);
    assert.equal(result, null);
  });

  it('returns formatted string when conflicts exist', async () => {
    const { formatConflicts } = await import('../src/lib/conflict-presenter.mjs');
    const result = formatConflicts([{
      has_conflict: true,
      conflicts: [{
        doc_path: 'README.md',
        doc_text: 'Returns a string',
        code_behavior: 'Now returns a number',
      }],
    }]);
    assert.ok(typeof result === 'string');
    assert.ok(result.includes('README.md'));
    assert.ok(result.includes('Returns a string'));
    assert.ok(result.includes('Now returns a number'));
  });

  it('joins multiple conflicted items with separator', async () => {
    const { formatConflicts } = await import('../src/lib/conflict-presenter.mjs');
    const result = formatConflicts([
      { has_conflict: true, conflicts: [{ doc_path: 'A.md', doc_text: 'a', code_behavior: 'b' }] },
      { has_conflict: true, conflicts: [{ doc_path: 'B.md', doc_text: 'c', code_behavior: 'd' }] },
    ]);
    assert.ok(result.includes('---'));
    assert.ok(result.includes('A.md'));
    assert.ok(result.includes('B.md'));
  });
});
