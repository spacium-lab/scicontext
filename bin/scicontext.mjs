#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import { fileURLToPath } from "node:url";

const { existsSync: ex, readFileSync: rf, writeFileSync: wf, mkdirSync: mkd, chmodSync: chm, statSync: fstat, renameSync: rnm } = fs;
const { join: pj, resolve: pr, dirname: pd, basename: pbase } = path;
const { entries, keys } = Object, isArr = Array.isArray, jStr = JSON.stringify, jParse = JSON.parse, log = console.log, errOut = (s) => process.stderr.write(s);

const API_URL = "https://api.scicontext.com", MCP_URL = `${API_URL}/mcp`, WEB_URL = "https://scicontext.com", DOCS_ERR = `${WEB_URL}/docs/errors`;
const DEF_TIMEOUT = 30_000, MAX_RETRIES = 2, MAX_WAIT = 10_000, RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const ENV_REF_RE = /^(?:\$\{[A-Za-z0-9_.:-]+\}|\$[A-Za-z_][A-Za-z0-9_]*|%[A-Za-z_][A-Za-z0-9_]*%)$/;
const DATE_RE = /^\d{4}(?:-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))?$/;
const PKG_ROOT = pr(pd(fileURLToPath(import.meta.url)), "..");
const VERSION = (() => { try { return jParse(rf(pj(PKG_ROOT, "package.json"), "utf8")).version || "1.0.0"; } catch { return "1.0.0"; } })();

const hasRaw = (f) => { const i = process.argv.indexOf("--"); return (i === -1 ? process.argv.slice(2) : process.argv.slice(2, i)).includes(f); };
const rawJson = hasRaw("--json"), noClr = hasRaw("--no-color");
const useClr = (st = process.stdout) => !rawJson && !noClr && !process.env.NO_COLOR && process.env.FORCE_COLOR !== "0" && (process.env.FORCE_COLOR ? true : !!st?.isTTY);
const paint = (c, s, st = process.stdout) => useClr(st) ? `\x1b[${c}m${s}\x1b[0m` : s;
const clr = { dim: (s, st) => paint("2", s, st), green: (s, st) => paint("32", s, st), yellow: (s, st) => paint("33", s, st), red: (s, st) => paint("31", s, st) };
const shorten = (p, home = os.homedir()) => { const h = pr(home), t = pr(p); return t === h ? "~" : (t.startsWith(h + path.sep) ? `~${t.slice(h.length)}` : t); };

const GV = new Set(["api-key", "key", "url", "api-url", "mcp-url", "home", "timeout", "idempotency-key"]);
const GB = new Set(["json", "dry-run", "help", "version", "no-color"]);
const PB = "published-before", WI = "work-id", DI = "discipline";
const GHELP = "--api-key, --url, --mcp-url, --home, --timeout, --idempotency-key, --dry-run, --json, --no-color";
const PV = ["limit", "top", "top-k", "cursor", "fields", "max-tokens"], DPV = [DI, ...PV], WDPV = [WI, ...DPV], FM = ["fields", "max-tokens"];
const WOV = ["detail", "fields", "claim-kinds", "importance", "max-tokens"], WOM = ["id", "claim-kind", "type"], WOB = ["full", "include-supporting", "include-sections"];
const C = (sum, use, when, avoid, cr, v = [], m = [], b = [], al = []) => ({ sum, use, when, avoid, cr, v, m, b, al });

const COMMANDS = {
 setup: C("Configure 8 MCP hosts & SKILL.md", "[--api-key k] [--host list|all] [--project] [--dry-run]", "Initial setup", "`doctor`", "0", ["project-dir"], ["host", "agent"], ["project", "write-mcp", "all", "claude", "cursor", "codex", "windsurf", "cline", "antigravity", "gemini", "vscode"]),
 login: C("Verify & save key (TTY, -, [key])", "[key|-]", "Save/rotate key", "`whoami`", "0"),
 whoami: C("Account tier, credits & batch caps", "[--dry-run] [--json]", "Tier & credits", "`doctor`", "0", [], [], [], ["account"]),
 stats: C("Public v1 corpus counts", "[--dry-run] [--json]", "Catalog scale", "`resolve`", "0"),
 doctor: C("Check /healthz, auth & 8-host MCP", "[--project-dir dir] [--dry-run] [--json]", "Troubleshoot", "`setup`", "0", ["project-dir"]),
 "audit-bib": C("Verify .bib via /v1/works/batch", "<file.bib|-> [--detail minimal|toc|full]", "Audit .bib: missing/ghost IDs, assumptions, refutes/disputes cautions, license_redacted (version_mismatch only when indexed_version metadata is present)", "`resolve`", "1/10 hits", ["detail"]),
 resolve: C("Search 1.72M+ works", `<query> [--query q...] [--${PB} YYYY-MM-DD]`, "Topic search", "`card`/`similar`", "1/query", ["queries", "categories", "since", PB, "min-grade", "min-content-tier", "sort", "detail", ...DPV], ["query"], ["published-only", "enriched-only", "has-formal-proof"], ["works-search"]),
 card: C("Work card (multi-ID -> works/batch)", "<work_id...> [--detail minimal|toc|full]", "Claims & BibTeX", "`works-batch`", "1; 20/10/5", WOV, WOM, [...WOB, "wait", "enrich"]),
 "works-batch": C("Batch work cards (IDs, @file, -)", "<id...|@file|-> [--detail minimal|toc|full]", "2-100 known IDs", "`resolve`", "20/10/5 cr", WOV, WOM, WOB),
 query: C("Search LaTeX theorems & claims", `<query> [--claim-kind theorem] [--${PB} YYYY-MM-DD]`, "Theorems/bounds", "`resolve`/`similar`", "1", ["categories", "claim-kinds", "regime", "min-v-tier", "scope-statuses", "work-ids", WI, PB, "detail", ...DPV], ["claim-kind", "type", "assumption", "scope-status", "paper-id"], ["include-statement"], ["claims"]),
 dossier: C("Claim dossier & evidence edges", "<claim_id...> [--fields a,b]", "LaTeX & edges", "`claims-batch`", "1; 5/cr", FM, ["id"]),
 "claims-batch": C("Batch dossiers (IDs, @file, -)", "<id...|@file|-> [--fields a,b]", "Known claim IDs", "`query`", "1/5 hits", FM, ["id"]),
 similar: C("Cross-symbol formula collision", `<latex|@file|-> | --claim-id <id> [--${PB} YYYY-MM-DD]`, "Prior-art math", "`query`", "2", ["claim-id", "statement", "prose", "regime", DI, "domain", PB, "limit", "top", "top-k", "max-tokens"], ["assumption"]),
 "proof-search": C("Search proof skeletons & L2", `<query> [--l2-only] [--${PB} YYYY-MM-DD]`, "Proof techniques", "`proof-tex`", "1", ["techniques", "cites-in-proof", "max-per-work", "include-section-fallback", PB, ...WDPV], ["paper-id"], ["counterexample-only", "l2-only", "no-section-fallback"], ["proofs"]),
 "proof-tex": C("Fetch exact LaTeX proof slices", "<work_id> [--label name|--proof-id id|--claim-id id|--section s]", "Open .tex proofs", "`proof-search`", "1 (0 redacted)", [WI, "proof-id", "claim-id", "label", "section", "context-lines", ...FM], [], ["resolve-refs"]),
 experiments: C("Empirical observations (E0-E4)", "[query] [--subject s] [--metric m] [--unit u]", "Unit bounds", "`observations-facets`", "1", ["modality", "subject", "facility", "metric", "observable", "value-gt", "value-lt", "unit", "regime", "min-tier", "claim-id", ...DPV], [], [], ["observations"]),
 "observations-facets": C("Valid subject/metric/unit slugs", "[query] [--discipline d]", "Filter slugs", "`experiments`", "0", [DI, "limit", "top", "top-k"]),
 sections: C("Search body/appendix sections", "<query> [--work-id id] [--limit 10]", "Section text", "`query`/`tables`", "1", WDPV),
 tables: C("Search structured LaTeX tables", "[query] [--work-id id] [--expand-rows]", "Tables & rows", "`experiments`", "1", WDPV, [], ["expand-rows", "include-rows"]),
 artifacts: C("Search code & Lean 4 / Coq", "[query] [--work-id id] [--framework lean4] [--zero-sorry-only]", "Formal proofs", "`resolve`", "1", ["kind", "artifact-kind", "framework", ...WDPV], [], ["zero-sorry-only"]),
 concept: C("Concept maturity & work counts", "<name> [--discipline d]", "Concept maturity", "`resolve`", "1", [DI, ...FM], [], [], ["concepts"]),
 gaps: C("Search open theoretical/exp gaps", "[query] [--concept c] [--gap-type t]", "Open problems", "`query`", "1", ["concept", "gap-type", "status", ...DPV]),
 journals: C("Journal review speed & OA", "[query] [--free-only] [--double-blind]", "Venue metrics", "`resolve`", "1", ["domain", ...DPV], [], ["double-blind", "free-only"]),
};
const usage = (n) => `${n} ${COMMANDS[n].use}`;

const ALIAS = new Map(), ALL_VAL = new Set(GV);
for (const [k, s] of entries(COMMANDS)) { ALIAS.set(k, k); for (const a of s.al) ALIAS.set(a, k); for (const f of [...s.v, ...s.m]) ALL_VAL.add(f); }
const ALL_CMDS = [...ALIAS.keys()];

class CliError extends Error {
 constructor(msg, o = {}) {
  super(msg);
  Object.assign(this, { exitCode: o.exitCode ?? 1, code: o.code ?? null, retryable: !!o.retryable, retryAfterS: o.retryAfterS ?? null, param: o.param ?? null, hint: o.hint ?? null, docsUrl: o.docsUrl ?? null, suggestions: o.suggestions || [], candidates: o.candidates || [], details: o.details ?? null, requestId: o.requestId ?? null, action: o.action ?? null });
 }
}

const bp = (msg, param, hint) => { throw new CliError(msg, { exitCode: 2, code: "invalid_parameter", param, hint }); };
const err2 = (msg, code, param, sugs, hint) => { throw new CliError(msg, { exitCode: 2, code, param, suggestions: sugs, hint }); };
const stripCtrl = (s) => stripVTControlCharacters(String(s)).replace(CTRL_RE, "");
const cl = (v, max = 0) => { const s = stripCtrl(v ?? "").replace(/\s+/g, " ").trim(); return max > 0 && s.length > max ? `${s.slice(0, max)}…` : s; };
const sanitize = (v) => {
 if (typeof v === "string") return stripCtrl(v);
 if (isArr(v)) return v.map(sanitize);
 if (v && typeof v === "object") { const o = {}; for (const [k, val] of entries(v)) { const sk = stripCtrl(k); if (sk !== "__proto__" && sk !== "constructor" && sk !== "prototype") o[sk] = sanitize(val); } return o; }
 return v;
};

function editDist(a, b) {
 const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
 for (let i = 1; i <= a.length; i += 1) {
  let p = dp[0]; dp[0] = i;
  for (let j = 1; j <= b.length; j += 1) { const t = dp[j]; dp[j] = a[i - 1] === b[j - 1] ? p : 1 + Math.min(p, dp[j], dp[j - 1]); p = t; }
 }
 return dp[b.length];
}
const suggest = (target, pool, maxD = 3) => {
 const t = target.toLowerCase();
 return [...new Set(pool)].map((c) => { const x = c.toLowerCase(), d = editDist(t, x); return (d <= maxD || (t.length >= 3 && (x.includes(t) || t.includes(x)))) ? { c, d: x.startsWith(t) ? d - 0.5 : d } : null; }).filter(Boolean).sort((a, b) => a.d - b.d || a.c.localeCompare(b.c)).slice(0, 3).map((x) => x.c);
};

function findCmd(argv) {
 for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  if (a === "--") return argv[i + 1] || null;
  if (a === "-" || a === "-h" || a === "--help" || a === "-v" || a === "--version") continue;
  if (a.startsWith("--")) { if (!a.includes("=") && ALL_VAL.has(a.slice(2))) i += 1; continue; }
  if (!a.startsWith("-")) return a;
 }
 return null;
}

