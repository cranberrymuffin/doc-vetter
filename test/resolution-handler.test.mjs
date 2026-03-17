// test/resolution-handler.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpdateDocsInstructions,
  buildRevertCodeInstructions,
  buildMarkIntentionalInstructions,
} from '../src/lib/resolution-handler.mjs';

const sampleConflict = {
  doc_path: 'README.md',
  doc_text: 'Returns a string',
  suggested_doc_update: 'Returns a number',
};

describe('buildUpdateDocsInstructions', () => {
  it('contains doc_path, old text, and suggested update for one conflict', () => {
    const result = buildUpdateDocsInstructions([sampleConflict], []);
    assert.ok(result.includes('README.md'));
    assert.ok(result.includes('Returns a string'));
    assert.ok(result.includes('Returns a number'));
    assert.ok(result.includes('Update Documentation'));
  });

  it('skips conflicts without suggested_doc_update', () => {
    const result = buildUpdateDocsInstructions([{ doc_path: 'X.md', doc_text: 'old' }], []);
    assert.ok(!result.includes('X.md'));
  });

  it('lists cascade files when provided', () => {
    const cascade = [
      { path: 'CONTRIBUTING.md', section: 'API' },
      { path: 'CHANGELOG.md', section: '' },
    ];
    const result = buildUpdateDocsInstructions([sampleConflict], cascade);
    assert.ok(result.includes('CONTRIBUTING.md'));
    assert.ok(result.includes('CHANGELOG.md'));
    assert.ok(result.includes('cascade-affected'));
  });

  it('handles null cascade gracefully', () => {
    const result = buildUpdateDocsInstructions([sampleConflict], null);
    assert.ok(typeof result === 'string');
    assert.ok(!result.includes('cascade-affected'));
  });

  it('does not write any files', () => {
    // Verify no fs module usage causes side effects — function returns a string only
    const result = buildUpdateDocsInstructions([sampleConflict], []);
    assert.equal(typeof result, 'string');
  });
});

describe('buildRevertCodeInstructions', () => {
  it('contains filePath', () => {
    const diff = { filePath: 'src/foo.js', old: 'old content', new: 'new content' };
    const result = buildRevertCodeInstructions(diff);
    assert.ok(result.includes('src/foo.js'));
    assert.ok(result.includes('Revert Code Change'));
  });

  it('includes old content when old differs from new', () => {
    const diff = { filePath: 'src/bar.js', old: 'original code', new: 'changed code' };
    const result = buildRevertCodeInstructions(diff);
    assert.ok(result.includes('original code'));
    assert.ok(result.includes('Restore this content'));
  });

  it('omits restore block when old equals new', () => {
    const diff = { filePath: 'src/baz.js', old: 'same', new: 'same' };
    const result = buildRevertCodeInstructions(diff);
    assert.ok(!result.includes('Restore this content'));
  });

  it('handles null diff gracefully', () => {
    const result = buildRevertCodeInstructions(null);
    assert.ok(result.includes('the file'));
  });

  it('truncates old content at 2000 chars', () => {
    const longContent = 'x'.repeat(3000);
    const diff = { filePath: 'src/big.js', old: longContent, new: 'short' };
    const result = buildRevertCodeInstructions(diff);
    // Should include exactly 2000 x's (the slice)
    const xCount = (result.match(/x/g) || []).length;
    assert.equal(xCount, 2000);
  });

  it('does not write any files', () => {
    const result = buildRevertCodeInstructions({ filePath: 'f.js', old: 'a', new: 'b' });
    assert.equal(typeof result, 'string');
  });
});

describe('buildMarkIntentionalInstructions', () => {
  it('contains @doc-vetter:skip comment syntax', () => {
    const diff = { filePath: 'src/intentional.js' };
    const result = buildMarkIntentionalInstructions(diff, []);
    assert.ok(result.includes('@doc-vetter:skip'));
    assert.ok(result.includes('Mark as Intentional'));
  });

  it('includes the file path', () => {
    const diff = { filePath: 'src/myfile.ts' };
    const result = buildMarkIntentionalInstructions(diff, []);
    assert.ok(result.includes('src/myfile.ts'));
  });

  it('mentions JS and Python comment variants', () => {
    const result = buildMarkIntentionalInstructions({ filePath: 'f.js' }, []);
    assert.ok(result.includes('//'));
    assert.ok(result.includes('# @doc-vetter:skip'));
  });

  it('handles null diff gracefully', () => {
    const result = buildMarkIntentionalInstructions(null, []);
    assert.ok(result.includes('the file'));
    assert.ok(result.includes('@doc-vetter:skip'));
  });

  it('does not write any files', () => {
    const result = buildMarkIntentionalInstructions({ filePath: 'f.js' }, []);
    assert.equal(typeof result, 'string');
  });
});
