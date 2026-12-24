# SciContext Client — Repository Guidelines

## 1. Repository Scope & Boundary

- This repository (`spacium-lab/scicontext`, MIT License) contains **only** the public client layer for SciContext (`https://scicontext.com`):
  - Zero-dependency `<78 KB` Node `>=18` CLI (`npx scicontext`)
  - Remote Streamable HTTP MCP setup helper (`npx scicontext setup`) for Claude Code, Cursor, Codex, Windsurf, Cline, Antigravity, Gemini CLI, and VS Code
  - Agent Skills (`skills/scicontext/SKILL.md`)
  - Public `/v1/*` API & 9-tool MCP documentation
- **Strict Boundary**: Never commit backend extraction pipelines, LLM prompts, ranking internals, private data snapshots, `.env` files, or API keys to this repository.
- **Git Identity**: Repository-local `user.name = "Haitao Wang"`, `user.email = "support@scicontext.com"`.

## 2. Engineering & Verification Baseline

- Keep `package.json` at zero runtime third-party dependencies (`"dependencies": {}`) using Node `>=18` native `fetch`.
- Align CLI commands, MCP tool definitions, and `skills/scicontext/SKILL.md` with the public `/v1/*` contract and 9-tool Remote MCP surface (`https://api.scicontext.com/mcp`).
- Maintain Tolerant Reader behavior: ignore unknown response fields, tolerate new enum values, and fall back by HTTP status on unknown `error.code`.
- Minimum verification before commit: run `node --test test/cli.test.mjs` (all green) and verify `node bin/scicontext.mjs setup --dry-run`.
