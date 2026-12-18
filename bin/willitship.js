#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { analyze, analyzeAndFix, formatHtml, formatTerminal, toJson } from '../src/index.js';

const VERSION = '0.1.0';
const HELP = `WillItShip — works on your machine? Prove it will work anywhere else.

Usage:
  willitship [path] [options]

Options:
  --fix                 Apply safe fixes (document env vars, ignore rules), then re-check
  --json                Print the report as JSON
  --html <file>         Also write a standalone HTML report
  --fail-on <level>     Exit non-zero on: error (default), warning, or never
  --no-color            Disable coloured output
  -h, --help            Show this help
  -v, --version         Show the version

Examples:
  willitship
  willitship ./my-app --fix
  willitship . --json --fail-on warning
`;

function parseArgs(argv) {
  const options = { path: '.', json: false, fix: false, html: null, failOn: 'error', color: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '-v' || arg === '--version') options.version = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--fix') options.fix = true;
    else if (arg === '--no-color') options.color = false;
    else if (arg === '--html') {
      if (!argv[i + 1]) throw new Error('--html needs a file path');
      options.html = argv[i + 1]; i += 1;
    } else if (arg === '--fail-on') {
      const level = argv[i + 1];
      if (!['error', 'warning', 'never'].includes(level)) {
        throw new Error('--fail-on must be error, warning or never');
      }
      options.failOn = level; i += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      options.path = arg;
    }
  }
  return options;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`willitship: ${error.message}\n\n${HELP}`);
    process.exitCode = 2;
    return;
  }

  if (options.help) { console.log(HELP); return; }
  if (options.version) { console.log(VERSION); return; }

  const { result, fixes } = options.fix
    ? await analyzeAndFix(options.path)
    : { result: await analyze(options.path), fixes: [] };

  if (options.html) {
    await writeFile(options.html, formatHtml(result, { fixes }));
  }

  if (options.json) {
    console.log(JSON.stringify(toJson(result, fixes), null, 2));
  } else {
    const color = options.color && process.stdout.isTTY && !process.env.NO_COLOR;
    console.log(formatTerminal(result, { color, fixes }));
    if (options.html) console.log(`HTML report written to ${options.html}\n`);
  }

  const failed = options.failOn === 'error'
    ? result.counts.error > 0
    : options.failOn === 'warning'
      ? result.counts.error + result.counts.warning > 0
      : false;
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => {
  console.error(`willitship: ${error.message}`);
  process.exitCode = 2;
});
