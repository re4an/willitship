const ICONS = { error: '✖', warning: '⚠', info: 'ℹ' };

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function formatTerminal(result, { color = false, fixes = [] } = {}) {
  const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  const severityColor = { error: '31', warning: '33', info: '36' };
  const lines = [];

  lines.push('');
  lines.push(paint('1', 'WillItShip') + `  ${result.project}`);
  const filled = Math.round(result.score / 5);
  const bar = '█'.repeat(filled) + '░'.repeat(20 - filled);
  const scoreColor = result.score >= 80 ? '32' : result.score >= 50 ? '33' : '31';
  lines.push(`${paint(scoreColor, bar)}  ${paint('1', `${result.score}/100`)}  `
    + `Grade ${result.grade} — ${result.verdict}`);
  lines.push(`${result.counts.error} error(s), ${result.counts.warning} warning(s), `
    + `${result.counts.info} info`);
  lines.push('');

  if (fixes.length > 0) {
    lines.push(paint('32', 'Fixes applied:'));
    for (const fix of fixes) lines.push(`  ✓ ${fix}`);
    lines.push('');
  }

  if (result.findings.length === 0) {
    lines.push(paint('32', '✓ No issues found. Ship it.'));
  }
  for (const finding of result.findings) {
    lines.push(`${paint(severityColor[finding.severity], ICONS[finding.severity])} `
      + paint('1', finding.title)
      + (finding.fixable ? paint('2', '  [fixable with --fix]') : ''));
    lines.push(`  ${finding.detail}`);
  }
  lines.push('');
  return lines.join('\n');
}

export function formatHtml(result, { fixes = [] } = {}) {
  const rows = result.findings.map((finding) => `
      <article class="finding ${finding.severity}">
        <h3>${ICONS[finding.severity]} ${escapeHtml(finding.title)}</h3>
        <p>${escapeHtml(finding.detail)}</p>
        ${finding.file ? `<code>${escapeHtml(finding.file)}</code>` : ''}
      </article>`).join('');
  const fixList = fixes.length
    ? `<section><h2>Fixes applied</h2><ul>${fixes.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul></section>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WillItShip report — ${escapeHtml(result.project)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 760px; padding: 0 1rem; line-height: 1.5; }
  .score { font-size: 3rem; font-weight: 800; }
  .finding { border-left: 4px solid #999; padding: .5rem 1rem; margin: 1rem 0; background: #8881; }
  .finding.error { border-color: #d33; } .finding.warning { border-color: #e90; } .finding.info { border-color: #39c; }
  h3 { margin: .2rem 0; } code { opacity: .75; }
</style>
</head>
<body>
  <h1>WillItShip report</h1>
  <p>${escapeHtml(result.project)}</p>
  <div class="score">${result.score}/100</div>
  <p>Grade ${escapeHtml(result.grade)} — ${escapeHtml(result.verdict)} ·
     ${result.counts.error} error(s), ${result.counts.warning} warning(s), ${result.counts.info} info</p>
  ${fixList}
  ${rows || '<p>✓ No issues found. Ship it.</p>'}
</body>
</html>
`;
}
