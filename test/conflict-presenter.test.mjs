// test/conflict-presenter.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatConflicts } from '../src/lib/conflict-presenter.mjs';

describe('formatConflicts', () => {
  it('returns null when no conflicts', () => {
    const result = formatConflicts([{ has_conflict: false, conflicts: [], cascade: [] }]);
    assert.equal(result, null);
  });

  it('returns null for empty results array', () => {
    const result = formatConflicts([]);
    assert.equal(result, null);
  });

  it('returns null when has_conflict true but conflicts array empty', () => {
    const result = formatConflicts([{ has_conflict: true, conflicts: [] }]);
    assert.equal(result, null);
  });

  it('single high-severity conflict contains required sections', () => {
    const result = formatConflicts([{
      filePath: 'src/foo.js',
      has_conflict: true,
      conflicts: [{
        severity: 'high',
        doc_path: 'README.md',
        doc_text: 'Returns a string',
        code_behavior: 'Now returns a number',
        why_conflict: 'Type mismatch',
        suggested_doc_update: 'Returns a number',
      }],
      cascade: [],
    }]);

    assert.ok(typeof result === 'string');
    // Header
    assert.ok(result.includes('DOC-VETTER: DOCUMENTATION CONFLICT'));
    assert.ok(result.includes('You MUST pause'));
    // Conflict header with emoji and severity
    assert.ok(result.includes('Conflict 1'));
    assert.ok(result.includes('🔴'));
    assert.ok(result.includes('[HIGH]'));
    // File and doc path
    assert.ok(result.includes('src/foo.js'));
    assert.ok(result.includes('README.md'));
    // Doc text section
    assert.ok(result.includes('What the documentation says:'));
    assert.ok(result.includes('Returns a string'));
    // Code behavior section
    assert.ok(result.includes('What the new code actually does:'));
    assert.ok(result.includes('Now returns a number'));
    // Why conflict
    assert.ok(result.includes('Why this conflicts:'));
    assert.ok(result.includes('Type mismatch'));
    // Suggested update
    assert.ok(result.includes('Suggested documentation update:'));
    assert.ok(result.includes('Returns a number'));
    // Three choices
    assert.ok(result.includes('Update documentation'));
    assert.ok(result.includes('Revert the code change'));
    assert.ok(result.includes('Mark as intentional'));
    assert.ok(result.includes('(1) Update docs, (2) Revert code, or (3) Mark intentional'));
  });

  it('single conflict with cascade lists cascade files', () => {
    const result = formatConflicts([{
      filePath: 'src/bar.js',
      has_conflict: true,
      conflicts: [{
        severity: 'medium',
        doc_path: 'DOCS.md',
        doc_text: 'old text',
        code_behavior: 'new behavior',
        why_conflict: 'changed',
        suggested_doc_update: 'updated text',
      }],
      cascade: [
        { path: 'CONTRIBUTING.md', section: 'API', reason: 'mentions this function' },
      ],
    }]);

    assert.ok(result.includes('Affected Documentation (Cascade)'));
    assert.ok(result.includes('CONTRIBUTING.md'));
    assert.ok(result.includes('mentions this function'));
  });

  it('multiple conflicts across files — all appear with sequential numbering', () => {
    const result = formatConflicts([
      {
        filePath: 'src/a.js',
        has_conflict: true,
        conflicts: [{ severity: 'high', doc_path: 'A.md', doc_text: 'a', code_behavior: 'b', why_conflict: 'w1', suggested_doc_update: 'u1' }],
        cascade: [],
      },
      {
        filePath: 'src/b.js',
        has_conflict: true,
        conflicts: [{ severity: 'low', doc_path: 'B.md', doc_text: 'c', code_behavior: 'd', why_conflict: 'w2', suggested_doc_update: 'u2' }],
        cascade: [],
      },
    ]);

    assert.ok(result.includes('---'));
    assert.ok(result.includes('A.md'));
    assert.ok(result.includes('B.md'));
    assert.ok(result.includes('Conflict 1'));
    assert.ok(result.includes('Conflict 2'));
    assert.ok(result.includes('🔴'));
    assert.ok(result.includes('🟢'));
  });

  it('handles missing doc_text gracefully', () => {
    const result = formatConflicts([{
      filePath: 'src/c.js',
      has_conflict: true,
      conflicts: [{
        severity: 'medium',
        doc_path: 'C.md',
        doc_text: null,
        code_behavior: null,
        why_conflict: null,
        suggested_doc_update: null,
      }],
    }]);

    assert.ok(typeof result === 'string');
    assert.ok(result.includes('(no doc text)'));
    assert.ok(result.includes('(not specified)'));
    assert.ok(result.includes('(no suggestion)'));
  });

  it('handles missing filePath gracefully', () => {
    const result = formatConflicts([{
      has_conflict: true,
      conflicts: [{
        severity: 'low',
        doc_path: 'X.md',
        doc_text: 'text',
        code_behavior: 'behavior',
      }],
    }]);

    assert.ok(result.includes('unknown'));
  });

  it('no cascade section when cascade is absent', () => {
    const result = formatConflicts([{
      filePath: 'src/d.js',
      has_conflict: true,
      conflicts: [{
        severity: 'high',
        doc_path: 'D.md',
        doc_text: 'text',
        code_behavior: 'behavior',
      }],
    }]);

    assert.ok(!result.includes('Affected Documentation (Cascade)'));
  });
});
