# Contributing

Thanks for helping make "works on my machine" a thing of the past.

## Setup

```bash
npm install
npm test
npm run check
```

Node.js 18 or newer is required. WillItShip has no runtime dependencies,
and keeping it that way is a feature — please open an issue before adding one.

## Adding a check

1. Add the check in `src/checks.js` with a stable, kebab-case `id`.
2. Prefer one precise finding over several noisy ones. False positives
   are bugs: a check that cries wolf gets the whole tool uninstalled.
3. Add a test in `test/willitship.test.js` using the `fixture()` helper,
   covering both the broken case and a healthy project staying clean.
4. If the check is safely auto-fixable, mark it `fixable: true` and
   implement the fix in `src/fix.js`. Fixes must be additive and idempotent.

## Reporting false positives

Open an issue with the finding id, the relevant file snippets, and what
you expected. A minimal reproduction repo is gold.
