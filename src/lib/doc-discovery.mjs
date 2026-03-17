// src/lib/doc-discovery.mjs
import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join, dirname, extname, basename, resolve } from 'path';

// Extract title (first heading or filename) and firstLine from content
function extractMeta(content, filePath) {
  const lines = content.split('\n').map(l => l.trim()).filter(Boolean);
  const headingLine = lines.find(l => l.startsWith('#'));
  const title = headingLine
    ? headingLine.replace(/^#+\s*/, '')
    : basename(filePath);
  const firstLine = lines.find(l => !l.startsWith('#')) || '';
  return { title, firstLine };
}

// Extract inline comments and docstrings from source code
function extractInlineDocs(content, filePath) {
  const docs = [];
  // Block comments: /* ... */ and """ ... """ and ''' ... '''
  const blockPatterns = [
    /\/\*\*?([\s\S]*?)\*\//g,
    /"""([\s\S]*?)"""/g,
    /'''([\s\S]*?)'''/g,
  ];
  for (const pattern of blockPatterns) {
    let m;
    while ((m = pattern.exec(content)) !== null) {
      const text = m[1].trim();
      if (text.length > 10) {
        docs.push({ text, type: 'block' });
      }
    }
  }
  // Line comments (collect consecutive runs)
  const lineCommentPattern = /^[ \t]*(?:\/\/|#)[ \t]*(.*)/gm;
  let run = [];
  let m;
  while ((m = lineCommentPattern.exec(content)) !== null) {
    run.push(m[1]);
  }
  if (run.length) docs.push({ text: run.join('\n'), type: 'line' });

  if (!docs.length) return null;
  const combined = docs.map(d => d.text).join('\n\n');
  const { title, firstLine } = extractMeta(combined, filePath);
  return {
    source: 'inline',
    path: filePath,
    title,
    firstLine,
    content: combined.slice(0, 8000),
    relevance: 'inline',
  };
}

// Find markdown/rst/txt files in the same directory
function discoverDirectoryDocs(filePath) {
  const dir = dirname(filePath);
  const docs = [];
  try {
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const ext = extname(entry).toLowerCase();
      const base = basename(entry).toLowerCase();
      if (['.md', '.rst', '.txt'].includes(ext) || base.startsWith('readme') || base.startsWith('changelog')) {
        const fullPath = join(dir, entry);
        try {
          const content = readFileSync(fullPath, 'utf8');
          const { title, firstLine } = extractMeta(content, fullPath);
          docs.push({
            source: 'directory',
            path: fullPath,
            title,
            firstLine,
            content: content.slice(0, 8000),
            relevance: 'directory',
          });
        } catch { /* skip unreadable */ }
      }
    }
  } catch { /* skip unreadable dir */ }
  return docs;
}

// Extract import paths and read their inline docs
const IMPORT_PATTERNS = [
  /^import\s+.*?\s+from\s+['"]([^'"]+)['"]/gm,       // JS/TS ES imports
  /^const\s+\w+\s*=\s*require\(['"]([^'"]+)['"]\)/gm,  // CommonJS
  /^from\s+([.\w/]+)\s+import/gm,                      // Python
  /^import\s+"([^"]+)"/gm,                             // Go
  /^use\s+([\w:]+)/gm,                                 // Rust
  /^#include\s+["<]([^">]+)[">]/gm,                   // C/C++
];

function discoverImportDocs(filePath) {
  const docs = [];
  let source;
  try {
    source = readFileSync(filePath, 'utf8');
  } catch { return docs; }

  const dir = dirname(filePath);
  const seen = new Set();

  for (const pattern of IMPORT_PATTERNS) {
    pattern.lastIndex = 0;
    let m;
    while ((m = pattern.exec(source)) !== null) {
      const importPath = m[1];
      if (!importPath.startsWith('.')) continue; // skip node_modules
      const candidates = [
        join(dir, importPath),
        join(dir, importPath + '.js'),
        join(dir, importPath + '.mjs'),
        join(dir, importPath + '.ts'),
        join(dir, importPath + '.py'),
        join(dir, importPath + '/index.js'),
        join(dir, importPath + '/index.mjs'),
      ];
      for (const candidate of candidates) {
        if (seen.has(candidate)) continue;
        if (!existsSync(candidate)) continue;
        seen.add(candidate);
        try {
          const content = readFileSync(candidate, 'utf8');
          const inlineDocs = extractInlineDocs(content, candidate);
          if (inlineDocs) {
            docs.push({ ...inlineDocs, relevance: 'import' });
          }
        } catch { /* skip */ }
        break;
      }
    }
  }
  return docs;
}

// Find top-level project docs (README, CONTRIBUTING, docs/**, CLAUDE.md)
function discoverProjectDocs(projectRoot, globs) {
  const docs = [];
  const seen = new Set();

  const allCandidates = ['README.md', 'CONTRIBUTING.md', 'CLAUDE.md', 'ARCHITECTURE.md', 'docs', 'doc', 'documentation', ...globs];
  const candidates = allCandidates;

  for (const candidate of candidates) {
    const fullPath = join(projectRoot, candidate);
    if (seen.has(fullPath)) continue;
    try {
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        // Recursively find .md files up to 2 levels deep
        try {
          const entries = readdirSync(fullPath);
          for (const entry of entries) {
            if (extname(entry).toLowerCase() === '.md') {
              const nested = join(fullPath, entry);
              if (seen.has(nested)) continue;
              seen.add(nested);
              try {
                const content = readFileSync(nested, 'utf8');
                const { title, firstLine } = extractMeta(content, nested);
                docs.push({ source: 'project', path: nested, title, firstLine, content: content.slice(0, 8000), relevance: 'project' });
              } catch { /* skip */ }
            }
          }
        } catch { /* skip */ }
      } else {
        seen.add(fullPath);
        const content = readFileSync(fullPath, 'utf8');
        const { title, firstLine } = extractMeta(content, fullPath);
        docs.push({ source: 'project', path: fullPath, title, firstLine, content: content.slice(0, 8000), relevance: 'project' });
      }
    } catch { /* skip missing */ }
  }
  return docs;
}

export function discoverDocs(filePath, projectRoot, config = {}) {
  const safeFilePath = resolve(filePath);
  const safeRoot = resolve(projectRoot);
  const maxDocs = config.maxDocsPerAnalysis || 20;
  const allDocs = [];

  // 1. Inline docs from the changed file
  try {
    const content = readFileSync(safeFilePath, 'utf8');
    const inline = extractInlineDocs(content, safeFilePath);
    if (inline) allDocs.push(inline);
  } catch { /* file may not exist */ }

  // 2. Same-directory docs
  allDocs.push(...discoverDirectoryDocs(safeFilePath));

  // 3. Import-graph neighbors
  allDocs.push(...discoverImportDocs(safeFilePath));

  // 4. Top-level project docs
  allDocs.push(...discoverProjectDocs(safeRoot, config.projectDocsGlob || []));

  // Deduplicate by path and cap at maxDocs
  const seen = new Set();
  return allDocs.filter(d => {
    if (seen.has(d.path)) return false;
    seen.add(d.path);
    return true;
  }).slice(0, maxDocs);
}
