// test/pending.test.mjs
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, appendFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { appendPending, consumePending, pendingPath } from '../src/lib/pending.mjs';

describe('pending queue', () => {
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'doc-vetter-test-'));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns empty array when no file exists', () => {
    const result = consumePending(dir);
    assert.deepEqual(result, []);
  });

  it('appends and consumes a single item', () => {
    appendPending(dir, { filePath: 'src/foo.js', tool: 'Edit' });
    const result = consumePending(dir);
    assert.equal(result.length, 1);
    assert.equal(result[0].filePath, 'src/foo.js');
    assert.equal(result[0].tool, 'Edit');
    assert.ok(typeof result[0].timestamp === 'number');
  });

  it('file is deleted after consume', () => {
    appendPending(dir, { filePath: 'src/bar.js' });
    consumePending(dir);
    assert.equal(existsSync(pendingPath(dir)), false);
  });

  it('deduplicates by filePath, keeping latest timestamp', async () => {
    appendPending(dir, { filePath: 'src/foo.js', seq: 1 });
    // Small delay to ensure different timestamps
    await new Promise((r) => setTimeout(r, 5));
    appendPending(dir, { filePath: 'src/foo.js', seq: 2 });
    appendPending(dir, { filePath: 'src/bar.js', seq: 3 });

    const result = consumePending(dir);
    assert.equal(result.length, 2);

    const foo = result.find((r) => r.filePath === 'src/foo.js');
    const bar = result.find((r) => r.filePath === 'src/bar.js');

    assert.ok(foo, 'foo entry should exist');
    assert.equal(foo.seq, 2, 'should keep latest (seq=2)');
    assert.ok(bar, 'bar entry should exist');
    assert.equal(bar.seq, 3);
  });

  it('returns empty after consuming (file removed)', () => {
    const result = consumePending(dir);
    assert.deepEqual(result, []);
  });

  it('handles malformed JSONL lines gracefully', () => {
    appendFileSync(pendingPath(dir), 'not-json\n{"filePath":"ok.js","timestamp":1}\n\n', 'utf8');
    const result = consumePending(dir);
    assert.equal(result.length, 1);
    assert.equal(result[0].filePath, 'ok.js');
  });
});
