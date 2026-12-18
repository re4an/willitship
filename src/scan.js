import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export const IGNORED_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'out', 'coverage', '.next',
  '.nuxt', '.cache', 'vendor', '__pycache__', '.venv', 'venv', 'examples',
  'fixtures', '__fixtures__', 'tmp', '.turbo', '.vercel', '.netlify',
]);

const TEXT_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.py',
  '.json', '.md', '.yml', '.yaml', '.toml', '.txt', '.env', '.example',
  '.sample', '.template', '.sh', '.html', '.css',
]);

const CODE_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.py',
]);

export function isTestFile(rel) {
  return /(^|\/)(test|tests|__tests__|spec)(\/|$)/.test(rel)
    || /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel)
    || /(^|\/)test_[^/]+\.py$/.test(rel)
    || /_test\.py$/.test(rel);
}

export async function walk(root) {
  const files = [];
  async function visit(dir, relBase) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) await visit(path.join(dir, entry.name), rel);
      } else if (entry.isFile()) {
        let size = 0;
        try { size = (await stat(path.join(dir, entry.name))).size; } catch { /* ignore */ }
        files.push({ rel, size });
      }
    }
  }
  await visit(root, '');
  return files.sort((a, b) => a.rel.localeCompare(b.rel));
}

export async function readText(root, rel, maxBytes = 512 * 1024) {
  try {
    const full = path.join(root, rel);
    const info = await stat(full);
    if (info.size > maxBytes) return null;
    return await readFile(full, 'utf8');
  } catch {
    return null;
  }
}

export function parseEnvKeys(content) {
  const keys = new Map();
  if (!content) return keys;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (match) keys.set(match[1], match[2].trim().replace(/^["']|["']$/g, ''));
  }
  return keys;
}

const ENV_PATTERNS = [
  /process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /process\.env\[\s*["']([A-Za-z_][A-Za-z0-9_]*)["']\s*\]/g,
  /import\.meta\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /os\.environ(?:\.get)?[\[(]\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/g,
  /os\.getenv\(\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/g,
  /environ\.get\(\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/g,
];

export async function collectFacts(root) {
  const files = await walk(root);
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const contents = new Map();

  for (const file of files) {
    const ext = path.extname(file.rel).toLowerCase();
    const base = path.basename(file.rel);
    const interesting = TEXT_EXTENSIONS.has(ext)
      || ['Dockerfile', '.gitignore', '.dockerignore', '.nvmrc', '.env',
        '.env.example', '.env.sample', 'LICENSE', 'Procfile'].includes(base)
      || base.startsWith('.env.');
    if (interesting && file.size <= 512 * 1024) {
      const text = await readText(root, file.rel);
      if (text !== null) contents.set(file.rel, text);
    }
  }

  const get = (rel) => contents.get(rel) ?? null;
  const has = (rel) => byRel.has(rel);

  let packageJson = null;
  let packageJsonError = null;
  if (has('package.json')) {
    try {
      packageJson = JSON.parse(get('package.json') ?? '');
    } catch (error) {
      packageJsonError = error.message;
    }
  }

  // Environment variables referenced by production code.
  const envUsed = new Map(); // name -> Set of files
  const codeFiles = files.filter((f) => CODE_EXTENSIONS.has(path.extname(f.rel).toLowerCase()));
  for (const file of codeFiles) {
    if (isTestFile(file.rel)) continue;
    const text = get(file.rel);
    if (!text) continue;
    for (const pattern of ENV_PATTERNS) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        if (!envUsed.has(match[1])) envUsed.set(match[1], new Set());
        envUsed.get(match[1]).add(file.rel);
      }
    }
  }

  const envExampleFile = ['.env.example', '.env.sample', '.env.template']
    .find((name) => has(name)) ?? null;
  const envExample = parseEnvKeys(envExampleFile ? get(envExampleFile) : null);
  const envFiles = files
    .map((f) => f.rel)
    .filter((rel) => /(^|\/)\.env(\..+)?$/.test(rel)
      && !/\.(example|sample|template)$/.test(rel));

  const workflows = files
    .filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.rel))
    .map((f) => ({ rel: f.rel, text: get(f.rel) ?? '' }));

  return {
    root,
    files,
    byRel,
    contents,
    get,
    has,
    packageJson,
    packageJsonError,
    scripts: packageJson?.scripts ?? {},
    lockfiles: ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock']
      .filter((name) => has(name)),
    envUsed,
    envExampleFile,
    envExample,
    envFiles,
    gitignore: get('.gitignore'),
    dockerignore: get('.dockerignore'),
    dockerfile: get('Dockerfile'),
    readmeFile: ['README.md', 'README', 'readme.md'].find((name) => has(name)) ?? null,
    workflows,
    codeFiles,
    pythonFiles: codeFiles.filter((f) => f.rel.endsWith('.py') && !isTestFile(f.rel)),
    testFiles: files.filter((f) => isTestFile(f.rel)),
    nvmrc: get('.nvmrc')?.trim() ?? null,
  };
}
