import path from 'node:path';
import { collectFacts } from './scan.js';
import { runChecks, scoreFindings } from './checks.js';
import { applyFixes } from './fix.js';

export { formatTerminal, formatHtml } from './report.js';
export { applyFixes } from './fix.js';

/**
 * Analyse a project directory and report whether it is ready to ship:
 * fresh-clone setup, env documentation, config drift between code,
 * Docker and CI, secret exposure, and repo hygiene.
 *
 * @param {string} dir Project directory (defaults to the current directory).
 * @returns {Promise<object>} Score, grade, verdict, counts and findings.
 */
export async function analyze(dir = '.') {
  const root = path.resolve(dir);
  const facts = await collectFacts(root);
  const findings = runChecks(facts);
  const { score, grade, verdict } = scoreFindings(findings);
  return {
    project: path.basename(root),
    root,
    score,
    grade,
    verdict,
    counts: {
      error: findings.filter((f) => f.severity === 'error').length,
      warning: findings.filter((f) => f.severity === 'warning').length,
      info: findings.filter((f) => f.severity === 'info').length,
    },
    findings,
    facts,
  };
}

/** Analyse, apply safe fixes, then re-analyse so the report is current. */
export async function analyzeAndFix(dir = '.') {
  const root = path.resolve(dir);
  const before = await analyze(root);
  const fixes = await applyFixes(root, before.facts);
  const result = fixes.length > 0 ? await analyze(root) : before;
  return { result, fixes };
}

/** Strip internal scan data before serialising a result to JSON. */
export function toJson(result, fixes = []) {
  const { facts, ...rest } = result;
  return { ...rest, ...(fixes.length ? { fixes } : {}) };
}
