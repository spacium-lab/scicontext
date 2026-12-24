<p align="left">
  <a href="https://scicontext.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://scicontext.com/logo-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="https://scicontext.com/logo.png" />
      <img src="https://scicontext.com/logo.png" alt="SciContext logo" width="48" height="48" />
    </picture>
  </a>
</p>

# SciContext

English · [简体中文](./README.zh-CN.md)

[![Install in Cursor](https://img.shields.io/badge/Cursor-Install%20MCP-000000?style=flat&logo=cursor)](https://cursor.com/en/install-mcp?name=scicontext&config=eyJ1cmwiOiJodHRwczovL2FwaS5zY2ljb250ZXh0LmNvbS9tY3AifQ==)
[![Install in VS Code](https://img.shields.io/badge/VS%20Code-Install%20MCP-007ACC?style=flat&logo=visualstudiocode)](https://insiders.vscode.dev/redirect/mcp/install?name=scicontext&config=%7B%22name%22%3A%22scicontext%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.scicontext.com%2Fmcp%22%7D)
[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-com.scicontext%2Fscicontext-blue?style=flat)](./server.json)

**1.72M+ arXiv Catalog · 142k+ Full-LaTeX Theorem Graphs** — Zero-dependency CLI, Remote Streamable HTTP MCP installer, and Agent Skill for **SciContext Public API v1** ([scicontext.com](https://scicontext.com), Node `>=18`, `dependencies: {}`). Non-`CC BY/CC0` works return structured facts and `<=35 words` anchors only.

## Quick Start

```bash
# Install Agent Skill (Claude Code, Cursor, Codex, Antigravity, Gemini CLI, etc.)
npx skills add spacium-lab/scicontext

# Auto-detect installed MCP hosts (Claude, Cursor, Codex, Windsurf, Cline, Antigravity, Gemini, VS Code)
npx scicontext setup

# Verify & save your API key securely (hidden-echo TTY paste, -, or [key])
npx scicontext login

# Or specify hosts & API key explicitly
npx scicontext setup --api-key sc_live_your_key --host claude,cursor,codex,windsurf,cline,antigravity,gemini,vscode

# Preview without writing files (API key strictly masked in text and --json)
npx scicontext setup --api-key sc_live_your_key --host all --dry-run

# Project-level setup (writes env-var references only; never writes plaintext API keys to repo files)
npx scicontext setup --project --host claude,cursor,codex,vscode

# Zero-destructive diagnostics (/healthz, auth, 8-host MCP wiring, /v1/stats)
npx scicontext doctor

# Check tier, remaining credits, and batch limits (0 credits)
npx scicontext whoami

# Show public v1 corpus counts and dataset version (0 credits)
npx scicontext stats
```

## Plugin & Registry Installation

- **Claude Code Plugin Marketplace**: `/plugin marketplace add spacium-lab/scicontext` then `/plugin install scicontext@scicontext-marketplace` (uses [`.claude-plugin/marketplace.json`](./.claude-plugin/marketplace.json) & [`.claude-plugin/plugin.json`](./.claude-plugin/plugin.json)).
- **MCP Registry (`2025-12-11`)**: `com.scicontext/scicontext` ([`server.json`](./server.json)) pointing to `https://api.scicontext.com/mcp`.
- **Generic Agent Plugin / MCP JSON**: [`plugin.json`](./plugin.json) and [`mcp.json`](./mcp.json).

## Core Commands (`/v1/*`)

```bash
# Audit a BibTeX file before submission (missing/ghost IDs, assumptions, refutes/disputes cautions, license_redacted; version_mismatch when indexed_version metadata is present)
npx scicontext audit-bib refs.bib
# Try the bundled sample (2 real arXiv papers + 1 fabricated ghost DOI)
npx scicontext audit-bib examples/sample.bib

# Search works (multiple --query flags auto-use POST /v1/works/search)
npx scicontext resolve "unimodular gravity" --sort balanced --published-before 2025-01-01 --limit 10
npx scicontext works-search --query "unimodular gravity" --query "vacuum energy"

# Work card (single ID -> GET /v1/works/card; multiple IDs -> POST /v1/works/batch)
npx scicontext card arxiv:2112.06663 --detail toc
npx scicontext works-batch arxiv:2112.06663 arxiv:2409.20482 --detail minimal

# Search claims & fetch claim dossiers
npx scicontext query "vacuum energy" --published-before 2025-01-01 --limit 10
npx scicontext dossier arxiv:2112.06663#brg1
npx scicontext claims-batch arxiv:2112.06663#brg1 arxiv:2409.20482#thm1

# Cross-symbol collision check (statement XOR --claim-id; supports @file or - stdin)
npx scicontext similar @claim.tex --limit 10
npx scicontext similar --claim-id arxiv:2409.20482#thm1

# Proof search & exact LaTeX proof slices (license_redacted aware)
npx scicontext proof-search "compactness" --l2-only --limit 5
npx scicontext proof-tex arxiv:2112.06663 --label "Theorem 1" --resolve-refs

# Empirical observations & zero-cost facet discovery
npx scicontext observations-facets "neutron"
npx scicontext experiments "neutron EDM"

# Sections, tables (--expand-rows), artifacts, concepts, open gaps & journals
npx scicontext sections "renormalization" --limit 5
npx scicontext tables "cosmological parameters" --expand-rows
npx scicontext artifacts "lean4" --zero-sorry-only
npx scicontext concept "unimodular gravity"
npx scicontext gaps "dark energy"
npx scicontext journals "JHEP"
```

- Pass `--dry-run` to any command to inspect the offline HTTP method, URL, masked headers, body, `Idempotency-Key`, and worst-case credits with zero network calls.
- Pass `--json` to print raw `{data, missing?, meta}` on `stdout` (or structured `{error: {...}}` on `stderr`).
- Pass `@<filepath>` or `-` (stdin) to `similar`, `works-batch`, `claims-batch`, and `audit-bib` to avoid shell escaping issues with `$`, `\`, or `"`.
- Run `scicontext <command> --help` for concise `Usage / When / Avoid when / Credits / Flags`.

## Remote MCP (`https://api.scicontext.com/mcp`)

Expose all **9 tools** by default, or scope via `?toolsets=` / `?tools=` (or `X-MCP-Toolsets` / `X-MCP-Tools`):

- Presets: `default`/`all`, `literature` (`search_works`, `get_works`, `query_context`), `theory` (`search_claims`, `get_claim_dossiers`, `find_similar_claims`), `proofs` (`search_proofs`, `get_proof_tex`, `get_claim_dossiers`), `astro_phys` (`search_works`, `search_observations`, `query_context`).
- All 9 tools: `search_works`, `get_works`, `search_claims`, `get_claim_dossiers`, `find_similar_claims`, `search_proofs`, `get_proof_tex`, `search_observations`, `query_context` (including `kind="account"|"stats"`).

Batch credit tiers (**20/10/5 formula**, `0` hits cost `0` credits): `works-batch` `minimal` = 20/credit, `toc` = 10/credit, `full` = 5/credit; `claims-batch` = 5/credit.

## Exit Codes & Tolerant Reader

- Exit codes: `0` success, `1` network/API/rate-limit, `2` parameter/usage validation error, `3` auth/permission/quota (`401`/`402`/`403` and `daily_quota_exceeded`).
- Unknown flags or misspelled commands are rejected before network calls with Levenshtein `suggestions` and exit `2`.
- Non-redistributable licenses set `license_redacted: true`. Only idempotent `GET` requests are retried (up to 2 times, never on `retryable: false` or `daily_quota_exceeded`), reusing a single `Idempotency-Key`.

## Configuration Precedence

1. CLI flags: `--api-key <key>`, `--url <api_url>`, `--mcp-url <mcp_url>`, `--home <dir>`
2. Environment variables: `SCICONTEXT_API_KEY`, `SCICONTEXT_API_URL`, `SCICONTEXT_MCP_URL`
3. Config file: `~/.scicontext/config.json` (`0600` permissions)
4. Defaults: `https://api.scicontext.com` and `https://api.scicontext.com/mcp`
