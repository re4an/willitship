import { isTestFile } from './scan.js';

// Variables supplied by the platform/runtime, so they do not need to be
// documented in .env.example.
export const PLATFORM_ENV = new Set([
  'NODE_ENV', 'PORT', 'HOST', 'HOSTNAME', 'CI', 'HOME', 'PATH', 'PWD',
  'USER', 'SHELL', 'TERM', 'NO_COLOR', 'FORCE_COLOR', 'TZ', 'LANG',
  'VERCEL', 'VERCEL_ENV', 'VERCEL_URL', 'NETLIFY', 'RENDER', 'RAILWAY_ENVIRONMENT',
  'GITHUB_ACTIONS', 'GITHUB_TOKEN', 'PYTHONPATH', 'VIRTUAL_ENV',
]);

const SECRET_NAME = /(SECRET|PRIVATE|SERVICE_ROLE|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|AUTH_TOKEN)/;
const PUBLIC_PREFIX = /^(NEXT_PUBLIC_|VITE_|REACT_APP_|PUBLIC_|EXPO_PUBLIC_|GATSBY_)/;

const SECRET_PATTERNS = [
  { label: 'AWS access key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'private key', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { label: 'GitHub token', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { label: 'Slack token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { label: 'Stripe live secret key', pattern: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
];

function major(version) {
  if (!version) return null;
  const match = String(version).match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

function ignoredLines(content) {
  if (!content) return [];
  return content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

function ignores(content, names) {
  const lines = ignoredLines(content);
  return names.some((name) => lines.some((line) => line === name
    || line === `${name}/` || line === `/${name}` || line === `/${name}/`
    || line === `${name}/*` || line === `**/${name}`));
}

export function runChecks(facts) {
  const findings = [];
  const add = (severity, id, title, detail, options = {}) => {
    findings.push({ severity, id, title, detail, ...options });
  };

  const isJs = Boolean(facts.packageJson || facts.packageJsonError);
  const isPython = facts.pythonFiles.length > 0
    || facts.has('pyproject.toml') || facts.has('requirements.txt');

  if (!isJs && !isPython) {
    add('warning', 'stack-unknown', 'No recognised project manifest',
      'No package.json, pyproject.toml or requirements.txt found, so a new developer cannot tell how to install this project.');
  }

  if (facts.packageJsonError) {
    add('error', 'package-json-invalid', 'package.json is not valid JSON',
      `Parsing failed: ${facts.packageJsonError}`, { file: 'package.json' });
  }

  if (facts.packageJson) {
    const scripts = facts.scripts;
    if (!scripts.start && !scripts.dev) {
      add('warning', 'no-run-script', 'No start or dev script',
        'package.json has neither a "start" nor a "dev" script, so there is no standard way to run the app.',
        { file: 'package.json' });
    }
    if (!scripts.test || /no test specified/i.test(scripts.test)) {
      add('warning', 'no-test-script', 'No working test script',
        'package.json has no "test" script (or it is the npm placeholder), so CI and contributors cannot verify changes.',
        { file: 'package.json' });
    } else if (facts.testFiles.length === 0) {
      add('info', 'no-test-files', 'Test script exists but no test files were found',
        'A test command with nothing to run gives false confidence.', { file: 'package.json' });
    }

    if (facts.lockfiles.length === 0) {
      add('warning', 'no-lockfile', 'No lockfile committed',
        'Without a lockfile, installs are not reproducible and CI may resolve different dependency versions than your machine.');
    }
    if (facts.lockfiles.length > 1) {
      add('warning', 'multiple-lockfiles', 'Multiple lockfiles present',
        `Found ${facts.lockfiles.join(', ')}. Different tools will install different dependency trees; keep one.`);
    }

    const declaredManager = facts.packageJson.packageManager?.split('@')[0];
    const lockManager = {
      'package-lock.json': 'npm', 'pnpm-lock.yaml': 'pnpm',
      'yarn.lock': 'yarn', 'bun.lockb': 'bun', 'bun.lock': 'bun',
    };
    if (declaredManager && facts.lockfiles.length === 1
      && lockManager[facts.lockfiles[0]] !== declaredManager) {
      add('warning', 'package-manager-mismatch', 'packageManager does not match the lockfile',
        `package.json declares "${declaredManager}" but the lockfile is ${facts.lockfiles[0]}.`,
        { file: 'package.json' });
    }
  }

  // ---- Node version consistency -------------------------------------------
  const enginesNode = facts.packageJson?.engines?.node;
  const enginesMin = enginesNode ? major(enginesNode.replace(/^[^\d]*/, '')) : null;
  const nvmMajor = major(facts.nvmrc);
  if (enginesMin && nvmMajor && nvmMajor < enginesMin) {
    add('error', 'node-version-nvmrc', '.nvmrc is below the engines requirement',
      `.nvmrc pins Node ${facts.nvmrc} but package.json requires "${enginesNode}".`);
  }
  if (facts.dockerfile) {
    const from = facts.dockerfile.match(/FROM\s+node:(\d+)/i);
    const dockerMajor = from ? Number(from[1]) : null;
    if (dockerMajor && enginesMin && dockerMajor < enginesMin) {
      add('error', 'node-version-docker', 'Dockerfile Node version is too old',
        `Dockerfile uses Node ${dockerMajor} but package.json requires "${enginesNode}". The image will fail or behave differently.`,
        { file: 'Dockerfile' });
    } else if (dockerMajor && nvmMajor && dockerMajor !== nvmMajor) {
      add('warning', 'node-version-docker-drift', 'Dockerfile and .nvmrc Node versions differ',
        `Dockerfile uses Node ${dockerMajor}, .nvmrc pins ${facts.nvmrc}. "Works locally" may not mean "works in the image".`,
        { file: 'Dockerfile' });
    }
  }
  for (const workflow of facts.workflows) {
    const versions = [...workflow.text.matchAll(/node-version:\s*["']?([\d.x]+)/g)]
      .map((m) => major(m[1])).filter(Boolean);
    const unique = [...new Set(versions)];
    // A matrix of versions is intentional; only flag a single pinned version.
    if (unique.length === 1 && enginesMin && unique[0] < enginesMin) {
      add('error', 'node-version-ci', 'CI Node version is below the engines requirement',
        `${workflow.rel} uses Node ${unique[0]} but package.json requires "${enginesNode}".`,
        { file: workflow.rel });
    }
  }

  // ---- Environment variables ----------------------------------------------
  const usedEnv = [...facts.envUsed.keys()]
    .filter((name) => !PLATFORM_ENV.has(name)).sort();

  for (const name of usedEnv) {
    if (PUBLIC_PREFIX.test(name) && SECRET_NAME.test(name)) {
      add('error', 'public-secret', `${name} looks like a secret exposed to the browser`,
        `Variables with a public prefix are bundled into client code. ${name} must never hold a secret value.`,
        { file: [...facts.envUsed.get(name)][0] });
    }
    if (!facts.envExample.has(name)) {
      add(facts.envExampleFile ? 'warning' : 'error',
        'env-undocumented',
        `${name} is used in code but not documented`,
        facts.envExampleFile
          ? `${name} is missing from ${facts.envExampleFile}, so a fresh setup will fail or silently misbehave. Used in ${[...facts.envUsed.get(name)].join(', ')}.`
          : `No .env.example exists, so nobody cloning this repo knows ${name} is required. Used in ${[...facts.envUsed.get(name)].join(', ')}.`,
        { fixable: true });
    }
  }

  for (const [name, value] of facts.envExample) {
    if (!facts.envUsed.has(name) && !PLATFORM_ENV.has(name)) {
      add('info', 'env-unused', `${name} is documented but never used in code`,
        `It is listed in ${facts.envExampleFile} but no production code reads it. Remove it or check for a typo.`,
        { file: facts.envExampleFile });
    }
    const placeholder = !value || /^(your|example|changeme|placeholder|xxx|<)/i.test(value);
    if (!placeholder && SECRET_NAME.test(name) && value.length >= 12) {
      add('error', 'env-example-secret', `${facts.envExampleFile} may contain a real secret`,
        `${name} has a long non-placeholder value in the example file, which is usually committed. Replace it with a placeholder and rotate the credential if it was real.`,
        { file: facts.envExampleFile });
    }
  }

  const envIgnored = ignores(facts.gitignore, ['.env', '.env.*', '.env.local']);
  if (facts.envFiles.length > 0 && !envIgnored) {
    add('error', 'env-not-ignored', '.env is not covered by .gitignore',
      `${facts.envFiles.join(', ')} exists and .gitignore does not ignore it, so secrets can be committed by accident.`,
      { fixable: true });
  }
  if (usedEnv.length > 0 && !envIgnored && facts.envFiles.length === 0) {
    add('warning', 'env-not-ignored', '.env is not covered by .gitignore',
      'This project uses environment variables but .gitignore does not ignore .env files.',
      { fixable: true });
  }

  if (isJs && !ignores(facts.gitignore, ['node_modules'])) {
    add('warning', 'node-modules-not-ignored', 'node_modules is not in .gitignore',
      'Committing node_modules bloats the repo and causes cross-platform breakage.',
      { fixable: true });
  }

  // ---- Hardcoded secrets ----------------------------------------------------
  for (const [rel, text] of facts.contents) {
    if (isTestFile(rel) || rel === 'package-lock.json') continue;
    for (const { label, pattern } of SECRET_PATTERNS) {
      if (pattern.test(text)) {
        add('error', 'hardcoded-secret', `Possible ${label} committed in ${rel}`,
          'A credential-shaped string was found in a tracked file. Remove it, rotate the credential, and load it from the environment instead.',
          { file: rel });
      }
    }
  }

  // ---- README ---------------------------------------------------------------
  if (!facts.readmeFile) {
    add('warning', 'no-readme', 'No README found',
      'A README with install and run instructions is the first thing contributors and users look for.');
  } else {
    const readme = facts.get(facts.readmeFile) ?? '';
    if (!/(npm|pnpm|yarn|bun)\s+(install|ci|add)\b|pip\s+install|poetry\s+install|uv\s+sync/.test(readme)) {
      add('info', 'readme-no-install', 'README has no install command',
        'Add the exact command a new developer should run first.', { file: facts.readmeFile });
    }
    if (!/(npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start)\b|python\s+[\w./]+\.py|uvicorn|flask\s+run|docker\s+compose\s+up/.test(readme)) {
      add('info', 'readme-no-run', 'README has no run command',
        'Document how to start the project after installing.', { file: facts.readmeFile });
    }
    const scriptRefs = [...readme.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+run\s+([\w:-]+)/g)]
      .map((m) => m[1]);
    for (const script of [...new Set(scriptRefs)]) {
      if (facts.packageJson && !facts.scripts[script]) {
        add('error', 'readme-missing-script', `README tells users to run a script that does not exist`,
          `README references "run ${script}" but package.json has no "${script}" script.`,
          { file: facts.readmeFile });
      }
    }
  }

  // ---- Docker ---------------------------------------------------------------
  if (facts.dockerfile) {
    if (!facts.dockerignore) {
      add('warning', 'no-dockerignore', 'Dockerfile without .dockerignore',
        'The build context may include .env, node_modules and .git, leaking secrets into the image and slowing builds.',
        { file: 'Dockerfile', fixable: true });
    } else {
      if (!ignores(facts.dockerignore, ['.env', '.env.*'])) {
        add('warning', 'dockerignore-env', '.dockerignore does not exclude .env',
          'Secrets in .env can be copied into the image.', { file: '.dockerignore', fixable: true });
      }
      if (isJs && !ignores(facts.dockerignore, ['node_modules'])) {
        add('info', 'dockerignore-node-modules', '.dockerignore does not exclude node_modules',
          'Local node_modules can overwrite the image\'s installed dependencies.',
          { file: '.dockerignore', fixable: true });
      }
    }

    const exposed = facts.dockerfile.match(/EXPOSE\s+(\d+)/);
    let defaultPort = null;
    for (const [rel, text] of facts.contents) {
      if (isTestFile(rel)) continue;
      const match = text.match(/PORT\s*(?:\|\||\?\?)\s*(\d{2,5})/)
        || text.match(/os\.getenv\(\s*["']PORT["']\s*,\s*["']?(\d{2,5})/);
      if (match) { defaultPort = Number(match[1]); break; }
    }
    if (exposed && defaultPort && Number(exposed[1]) !== defaultPort) {
      add('warning', 'docker-port-mismatch', 'Dockerfile EXPOSE does not match the app port',
        `Dockerfile exposes ${exposed[1]} but the app defaults to port ${defaultPort}.`,
        { file: 'Dockerfile' });
    }

    const cmdScript = facts.dockerfile.match(/CMD.*(?:npm|pnpm|yarn)\s+(?:run\s+)?([\w:-]+)/);
    if (cmdScript && facts.packageJson && !facts.scripts[cmdScript[1]]
      && cmdScript[1] !== 'start') {
      add('error', 'docker-missing-script', 'Dockerfile CMD runs a missing script',
        `CMD references "${cmdScript[1]}" which is not in package.json scripts.`,
        { file: 'Dockerfile' });
    }
    if (/CMD.*npm["',\s]+start/.test(facts.dockerfile)
      && facts.packageJson && !facts.scripts.start) {
      add('error', 'docker-missing-start', 'Dockerfile runs "npm start" but there is no start script',
        'The container will exit immediately.', { file: 'Dockerfile' });
    }
  }

  // ---- CI workflows -----------------------------------------------------------
  for (const workflow of facts.workflows) {
    const text = workflow.text;
    if (/\bnpm ci\b/.test(text) && !facts.has('package-lock.json')) {
      add('error', 'ci-npm-ci-no-lock', 'CI runs "npm ci" without a package-lock.json',
        `${workflow.rel} will fail because npm ci requires a lockfile.`, { file: workflow.rel });
    }
    if (/pnpm install[^\n]*--frozen-lockfile/.test(text) && !facts.has('pnpm-lock.yaml')) {
      add('error', 'ci-pnpm-no-lock', 'CI uses a frozen pnpm install without pnpm-lock.yaml',
        `${workflow.rel} will fail.`, { file: workflow.rel });
    }
    if (/yarn install[^\n]*(--frozen-lockfile|--immutable)/.test(text) && !facts.has('yarn.lock')) {
      add('error', 'ci-yarn-no-lock', 'CI uses a frozen yarn install without yarn.lock',
        `${workflow.rel} will fail.`, { file: workflow.rel });
    }
    const ciScripts = [...text.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+run\s+([\w:-]+)/g)]
      .map((m) => m[1]);
    if (/\bnpm test\b/.test(text)) ciScripts.push('test');
    for (const script of [...new Set(ciScripts)]) {
      if (facts.packageJson && !facts.scripts[script]) {
        add('error', 'ci-missing-script', `CI runs a script that does not exist`,
          `${workflow.rel} runs "${script}" but package.json has no such script.`,
          { file: workflow.rel });
      }
    }
  }

  // ---- Python -----------------------------------------------------------------
  if (facts.pythonFiles.length > 0
    && !facts.has('requirements.txt') && !facts.has('pyproject.toml')
    && !facts.has('Pipfile') && !facts.has('setup.py')) {
    add('warning', 'python-no-manifest', 'Python code without a dependency manifest',
      'No requirements.txt or pyproject.toml found, so the environment cannot be reproduced.');
  }

  // ---- TypeScript ---------------------------------------------------------------
  const tsFiles = facts.codeFiles.filter((f) => /\.tsx?$/.test(f.rel) && !isTestFile(f.rel));
  if (tsFiles.length > 0 && !facts.has('tsconfig.json')) {
    add('warning', 'ts-no-config', 'TypeScript files without tsconfig.json',
      'Editors and CI will use different compiler settings than your machine.');
  }

  // ---- Hardcoded port -------------------------------------------------------------
  let hardcodedPort = null;
  for (const file of facts.codeFiles) {
    if (isTestFile(file.rel)) continue;
    const text = facts.get(file.rel) ?? '';
    const match = text.match(/\.listen\(\s*(\d{2,5})\b/);
    if (match) { hardcodedPort = { port: match[1], file: file.rel }; break; }
  }
  if (hardcodedPort && !facts.envUsed.has('PORT')) {
    add('info', 'hardcoded-port', `Server listens on hardcoded port ${hardcodedPort.port}`,
      'Most hosts assign a port through the PORT environment variable; a hardcoded port can make deploys fail.',
      { file: hardcodedPort.file });
  }

  // ---- Repo hygiene -----------------------------------------------------------------
  if (!facts.has('LICENSE') && !facts.has('LICENSE.md') && !facts.has('LICENCE')) {
    add('info', 'no-license', 'No LICENSE file',
      'Without a licence, others legally cannot reuse your code even if the repo is public.');
  }
  for (const file of facts.files) {
    if (file.size > 5 * 1024 * 1024 && !/\.(png|jpg|jpeg|gif|mp4|pdf|zip)$/i.test(file.rel)) {
      add('info', 'large-file', `Large file: ${file.rel}`,
        `${(file.size / 1024 / 1024).toFixed(1)} MB. Large files slow clones; consider Git LFS or removing it.`,
        { file: file.rel });
    }
  }

  const order = { error: 0, warning: 1, info: 2 };
  return findings.sort((a, b) => order[a.severity] - order[b.severity]
    || a.id.localeCompare(b.id) || a.title.localeCompare(b.title));
}

export function scoreFindings(findings) {
  const penalty = findings.reduce((sum, f) => sum
    + (f.severity === 'error' ? 15 : f.severity === 'warning' ? 5 : 1), 0);
  const score = Math.max(0, 100 - penalty);
  const grade = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 65 ? 'C'
    : score >= 50 ? 'D' : 'F';
  return { score, grade, verdict: findings.some((f) => f.severity === 'error')
    ? 'Do not ship yet' : score >= 80 ? 'Ready to ship' : 'Ship with caution' };
}

