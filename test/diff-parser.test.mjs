// test/diff-parser.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff } from '../src/lib/diff-parser.mjs';

describe('parseDiff', () => {
  describe('Write tool', () => {
    it('returns toolType Write with content as new', () => {
      const result = parseDiff('Write', {
        file_path: 'src/foo.js',
        content: 'export function foo() { return 1; }',
      });
      assert.equal(result.toolType, 'Write');
      assert.equal(result.filePath, 'src/foo.js');
      assert.equal(result.old, '');
      assert.ok(result.new.includes('foo'));
      assert.equal(result.context, '');
    });

    it('extracts function names from Write content', () => {
      const result = parseDiff('Write', {
        file_path: 'src/utils.js',
        content: `
export function doThing() {}
export const handleEvent = () => {}
export class MyService {}
        `,
      });
      assert.ok(result.names.includes('doThing'), 'should find doThing');
      assert.ok(result.names.includes('handleEvent'), 'should find handleEvent');
      assert.ok(result.names.includes('MyService'), 'should find MyService');
    });

    it('truncates large content', () => {
      const bigContent = 'x'.repeat(100000);
      const result = parseDiff('Write', {
        file_path: 'src/big.js',
        content: bigContent,
      }, 100); // maxDiffTokens = 100
      assert.ok(result.new.length < bigContent.length);
      assert.ok(result.new.includes('[truncated'));
    });

    it('returns null for unknown tool', () => {
      const result = parseDiff('Read', { file_path: 'x.js' });
      assert.equal(result, null);
    });

    it('returns null when toolInput is null', () => {
      const result = parseDiff('Write', null);
      assert.equal(result, null);
    });
  });

  describe('Edit tool', () => {
    it('returns toolType Edit with old and new strings', () => {
      const result = parseDiff('Edit', {
        file_path: 'src/auth.js',
        old_string: 'return null',
        new_string: 'throw new Error("Invalid")',
      });
      assert.equal(result.toolType, 'Edit');
      assert.equal(result.filePath, 'src/auth.js');
      assert.equal(result.old, 'return null');
      assert.equal(result.new, 'throw new Error("Invalid")');
    });

    it('extracts names from both old and new strings', () => {
      const result = parseDiff('Edit', {
        file_path: 'src/foo.js',
        old_string: 'function oldName() {}',
        new_string: 'function newName() {}',
      });
      assert.ok(result.names.includes('oldName'), 'should find oldName');
      assert.ok(result.names.includes('newName'), 'should find newName');
    });

    it('handles missing old_string and new_string', () => {
      const result = parseDiff('Edit', { file_path: 'src/x.js' });
      assert.equal(result.old, '');
      assert.equal(result.new, '');
    });

    it('reads context from a real fixture file', () => {
      const result = parseDiff('Edit', {
        file_path: '/Users/aparna/doc-vetter/test/fixtures/sample-project/src/auth.js',
        old_string: 'return null',
        new_string: 'return false',
      });
      // Context should contain surrounding lines from the file
      assert.ok(result.context.length > 0, 'should have context from file');
      assert.ok(result.context.includes('authenticate'), 'context should include surrounding code');
    });
  });

  describe('MultiEdit tool', () => {
    it('returns toolType MultiEdit combining all edits', () => {
      const result = parseDiff('MultiEdit', {
        file_path: 'src/foo.js',
        edits: [
          { old_string: 'foo', new_string: 'bar' },
          { old_string: 'baz', new_string: 'qux' },
        ],
      });
      assert.equal(result.toolType, 'MultiEdit');
      assert.ok(result.new.includes('--- old ---'));
      assert.ok(result.new.includes('+++ new +++'));
      assert.ok(result.new.includes('foo'));
      assert.ok(result.new.includes('bar'));
      assert.ok(result.new.includes('baz'));
    });

    it('handles empty edits array', () => {
      const result = parseDiff('MultiEdit', { file_path: 'src/x.js', edits: [] });
      assert.equal(result.toolType, 'MultiEdit');
      assert.equal(result.new, '');
      assert.deepEqual(result.names, []);
    });

    it('extracts names from MultiEdit edits', () => {
      const result = parseDiff('MultiEdit', {
        file_path: 'src/foo.js',
        edits: [
          { old_string: 'function alpha() {}', new_string: 'function beta() {}' },
        ],
      });
      assert.ok(result.names.includes('alpha'), 'should find alpha');
      assert.ok(result.names.includes('beta'), 'should find beta');
    });
  });

  describe('name extraction', () => {
    it('finds Python def functions', () => {
      const result = parseDiff('Write', {
        file_path: 'main.py',
        content: 'def my_function(x):\n    pass\n',
      });
      assert.ok(result.names.includes('my_function'));
    });

    it('finds Go funcs', () => {
      const result = parseDiff('Write', {
        file_path: 'main.go',
        content: 'func HandleRequest(w http.ResponseWriter) {}\n',
      });
      assert.ok(result.names.includes('HandleRequest'));
    });

    it('finds Rust fns', () => {
      const result = parseDiff('Write', {
        file_path: 'lib.rs',
        content: 'pub fn parse_input(s: &str) -> Result<(), Error> {}\n',
      });
      assert.ok(result.names.includes('parse_input'));
    });
  });
});
