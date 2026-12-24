# Security Policy

## Scope & Credential Handling

- `scicontext` is a zero-dependency MIT client for SciContext Public API v1 (`https://api.scicontext.com`).
- Local API keys are stored only in `~/.scicontext/config.json` with `0600` permissions and global user host configs (`0600`).
- `npx scicontext login` reads keys via hidden-echo TTY prompt or stdin (`-`) and verifies via `GET /v1/account` before atomically writing `~/.scicontext/config.json` (`0600`).
- `--project` mode writes only environment-variable references (`${SCICONTEXT_API_KEY}` or `${env:SCICONTEXT_API_KEY}`) and never writes plaintext keys into repository files.
- `--dry-run` (both text and `--json`) and `doctor` always mask API keys.
- All API strings and JSON keys are sanitized against ANSI escape and control sequences.

## Reporting a Vulnerability

Please report security issues privately to `support@scicontext.com` instead of opening a public issue. Include reproduction steps and affected version.
