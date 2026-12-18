# Changelog

## 0.1.0 — 2026-12-18

First release.

- CLI with terminal, JSON and HTML reports, ship-readiness score and grade
- Checks for env documentation, public-prefix secrets, `.env` ignore
  coverage, lockfiles, Node version drift (engines/.nvmrc/Docker/CI),
  Docker and CI misconfiguration, README drift, hardcoded credentials,
  and repo hygiene across JavaScript, TypeScript and Python projects
- `--fix` for safe, additive, idempotent fixes
- GitHub Action (`uses: re4an/willitship@main`)
- Zero runtime dependencies; Node.js 18+
