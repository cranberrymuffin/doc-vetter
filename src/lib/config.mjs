// src/lib/config.mjs
import { readFileSync } from 'fs';
import { join } from 'path';

const DEFAULTS = {
  enabled: true,
  skip: ['*.generated.*', 'node_modules/**', 'dist/**', '*.min.js', '*.lock', '*.jsonl', '*.json.tmp'],
  apiModel: 'claude-sonnet-4-5',
  triageModel: 'claude-haiku-4-5',
  apiTimeout: 25000,
  maxDocsPerAnalysis: 20,
  maxDiffTokens: 4000,
  projectDocsGlob: ['README.md', 'docs/**/*.md', 'CONTRIBUTING.md', 'CLAUDE.md', 'ARCHITECTURE.md'],
  budgetCapDollars: null,
  minSeverityToSurface: 'medium',
};

const ALLOWED_KEYS = ['enabled','skip','apiModel','triageModel','apiTimeout',
  'maxDocsPerAnalysis','maxDiffTokens','projectDocsGlob',
  'budgetCapDollars','minSeverityToSurface'];
const VALID_SEVERITIES = new Set(['high', 'medium', 'low']);

function mergeConfig(raw) {
  const result = { ...DEFAULTS };
  for (const key of ALLOWED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, key) && raw[key] !== undefined) {
      result[key] = raw[key];
    }
  }
  if (!VALID_SEVERITIES.has(result.minSeverityToSurface)) {
    result.minSeverityToSurface = 'medium';
  }
  return result;
}

export function loadConfig(projectRoot) {
  try {
    const raw = readFileSync(join(projectRoot, '.doc-vetter.json'), 'utf8');
    return mergeConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULTS };
  }
}