function parseArgs(argv) {
 const rawCmd = findCmd(argv), canon = rawCmd && rawCmd !== "help" ? (ALIAS.get(rawCmd) || null) : null, spec = canon ? COMMANDS[canon] : null;
 const cVal = new Set(spec ? [...spec.v, ...spec.m] : []), cMul = new Set(spec ? spec.m : []), cBool = new Set(spec ? spec.b : []);
 const f = {}, pos = [], rec = (k, v) => { if (cMul.has(k)) (f[k] ??= []).push(v); else f[k] = v; };
 for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  if (a === "--") { pos.push(...argv.slice(i + 1)); break; }
  if (a === "-") { pos.push("-"); continue; }
  if (a === "-h" || a === "--help") { f.help = true; continue; }
  if (a === "-v" || a === "--version") { f.version = true; continue; }
  if (a.startsWith("--")) {
   const eq = a.indexOf("="), k = eq !== -1 ? a.slice(2, eq) : a.slice(2), isV = GV.has(k) || cVal.has(k), isB = GB.has(k) || cBool.has(k);
   if (!isV && !isB) {
    const sugs = suggest(`--${k}`, [...GV, ...GB, ...(spec ? [...spec.v, ...spec.m, ...spec.b] : [])].map((x) => `--${x}`), 4);
    err2(`Unknown flag --${k}${canon ? ` for '${canon}'` : ""}.`, "unknown_parameter", `--${k}`, sugs, sugs.length ? `Did you mean ${sugs.join(", ")}?` : `Run "scicontext ${canon ? `${canon} ` : ""}--help".`);
   }
   if (isB) {
    if (eq !== -1) { const bv = a.slice(eq + 1).toLowerCase(); if (bv !== "true" && bv !== "false") bp(`Invalid boolean for --${k}: ${bv}`, `--${k}`); f[k] = bv === "true"; }
    else f[k] = true;
   } else if (eq !== -1) rec(k, a.slice(eq + 1));
   else { if (i + 1 >= argv.length) bp(`Option --${k} requires a value.`, `--${k}`); rec(k, argv[++i]); }
   continue;
  }
  if (a.startsWith("-")) err2(`Unknown flag ${a}.`, "unknown_parameter", a, suggest(a, ["-h", "-v", "--help", "--version"], 3), 'Use --flags or "-" for stdin.');
  pos.push(a);
 }
 if (!f.help && !f.version && rawCmd && rawCmd !== "help" && !canon) {
  const sugs = suggest(rawCmd, ALL_CMDS, 3);
  err2(`Unknown command: ${rawCmd}.`, "unknown_command", "command", sugs, sugs.length ? `Did you mean: ${sugs.join(", ")}?` : 'Run "scicontext --help".');
 }
 return { f, pos, canon };
}

const normUrl = (r, fb) => String(r || fb || "").trim().replace(/\/+$/, "");
const csv = (v) => { if (v == null || v === "") return undefined; const a = (isArr(v) ? v : [v]).flatMap((x) => String(x).split(",")).map((s) => s.trim()).filter(Boolean); return a.length ? a : undefined; };
const parseLimit = (f, fb = 10) => { const r = f.limit ?? f.top ?? f["top-k"]; if (r === undefined) return fb; const n = Number.parseInt(String(r), 10); if (!Number.isFinite(n) || n < 1) bp(`Invalid --limit value: ${r}`, "limit"); return n; };
const parseIntF = (v, n) => { if (v === undefined) return undefined; const x = Number.parseInt(String(v), 10); if (!Number.isFinite(x) || x < 0) bp(`Invalid --${n} value: ${v}`, n); return x; };
const parsePubBefore = (v) => { if (v === undefined) return undefined; const s = String(v).trim(); if (!DATE_RE.test(s)) bp(`Invalid --published-before: ${s}. Expected YYYY-MM-DD.`, "published_before"); return s; };
const bs = (v) => (v ? "true" : undefined);
const qMap = (f, ks = [], bks = []) => {
 const o = {};
 for (const k of ks) if (f[k] !== undefined) o[k.replace(/-/g, "_")] = f[k];
 for (const k of bks) if (f[k]) o[k.replace(/-/g, "_")] = "true";
 return o;
};
const maskKey = (k) => (!k ? "(none / anonymous)" : k.length <= 12 ? `${k.slice(0, 4)}****` : `${k.slice(0, 10)}...${k.slice(-4)}`);
const printJson = (d) => process.stdout.write(`${jStr(d, null, 2)}\n`);
const warnAnon = (rt, f) => { if (!rt.apiKey && !f.json && !f["dry-run"]) errOut(`${clr.dim("[scicontext]", process.stderr)} Anonymous mode (rate-limited). Run: npx scicontext login\n`); };

function validateKey(raw) {
 const k = stripCtrl(raw ?? "").trim();
 if (/^bearer(?:\s|:|$)/i.test(k)) bp("Do not include the 'Bearer ' prefix; paste only the API key (e.g. sc_live_...).", "api_key", "Strip 'Bearer ' and pass only the key.");
 if (!k) bp("API key cannot be empty.", "api_key");
 if (ENV_REF_RE.test(k)) bp(`API key looks like an unexpanded variable placeholder (${k}). Export the variable first or pass a literal key.`, "api_key");
 if (/\s/.test(k)) bp("API key must not contain whitespace.", "api_key");
 return k;
}

function readSrc(spec, label = "input") {
 if (spec === "-") { try { return rf(0, "utf8"); } catch (e) { bp(`Failed reading ${label} from stdin: ${e.message}`, label); } }
 if (spec.startsWith("@")) { const p = spec.slice(1); if (!p) bp(`Missing path after @ for ${label}.`, label); try { return rf(pr(p), "utf8"); } catch (e) { bp(`Cannot read ${label} file "${p}": ${e.message}`, label); } }
 return null;
}

function collectIds(f, pos) {
 const out = [...(isArr(f.id) ? f.id : [])].map((x) => String(x).trim()).filter(Boolean);
 for (const arg of pos) {
  const src = readSrc(arg, "ids");
  if (src === null) { if (String(arg).trim()) out.push(String(arg).trim()); continue; }
  const t = src.trim(); if (!t) continue;
  if (t.startsWith("[")) { let arr; try { arr = jParse(t); } catch { bp("Invalid JSON array in IDs input.", "ids"); } if (!isArr(arr)) bp("JSON IDs input must be an array.", "ids"); out.push(...arr.map((x) => String(x).trim()).filter(Boolean)); }
  else out.push(...t.split(/\r?\n/).flatMap((l) => { const s = l.trim(); return !s || s.startsWith("#") ? [] : s.split(/\s+/); }).filter(Boolean));
 }
 return out;
}

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const unwrap = (p) => p && typeof p === "object" && !isArr(p) && hasOwn(p, "data") ? { data: p.data, missing: isArr(p.missing) ? p.missing : null, meta: p.meta && typeof p.meta === "object" ? p.meta : {} } : { data: p, missing: null, meta: {} };
const pickList = (d, ks) => { if (isArr(d)) return d; if (d && typeof d === "object") for (const k of ks) if (isArr(d[k])) return d[k]; return []; };
function readCfg(p, q = false) { if (!ex(p)) return {}; try { const x = jParse(rf(p, "utf8")); return x && typeof x === "object" && !isArr(x) ? x : {}; } catch (e) { if (!q) errOut(`[scicontext] Warning: could not parse ${p}: ${e.message}\n`); return {}; } }

function resolveRuntime(f) {
 const homeDir = pr(f.home || process.env.SCICONTEXT_HOME || os.homedir()), configDir = pj(homeDir, ".scicontext"), configPath = pj(configDir, "config.json");
 const saved = readCfg(configPath, !!f.json), fk = f["api-key"] ?? f.key, ek = process.env.SCICONTEXT_API_KEY;
 const keySource = fk !== undefined ? "flag" : (ek !== undefined ? "env" : (saved.api_key ? "config" : "anonymous"));
 const rawKey = String(fk !== undefined ? fk : (ek ?? saved.api_key ?? "")).trim();
 if (rawKey && ENV_REF_RE.test(rawKey)) bp(`API key looks like an unexpanded variable placeholder (${rawKey}). Export the variable first or pass a literal key.`, "api_key");
 let timeoutMs = DEF_TIMEOUT;
 if (f.timeout !== undefined) { const s = Number(f.timeout); if (!Number.isFinite(s) || s <= 0) bp(`Invalid --timeout: ${f.timeout}`, "timeout"); timeoutMs = Math.round(s * 1000); }
 return { homeDir, configDir, configPath, keySource, apiKey: rawKey || null, apiUrl: normUrl(f.url ?? f["api-url"] ?? process.env.SCICONTEXT_API_URL ?? saved.api_url, API_URL), mcpUrl: normUrl(f["mcp-url"] ?? process.env.SCICONTEXT_MCP_URL ?? saved.mcp_url, MCP_URL), timeoutMs, idemKey: f["idempotency-key"] ? String(f["idempotency-key"]).trim() : null };
}

function parseRetryMs(hdr, bodyVal) {
 const raw = hdr ?? bodyVal; if (raw == null || raw === "") return null;
 const n = Number(String(raw).trim()); if (Number.isFinite(n) && n >= 0) return Math.round(n * 1000);
 const dt = Date.parse(String(raw).trim()); return Number.isFinite(dt) ? Math.max(0, dt - Date.now()) : null;
}

function netErr(err, prefix) {
 const c = String(err?.cause?.code || err?.code || ""), n = err?.name || "";
 const h = (n === "TimeoutError" || n === "AbortError" || c === "ETIMEDOUT") ? "Timed out." : (c === "ENOTFOUND" || c === "EAI_AGAIN") ? "DNS failed." : c === "ECONNREFUSED" ? "Connection refused." : (c.includes("CERT") || c.includes("SSL") || c === "UNABLE_TO_VERIFY_LEAF_SIGNATURE") ? "TLS error." : "";
 throw new CliError(`${prefix}: ${cl(err?.message || err)}${h ? ` (${h})` : ""}`, { exitCode: 1, code: n === "TimeoutError" ? "timeout" : "network_error", retryable: true, hint: h || null });
}

const HTTP_ST = {
 400: ["Request failed", "invalid_parameter", 2], 401: ["Authentication failed", "unauthorized", 3], 402: ["Insufficient credits", "insufficient_credits", 3],
 403: ["Access denied", "tier_required", 3], 404: ["Not found", "not_found", 1], 409: ["Conflict", "conflict", 1],
 410: ["Endpoint moved", "endpoint_moved", 1], 413: ["Request failed", "payload_too_large", 1], 429: ["Rate limit exceeded", "rate_limited", 1],
 503: ["Request failed", "service_unavailable", 1], 504: ["Request failed", "timeout", 1],
};

