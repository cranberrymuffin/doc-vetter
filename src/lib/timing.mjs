// src/lib/timing.mjs
import { readFileSync, writeFileSync, statSync, appendFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

const LOG_PATH = join(homedir(), '.claude', 'doc-vetter-log.json');
const MAX_SIZE = 1 * 1024 * 1024; // 1MB

export function logTiming(entry) {
  try {
    // Rotate if too large
    try {
      const stat = statSync(LOG_PATH);
      if (stat.size > MAX_SIZE) {
        writeFileSync(LOG_PATH, '', 'utf8');
      }
    } catch { /* file doesn't exist yet */ }

    const line = JSON.stringify({ ...entry, ts: new Date().toISOString() }) + '\n';
    appendFileSync(LOG_PATH, line, 'utf8');
  } catch { /* never block on logging */ }
}
