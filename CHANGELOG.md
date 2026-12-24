# Changelog

All notable changes to `scicontext` are documented in this file.

## [1.0.0] - 2026-12-24

### Added
- `npx scicontext login [key|-]` with hidden-echo TTY prompt, `Bearer ` prefix guard, pre-write `GET /v1/account` verification, atomic `0600` config write, and silent Bearer header update across configured MCP hosts (or auto-setup if none configured).
- Pre-write key verification on `setup --api-key`, Antigravity global skill path (`~/.gemini/config/skills/scicontext/SKILL.md`), and `CLAUDE_CONFIG_DIR` / `CODEX_HOME` support.
- Structured `error.action` (`{ url, command, resume_hint }`) on auth/quota/credit errors and 3-line terminal recovery card (`1. ... 2. Run: npx scicontext login 3. Reply "continue" to your agent.`).
- Minimalist terminal aesthetics: `NO_COLOR` / `--no-color` / `isTTY` color gating, `~` path shortening (`shortenPath`), and crisp `why + fix` errors within `< 78,000` bytes.
- Quota pause & CLI zero-restart resume protocol in `skills/scicontext/SKILL.md` with single-line `description` frontmatter.

### Fixed
- Eliminated blind `GET` retries on non-retryable `429` (`error.retryable === false`, `daily_quota_exceeded`, `X-RateLimit-Reason: anonymous_daily_quota`); `daily_quota_exceeded` now exits `3`.
- Fixed `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` `skills` array (`["./skills/scicontext"]`) for native `npx skills add` compatibility.
- Replaced personal contact email in `SECURITY.md` and plugin manifests with `support@scicontext.com`.

## [0.1.0] - 2026-12-24

### Added
- Auto-detection across 8 MCP hosts (`claude`, `cursor`, `codex`, `windsurf`, `cline`, `antigravity`, `gemini`, `vscode`) on bare `npx scicontext setup`.
- `scicontext doctor` read-only diagnostic command (`/healthz`, auth/config permissions, 8-host MCP wiring, `/v1/stats`).
- `scicontext audit-bib <file.bib|->` batch BibTeX verification against `/v1/works/batch` (`detail=toc`), reporting missing/ghost entries, `version_mismatch`, theorem `assumptions`/`regime`, and `refutes`/`narrows` cautions.
- Offline `--dry-run` support for all query commands, `whoami`, `stats`, `doctor`, and `audit-bib`.
- Subcommand `--help` affordance (`Usage / When / Avoid when / Credits / Flags`).
- `@<file>` and `-` (stdin) input support for `similar`, `works-batch`, `claims-batch`, and `audit-bib`.
- `--published-before <YYYY-MM-DD>` passthrough on `resolve`, `query`, `similar`, and `proof-search`.
- `--expand-rows` on `tables` (with `--include-rows` mapped to `expand_rows=true`).
- Strict flag validation with Levenshtein `suggestions`, structured `--json` errors on `stderr`, and 4-tier exit codes (`0` success, `1` network/API/rate-limit, `2` validation, `3` auth/quota).
- Multi-ecosystem manifests (`server.json`, `plugin.json`, `mcp.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`).

### Removed
- Removed unsupported `--section-kind` flag from `sections` and legacy `transport` / `bearer_token_env_var` keys from Codex TOML output.
