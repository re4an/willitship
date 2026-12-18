import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyze, analyzeAndFix, formatHtml, formatTerminal } from '../src/index.js';

const CLI = fileURLToPath(new URL('../bin/willitship.js', import.meta.url));

async function fixture(files) {
  const dir = await mkdtemp(path.join(tmpdir(), 'willitship-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }
  return dir;
}

const healthy = {
  'package.json': JSON.stringify({
    name: 'app', version: '1.0.0', engines: { node: '>=18' },
    scripts: { start: 'node src/index.js', test: 'node --test' },
  }),
  'package-lock.json': '{}',
  '.gitignore': 'node_modules/\n.env\n.env.*\n!.env.example\n',
  '.env.example': 'DATABASE_URL=\n',
  'README.md': '# App\n\nnpm install\n\nnpm start\n',
  'LICENSE': 'MIT\n',
  'src/index.js': 'const url = process.env.DATABASE_URL;\nconsole.log(url);\n',
  'test/app.test.js': 'import { test } from "node:test";\ntest("ok", () => {});\n',
};

const ids = (result) => result.findings.map((f) => f.id);

test('a healthy project scores well with no errors', async () => {
  const result = await analyze(await fixture(healthy));
  assert.equal(result.counts.error, 0);
  assert.ok(result.score >= 90, `score was ${result.score}`);
  assert.equal(result.verdict, 'Ready to ship');
});

test('undocumented env vars are errors and --fix documents them', async () => {
  const files = { ...healthy };
  delete files['.env.example'];
  files['src/index.js'] = 'const a = process.env.DATABASE_URL;\nconst b = process.env.API_TOKEN;\n';
  const project = await fixture(files);

  const before = await analyze(project);
  assert.ok(ids(before).includes('env-undocumented'));
  assert.equal(before.counts.error >= 2, true);

  const { result, fixes } = await analyzeAndFix(project);
  assert.ok(fixes.some((f) => f.includes('.env.example')));
  const example = await readFile(path.join(project, '.env.example'), 'utf8');
  assert.match(example, /^DATABASE_URL=$/m);
  assert.match(example, /^API_TOKEN=$/m);
  assert.ok(!ids(result).includes('env-undocumented'));

  // Running --fix again is idempotent.
  const again = await analyzeAndFix(project);
  assert.equal(again.fixes.length, 0);
});

test('a secret behind a public prefix is an error', async () => {
  const result = await analyze(await fixture({
    ...healthy,
    '.env.example': 'DATABASE_URL=\nNEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY=\n',
    'src/index.js': 'const a = process.env.DATABASE_URL;\n'
      + 'const b = process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;\n',
  }));
  assert.ok(ids(result).includes('public-secret'));
});

test('a real-looking value in .env.example is an error', async () => {
  const result = await analyze(await fixture({
    ...healthy,
    '.env.example': 'DATABASE_URL=\nSTRIPE_SECRET_KEY=not-a-placeholder-value-123456\n',
    'src/index.js': 'const a = process.env.DATABASE_URL;\nconst b = process.env.STRIPE_SECRET_KEY;\n',
  }));
  assert.ok(ids(result).includes('env-example-secret'));
});

test('.env without gitignore coverage is an error and --fix adds rules', async () => {
  const project = await fixture({
    ...healthy,
    '.gitignore': 'node_modules/\n',
    '.env': 'DATABASE_URL=postgres://localhost/db\n',
  });
  const before = await analyze(project);
  assert.ok(ids(before).includes('env-not-ignored'));

  const { result } = await analyzeAndFix(project);
  const gitignore = await readFile(path.join(project, '.gitignore'), 'utf8');
  assert.match(gitignore, /^\.env$/m);
  assert.match(gitignore, /^!\.env\.example$/m);
  assert.ok(!ids(result).includes('env-not-ignored'));
});

test('README referencing a missing script is an error', async () => {
  const result = await analyze(await fixture({
    ...healthy,
    'README.md': '# App\n\nnpm install\n\nnpm run deploy\n',
  }));
  assert.ok(ids(result).includes('readme-missing-script'));
});

test('CI running npm ci without a lockfile is an error', async () => {
  const files = { ...healthy, '.github/workflows/ci.yml': 'steps:\n  - run: npm ci\n  - run: npm test\n' };
  delete files['package-lock.json'];
  const result = await analyze(await fixture(files));
  assert.ok(ids(result).includes('ci-npm-ci-no-lock'));
});

test('multiple lockfiles and a missing test script are warnings', async () => {
  const result = await analyze(await fixture({
    ...healthy,
    'yarn.lock': '',
    'package.json': JSON.stringify({
      name: 'app', scripts: { start: 'node src/index.js', test: 'echo "Error: no test specified" && exit 1' },
    }),
  }));
  assert.ok(ids(result).includes('multiple-lockfiles'));
  assert.ok(ids(result).includes('no-test-script'));
});

test('Dockerfile Node version below engines is an error', async () => {
  const result = await analyze(await fixture({
    ...healthy,
    'Dockerfile': 'FROM node:16\nWORKDIR /app\nCOPY . .\nCMD ["npm", "start"]\n',
    '.dockerignore': '.env\nnode_modules\n',
  }));
  assert.ok(ids(result).includes('node-version-docker'));
});

test('Dockerfile port mismatch and missing .dockerignore are flagged', async () => {
  const result = await analyze(await fixture({
    ...healthy,
    'Dockerfile': 'FROM node:20\nEXPOSE 8080\nCMD ["npm", "start"]\n',
    'src/index.js': 'const port = process.env.PORT || 3000;\nconst url = process.env.DATABASE_URL;\n',
  }));
  assert.ok(ids(result).includes('docker-port-mismatch'));
  assert.ok(ids(result).includes('no-dockerignore'));
});

test('hardcoded credential-shaped strings are errors', async () => {
  const fakeAwsKey = 'AKIA' + 'A'.repeat(16);
  const result = await analyze(await fixture({
    ...healthy,
    'src/config.js': `export const key = "${fakeAwsKey}";\n`,
  }));
  assert.ok(ids(result).includes('hardcoded-secret'));
});

test('Python env usage and missing manifest are flagged', async () => {
  const result = await analyze(await fixture({
    'app.py': 'import os\nkey = os.getenv("OPENAI_API_KEY")\n',
    'README.md': '# App\n\npip install -r requirements.txt\n\npython app.py\n',
    'LICENSE': 'MIT\n',
  }));
  assert.ok(ids(result).includes('env-undocumented'));
  assert.ok(ids(result).includes('python-no-manifest'));
});

test('reports render the score and escape HTML', async () => {
  const result = await analyze(await fixture(healthy));
  assert.match(formatTerminal(result), /WillItShip/);
  assert.match(formatTerminal(result), new RegExp(`${result.score}/100`));
  const html = formatHtml({ ...result, project: '<script>alert(1)</script>' });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.match(html, /&lt;script&gt;/);
});

test('CLI exits non-zero on errors and prints parseable JSON', async () => {
  const broken = await fixture({ 'src/index.js': 'const x = process.env.MISSING_KEY;\n' });
  const run = spawnSync(process.execPath, [CLI, broken, '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  const parsed = JSON.parse(run.stdout);
  assert.ok(parsed.counts.error > 0);
  assert.ok(!('facts' in parsed));

  const ok = spawnSync(process.execPath,
    [CLI, await fixture(healthy), '--fail-on', 'warning'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);

  const help = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);

  const bad = spawnSync(process.execPath, [CLI, '--nope'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});