function apiErrorToCli(status, statusText, payload, headers) {
 const e = payload && typeof payload.error === "object" && payload.error ? payload.error : null;
 const [baseLbl, defCode, defExit] = HTTP_ST[status] || ["Request failed", "api_error", 1], code = e?.code || defCode;
 const msg = cl(e?.message ?? (typeof payload?.error === "string" ? payload.error : null) ?? payload?.detail ?? payload?.message ?? payload?.raw ?? statusText ?? `HTTP ${status}`);
 let hint = e?.hint ? cl(e.hint) : "";
 const reqId = e?.request_id || headers.get("x-request-id") || "", retryMs = parseRetryMs(headers.get("retry-after"), e?.retry_after_s ?? payload?.retry_after_seconds);
 const retrySec = retryMs !== null ? Math.ceil(retryMs / 1000) : null, cands = isArr(e?.candidates) ? e.candidates : [], succ = e?.details?.successor ? cl(e.details.successor) : "";
 const rl = String(headers.get("x-ratelimit-reason") || "").toLowerCase(), isDaily = code === "daily_quota_exceeded" || rl === "anonymous_daily_quota", isCred = status === 402 || code === "insufficient_credits";
 let action = null;
 if (e?.details?.action_url || e?.details?.recovery_command || status === 401 || isCred || isDaily) {
  const rawU = e?.details?.action_url ? cl(e.details.action_url) : (isCred ? `${WEB_URL}/settings/billing?from=credits` : `${WEB_URL}/settings/apikeys?from=quota&action=create`);
  const hasCmd = e?.details && hasOwn(e.details, "recovery_command");
  const cmd = hasCmd ? (e.details.recovery_command ? cl(e.details.recovery_command) : null) : (isCred ? null : "npx scicontext login");
  action = { url: rawU.startsWith("/") ? `${WEB_URL}${rawU}` : rawU, command: cmd, resume_hint: e?.details?.resume_hint ? cl(e.details.resume_hint) : 'Reply "continue" to your agent.' };
 }
 const parts = [`${isDaily ? "Daily quota exceeded" : baseLbl} (${status}${e?.code ? `, ${e.code}` : ""}): ${msg}`];
 if (status === 410 && succ) parts.push(`Successor: ${succ}`);
 if (retrySec !== null && !isDaily && (status === 429 || status === 503 || status === 504)) parts.push(`Retry after ${retrySec}s.`);
 if (cands.length) { const ns = cands.map((c) => cl(typeof c === "string" ? c : (c?.target_label || c?.label || c?.proof_id || c?.id || ""))).filter(Boolean); if (ns.length) parts.push(`Candidates: ${ns.join(", ")}`); }
 if (reqId) parts.push(`[request_id=${cl(reqId)}]`);
 if (!hint && status === 429 && !isDaily) hint = "Wait briefly or run: npx scicontext login";
 return new CliError(parts.join(" "), { exitCode: isDaily ? 3 : defExit, code, retryable: isDaily ? false : (e?.retryable ?? RETRYABLE.has(status)), retryAfterS: retrySec, param: e?.param ?? null, hint: hint || null, docsUrl: e?.docs_url || `${DOCS_ERR}#${code}`, suggestions: isArr(e?.suggestions) ? e.suggestions : [], candidates: cands, details: e?.details ?? null, requestId: reqId || null, action });
}

const parseBody = async (res) => { const t = await res.text(); if (!t) return null; try { return sanitize(jParse(t)); } catch { return { raw: stripCtrl(t) }; } };

