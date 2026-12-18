# WillItShip 🚢

**Works on your machine? Prove it will work anywhere else.**

WillItShip is a zero-dependency CLI that audits a repository the way a
fresh clone, a Docker build, CI, and an AI coding agent will experience
it — then gives it a ship-readiness score and fixes the safe stuff for you.

```bash
npx github:re4an/willitship
```

No sign-up, no API key, nothing leaves your machine.

## Why

Most "it works on my machine" failures are not code bugs. They are drift
between files nobody checks together:

- code reads `DATABASE_URL`, but `.env.example` never mentions it
- a service-role key hides behind a `NEXT_PUBLIC_` prefix and ships to browsers
- the Dockerfile uses Node 16, `package.json` requires Node 20
- CI runs `npm ci` with no lockfile committed
- the README tells users to run a script that does not exist
- `.env` is one `git add .` away from being committed

WillItShip cross-checks code, config, Docker, CI and docs in one pass.

## Demo

Running it against the intentionally broken project in
[`examples/broken-app`](examples/broken-app):

```text
WillItShip  broken-app
░░░░░░░░░░░░░░░░░░░░  0/100  Grade F — Do not ship yet
5 error(s), 6 warning(s), 2 info

✖ DATABASE_URL is used in code but not documented  [fixable with --fix]
✖ Dockerfile Node version is too old
✖ NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY looks like a secret exposed to the browser
✖ README tells users to run a script that does not exist
⚠ Dockerfile EXPOSE does not match the app port
⚠ No lockfile committed
...
```

Try it yourself:

```bash
git clone https://github.com/re4an/willitship.git
cd willitship
npm install
npm start -- examples/broken-app
```

## Usage

```bash
willitship [path] [options]
```

| Option | What it does |
| --- | --- |
| `--fix` | Apply safe fixes, then re-check |
| `--json` | Print the report as JSON (for scripts and agents) |
| `--html <file>` | Write a standalone HTML report |
| `--fail-on <level>` | Exit non-zero on `error` (default), `warning`, or `never` |
| `--no-color` | Disable coloured output |

### Safe fixes

`--fix` only makes additive, reversible changes — it never edits your
code and never writes a real secret value:

- creates/updates `.env.example` with every variable your code reads
- adds `.env` and `node_modules/` rules to `.gitignore`
- adds `.env`, `.git` and `node_modules` to `.dockerignore`

Running it twice changes nothing the second time.

### As a library

```js
import { analyze } from 'willitship';

const result = await analyze('./my-app');
console.log(result.score, result.verdict, result.findings);
```

### In GitHub Actions

```yaml
- uses: actions/checkout@v4
- uses: re4an/willitship@main
  with:
    path: .
    fail-on: warning
```

## What it checks

**Environment** — variables used in JS/TS/Python code vs `.env.example`,
secrets behind public prefixes (`NEXT_PUBLIC_`, `VITE_`, …), real-looking
values in example files, `.env` ignore coverage.

**Reproducibility** — lockfile presence, multiple lockfiles,
`packageManager` vs lockfile mismatch, Node version drift across
`engines`, `.nvmrc`, Dockerfile and CI.

**Docker** — missing `.dockerignore`, secrets in the build context,
`EXPOSE` vs the app's default port, `CMD` running a missing script.

**CI** — `npm ci` / frozen pnpm / frozen yarn installs without the
matching lockfile, workflows running scripts that do not exist.

**Docs & hygiene** — README install/run commands, README script
references, test script and test files, TypeScript config, Python
dependency manifest, hardcoded credential-shaped strings, licence,
oversized files.

Scoring: start at 100, −15 per error, −5 per warning, −1 per info.

## Development

```bash
npm install
npm test
npm run check   # WillItShip audits itself
```

Requires Node.js 18 or newer. There are no runtime dependencies.

## Roadmap

- [ ] Publish to npm so `npx willitship` works directly
- [ ] Fresh-clone mode: actually run the documented setup in a sandbox
- [ ] Framework packs (Next.js, Vite, Supabase, Prisma, Django, FastAPI)
- [ ] PR comment with score delta via the GitHub Action
- [ ] Monorepo/workspace support
- [ ] SARIF output for GitHub code scanning

## Contributing

Issues and pull requests are welcome — see
[CONTRIBUTING.md](CONTRIBUTING.md). If WillItShip flagged something
wrongly on your project, that false positive is a bug: please open an
issue with the finding id.

## Licence

[MIT](LICENSE)
