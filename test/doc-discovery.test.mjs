// test/doc-discovery.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'path';
import { discoverDocs } from '../src/lib/doc-discovery.mjs';

const FIXTURE_ROOT = '/Users/aparna/doc-vetter/test/fixtures/sample-project';
const AUTH_FILE = join(FIXTURE_ROOT, 'src/auth.js');

describe('discoverDocs', () => {
  describe('inline doc extraction', () => {
    it('finds inline JSDoc comments from auth.js', () => {
      const docs = discoverDocs(AUTH_FILE, FIXTURE_ROOT);
      const inline = docs.find(d => d.source === 'inline');
      assert.ok(inline, 'should find inline docs');
      assert.ok(inline.content.includes('Authenticates'), 'should include JSDoc content');
    });

    it('inline doc has title and firstLine', () => {
      const docs = discoverDocs(AUTH_FILE, FIXTURE_ROOT);
      const inline = docs.find(d => d.source === 'inline');
      assert.ok(inline, 'should find inline docs');
      assert.ok(typeof inline.title === 'string' && inline.title.length > 0);
      assert.equal(inline.relevance, 'inline');
    });
  });

  describe('directory scanning', () => {
    it('finds no .md files in src/ directory (none exist there)', () => {
      const docs = discoverDocs(AUTH_FILE, FIXTURE_ROOT);
      const dirDocs = docs.filter(d => d.source === 'directory');
      // src/ directory has no .md files, so directory source should be empty
      assert.equal(dirDocs.length, 0, 'src/ has no markdown files');
    });

    it('finds README.md when file is at project root level', () => {
      // Use README.md itself as the "changed file" - its dir is fixture root
      const readmeFile = join(FIXTURE_ROOT, 'README.md');
      const docs = discoverDocs(readmeFile, FIXTURE_ROOT);
      // README.md has # headings which are captured as inline comments, so it
      // appears as source 'inline' (deduplicated before the directory pass).
      // Verify it appears in the result set under any source.
      const readme = docs.find(d => d.path.endsWith('README.md'));
      assert.ok(readme, 'should find README.md in results');
    });
  });

  describe('import graph discovery', () => {
    it('finds inline docs from imported files', () => {
      const testFile = join(FIXTURE_ROOT, 'src/auth.test.js');
      const docs = discoverDocs(testFile, FIXTURE_ROOT);
      // auth.test.js imports ./auth.js which has inline docs
      const importDocs = docs.filter(d => d.relevance === 'import');
      assert.ok(importDocs.length > 0, 'should find docs from imported auth.js');
      const authDoc = importDocs.find(d => d.path.endsWith('auth.js'));
      assert.ok(authDoc, 'should find auth.js inline docs via import');
    });

    it('skips non-relative imports (node_modules)', () => {
      // auth.test.js has no node_module imports, but we verify no phantom docs appear
      const testFile = join(FIXTURE_ROOT, 'src/auth.test.js');
      const docs = discoverDocs(testFile, FIXTURE_ROOT);
      const importDocs = docs.filter(d => d.relevance === 'import');
      // All import docs should be from local relative paths
      for (const doc of importDocs) {
        assert.ok(doc.path.startsWith('/'), 'import doc path should be absolute');
        assert.ok(!doc.path.includes('node_modules'), 'should not include node_modules');
      }
    });
  });

  describe('project-level docs', () => {
    it('finds README.md at project root', () => {
      const docs = discoverDocs(AUTH_FILE, FIXTURE_ROOT);
      const projectDocs = docs.filter(d => d.source === 'project');
      const readme = projectDocs.find(d => d.path.endsWith('README.md'));
      assert.ok(readme, 'should find README.md');
      assert.ok(readme.content.includes('Sample Project'), 'README content should be included');
    });

    it('finds docs/ directory markdown files', () => {
      const docs = discoverDocs(AUTH_FILE, FIXTURE_ROOT);
      const projectDocs = docs.filter(d => d.source === 'project');
      const authDoc = projectDocs.find(d => d.path.endsWith('auth.md'));
      assert.ok(authDoc, 'should find docs/auth.md');
      assert.ok(authDoc.content.includes('Authentication'), 'auth.md content should be included');
    });

    it('project docs have title extracted from heading', () => {
      const docs = discoverDocs(AUTH_FILE, FIXTURE_ROOT);
      const projectDocs = docs.filter(d => d.source === 'project');
      const readme = projectDocs.find(d => d.path.endsWith('README.md'));
      assert.ok(readme, 'should find README.md');
      assert.equal(readme.title, 'Sample Project');
    });
  });

  describe('deduplication and limits', () => {
    it('returns no duplicate paths', () => {
      const docs = discoverDocs(AUTH_FILE, FIXTURE_ROOT);
      const paths = docs.map(d => d.path);
      const unique = new Set(paths);
      assert.equal(paths.length, unique.size, 'no duplicate paths');
    });

    it('respects maxDocsPerAnalysis config', () => {
      const docs = discoverDocs(AUTH_FILE, FIXTURE_ROOT, { maxDocsPerAnalysis: 2 });
      assert.ok(docs.length <= 2, 'should cap at maxDocsPerAnalysis');
    });

    it('returns an array even for nonexistent file', () => {
      const docs = discoverDocs('/nonexistent/path/foo.js', '/nonexistent/root');
      assert.ok(Array.isArray(docs));
    });
  });
});