function buildPlan(rt, method, pathname, { query = null, body = null, credits = 1 } = {}) {
 const url = new URL(`${rt.apiUrl}${pathname}`);
 if (query) for (const [k, v] of entries(query)) { if (v == null || v === "") continue; if (isArr(v)) for (const x of v) { if (x != null && x !== "") url.searchParams.append(k, String(x)); } else url.searchParams.set(k, String(v)); }
 const idemKey = rt.idemKey || `sc-${randomUUID()}`, headers = { Accept: "application/json", "User-Agent": `scicontext-cli/${VERSION}`, "Idempotency-Key": idemKey, ...(rt.apiKey ? { Authorization: `Bearer ${rt.apiKey}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) };
 return { url, headers, safeHeaders: { ...headers, ...(rt.apiKey ? { Authorization: `Bearer ${maskKey(rt.apiKey)}` } : {}) }, body, bodyStr: body ? jStr(body) : undefined, idemKey, credits };
}

function printDryRun(plan, method, f) {
 const out = { dry_run: true, method, url: plan.url.toString(), headers: plan.safeHeaders, body: plan.body ?? null, idempotency_key: plan.idemKey, estimated_worst_credits: plan.credits };
 if (f.json) return printJson(out);
 log(`[DRY-RUN] ${method} ${out.url}\nIdempotency-Key: ${out.idempotency_key}\nEstimated worst credits: ${out.estimated_worst_credits}\nHeaders: ${jStr(out.headers)}${out.body ? `\nBody: ${jStr(out.body)}` : ""}`);
}

async function apiRequest(rt, method, pathname, { query = null, body = null, credits = 1, flags = {} } = {}) {
 const plan = buildPlan(rt, method, pathname, { query, body, credits });
 if (flags["dry-run"]) return { __dry_run: true, plan, method };
 const max = method === "GET" ? 1 + MAX_RETRIES : 1;
 for (let i = 0; i < max; i += 1) {
  let res, payload;
  try { res = await fetch(plan.url, { method, headers: plan.headers, body: plan.bodyStr, signal: AbortSignal.timeout(rt.timeoutMs) }); } catch (err) { netErr(err, `Network error requesting ${plan.url}`); }
  try { payload = await parseBody(res); } catch (err) { netErr(err, `Failed reading response from ${plan.url}`); }
  if (!res.ok) {
   const e = payload?.error && typeof payload.error === "object" ? payload.error : null, rl = String(res.headers.get("x-ratelimit-reason") || "").toLowerCase();
   const noRetry = e?.retryable === false || e?.code === "daily_quota_exceeded" || rl === "anonymous_daily_quota";
   if (!noRetry && method === "GET" && RETRYABLE.has(res.status) && i < max - 1) {
    const rMs = parseRetryMs(res.headers.get("retry-after"), e?.retry_after_s ?? payload?.retry_after_seconds);
    if (rMs === null || rMs <= MAX_WAIT) { await new Promise((r) => setTimeout(r, Math.max(150 * 2 ** i, rMs ?? 0))); continue; }
   }
   throw apiErrorToCli(res.status, res.statusText, payload, res.headers);
  }
  return payload ?? {};
 }
 throw new CliError(`Request failed after ${max} attempts: ${plan.url}`, { exitCode: 1, code: "network_error", retryable: true });
}

async function callApi(rt, f, method, pathname, opts, render) {
 const p = await apiRequest(rt, method, pathname, { ...opts, flags: f });
 if (p.__dry_run) return printDryRun(p.plan, p.method, f);
 if (f.json) return printJson(p);
 const u = unwrap(p);
 return render(u.data, u.meta, u.missing, p);
}

function printMeta(m, f) {
 if (f.json || !m || typeof m !== "object") return;
 const bits = [], r = m.retrieval;
 if (r?.degraded_reason) bits.push(`retrieval=${cl(r.mode || "degraded")} (${cl(r.degraded_reason)})`);
 else if (r?.match_mode === "or_fallback") bits.push(`retrieval=${cl(r.mode || "lexical_only")} (or_fallback)`);
 else if (r?.mode && r.mode !== "hybrid") bits.push(`retrieval=${cl(r.mode)}`);
 if (isArr(m.notices) && m.notices.length) bits.push(`notices=${m.notices.map((n) => cl(n)).join(",")}`);
 if (m.truncated) bits.push("truncated=true");
 if (m.replayed) bits.push("replayed=true");
 if (m.usage) bits.push(`usage=charged:${m.usage.charged ?? 0}/remaining:${m.usage.unlimited ? "unlimited" : (m.usage.remaining ?? "—")}`);
 if (m.page?.has_more && m.page?.next_cursor) bits.push(`next_cursor=${cl(m.page.next_cursor)}`);
 if (bits.length) log(clr.dim(`[meta] ${bits.join(" | ")}`));
}

const arrJoin = (a, sep = ", ") => a.map((x) => cl(x)).join(sep);
const renderBatch = (items, emptyMsg, fmtFn, m, ms, f) => {
 if (!items.length) log(emptyMsg); else items.forEach((it, i) => { if (i) log(""); fmtFn(it); });
 printMissing(ms); printMeta(m, f);
};

const printMissing = (ms) => { if (isArr(ms) && ms.length) { log(`\nMissing (${ms.length}):`); for (const m of ms) log(`- ${cl(m.requested_id || m.id || "unknown")}: ${cl(m.reason || "not_found")}`); } };

async function runList(rt, f, pathname, query, ks, emptyMsg, renderRow) {
 warnAnon(rt, f);
 await callApi(rt, f, "GET", pathname, { query, credits: 1 }, (d, m) => { const items = pickList(d, ks); if (!items.length) log(emptyMsg); else items.forEach(renderRow); printMeta(m, f); });
}

const paging = (f, cur = true) => ({ ...(cur ? { cursor: f.cursor } : {}), fields: f.fields, max_tokens: parseIntF(f["max-tokens"], "max-tokens") });

function atomicWrite(target, content, mode) {
 mkd(pd(target), { recursive: true });
 const tmp = pj(pd(target), `.${pbase(target)}.${process.pid}.${Date.now()}.tmp`);
 wf(tmp, content, mode !== undefined ? { mode } : undefined);
 if (mode !== undefined) chm(tmp, mode);
 rnm(tmp, target);
 if (mode !== undefined) chm(target, mode);
}

function saveConfig(rt, key) {
 const cfg = { ...readCfg(rt.configPath, true), ...(key ? { api_key: key } : {}), api_url: rt.apiUrl, mcp_url: rt.mcpUrl, updated_at: new Date().toISOString() };
 mkd(rt.configDir, { recursive: true, mode: 0o700 });
 atomicWrite(rt.configPath, `${jStr(cfg, null, 2)}\n`, 0o600);
}

async function verifyKey(rt, key) {
 const d = unwrap(await apiRequest({ ...rt, apiKey: key }, "GET", "/v1/account", { credits: 0 })).data || {};
 const cr = d.unlimited ? "unlimited credits" : (d.credits_remaining != null ? `${d.credits_remaining} credits` : (d.daily_remaining != null ? `${d.daily_remaining} credits` : "credits N/A"));
 return { data: d, tier: cl(d.tier || "free"), credits: cr };
}

const envDir = (name, fb, home) => { const v = process.env[name]?.trim(); return !v ? fb : (v.startsWith("~/") ? pj(home, v.slice(2)) : pr(v)); };
const vscodeDir = (home) => { const d = pr(home) === pr(os.homedir()); return process.platform === "darwin" ? pj(home, "Library", "Application Support", "Code", "User") : process.platform === "win32" ? pj((d && process.env.APPDATA) || pj(home, "AppData", "Roaming"), "Code", "User") : pj((d && process.env.XDG_CONFIG_HOME) || pj(home, ".config"), "Code", "User"); };
const escToml = (s) => String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
const tomlBlock = (name, url, auth) => `[mcp_servers.${name}]\nurl = "${escToml(url)}"\n${auth ? `\n[mcp_servers.${name}.http_headers]\nAuthorization = "Bearer ${escToml(auth)}"\n` : ""}`;

const tomlHdr = (n) => new RegExp(`^\\[mcp_servers\\.${n.replace(/\./g, "\\.")}\\][ \\t]*(?:#.*)?\\r?$`, "m");
function mergeToml(existing, name, url, auth) {
 const blk = tomlBlock(name, url, auth), hm = existing.match(tomlHdr(name));
 if (!hm) return existing ? `${existing}${existing.endsWith("\n") ? "\n" : "\n\n"}${blk}` : blk;
 const idx = hm.index, hLen = hm[0].length, sub = `[mcp_servers.${name}.`, rest = existing.slice(idx + hLen); let end = rest.length;
 for (const m of rest.matchAll(/^\[/gm)) { const nl = rest.indexOf("\n", m.index); if (!rest.slice(m.index, nl === -1 ? undefined : nl).startsWith(sub)) { end = m.index; break; } }
 const before = existing.slice(0, idx).replace(/\n+$/, ""), after = existing.slice(idx + hLen + end).replace(/^\n+/, "");
 return `${before ? `${before}\n\n` : ""}${blk}${after ? `\n${after}` : ""}`;
}

function mergeJson(target, key, entry) {
 let base = {};
 if (ex(target)) {
  const raw = rf(target, "utf8").trim();
  if (raw) { try { const p = jParse(raw); if (!p || typeof p !== "object" || isArr(p)) return { ok: false, reason: "Existing JSON root is not an object" }; base = p; } catch (e) { return { ok: false, reason: `JSON parse error: ${e.message}` }; } }
 }
 const prev = base[key] && typeof base[key] === "object" && !isArr(base[key]) ? base[key] : {};
 return { ok: true, content: `${jStr({ ...base, [key]: { ...prev, scicontext: entry } }, null, 2)}\n` };
}

function hostDefs(home, proj) {
 const vs = vscodeDir(home), clEnv = !!process.env.CLAUDE_CONFIG_DIR?.trim(), clDir = envDir("CLAUDE_CONFIG_DIR", pj(home, ".claude"), home);
 const clG = clEnv ? pj(clDir, ".claude.json") : pj(home, ".claude.json"), cxDir = envDir("CODEX_HOME", pj(home, ".codex"), home);
 const curG = pj(home, ".cursor", "mcp.json"), cxG = pj(cxDir, "config.toml"), wsD = pj(home, ".codeium", "windsurf"), wsG = pj(wsD, "mcp_config.json");
 const clnD = pj(vs, "globalStorage", "saoudrizwan.claude-dev"), agD = pj(home, ".gemini", "config"), agG = pj(agD, "mcp_config.json"), gemG = pj(home, ".gemini", "settings.json");
 const any = (...ps) => ps.some(ex), http = (u, a, k = "url", t = k === "url" ? "http" : undefined) => ({ ...(t ? { type: t } : {}), [k]: u, ...(a ? { headers: { Authorization: `Bearer ${a}` } } : {}) });
 const H = (name, gPath, pPath, envRef, detect, entry, key = "mcpServers", fmt = "json") => ({ name, fmt, key, gPath, pPath, envRef, detect, entry });
 return {
  claude: H("Claude Code", clG, pj(proj, ".mcp.json"), "${SCICONTEXT_API_KEY}", () => any(clG, clDir), (u, a) => http(u, a)),
  cursor: H("Cursor", curG, pj(proj, ".cursor", "mcp.json"), "${env:SCICONTEXT_API_KEY}", () => any(curG, pj(home, ".cursor")), (u, a) => http(u, a)),
  codex: H("Codex", cxG, pj(proj, ".codex", "config.toml"), "${SCICONTEXT_API_KEY}", () => any(cxG, cxDir), (u, a) => ({ url: u, ...(a ? { http_headers: { Authorization: `Bearer ${a}` } } : {}) }), "mcp_servers", "toml"),
  windsurf: H("Windsurf", wsG, null, null, () => any(wsG, wsD), (u, a) => http(u, a, "serverUrl")),
  cline: H("Cline", pj(clnD, "settings", "cline_mcp_settings.json"), null, null, () => ex(clnD), (u, a) => http(u, a, "url", "streamableHttp")),
  antigravity: H("Antigravity", agG, null, null, () => any(agG, agD), (u, a) => http(u, a, "serverUrl")),
  gemini: H("Gemini CLI", gemG, pj(proj, ".gemini", "settings.json"), "${SCICONTEXT_API_KEY}", () => ex(gemG) || (ex(pj(home, ".gemini")) && !ex(agD)), (u, a) => http(u, a, "httpUrl")),
  vscode: H("VS Code", pj(vs, "mcp.json"), pj(proj, ".vscode", "mcp.json"), "${env:SCICONTEXT_API_KEY}", () => any(pj(vs, "mcp.json"), pj(vs, "settings.json"), pj(home, ".vscode")), (u, a) => http(u, a), "servers"),
 };
}

const writeHostEntry = (id, d, mcpUrl, apiKey, scope, dryRun) => {
 const target = scope === "project" ? d.pPath : d.gPath, wAuth = scope === "project" ? d.envRef : apiKey;
 const sAuth = scope === "project" ? d.envRef : (apiKey ? maskKey(apiKey) : (dryRun ? "<YOUR_SCICONTEXT_API_KEY>" : null));
 const snippet = d.fmt === "toml" ? tomlBlock("scicontext", mcpUrl, sAuth) : { [d.key]: { scicontext: d.entry(mcpUrl, sAuth) } };
 let status = dryRun ? "dry_run" : "written", note = scope === "global_fallback" ? `${d.name} has no project config; using global.` : (scope === "project" ? "Env-var ref only." : null);
 if (!dryRun) {
  const mode = scope === "project" ? 0o644 : 0o600;
  if (d.fmt === "toml") { mkd(pd(target), { recursive: true }); wf(target, mergeToml(ex(target) ? rf(target, "utf8") : "", "scicontext", mcpUrl, wAuth), { mode }); if (scope !== "project") chm(target, 0o600); }
  else { const m = mergeJson(target, d.key, d.entry(mcpUrl, wAuth)); if (!m.ok) { status = "manual_required"; note = m.reason; } else { mkd(pd(target), { recursive: true }); wf(target, m.content, { mode }); if (scope !== "project") chm(target, 0o600); } }
 }
 return { host: id, display_name: d.name, scope, format: d.fmt, path: target, status, ...(note ? { note } : {}), snippet };
};

function getSkillPaths(rt, projMode, projDir) {
 const clDir = envDir("CLAUDE_CONFIG_DIR", pj(rt.homeDir, ".claude"), rt.homeDir);
 return projMode
  ? [pj(projDir, ".claude", "skills", "scicontext", "SKILL.md"), pj(projDir, ".agents", "skills", "scicontext", "SKILL.md")]
  : [pj(clDir, "skills", "scicontext", "SKILL.md"), pj(rt.homeDir, ".agents", "skills", "scicontext", "SKILL.md"), pj(rt.homeDir, ".gemini", "config", "skills", "scicontext", "SKILL.md")];
}

async function runSetup(rt, f, silent = false) {
 const dryRun = !!f["dry-run"], projMode = !!f.project, projDir = pr(f["project-dir"] || process.cwd()), skillSrc = pj(PKG_ROOT, "skills", "scicontext", "SKILL.md");
 if (!ex(skillSrc)) throw new CliError(`Bundled SKILL.md not found at ${skillSrc}`);
 const skillText = rf(skillSrc, "utf8"), defs = hostDefs(rt.homeDir, projDir), req = new Set((csv(f.host ?? f.agent) || []).map((h) => h.toLowerCase()));
 for (const h of keys(defs)) if (f[h]) req.add(h);
 if (f.all) req.add("all");
 const explicit = req.size > 0 || !!f["write-mcp"], detected = keys(defs).filter((h) => defs[h].detect() || (projMode && defs[h].pPath && ex(defs[h].pPath)));
 const hosts = req.has("all") ? keys(defs) : (req.size ? [...req] : (f["write-mcp"] ? ["cursor"] : detected));
 for (const h of hosts) if (!defs[h]) err2(`Unknown host: ${h}. Supported: ${keys(defs).join(", ")}, all`, "invalid_parameter", "host", suggest(h, [...keys(defs), "all"]));

 if ((f["api-key"] !== undefined || f.key !== undefined) && (!projMode || hosts.some((id) => !defs[id].pPath)) && !dryRun) { validateKey(f["api-key"] ?? f.key); await verifyKey(rt, rt.apiKey); }

 const skillPaths = getSkillPaths(rt, projMode, projDir), writeCfg = !projMode;
 if (!dryRun) { if (writeCfg) saveConfig(rt, rt.apiKey); for (const t of skillPaths) { mkd(pd(t), { recursive: true }); wf(t, skillText, "utf8"); } }

 const hostResults = [], manual = [];
 for (const id of hosts) { const d = defs[id], r = writeHostEntry(id, d, rt.mcpUrl, rt.apiKey, projMode ? (!d.pPath ? "global_fallback" : "project") : "global", dryRun); if (r.status === "manual_required") manual.push(r); hostResults.push(r); }
 if (silent) return { hosts: hostResults, skillPaths };

 const masked = rt.apiKey ? maskKey(rt.apiKey) : null, notice = (!explicit && !hosts.length) ? `No installed MCP host detected. Run: npx scicontext setup --host <${keys(defs).join("|")}|all>` : null;
 const snips = (dryRun || !hostResults.length || manual.length) ? {
  claude_code_command: `claude mcp add --transport http scicontext ${rt.mcpUrl}${masked ? ` --header "Authorization: Bearer ${masked}"` : ""}`,
  mcp_config_snippet: { mcpServers: { scicontext: { type: "http", url: rt.mcpUrl, ...(masked || dryRun ? { headers: { Authorization: `Bearer ${masked || "<YOUR_SCICONTEXT_API_KEY>"}` } } : {}) } } },
  codex_toml_snippet: tomlBlock("scicontext", rt.mcpUrl, masked || "<YOUR_SCICONTEXT_API_KEY>"),
 } : null;
 for (const w of manual) errOut(`[scicontext] Left ${shorten(w.path, rt.homeDir)} untouched (${w.note}). Add:\n${typeof w.snippet === "string" ? w.snippet : jStr(w.snippet, null, 2)}\n`);
 if (f.json) return printJson({ dry_run: dryRun, project: projMode, auto_detected: !explicit, detected_hosts: detected, ...(notice ? { notice } : {}), config_path: writeCfg ? rt.configPath : null, config_mode: writeCfg ? "0600" : null, api_url: rt.apiUrl, mcp_url: rt.mcpUrl, authenticated: !!rt.apiKey, api_key_masked: masked, skill_paths: skillPaths, hosts: hostResults, ...snips });

 log(`${dryRun ? "[DRY-RUN] " : ""}${clr.green("✓")} SciContext setup complete.\n${writeCfg ? `- Config (0600, ${rt.apiKey ? "saved" : "anon"}): ${shorten(rt.configPath, rt.homeDir)}` : `- Project: ${shorten(projDir, rt.homeDir)} (no plaintext key)`}\n- API: ${rt.apiUrl} | MCP: ${rt.mcpUrl} | Key: ${maskKey(rt.apiKey)}`);
 for (const t of skillPaths) log(`- Skill: ${shorten(t, rt.homeDir)}`);
 if (hostResults.length) for (const h of hostResults) log(`- Host [${h.host}] (${h.status === "manual_required" ? "MANUAL" : h.scope}): ${shorten(h.path, rt.homeDir)}${h.note ? ` — ${h.note}` : ""}`);
 else if (notice) log(`- Hosts: none auto-detected. ${notice}`);
 if (snips) log(`\nClaude Code:\n  ${snips.claude_code_command}\n\nCursor / MCP JSON:\n${jStr(snips.mcp_config_snippet, null, 2)}\n\nCodex TOML:\n${snips.codex_toml_snippet}`);
}

const cmdSetup = (rt, f) => runSetup(rt, f);

function readHidden(prompt) {
 return new Promise((resolve, reject) => {
  const s = process.stdin, wasRaw = !!s.isRaw; errOut(prompt); let buf = ""; s.setRawMode(true); s.resume(); s.setEncoding("utf8");
  const done = (err, val) => { s.removeListener("data", onD); try { s.setRawMode(wasRaw); } catch {} s.pause(); errOut("\n"); err ? reject(err) : resolve(val); };
  const onD = (ch) => { for (const c of ch) { if (c === "\u0003") return done(new CliError("Login cancelled.", { exitCode: 1, code: "cancelled" })); if (c === "\r" || c === "\n") return done(null, buf); if (c === "\u007f" || c === "\b") buf = buf.slice(0, -1); else if (c >= " ") buf += c; } };
  s.on("data", onD);
 });
}

async function cmdLogin(rt, f, pos) {
 let raw = "";
 if (pos[0] === "-") raw = readSrc("-", "api_key");
 else if (pos.length) raw = pos.join(" ");
 else if (f["api-key"] !== undefined || f.key !== undefined) raw = String(f["api-key"] ?? f.key);
 else if (f["dry-run"]) return printDryRun(buildPlan({ ...rt, apiKey: rt.apiKey || "<YOUR_SCICONTEXT_API_KEY>" }, "GET", "/v1/account", { credits: 0 }), "GET", f);
 else if (process.stdin.isTTY) raw = await readHidden("Paste SciContext API key (hidden): ");
 else bp("No API key provided on non-interactive stdin.", "api_key", "Run interactively or pass `-` via stdin: npx scicontext login -");

 const key = validateKey(raw);
 if (f["dry-run"]) return printDryRun(buildPlan({ ...rt, apiKey: key }, "GET", "/v1/account", { credits: 0 }), "GET", f);
 const v = await verifyKey(rt, key);
 saveConfig(rt, key);

 const defs = hostDefs(rt.homeDir, process.cwd()), configured = entries(defs).filter(([id, d]) => inspectHost(id, d, rt.mcpUrl).configured), updated = [];
 let autoSetup = false;
 if (configured.length) { for (const [id, d] of configured) if (writeHostEntry(id, d, rt.mcpUrl, key, "global", false).status === "written") updated.push(id); }
 else { autoSetup = true; for (const h of (await runSetup({ ...rt, apiKey: key }, { home: rt.homeDir }, true)).hosts) if (h.status === "written") updated.push(h.host); }

 if (f.json) return printJson({ ok: true, tier: v.tier, credits_remaining: v.data.unlimited ? "unlimited" : (v.data.credits_remaining ?? v.data.daily_remaining ?? null), config_path: rt.configPath, config_mode: "0600", updated_hosts: updated, auto_setup: autoSetup });
 log(`${clr.green("✓")} Verified (${v.tier}, ${v.credits}) & saved to ${shorten(rt.configPath, rt.homeDir)}\nReturn to your AI agent and reply "continue".`);
}

function inspectHost(id, d, mcpUrl) {
 const inst = d.detect();
 if (!ex(d.gPath)) return { host: id, name: d.name, installed: inst, configured: false, valid: true, path: d.gPath, status: inst ? "not_configured" : "not_installed" };
 const raw = rf(d.gPath, "utf8");
 if (d.fmt === "toml") {
  const hm = raw.match(tomlHdr("scicontext"));
  if (!hm) return { host: id, name: d.name, installed: true, configured: false, valid: true, path: d.gPath, status: "not_configured" };
  const sub = raw.slice(hm.index), next = sub.slice(1).search(/^\[(?!mcp_servers\.scicontext\.)/m), blk = next === -1 ? sub : sub.slice(0, next + 1);
  const u = blk.match(/^\s*url\s*=\s*"([^"]+)"/m)?.[1] || null, bad = ["transport", "bearer_token_env_var"].filter((k) => new RegExp(`^\\s*${k}\\s*=`, "m").test(blk)), ok = normUrl(u, "") === mcpUrl && !bad.length;
  return { host: id, name: d.name, installed: true, configured: true, valid: ok, path: d.gPath, url: u, ...(bad.length ? { warnings: [`Unsupported Codex keys: ${bad.join(", ")}`] } : {}), status: ok ? "ok" : "misconfigured" };
 }
 try {
  const e = jParse(raw)?.[d.key]?.scicontext;
  if (!e) return { host: id, name: d.name, installed: true, configured: false, valid: true, path: d.gPath, status: "not_configured" };
  const u = e.url || e.serverUrl || e.httpUrl || null, ok = normUrl(u, "") === mcpUrl;
  return { host: id, name: d.name, installed: true, configured: true, valid: ok, path: d.gPath, url: u, status: ok ? "ok" : "misconfigured" };
 } catch (err) { return { host: id, name: d.name, installed: true, configured: false, valid: false, path: d.gPath, status: "unparseable", error: err.message }; }
}

async function cmdDoctor(rt, f) {
 const defs = hostDefs(rt.homeDir, pr(f["project-dir"] || process.cwd())), tag = (ok) => ok ? clr.green("PASS") : clr.red("FAIL");
 if (f["dry-run"]) {
  const hosts = entries(defs).map(([id, d]) => inspectHost(id, d, rt.mcpUrl));
  const reqs = ["/healthz", "/v1/account", "/v1/stats"].map((p) => ({ method: "GET", url: `${rt.apiUrl}${p}`, headers: buildPlan(rt, "GET", p, { credits: 0 }).safeHeaders }));
  return f.json ? printJson({ dry_run: true, requests: reqs, hosts }) : log(`[DRY-RUN] scicontext doctor\n- Probes: ${reqs.map((r) => r.url).join(", ")} (0 credits)\n- Hosts scanned: ${hosts.length}`);
 }
 const probe = async (p) => { const t0 = performance.now(); try { return { ok: true, ms: Math.round(performance.now() - t0), res: await apiRequest(rt, "GET", p, { credits: 0 }) }; } catch (e) { return { ok: false, ms: Math.round(performance.now() - t0), err: e }; } };
 const [hz, ac, st] = await Promise.all(["/healthz", "/v1/account", "/v1/stats"].map(probe));
 const fail = (r, extra = {}) => ({ ok: false, ...extra, exitCode: r.err.exitCode || 1, code: r.err.code || "api_error", error: r.err.message });
 const hzUrl = `${rt.apiUrl}/healthz`, healthz = hz.ok ? { ok: true, latency_ms: hz.ms, url: hzUrl, data: hz.res } : { ok: false, latency_ms: hz.ms, url: hzUrl, error: hz.err.message, code: hz.err.code || "network_error" };
 const acD = ac.ok ? unwrap(ac.res).data : null, stD = st.ok ? unwrap(st.res).data : null;
 const account = ac.ok ? { ok: true, tier: acD?.tier || (rt.apiKey ? "unknown" : "anonymous"), credits_remaining: acD?.unlimited ? "unlimited" : (acD?.credits_remaining ?? null), rpm_limit: acD?.rpm_limit ?? acD?.rpm ?? null } : fail(ac);
 const stats = st.ok ? { ok: true, works: stD?.works ?? 0, propositions: stD?.propositions ?? 0, dataset_version: stD?.dataset_version || null } : fail(st);
 const cfgEx = ex(rt.configPath), cfgMode = cfgEx ? (() => { try { return `0${(fstat(rt.configPath).mode & 0o777).toString(8)}`; } catch { return null; } })() : null;
 const hosts = entries(defs).map(([id, d]) => inspectHost(id, d, rt.mcpUrl));
 const report = { ok: healthz.ok && account.ok && stats.ok, api_url: rt.apiUrl, mcp_url: rt.mcpUrl, checks: { healthz, auth: { key_source: rt.keySource, api_key_masked: maskKey(rt.apiKey), config_exists: cfgEx, config_path: rt.configPath, config_mode: cfgMode, mode_ok: !cfgMode || cfgMode === "0600", account }, hosts, stats } };
 if (f.json) printJson(report);
 else {
  log(`SciContext Doctor (${rt.apiUrl})\n[${tag(healthz.ok)}] /healthz: ${healthz.ok ? `ok (${healthz.latency_ms} ms)` : cl(healthz.error)}\n[${tag(account.ok)}] Auth (${rt.keySource}, ${maskKey(rt.apiKey)}): ${account.ok ? `tier=${cl(account.tier)}, credits=${account.credits_remaining ?? "—"}, rpm=${account.rpm_limit ?? "—"}` : cl(account.error)}`);
  if (cfgEx && cfgMode && cfgMode !== "0600") log(`[${clr.yellow("WARN")}] ${shorten(rt.configPath, rt.homeDir)} mode ${cfgMode}; expected 0600.`);
  const act = hosts.filter((h) => h.installed || h.configured);
  if (!act.length) log("[INFO] MCP Hosts: none detected. Run: npx scicontext setup --host <name>");
  else for (const h of act) log(`[${h.status === "ok" ? clr.green("PASS") : (h.status === "not_configured" ? clr.yellow("WARN") : clr.red("FAIL"))}] Host ${h.host} (${h.status}): ${shorten(h.path, rt.homeDir)}${h.warnings?.length ? ` — ${h.warnings.join("; ")}` : (h.error ? ` — ${h.error}` : "")}`);
  log(`[${tag(stats.ok)}] /v1/stats: ${stats.ok ? `works=${stats.works}, propositions=${stats.propositions}, dataset=${cl(stats.dataset_version || "n/a")}` : cl(stats.error)}`);
 }
 if (!healthz.ok || !stats.ok) process.exitCode = 1; else if (!account.ok) process.exitCode = account.exitCode || 3;
}

function parseBibtex(text) {
 const out = [], cv = (v) => v.replace(/^\s*[{"]+|[}"]+\s*$/g, "").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
 const axRe = (s) => new RegExp(`(?:arxiv:\\s*|arxiv\\.org\\/(?:abs|pdf|e-print|src)\\/)${s ? "" : "?"}(\\d{4}\\.\\d{4,5}(?:v\\d+)?|[a-z-]+(?:\\.[a-z-]+)?\\/\\d{7}(?:v\\d+)?)`, "i");
 const nAx = (r, s = false) => String(r || "").match(axRe(s))?.[1] || null;
 for (let i = 0, n = text.length; i < n;) {
  const at = text.indexOf("@", i); if (at === -1) break;
  const hdr = text.slice(at + 1).match(/^([A-Za-z]+)\s*([{(])/); if (!hdr) { i = at + 1; continue; }
  const type = hdr[1].toLowerCase(), open = hdr[2], close = open === "{" ? "}" : ")";
  let j = at + 1 + hdr[0].length, d = 1, q = false;
  while (j < n && d > 0) { const c = text[j]; if (c === "\\" && j + 1 < n) { j += 2; continue; } if (c === '"') q = !q; else if (!q) { if (c === open || c === "{") d += 1; else if (c === close || c === "}") d -= 1; } j += 1; }
  i = j; if (type === "comment" || type === "preamble" || type === "string") continue;
  const body = text.slice(at + 1 + hdr[0].length, j - 1), cm = body.indexOf(","); if (cm === -1) continue;
  const ck = body.slice(0, cm).trim(), rawF = body.slice(cm + 1), fd = {};
  for (let k = 0; k < rawF.length;) {
   while (k < rawF.length && /[\s,]/.test(rawF[k])) k += 1;
   const eq = rawF.indexOf("=", k); if (eq === -1) break;
   const fn = rawF.slice(k, eq).trim().toLowerCase(); let p = eq + 1;
   while (p < rawF.length && /\s/.test(rawF[p])) p += 1;
   const st = p; let bd = 0, iq = false;
   while (p < rawF.length) { const c = rawF[p]; if (c === "\\" && p + 1 < rawF.length) { p += 2; continue; } if (c === '"') iq = !iq; else if (!iq) { if (c === "{") bd += 1; else if (c === "}") bd = Math.max(0, bd - 1); else if (c === "," && bd === 0) break; } p += 1; }
   if (fn) fd[fn] = cv(rawF.slice(st, p));
   k = p + 1;
  }
  const ax = ((!fd.archiveprefix || /arxiv/i.test(fd.archiveprefix) || /arxiv/i.test(fd.eprinttype || "")) ? nAx(fd.eprint) : null) || nAx(fd.arxiv) || nAx(fd.url, true) || nAx(fd.howpublished, true) || nAx(fd.note, true);
  const doi = (fd.doi || "").match(/(10\.\d{4,9}\/\S+)/i)?.[1]?.replace(/[.,;)]+$/, "") || null;
  out.push({ entry_type: type, citekey: ck, title: fd.title || "", year: fd.year || "", arxiv_id: ax, doi, lookup_id: ax ? `arxiv:${ax}` : (doi ? `doi:${doi}` : null) });
 }
 return out;
}
const pickClaims = (c) => isArr(c.propositions) && c.propositions.length ? c.propositions : (c.primary_claims || c.claims_toc || c.claims || []);

function isValidBatchId(id) {
 const s = String(id || "").trim();
 if (/^doi:10\.\d{4,9}\/\S+$/i.test(s)) return true;
 const m = s.match(/^arxiv:(\d{2})(\d{2})\.(\d{4,5})(?:v\d+)?$/i);
 if (m) { const yy = +m[1], mm = +m[2]; return mm >= 1 && mm <= 12 && yy >= 7 && yy <= 40 && m[3].length === (yy >= 15 ? 5 : 4); }
 const old = s.match(/^arxiv:([a-z-]+(?:\.[a-z-]+)?)\/(\d{2})(\d{2})\d{3}(?:v\d+)?$/i);
 return old ? (+old[3] >= 1 && +old[3] <= 12) : false;
}

async function cmdAuditBib(rt, f, pos) {
 const src = pos[0]; if (!src) bp(usage("audit-bib"), "file");
 const raw = readSrc(src, "BibTeX") ?? (() => { try { return rf(pr(src), "utf8"); } catch (e) { bp(`Cannot read BibTeX file "${src}": ${e.message}`, "file"); } })();
 const es = parseBibtex(raw); if (!es.length) bp("No BibTeX entries found in input.", "file");
 const detail = String(f.detail || "toc").toLowerCase();
 if (!["minimal", "toc", "full"].includes(detail)) bp(`Invalid --detail: ${detail}.`, "detail");

 const cap = { minimal: 100, toc: 50, full: 10 }[detail], div = { minimal: 20, toc: 10, full: 5 }[detail];
 const withIds = es.filter((e) => e.lookup_id), valid = withIds.filter((e) => isValidBatchId(e.lookup_id)), mal = withIds.filter((e) => !isValidBatchId(e.lookup_id)), noId = es.filter((e) => !e.lookup_id);
 const uniq = [...new Set(valid.map((e) => e.lookup_id))], chunks = [];
 for (let i = 0; i < uniq.length; i += cap) chunks.push(uniq.slice(i, i + cap));

 if (f["dry-run"]) {
  const reqs = chunks.map((ids) => { const p = buildPlan(rt, "POST", "/v1/works/batch", { body: { ids, detail }, credits: Math.ceil(ids.length / div) }); return { method: "POST", url: p.url.toString(), headers: p.safeHeaders, body: p.body, idempotency_key: p.idemKey, estimated_worst_credits: p.credits }; });
  const out = { dry_run: true, parsed_entries: es.length, with_identifiers: withIds.length, unique_lookup_ids: uniq.length, malformed_identifiers: mal.map((e) => ({ citekey: e.citekey, lookup_id: e.lookup_id })), no_identifier: noId.map((e) => e.citekey), estimated_worst_credits: reqs.reduce((s, r) => s + r.estimated_worst_credits, 0), requests: reqs };
  return f.json ? printJson(out) : log(`[DRY-RUN] audit-bib: ${es.length} entries (${uniq.length} valid, ${mal.length} malformed, ${noId.length} no-ID), ${reqs.length} call(s), est. credits: ${out.estimated_worst_credits}`);
 }

 warnAnon(rt, f);
 const fMap = new Map(), mSet = new Set();
 for (const ids of chunks) {
  const { data, missing } = unwrap(await apiRequest(rt, "POST", "/v1/works/batch", { body: { ids, detail }, credits: Math.ceil(ids.length / div) }));
  for (const it of pickList(data, ["works", "cards", "items"])) {
   const c = it?.card ?? it ?? {}, p = c.work ?? c.paper ?? c;
   if (it.requested_id) fMap.set(String(it.requested_id).toLowerCase(), it);
   if (p.work_id) fMap.set(String(p.work_id).toLowerCase(), it);
  }
  for (const m of missing || []) if (m?.requested_id) mSet.add(String(m.requested_id).toLowerCase());
 }

 const verified = [], missing = mal.map((e) => ({ citekey: e.citekey, lookup_id: e.lookup_id, title: e.title, reason: "malformed_id" })), warnings = []; let verMis = 0, assumpCnt = 0;
 for (const e of valid) {
  const hit = fMap.get(e.lookup_id.toLowerCase()) || fMap.get(e.lookup_id.replace(/v\d+$/i, "").toLowerCase());
  if (!hit) { missing.push({ citekey: e.citekey, lookup_id: e.lookup_id, title: e.title, reason: mSet.has(e.lookup_id.toLowerCase()) ? "not_found" : "unresolved" }); continue; }
  const c = hit?.card ?? hit ?? {}, p = c.work ?? c.paper ?? c, wid = p.work_id || hit.work_id || e.lookup_id;
  const iv = hit.indexed_version || p.indexed_version || null, reqV = e.arxiv_id?.match(/(v\d+)$/i)?.[1]?.toLowerCase() || null, vMis = !!(reqV && iv && reqV !== String(iv).toLowerCase());
  if (vMis) verMis += 1;
 const claims = pickClaims(c), notes = [];
  for (const x of claims) {
   const hasA = (isArr(x.assumptions) && x.assumptions.length) || !!x.regime; if (hasA) assumpCnt += 1;
   const ec = x.evidence_counts || {}, rc = (ec.refutes || 0) + (ec.disputes || 0) + (ec.narrows || 0);
   const warn = rc > 0 || ["refuted", "disputed", "narrowed"].includes(x.scope_status) || ["no_go", "counterexample", "obstruction"].includes(x.claim_kind);
   if (warn) warnings.push(`${e.citekey} (${wid}) ${x.claim_id || ""}: ${x.claim_kind || x.scope_status || "caution"}${rc ? ` (refutes/disputes/narrows=${rc})` : ""} — ${cl(x.one_liner || "", 120)}`);
   if (hasA || warn) notes.push({ claim_id: x.claim_id, claim_kind: x.claim_kind, scope_status: x.scope_status, assumptions: x.assumptions || [], regime: x.regime || null, caution: warn });
  }
  verified.push({ citekey: e.citekey, lookup_id: e.lookup_id, work_id: wid, title: p.title || e.title, indexed_version: iv, version_mismatch: vMis, claims_checked: claims.length, claim_notes: notes });
 }

 const report = { summary: { total_entries: es.length, with_identifiers: withIds.length, verified: verified.length, missing_or_ghost: missing.length, no_identifier: noId.length, version_mismatches: verMis, claims_with_assumptions_or_regime: assumpCnt, caution_warnings: warnings.length }, verified, missing, no_identifier: noId.map((e) => ({ citekey: e.citekey, title: e.title, year: e.year })), warnings };
 if (f.json) return printJson(report);
 const s = report.summary;
 log(`BibTeX Audit: ${s.total_entries} entries | verified=${s.verified} | missing=${s.missing_or_ghost} | no-ID=${s.no_identifier} | ver_mismatch=${s.version_mismatches} | assumptions=${s.claims_with_assumptions_or_regime} | cautions=${s.caution_warnings}`);
 if (verified.length) {
  log("\nVerified:");
  for (const v of verified) {
   log(`- [${cl(v.citekey)}] ${cl(v.work_id)}${v.indexed_version ? ` (indexed=${cl(v.indexed_version)})` : ""}${v.version_mismatch ? " [VERSION_MISMATCH]" : ""} — ${cl(v.title, 100)}`);
   for (const cn of v.claim_notes.slice(0, 3)) { const b = [cn.assumptions?.length ? `assumptions=[${arrJoin(cn.assumptions.map((a) => cl(a, 50)), "; ")}]` : "", cn.regime ? `regime=${cl(cn.regime, 50)}` : "", cn.caution ? `CAUTION(${cl(cn.scope_status || cn.claim_kind)})` : ""].filter(Boolean); if (b.length) log(`    * ${cl(cn.claim_id)}: ${b.join(" | ")}`); }
  }
 }
 if (missing.length) { log(`\nMissing (${missing.length}):`); for (const m of missing) log(`- [${cl(m.citekey)}] ${cl(m.lookup_id)} (${m.reason}) — ${cl(m.title, 100)}`); }
 if (noId.length) { log(`\nNo ID (${noId.length}):`); for (const u of noId) log(`- [${cl(u.citekey)}] ${cl(u.title, 100)} -> scicontext resolve "${cl(u.title, 80)}"`); }
 if (warnings.length) { log(`\nCautions (${warnings.length}):`); for (const w of warnings) log(`- ${w}`); }
}

const cmdAccount = (rt, f) => callApi(rt, f, "GET", "/v1/account", { credits: 0 }, (d, m) => {
 log(`Tier: ${cl(d?.tier || (rt.apiKey ? "unknown" : "anonymous"))}`);
 if (d?.label || d?.key_prefix) log(`Account: ${cl(d.label || "")} (${cl(d.key_prefix || maskKey(rt.apiKey))})`.trim());
 log(`Credits: ${d?.unlimited ? "unlimited" : (d?.credits_remaining ?? d?.daily_remaining ?? "—")} remaining (limit: ${d?.unlimited ? "unlimited" : (d?.monthly_credits ?? d?.daily_limit ?? "—")}) | Rate limit: ${d?.rpm_limit ?? d?.rpm ?? "—"} RPM`);
 if (d?.limits) log(`Batch limits: works(minimal=${d.limits.works_batch_minimal ?? "—"}, toc=${d.limits.works_batch_toc ?? "—"}, full=${d.limits.works_batch_full ?? "—"}) | claims=${d.limits.claims_batch ?? "—"}`);
 if (d?.features) log(`Features: similar_full_matches=${!!d.features.similar_full_matches}`);
 if (d?.upgrade_hint) log(`Hint: ${cl(d.upgrade_hint)}`); else warnAnon(rt, f);
 printMeta(m, f);
});

const cmdStats = (rt, f) => callApi(rt, f, "GET", "/v1/stats", { credits: 0 }, (d, m) => {
 log(`Status: ${cl(d?.status || "ok")} (API v${cl(d?.api_version || "1")})\nWorks: ${d?.works ?? 0} (tier2+: ${d?.tier2_plus ?? 0}) | Propositions: ${d?.propositions ?? 0} | Derivations: ${d?.derivations ?? 0}`);
 if (d?.dataset_version) log(`Dataset version: ${cl(d.dataset_version)}`);
 printMeta(m, f);
});

async function cmdWorksSearch(rt, f, pos) {
 const multi = (isArr(f.query) ? f.query : []).map((q) => String(q).trim()).filter(Boolean);
 if (f.queries !== undefined) {
  const r = String(f.queries).trim();
  if (r.startsWith("[")) { let a; try { a = jParse(r); } catch { bp("Invalid JSON array for --queries.", "queries"); } if (!isArr(a)) bp("--queries must be a JSON array.", "queries"); multi.push(...a.map((q) => String(q).trim()).filter(Boolean)); }
  else multi.push(...r.split(",").map((q) => q.trim()).filter(Boolean));
 }
 const posQ = pos.join(" ").trim(), isB = multi.length > 1 || (multi.length >= 1 && f.queries !== undefined), sQ = multi[0] || posQ;
 if (!isB && !sQ) bp(usage("resolve"), "query");
 warnAnon(rt, f);
 const rawSort = String(f.sort || "balanced").toLowerCase();
 const cm = { ...qMap(f, [DI, "categories", "since", "min-content-tier", "min-grade", "detail"]), sort: rawSort === "relevance" ? "balanced" : rawSort, limit: parseLimit(f, 10), published_before: parsePubBefore(f[PB]), published_only: f["published-only"] ? true : undefined, enriched_only: f["enriched-only"] ? true : undefined, has_formal_proof: f["has-formal-proof"] ? true : undefined, ...paging(f) };
 const body = isB ? { queries: posQ ? [posQ, ...multi] : multi } : null, query = isB ? null : { query: sQ };
 for (const [k, v] of entries(cm)) if (v != null && v !== "") { if (isB) body[k] = k === "fields" || k === "categories" ? csv(v) : v; else query[k] = typeof v === "boolean" ? String(v) : v; }

 await callApi(rt, f, isB ? "POST" : "GET", "/v1/works/search", isB ? { body, credits: body.queries.length } : { query, credits: 1 }, (d, m) => {
  const items = pickList(d, ["works", "papers", "hits"]);
  if (!items.length) log("No matching papers found.");
  else items.forEach((p, i) => {
   const ft = p.fulltext_available === true ? ", fulltext" : (p.fulltext_available === false ? ", redacted" : "");
   log(`${i + 1}. [${cl(p.quality_grade || "unrated")}] ${cl(p.work_id || p.paper_id)} (${cl(p.published_date || p.year || "n/a")}, ${cl(p.publication_status || "unknown")}, cites=${p.citation_count ?? p.cites ?? 0}${p.score !== undefined ? `, score=${p.score}` : ""}${ft})\n   Title: ${cl(p.title)}`);
   if (p.venue) log(`   Venue: ${cl(p.venue)}`);
   if (p.summary_one_liner) log(`   Summary: ${cl(p.summary_one_liner, 220)}`);
  });
  printMeta(m, f);
 });
}

function fmtCard(cd) {
 const c = cd?.card ?? cd ?? {}, p = c.work ?? c.paper ?? c, wid = cl(p.work_id || p.paper_id || cd?.work_id || ""), lic = cd?.license_tier || p.license_tier, red = cd?.license_redacted || c.license_redacted || p.license_redacted;
 log(`# ${cl(p.title || cd?.title || wid || "Untitled")}\nID: ${wid} | Grade: ${cl(p.quality_grade || "unrated")} | Status: ${cl(p.publication_status || "unknown")} | Cites: ${p.citation_count ?? 0} | Extraction: ${cl(cd?.extraction_status ?? c.extraction_status ?? "ready")}${lic ? ` | License: ${cl(lic)}` : ""}${red ? " [license_redacted]" : ""}`);
 if (cd?.indexed_version || p.indexed_version) log(`Indexed version: ${cl(cd?.indexed_version || p.indexed_version)}`);
 if (p.summary_one_liner || p.summary) log(`Summary: ${cl(p.summary_one_liner || p.summary)}`); else if (p.abstract) log(`Abstract: ${cl(p.abstract, 320)}`);
 const claims = pickClaims(c);
 log(`\nClaims (${claims.length}${c.supporting_claim_count ? `, +${c.supporting_claim_count} supporting` : ""}):`);
 for (const x of claims) log(`- [${cl(x.verification_tier || "V1")}${x.claim_kind ? `|${cl(x.claim_kind)}` : ""}] ${cl(x.claim_id || x.id)}${x.label ? ` (${cl(x.label)})` : ""}: ${cl(x.one_liner || x.statement_plain || x.statement_latex || "")}`);
 const obs = isArr(c.observations_summary) && c.observations_summary.length ? c.observations_summary : (c.observations || c.experiments || []);
 if (obs.length) { const tot = c.observations_count ?? obs.length; log(`\nObservations (${tot > obs.length ? `${obs.length}/${tot}` : obs.length}):`); for (const e of obs) log(`- [${cl(e.credibility_tier || "E?")}] ${cl(e.obs_id || e.exp_id)}: ${cl(e.one_liner || [e.subject_slug, e.metric_slug, e.value_raw].filter(Boolean).join(" / "))}`); }
 if (isArr(c.open_gaps) && c.open_gaps.length) { log(`\nOpen Gaps (${c.open_gaps.length}):`); for (const g of c.open_gaps) log(`- [${cl(g.gap_type || "gap")}|${cl(g.status || "open")}] ${cl(g.one_liner)}`); }
}

const workOpts = (f, asCsv) => {
 const detail = f.full ? "full" : f.detail, ck = csv(f["claim-kinds"] ?? f["claim-kind"] ?? f.type);
 return { ...(detail ? { detail } : {}), ...(f.fields ? { fields: asCsv ? csv(f.fields) : f.fields } : {}), ...(ck ? { claim_kinds: asCsv ? ck : ck.join(",") } : {}), ...(f.importance ? { importance: f.importance } : {}), ...(f["include-supporting"] ? { include_supporting: asCsv ? true : "true" } : {}), ...(f["include-sections"] ? { include_sections: asCsv ? true : "true" } : {}), max_tokens: parseIntF(f["max-tokens"], "max-tokens") };
};

async function cmdWorks(rt, f, pos, batch) {
 const ids = collectIds(f, pos); if (!ids.length) bp(usage(batch ? "works-batch" : "card"), batch ? "ids" : "id");
 if (!batch && (f.wait || f.enrich) && !f.json && !f["dry-run"]) errOut("[scicontext] Note: on-demand enrichment/SSE unavailable in v1.0; returning stored card(s).\n");
 warnAnon(rt, f);
 if (batch || ids.length > 1) {
  const body = { ids, ...workOpts(f, true) };
  return callApi(rt, f, "POST", "/v1/works/batch", { body, credits: Math.ceil(ids.length / ({ minimal: 20, toc: 10, full: 5 }[body.detail || "toc"] || 10)) }, (d, m, ms) => renderBatch(pickList(d, ["works", "cards", "items"]), "No matching work cards found.", fmtCard, m, ms, f));
 }
 await callApi(rt, f, "GET", "/v1/works/card", { query: { id: ids[0], ...workOpts(f, false) }, credits: 1 }, (d, m) => { fmtCard(d); printMeta(m, f); });
}

function fmtDossier(d) {
 const c = d?.claim ?? d ?? {};
 log(`=== ${cl(c.claim_id)} [${cl(c.verification_tier || "V1")} | ${cl(c.scope_status || c.epistemic_status || "unknown")}] ===`);
 if (d?.work_title || c.work_id) log(`Paper: ${cl(d?.work_title || "")} (${cl(c.work_id || "")})`.trim());
 log(`One-liner: ${cl(c.one_liner)}`);
 if (isArr(c.assumptions) && c.assumptions.length) log(`Assumptions: ${arrJoin(c.assumptions, "; ")}`);
 if (c.regime) log(`Regime: ${cl(c.regime)}`);
 if (c.statement_latex) log(`LaTeX: ${stripCtrl(c.statement_latex)}`);
 const edges = d?.scoped_evidence_edges || d?.evidence_edges || [];
 if (isArr(edges) && edges.length) { log(`Evidence Edges (${edges.length}):`); for (const e of edges) log(`  - [${cl(e.polarity)}|${cl(e.modality)}] ${[e.citing_work_id, e.citing_work_year].filter(Boolean).map((x) => cl(x)).join(" ")}: ${cl(e.verbatim_quote || e.note)}`); }
}

async function cmdDossiers(rt, f, pos, batch) {
 const ids = collectIds(f, pos); if (!ids.length) bp(usage(batch ? "claims-batch" : "dossier"), batch ? "ids" : "id");
 warnAnon(rt, f);
 if (batch || ids.length > 1) return callApi(rt, f, "POST", "/v1/claims/batch", { body: { ids, ...paging(f, false), ...(f.fields ? { fields: csv(f.fields) } : {}) }, credits: Math.ceil(ids.length / 5) }, (d, m, ms) => renderBatch(pickList(d, ["dossiers", "claims", "items"]), "No matching dossiers found.", fmtDossier, m, ms, f));
 await callApi(rt, f, "GET", "/v1/claims/dossier", { query: { id: ids[0], ...paging(f, false) }, credits: 1 }, (d, m) => { const item = isArr(d) ? d[0] : (d?.dossier ?? d); if (!item) log("No matching dossier found."); else fmtDossier(item); printMeta(m, f); });
}

async function cmdSimilar(rt, f, pos) {
 const claimId = f["claim-id"] ? String(f["claim-id"]).trim() : "";
 let stmt = pos.length === 1 ? (readSrc(pos[0], "statement") ?? pos[0]).trim() : (pos.length > 1 ? pos.join(" ").trim() : (f.statement ? (readSrc(f.statement, "statement") ?? f.statement).trim() : ""));
 if (claimId && stmt) bp("Pass either --claim-id OR a statement/LaTeX query, not both.", "claim_id");
 if (!claimId && !stmt) bp(usage("similar"), "statement_latex");
 warnAnon(rt, f);
 const body = { limit: parseLimit(f, 10), ...(claimId ? { claim_id: claimId } : { statement_latex: stmt }) };
 if (f.prose) body.canonical_prose = String(f.prose);
 if (isArr(f.assumption) && f.assumption.length) body.assumptions = f.assumption;
 if (f.regime) body.regime = String(f.regime);
 if (f[DI] || f.domain) body.discipline = f[DI] || f.domain;
 const pb = parsePubBefore(f[PB]); if (pb) body.published_before = pb;
 const mt = parseIntF(f["max-tokens"], "max-tokens"); if (mt !== undefined) body.max_tokens = mt;

 await callApi(rt, f, "POST", "/v1/claims/similar", { body, credits: 2 }, (d, m) => {
  const risk = cl(d?.external_risk || d?.risk_level || "unknown").toUpperCase();
  if (d?.visibility === "preview" || d?.redacted === true || d?.upgrade_required) {
   log(`Risk Level: ${risk} (${d?.collision_count ?? 0} potential collision(s); visibility=${cl(d?.visibility || "preview")})`);
   if (isArr(d?.preview_titles) && d.preview_titles.length) log(`Preview titles: ${arrJoin(d.preview_titles, " | ")}`);
   if (d?.upgrade_hint) log(`Hint: ${cl(d.upgrade_hint)}`);
   return printMeta(m, f);
  }
  log(`Risk Level: ${risk}`); if (d?.summary) log(`Summary: ${cl(d.summary)}`);
  const matches = isArr(d?.matches) ? d.matches : (d?.external_hits || d?.closest_claims || d?.hits || []);
  if (!matches.length) log("No colliding claims found.");
  else matches.forEach((x, i) => { const c = x.claim ?? x; log(`${i + 1}. [${cl(c.verification_tier || x.verification_tier || "V1")}|score=${x.score ?? x.similarity_score ?? "?"}] ${cl(c.claim_id)} — ${cl(x.work_title || c.work_id || "")}`); if (isArr(x.reasons) && x.reasons.length) log(`   Reasons: ${arrJoin(x.reasons)}`); if (c.one_liner) log(`   One-liner: ${cl(c.one_liner, 240)}`); });
  printMeta(m, f);
 });
}

async function cmdProofTex(rt, f, pos) {
 const workId = pos[0] || f[WI]; if (!workId) bp(usage("proof-tex"), "work_id");
 warnAnon(rt, f);
 await callApi(rt, f, "GET", "/v1/proofs/tex", { query: { work_id: workId, ...qMap(f, ["proof-id", "label", "claim-id", "section"], ["resolve-refs"]), context_lines: parseIntF(f["context-lines"], "context-lines"), ...paging(f, false) }, credits: 1 }, (d, m) => {
  log(`Work: ${cl(d?.work_id || workId)}${d?.license_tier ? ` | License: ${cl(d.license_tier)}` : ""}`);
  if (d?.license_redacted) {
   log(`License redacted (copyright_redacted; charged=${m?.usage?.charged ?? d?.charged ?? 0}).`);
   if (isArr(d.available_proof_ids) && d.available_proof_ids.length) log(`Available proof IDs: ${arrJoin(d.available_proof_ids)}`);
   const sl = (isArr(d.source_links) ? d.source_links : d.source_links && typeof d.source_links === "object" ? Object.values(d.source_links).flat() : []).map((l) => cl(typeof l === "string" ? l : l?.url)).filter(Boolean);
   if (sl.length) log(`Source links: ${sl.join(", ")}`);
   return printMeta(m, f);
  }
  const slices = isArr(d?.slices) ? d.slices : [];
  if (!slices.length) log(`No proof slices returned (${cl(d?.miss_reason || "not_found")}).`);
  else slices.forEach((sl, i) => { log(`\n--- Slice ${i + 1}: ${cl(sl.target_label || sl.proof_id || sl.section || "proof")} ---`); if (sl.used_macros && typeof sl.used_macros === "object" && keys(sl.used_macros).length) log(`Macros: ${arrJoin(keys(sl.used_macros))}`); if (sl.proof_latex) log(stripCtrl(sl.proof_latex)); });
  printMeta(m, f);
 });
}

async function cmdObsFacets(rt, f, pos) {
 warnAnon(rt, f);
 await callApi(rt, f, "GET", "/v1/observations/facets", { query: { query: pos.join(" ").trim() || undefined, discipline: f.discipline, limit: parseLimit(f, 25) }, credits: 0 }, (d, m) => {
  for (const k of ["subjects", "metrics", "units"]) if (isArr(d?.[k]) && d[k].length) log(`${k}: ${d[k].map((x) => typeof x === "string" ? cl(x) : cl(`${x.slug || x.value || x.name}(${x.count ?? ""})`)).join(", ")}`);
  if (isArr(d)) d.forEach((x, i) => log(`${i + 1}. ${cl(x.slug || x.name || x.value || jStr(x))}`));
  printMeta(m, f);
 });
}

async function cmdConcept(rt, f, pos) {
 const query = pos.join(" ").trim(); if (!query) bp(usage("concept"), "query");
 warnAnon(rt, f);
 await callApi(rt, f, "GET", "/v1/concepts/lookup", { query: { query, discipline: f.discipline, ...paging(f, false) }, credits: 1 }, (d, m) => {
  const c = d?.concept || d || {};
  log(`Concept: ${cl(c.canonical_name || query)} | Status: ${cl(c.maturity_status || d?.status || "unknown")}\nWorks: ${d?.work_count ?? c.work_ids?.length ?? 0} (published: ${d?.published_work_count ?? c.published_work_count ?? 0}${d?.earliest_year ? `, earliest: ${d.earliest_year}` : ""})`);
  if (c.one_liner) log(`Summary: ${cl(c.one_liner)}`);
  printMeta(m, f);
 });
}

function printCmdHelp(name) {
 const s = COMMANDS[name], fl = [...s.v.map((f) => `--${f} <v>`), ...s.m.map((f) => `--${f} <v>...`), ...s.b.map((f) => `--${f}`)];
 log(`scicontext ${name} — ${s.sum}\n\nUsage:      scicontext ${usage(name)}\nWhen:       ${s.when}\nAvoid when: ${s.avoid}\nCredits:    ${s.cr}\nFlags:      ${fl.length ? fl.join(", ") : "(global only)"}\nGlobal:     ${GHELP}, --help`);
}

function printHelp() {
 const rows = entries(COMMANDS).map(([k, s]) => `  ${(k + (s.al.length ? ` | ${s.al.join("|")}` : "")).padEnd(25)} ${s.sum}`);
 log(`scicontext v${VERSION} — Zero-dependency CLI & Remote MCP installer (Public API v1)\n\nCommands:\n${rows.join("\n")}\n\nRun "scicontext <command> --help" for When / Avoid when / Credits / Flags.\nGlobal: ${GHELP}`);
}

async function main() {
 const { f, pos, canon } = parseArgs(process.argv.slice(2));
 if (f.version) return log(VERSION);
 if (pos[0] === "help" && pos[1]) { const t = ALIAS.get(pos[1]); if (!t) err2(`Unknown command: ${pos[1]}`, "unknown_command", "command", suggest(pos[1], ALL_CMDS)); return printCmdHelp(t); }
 if (!canon || pos[0] === "help") return printHelp();
 if (f.help) return printCmdHelp(canon);

 const rt = resolveRuntime(f), rest = pos.slice(1), q = rest.join(" ").trim();
 const direct = {
  setup: cmdSetup, login: cmdLogin, doctor: cmdDoctor, "audit-bib": cmdAuditBib, whoami: cmdAccount, stats: cmdStats, resolve: cmdWorksSearch,
  card: (r, fl, ps) => cmdWorks(r, fl, ps, false), "works-batch": (r, fl, ps) => cmdWorks(r, fl, ps, true),
  dossier: (r, fl, ps) => cmdDossiers(r, fl, ps, false), "claims-batch": (r, fl, ps) => cmdDossiers(r, fl, ps, true),
  similar: cmdSimilar, "proof-tex": cmdProofTex, "observations-facets": cmdObsFacets, concept: cmdConcept,
 };
 if (direct[canon]) return direct[canon](rt, f, rest);

 const bq = (fb = 10, exQ = {}) => ({ query: q || undefined, discipline: f.discipline, limit: parseLimit(f, fb), ...paging(f), ...exQ });
 const nm = (x) => `No matching ${x} found.`;
 const listSpecs = {
  query: () => {
   if (!q) bp(usage("query"), "query");
   return ["/v1/claims/search", bq(10, { ...qMap(f, ["categories", "regime", "min-v-tier", "detail"], ["include-statement"]), claim_kinds: csv(f["claim-kinds"] ?? f["claim-kind"] ?? f.type)?.join(","), assumptions: isArr(f.assumption) ? f.assumption : undefined, scope_statuses: csv(f["scope-statuses"] ?? f["scope-status"])?.join(","), work_ids: f["work-ids"] ?? f[WI] ?? (isArr(f["paper-id"]) ? f["paper-id"].join(",") : undefined), published_before: parsePubBefore(f[PB]) }), ["claims", "hits"], nm("claims"), (h, i) => { const c = h.claim ?? h; log(`${i + 1}. [${cl(c.verification_tier || "V1")}|${cl(c.claim_kind || "claim")}] ${cl(c.claim_id)} (${cl(c.label || c.work_id)}${h.score !== undefined ? `, score=${h.score}` : ""})\n   One-liner: ${cl(c.one_liner)}`); if (c.statement_latex) log(`   LaTeX: ${cl(c.statement_latex, 320)}`); }];
  },
  "proof-search": () => ["/v1/proofs/search", bq(10, { ...qMap(f, ["techniques", "cites-in-proof", "max-per-work"], ["counterexample-only", "l2-only"]), work_id: f[WI] ?? f["paper-id"]?.[0], include_section_fallback: f["no-section-fallback"] ? "false" : (f["include-section-fallback"] !== undefined ? String(f["include-section-fallback"]) : undefined), published_before: parsePubBefore(f[PB]) }), ["proofs", "hits"], nm("proofs"), (p, i) => { log(`${i + 1}. [${cl(p.proof_status || p.derivation_kind || "proof")}${p.machinery?.extraction_tier ? `|${cl(p.machinery.extraction_tier)}` : ""}] ${cl(p.proof_id || p.work_id)}${p.target_label ? ` (${cl(p.target_label)})` : ""}`); if (isArr(p.technique_tags) && p.technique_tags.length) log(`   Techniques: ${p.technique_tags.map((t) => cl(t)).join(", ")}`); const sum = p.machinery?.obstacle_summary || (isArr(p.proof_skeleton) ? p.proof_skeleton[0] : "") || p.snippet; if (sum) log(`   Summary: ${cl(sum, 240)}`); }],
  experiments: () => ["/v1/observations/search", bq(10, { ...qMap(f, ["modality", "value-gt", "value-lt", "unit", "regime", "min-tier", "claim-id"]), subject: f.subject ?? f.facility, metric: f.metric ?? f.observable }), ["observations", "experiments", "hits"], nm("observations"), (e, i) => { const m = [e.subject_slug || e.facility, e.metric_slug || e.observable, e.value_raw].filter(Boolean).map((x) => cl(x)).join(" / "); log(`${i + 1}. [${cl(e.credibility_tier || "E?")}] ${cl(e.obs_id || e.exp_id)}${m ? ` (${m})` : ""}`); if (e.one_liner) log(`   ${cl(e.one_liner)}`); }],
  sections: () => { if (!q) bp(usage("sections"), "query"); return ["/v1/sections/search", bq(10, { work_id: f[WI] }), ["sections", "hits"], nm("sections"), (s, i) => { log(`${i + 1}. ${cl(s.work_id)} — ${cl(s.heading || s.title || s.section_id || "section")}${s.license_redacted ? " [license_redacted]" : ""}`); if (s.snippet || s.text) log(`   ${cl(s.snippet || s.text, 280)}`); }]; },
  tables: () => { if (!q && !f[WI]) bp(usage("tables"), "query"); return ["/v1/tables/search", bq(10, { work_id: f[WI], expand_rows: bs(f["expand-rows"] || f["include-rows"]) }), ["tables", "hits"], nm("tables"), (t, i) => { log(`${i + 1}. ${cl(t.work_id)} ${cl(t.label || t.table_id || "table")}${t.row_count !== undefined ? ` (${t.row_count} rows)` : ""}${t.license_redacted ? " [license_redacted]" : ""}`); if (t.caption) log(`   Caption: ${cl(t.caption, 240)}`); if (isArr(t.rows) && t.rows.length) log(`   Rows returned: ${t.rows.length}`); }]; },
  artifacts: () => ["/v1/artifacts/search", bq(10, { ...qMap(f, [WI, "framework"], ["zero-sorry-only"]), kind: f.kind ?? f["artifact-kind"] }), ["artifacts", "hits"], nm("artifacts"), (a, i) => { const b = [a.kind, a.framework, (a.zero_sorry_verified ?? a.zero_sorry) ? "zero_sorry" : ""].filter(Boolean).map((x) => cl(x)).join("|"); log(`${i + 1}. [${b || "artifact"}] ${cl(a.work_id)} — ${cl(a.url || a.repo_url || a.artifact_id)}`); if (a.description || a.one_liner) log(`   ${cl(a.description || a.one_liner, 240)}`); }],
  gaps: () => ["/v1/gaps/search", bq(10, qMap(f, ["concept", "gap-type", "status"])), ["gaps", "hits"], nm("open gaps"), (g, i) => log(`${i + 1}. [${cl(g.gap_type || "gap")}|${cl(g.status || "open")}] ${cl(g.work_id || g.origin_work_id)} — ${cl(g.one_liner)}`)],
  journals: () => ["/v1/journals/search", bq(20, { ...qMap(f, [], ["free-only"]), discipline: f[DI] ?? f.domain, double_blind_only: bs(f["double-blind"]) }), ["journals", "hits"], nm("journals"), (j, i) => { if (j.journal && !j.code) return log(`${i + 1}. ${cl(j.journal)} | papers=${j.paper_count ?? 0} | avg_cites=${j.avg_citations ?? 0} | ${j.free_path ? "free_path" : "paid"} | ${j.double_blind ? "double_blind" : "single_blind"}`); const s = j.latest_snapshot || {}; log(`${i + 1}. ${cl(j.code)} | ${cl(j.publisher)} | 1st=${s.first_decision_days != null ? `${Math.round(s.first_decision_days)}d` : "—"} | new=${s.key_newcomer_pct != null ? `${s.key_newcomer_pct.toFixed(1)}%` : "—"} | ${cl(j.name)}`); }],
 };
 return runList(rt, f, ...listSpecs[canon]());
}

main().catch((err) => {
 const isCli = err instanceof CliError, code = (isCli && err.code) || "cli_error", exitCode = isCli ? err.exitCode : 1, msg = cl(err instanceof Error ? err.message : String(err));
 if (rawJson) {
  const body = { code, message: msg, retryable: isCli ? !!err.retryable : false, retry_after_s: isCli ? (err.retryAfterS ?? null) : null, param: isCli ? (err.param ?? null) : null, hint: isCli && err.hint ? cl(err.hint) : null, docs_url: (isCli && err.docsUrl) || `${DOCS_ERR}#${code}`, suggestions: isCli ? err.suggestions : [] };
  if (isCli && err.action) body.action = err.action;
  if (isCli && err.candidates?.length) body.candidates = err.candidates;
  if (isCli && err.details) body.details = err.details;
  if (isCli && err.requestId) body.request_id = err.requestId;
  errOut(`${jStr({ error: body }, null, 2)}\n`);
 } else {
  errOut(`${clr.red("Error:", process.stderr)} ${msg}\n`);
  if (isCli && err.action) { const lbl = code === "insufficient_credits" ? "Top up credits" : "Get API key", s2 = err.action.command ? `2. Run: ${err.action.command}` : "2. Credits apply immediately to your existing key."; errOut(`1. ${lbl}: ${err.action.url}\n${s2}\n3. ${err.action.resume_hint}\n`); }
  else { const fix = [isCli && err.suggestions?.length ? `Try: ${err.suggestions.join(", ")}` : "", isCli && err.hint ? cl(err.hint) : ""].filter(Boolean).join(" | "); if (fix) errOut(`${clr.dim("Fix:", process.stderr)} ${fix}\n`); }
 }
 process.exit(exitCode);
});
