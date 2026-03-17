// test/user-prompt-hook.test.mjs
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOOK = new URL('../src/user-prompt-hook.mjs', import.meta.url).pathname;

function runHook(inputObj, env = {}) {
  // Strip ANTHROPIC_API_KEY from env unless explicitly provided
  const baseEnv = { ...process.env };
  delete baseEnv.ANTHROPIC_API_KEY;

  const result = spawnSync(process.execPath, [HOOK], {
    input: inputObj !== null ? JSON.stringify(inputObj) : '',
    encoding: 'utf8',
    env: { ...baseEnv, ...env },
    timeout: 15000,
  });
  let stdout = null;
  try {
    stdout = JSON.parse(result.stdout.trim());
  } catch {
    stdout = null;
  }
  return { stdout, stderr: result.stderr, status: result.status };
}

describe('user-prompt-hook integration', () => {
  let tmpDir;

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'doc-vetter-uph-'));
  });

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('no pending file exists returns {continue:true}', () => {
    // Ensure no pending file in tmpDir
    const pendingFile = join(tmpDir, '.doc-vetter-pending.jsonl');
    rmSync(pendingFile, { force: true });

    const input = { cwd: tmpDir };
    const { stdout } = runHook(input);
    assert.ok(stdout, 'should produce JSON output');
    assert.equal(stdout.continue, true);
  });

  it('pending file exists but ANTHROPIC_API_KEY not set returns {continue:true}', () => {
    const pendingFile = join(tmpDir, '.doc-vetter-pending.jsonl');
    const item = {
      filePath: join(tmpDir, 'src/auth.js'),
      tool: 'Edit',
      diff: 'old: return null\nnew: throw new Error()',
      docs: [],
      timestamp: Date.now(),
    };
    writeFileSync(pendingFile, JSON.stringify(item) + '\n', 'utf8');

    const input = { cwd: tmpDir };
    const { stdout } = runHook(input);
    assert.ok(stdout, 'should produce JSON output');
    assert.equal(stdout.continue, true);

    // cleanup
    rmSync(pendingFile, { force: true });
  });

  it('mock pending item without API key returns {continue:true} gracefully', () => {
    const pendingFile = join(tmpDir, '.doc-vetter-pending.jsonl');
    const item = {
      filePath: join(tmpDir, 'lib/utils.js'),
      tool: 'Write',
      diff: '+ export function helper() { return 42; }',
      docs: [
        {
          path: join(tmpDir, 'README.md'),
          source: 'project',
          relevance: 'project',
          title: 'My Project',
          content: '# My Project\nHelper returns a string.',
        },
      ],
      timestamp: Date.now(),
    };
    writeFileSync(pendingFile, JSON.stringify(item) + '\n', 'utf8');

    const input = { cwd: tmpDir };
    const { stdout } = runHook(input);
    assert.ok(stdout, 'should produce JSON output');
    assert.equal(stdout.continue, true);

    // pending file should have been consumed (deleted)
    assert.equal(existsSync(pendingFile), false, 'pending file should be consumed');
  });
});
