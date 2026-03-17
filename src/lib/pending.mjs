// src/lib/pending.mjs
import { appendFileSync, readFileSync, unlinkSync, existsSync } from 'fs';
import { join } from 'path';

export function pendingPath(projectRoot) {
  return join(projectRoot, '.doc-vetter-pending.jsonl');
}

export function appendPending(projectRoot, item) {
  const line = JSON.stringify({ ...item, timestamp: Date.now() }) + '\n';
  appendFileSync(pendingPath(projectRoot), line, 'utf8');
}

export function consumePending(projectRoot) {
  const path = pendingPath(projectRoot);
  if (!existsSync(path)) return [];

  let lines = [];
  try {
    const raw = readFileSync(path, 'utf8');
    lines = raw.split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }

  // Deduplicate by filePath, keeping latest timestamp
  const byFile = new Map();
  for (const item of lines) {
    const existing = byFile.get(item.filePath);
    if (!existing || item.timestamp > existing.timestamp) {
      byFile.set(item.filePath, item);
    }
  }

  try { unlinkSync(path); } catch { /* already gone */ }

  return [...byFile.values()];
}
