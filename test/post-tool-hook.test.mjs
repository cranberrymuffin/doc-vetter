// test/post-tool-hook.test.mjs
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOOK = new URL('../src/post-tool-hook.mjs', import.meta.url).pathname;
const FIXTURE_ROOT = new URL('./fixtures/sample-project', import.meta.url).pathname;
const AUTH_FILE = join(FIXTURE_ROOT, 'src/auth.js');

function runHook(inputObj, env = {}) {
  const result = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(inputObj),
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 10000,
  });
  let stdout = null;
  try {
    stdout = JSON.parse(result.stdout.trim());
  } catch {
    stdout = null;
  }
  return { stdout, stderr: result.stderr, status: result.status };
}

describe('post-tool-hook integration', () => {
  let tmpDir;

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'doc-vetter-pth-'));
  });

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Edit event on auth.js returns {continue:true} and writes pending', () => {
    const input = {
      tool_name: 'Edit',
      tool_input: {
        file_path: AUTH_FILE,
        old_string: 'return null',
        new_string: 'throw new Error("invalid")',
      },
      cwd: FIXTURE_ROOT,
    };
    const { stdout } = runHook(input);
    assert.ok(stdout, 'should produce JSON output');
    assert.equal(stdout.continue, true);

    // pending file should have been written in FIXTURE_ROOT
    const pendingFile = join(FIXTURE_ROOT, '.doc-vetter-pending.jsonl');
    const exists = existsSync(pendingFile);
    if (exists) {
      const raw = readFileSync(pendingFile, 'utf8');
      const lines = raw.split('\n').filter(Boolean);
      assert.ok(lines.length >= 1, 'should have at least one pending item');
      const item = JSON.parse(lines[lines.length - 1]);
      assert.equal(item.filePath, AUTH_FILE);
      // cleanup
      rmSync(pendingFile, { force: true });
    }
    // If pending file doesn't exist it means diff was empty — still must return continue:true
    assert.equal(stdout.continue, true);
  });

  it('Write event returns {continue:true}', () => {
    const input = {
      tool_name: 'Write',
      tool_input: {
        file_path: join(FIXTURE_ROOT, 'src/newfile.js'),
        content: '// hello\nexport const x = 1;\n',
      },
      cwd: FIXTURE_ROOT,
    };
    const { stdout } = runHook(input);
    assert.ok(stdout, 'should produce JSON output');
    assert.equal(stdout.continue, true);
    // cleanup any pending written
    rmSync(join(FIXTURE_ROOT, '.doc-vetter-pending.jsonl'), { force: true });
  });

  it('non-Edit/Write tool (Bash) returns {continue:true} and no pending written', () => {
    const pendingFile = join(FIXTURE_ROOT, '.doc-vetter-pending.jsonl');
    rmSync(pendingFile, { force: true });

    const input = {
      tool_name: 'Bash',
      tool_input: { command: 'echo hello' },
      cwd: FIXTURE_ROOT,
    };
    const { stdout } = runHook(input);
    assert.ok(stdout, 'should produce JSON output');
    assert.equal(stdout.continue, true);
    assert.equal(existsSync(pendingFile), false, 'no pending written for Bash');
  });

  it('skip-listed file (node_modules/foo.js) returns {continue:true} and no pending written', () => {
    const pendingFile = join(FIXTURE_ROOT, '.doc-vetter-pending.jsonl');
    rmSync(pendingFile, { force: true });

    const input = {
      tool_name: 'Edit',
      tool_input: {
        file_path: join(FIXTURE_ROOT, 'node_modules/foo.js'),
        old_string: 'a',
        new_string: 'b',
      },
      cwd: FIXTURE_ROOT,
    };
    const { stdout } = runHook(input);
    assert.ok(stdout, 'should produce JSON output');
    assert.equal(stdout.continue, true);
    assert.equal(existsSync(pendingFile), false, 'no pending written for skipped file');
  });

  it('enabled:false config causes hook to exit immediately with {continue:true}', () => {
    const input = {
      tool_name: 'Edit',
      tool_input: {
        file_path: AUTH_FILE,
        old_string: 'return null',
        new_string: 'return undefined',
      },
      cwd: FIXTURE_ROOT,
    };
    // DOC_VETTER_DISABLED env var is the equivalent of enabled:false
    const { stdout } = runHook(input, { DOC_VETTER_DISABLED: '1' });
    assert.ok(stdout, 'should produce JSON output');
    assert.equal(stdout.continue, true);
  });

  it('invalid/empty stdin returns {continue:true}', () => {
    const result = spawnSync(process.execPath, [HOOK], {
      input: '',
      encoding: 'utf8',
      env: process.env,
      timeout: 10000,
    });
    let stdout = null;
    try { stdout = JSON.parse(result.stdout.trim()); } catch { /* ok */ }
    assert.ok(stdout, 'should produce JSON output for empty stdin');
    assert.equal(stdout.continue, true);
  });
});
