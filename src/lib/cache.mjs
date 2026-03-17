// src/lib/cache.mjs
import { readFileSync, writeFileSync, mkdirSync, statSync, renameSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

const CACHE_PATH = join(homedir(), '.claude', 'doc-vetter-cache.json');
const MAX_ENTRIES = 200;

function readCache() {
  try {
    return JSON.parse(readFileSync(CACHE_PATH, 'utf8'));
  } catch {
    return { entries: {}, order: [] };
  }
}

function writeCache(cache) {
  try {
    mkdirSync(join(homedir(), '.claude'), { recursive: true, mode: 0o700 });
    const tmp = CACHE_PATH + '.tmp';
    writeFileSync(tmp, JSON.stringify(cache), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, CACHE_PATH);
  } catch { /* never block on cache */ }
}

function cacheKey(filePath) {
  try {
    const mtime = statSync(filePath).mtimeMs;
    return `${filePath}:${mtime}`;
  } catch {
    return `${filePath}:0`;
  }
}

export function getCached(filePath) {
  const key = cacheKey(filePath);
  const cache = readCache();
  return cache.entries[key] || null;
}

export function setCached(filePath, docs) {
  const key = cacheKey(filePath);
  const cache = readCache();

  // LRU eviction
  cache.order = cache.order.filter(k => k !== key);
  cache.order.push(key);
  cache.entries[key] = docs;

  if (cache.order.length > MAX_ENTRIES) {
    const oldest = cache.order.shift();
    delete cache.entries[oldest];
  }

  writeCache(cache);
}
