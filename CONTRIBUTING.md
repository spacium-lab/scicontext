# Contributing to `scicontext`

Thank you for helping improve the SciContext open-source CLI and Remote MCP installer.

## Requirements

- Node.js `>=18`
- Zero runtime dependencies (`package.json` `"dependencies": {}` must remain empty)
- Public `/v1/*` contract only (do not add closed-source extraction prompts, ranking internals, or credentials)

## Development & Verification

```bash
node --test test/cli.test.mjs
npm pack --dry-run
```

## Guidelines

1. Keep `bin/scicontext.mjs` concise and self-contained (`<80 KB` core package budget).
2. Add regression tests in `test/cli.test.mjs` for every new flag, command, or bug fix.
3. Ensure all runnable CLI examples in `README.md` and `skills/scicontext/SKILL.md` pass `--dry-run` CI checks with exit code `0`.
