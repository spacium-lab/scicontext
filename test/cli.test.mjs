import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_ROOT = path.resolve(__dirname, "..");
const BIN_PATH = path.join(PKG_ROOT, "bin", "scicontext.mjs");
const SAMPLE_BIB = path.join(__dirname, "fixtures", "sample.bib");

async function runCli(args, { env = {}, cwd = PKG_ROOT, stdin = null } = {}) {
  const cleanEnv = { ...process.env, NO_COLOR: "1", ...env };
  if (stdin !== null) {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [BIN_PATH, ...args], { env: cleanEnv, cwd });
      let stdout = "", stderr = "";
      child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
      child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
      child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
      child.stdin.end(stdin);
    });
  }
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [BIN_PATH, ...args], { env: cleanEnv, cwd, timeout: 15000 });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return { code: typeof err.code === "number" ? err.code : 1, stdout: err.stdout || "", stderr: err.stderr || "" };
  }
}

const makeTempDir = (prefix = "scicontext-cli-test-") => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

async function startMockServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return { baseUrl: `http://127.0.0.1:${addr.port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function tokenizeShellLine(line) {
  const tokens = [];
  let cur = "", q = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (q) {
      if (c === "\\" && q === '"' && i + 1 < line.length) { cur += line[++i]; continue; }
      if (c === q) { q = null; continue; }
      cur += c;
    } else if (c === '"' || c === "'") {
      q = c;
    } else if (/\s/.test(c)) {
      if (cur) { tokens.push(cur); cur = ""; }
    } else if (c === "#" && !cur) {
      break;
    } else {
      cur += c;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function extractCliExamples(mdText) {
  const cmds = [];
  const fenceRe = /```(?:bash|sh|zsh)?\r?\n([\s\S]*?)```/g;
  for (const m of mdText.matchAll(fenceRe)) {
    for (const rawLine of m[1].split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      if (/^(?:npx\s+)?scicontext\s+/.test(line)) {
        const toks = tokenizeShellLine(line);
        const start = toks[0] === "npx" ? 2 : 1;
        cmds.push({ raw: line, args: toks.slice(start) });
      }
    }
  }
  return cmds;
}

test("package.json, ecosystem manifests, SKILL.md <= 80 lines, and lean bundle requirements", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
  assert.equal(pkg.name, "scicontext");
  assert.equal(pkg.mcpName, "com.scicontext/scicontext");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.engines.node, ">=18");
  assert.deepEqual(pkg.dependencies, {});
  assert.equal(pkg.bin.scicontext, "./bin/scicontext.mjs");

  const cliBytes = fs.statSync(BIN_PATH).size;
  assert.ok(cliBytes < 78000, `CLI bin size ${cliBytes} bytes must be < 78000`);

  const skillText = fs.readFileSync(path.join(PKG_ROOT, "skills", "scicontext", "SKILL.md"), "utf8");
  const skillLines = skillText.trimEnd().split(/\r?\n/).length;
  assert.ok(skillLines <= 80, `SKILL.md has ${skillLines} lines (must be <= 80)`);
  assert.match(skillText, /^description:\s+"[^"\r\n]+"$/m, "SKILL.md description must be single-line double-quoted");

  const srv = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "server.json"), "utf8"));
  assert.equal(srv.version, "1.0.0");
  assert.match(srv.$schema, /2025-12-11\/server\.schema\.json/);
  assert.equal(srv.name, "com.scicontext/scicontext");
  assert.equal(srv.remotes[0].type, "streamable-http");
  assert.equal(srv.remotes[0].url, "https://api.scicontext.com/mcp");

  const pl = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "plugin.json"), "utf8"));
  assert.equal(pl.version, "1.0.0");
  assert.equal(pl.name, "scicontext");
  assert.equal(pl.mcp, "mcp.json");

  const mcp = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "mcp.json"), "utf8"));
  assert.equal(mcp.mcpServers.scicontext.url, "https://api.scicontext.com/mcp");

  const cp = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, ".claude-plugin", "plugin.json"), "utf8"));
  assert.equal(cp.version, "1.0.0");
  assert.equal(cp.name, "scicontext");
  assert.equal(cp.mcpServers, "./mcp.json");
  assert.ok(Array.isArray(cp.skills) && cp.skills.includes("./skills/scicontext"));
  assert.equal(JSON.stringify(cp).includes("gmail.com"), false);

  const mp = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, ".claude-plugin", "marketplace.json"), "utf8"));
  assert.equal(mp.plugins[0].name, "scicontext");
  assert.equal(mp.plugins[0].version, "1.0.0");
  assert.ok(Array.isArray(mp.plugins[0].skills) && mp.plugins[0].skills.includes("./skills/scicontext"));
  assert.equal(JSON.stringify(mp).includes("gmail.com"), false);

  assert.equal(pkg.version, "1.0.0");
  const secMd = fs.readFileSync(path.join(PKG_ROOT, "SECURITY.md"), "utf8");
  assert.match(secMd, /support@scicontext\.com/);
  assert.equal(secMd.includes("gmail.com"), false);

  for (const gov of ["CHANGELOG.md", "SECURITY.md", "CONTRIBUTING.md"]) {
    assert.ok(fs.existsSync(path.join(PKG_ROOT, gov)), `Missing ${gov}`);
  }
});

test("CI gate: all README.md and SKILL.md CLI examples pass --dry-run with exit 0 and zero unknown flags", async () => {
  const tmpHome = makeTempDir("scicontext-doc-home-");
  const tmpCwd = makeTempDir("scicontext-doc-cwd-");
  try {
    fs.copyFileSync(SAMPLE_BIB, path.join(tmpCwd, "refs.bib"));
    fs.mkdirSync(path.join(tmpCwd, "examples"), { recursive: true });
    fs.copyFileSync(path.join(PKG_ROOT, "examples", "sample.bib"), path.join(tmpCwd, "examples", "sample.bib"));
    fs.writeFileSync(path.join(tmpCwd, "claim.tex"), "\\frac{c_3}{c_2} = -\\frac{9}{4}\n");

    const sources = [
      { file: "README.md", text: fs.readFileSync(path.join(PKG_ROOT, "README.md"), "utf8") },
      { file: "README.zh-CN.md", text: fs.readFileSync(path.join(PKG_ROOT, "README.zh-CN.md"), "utf8") },
      { file: "skills/scicontext/SKILL.md", text: fs.readFileSync(path.join(PKG_ROOT, "skills", "scicontext", "SKILL.md"), "utf8") },
    ];
    let ran = 0;
    for (const s of sources) {
      const examples = extractCliExamples(s.text);
      assert.ok(examples.length >= 10, `Expected >= 10 CLI examples in ${s.file}, got ${examples.length}`);
      for (const ex of examples) {
        const args = [...ex.args];
        if (!args.includes("--dry-run")) args.push("--dry-run");
        if (!args.includes("--home")) args.push("--home", tmpHome);
        const cleanEnv = { HOME: tmpHome, NO_COLOR: "1", PATH: process.env.PATH };
        const res = await runCli(args, { env: cleanEnv, cwd: tmpCwd });
        assert.equal(res.code, 0, `${s.file} example failed (${ex.raw}): ${res.stderr}`);
        assert.doesNotMatch(res.stderr, /Unknown flag|Unknown command/i);
        ran += 1;
      }
    }
    assert.ok(ran >= 25, `Expected >= 25 extracted examples, ran ${ran}`);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(tmpCwd, { recursive: true, force: true });
  }
});

test("bare setup auto-detects installed hosts (preserving existing entries) and reports clear notice when 0 hosts found", async () => {
  const emptyHome = makeTempDir("scicontext-empty-home-");
  const popHome = makeTempDir("scicontext-pop-home-");
  const srv = await startMockServer((req, res) => {
    if (req.url === "/v1/account") return sendJson(res, 200, { data: { tier: "pro", credits_remaining: 100 } });
    return sendJson(res, 404, { error: { code: "not_found" } });
  });
  try {
    // 1. Empty HOME -> 0 hosts detected, clear notice in text and --json
    const emptyRes = await runCli(["setup", "--home", emptyHome, "--json"]);
    assert.equal(emptyRes.code, 0, emptyRes.stderr);
    const emptyOut = JSON.parse(emptyRes.stdout);
    assert.equal(emptyOut.auto_detected, true);
    assert.deepEqual(emptyOut.detected_hosts, []);
    assert.equal(emptyOut.hosts.length, 0);
    assert.match(emptyOut.notice, /--host/);
    assert.ok(fs.existsSync(path.join(emptyHome, ".gemini", "config", "skills", "scicontext", "SKILL.md")));

    // 2. Populated HOME (Cursor, Windsurf, Codex, Cline)
    fs.mkdirSync(path.join(popHome, ".cursor"), { recursive: true });
    fs.writeFileSync(path.join(popHome, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { existing_srv: { url: "https://keep.me/mcp" } } }));
    fs.mkdirSync(path.join(popHome, ".codeium", "windsurf"), { recursive: true });
    fs.mkdirSync(path.join(popHome, ".codex"), { recursive: true });
    fs.writeFileSync(path.join(popHome, ".codex", "config.toml"), "[mcp_servers.other]\nurl = \"https://other.example/mcp\"\n");
    const vsDir = process.platform === "darwin" ? path.join(popHome, "Library", "Application Support", "Code", "User")
      : process.platform === "win32" ? path.join(process.env.APPDATA || path.join(popHome, "AppData", "Roaming"), "Code", "User")
        : path.join(popHome, ".config", "Code", "User");
    fs.mkdirSync(path.join(vsDir, "globalStorage", "saoudrizwan.claude-dev"), { recursive: true });

    const autoRes = await runCli(["setup", "--home", popHome, "--url", srv.baseUrl, "--api-key", "sc_live_auto1234", "--json"], {
      env: { XDG_CONFIG_HOME: path.join(popHome, ".config") },
    });
    assert.equal(autoRes.code, 0, autoRes.stderr);
    const autoOut = JSON.parse(autoRes.stdout);
    assert.deepEqual(autoOut.detected_hosts.sort(), ["cline", "codex", "cursor", "windsurf"]);

    const curCfg = JSON.parse(fs.readFileSync(path.join(popHome, ".cursor", "mcp.json"), "utf8"));
    assert.equal(curCfg.mcpServers.existing_srv.url, "https://keep.me/mcp");
    assert.equal(curCfg.mcpServers.scicontext.url, "https://api.scicontext.com/mcp");

    const wsCfg = JSON.parse(fs.readFileSync(path.join(popHome, ".codeium", "windsurf", "mcp_config.json"), "utf8"));
    assert.equal(wsCfg.mcpServers.scicontext.serverUrl, "https://api.scicontext.com/mcp");

    const clineCfg = JSON.parse(fs.readFileSync(path.join(vsDir, "globalStorage", "saoudrizwan.claude-dev", "settings", "cline_mcp_settings.json"), "utf8"));
    assert.equal(clineCfg.mcpServers.scicontext.type, "streamableHttp");
    assert.equal(clineCfg.mcpServers.scicontext.url, "https://api.scicontext.com/mcp");

    const codexToml = fs.readFileSync(path.join(popHome, ".codex", "config.toml"), "utf8");
    assert.match(codexToml, /\[mcp_servers\.other\]/);
    assert.match(codexToml, /\[mcp_servers\.scicontext\]/);
    assert.equal(codexToml.includes("transport ="), false);
    assert.equal(codexToml.includes("bearer_token_env_var"), false);
  } finally {
    await srv.close();
    fs.rmSync(emptyHome, { recursive: true, force: true });
    fs.rmSync(popHome, { recursive: true, force: true });
  }
});

test("setup --dry-run masks API key in text and --json; 8-host setup writes Codex TOML, Antigravity fallback, JSONC fail-safe, and --project without plaintext", async () => {
  const tmpHome = makeTempDir("scicontext-home-");
  const tmpProj = makeTempDir("scicontext-proj-");
  const secret = "sc_live_supersecretkey9876";
  const srv = await startMockServer((req, res) => {
    if (req.url === "/v1/account") return sendJson(res, 200, { data: { tier: "pro", credits_remaining: 500 } });
    return sendJson(res, 404, { error: { code: "not_found" } });
  });

  try {
    const dryJsonRes = await runCli(["setup", "--home", tmpHome, "--api-key", secret, "--host", "all", "--dry-run", "--json"]);
    assert.equal(dryJsonRes.code, 0, dryJsonRes.stderr);
    assert.equal(dryJsonRes.stdout.includes(secret), false);
    assert.equal(dryJsonRes.stderr.includes(secret), false);
    const dryJson = JSON.parse(dryJsonRes.stdout);
    assert.equal(dryJson.dry_run, true);
    assert.equal(dryJson.mcp_url, "https://api.scicontext.com/mcp");
    assert.equal(dryJson.hosts.length, 8);
    assert.equal(fs.existsSync(path.join(tmpHome, ".scicontext", "config.json")), false);

    const dryTxtRes = await runCli(["setup", "--home", tmpHome, "--api-key", secret, "--host", "codex,cursor", "--dry-run"]);
    assert.equal(dryTxtRes.code, 0, dryTxtRes.stderr);
    assert.equal(dryTxtRes.stdout.includes(secret), false);
    assert.match(dryTxtRes.stdout, /\[mcp_servers\.scicontext\.http_headers\]/);

    const codexDir = path.join(tmpHome, ".codex");
    fs.mkdirSync(codexDir, { recursive: true });
    fs.writeFileSync(path.join(codexDir, "config.toml"), "[mcp_servers.other]\nurl = \"https://other.example/mcp\"\n");

    const cursorDir = path.join(tmpHome, ".cursor");
    fs.mkdirSync(cursorDir, { recursive: true });
    const jsoncOriginal = "{\n  // keep my comment\n  \"mcpServers\": {}\n}\n";
    fs.writeFileSync(path.join(cursorDir, "mcp.json"), jsoncOriginal);

    const globalRes = await runCli(["setup", "--home", tmpHome, "--url", srv.baseUrl, "--api-key", secret, "--host", "claude,cursor,codex,gemini,vscode", "--json"]);
    assert.equal(globalRes.code, 0, globalRes.stderr);
    const globalOut = JSON.parse(globalRes.stdout);

    const cfgPath = path.join(tmpHome, ".scicontext", "config.json");
    assert.equal(fs.statSync(cfgPath).mode & 0o777, 0o600);
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, "utf8")).api_key, secret);

    const codexToml = fs.readFileSync(path.join(codexDir, "config.toml"), "utf8");
    assert.match(codexToml, /\[mcp_servers\.other\]/);
    assert.match(codexToml, /\[mcp_servers\.scicontext\]/);
    assert.match(codexToml, /url = "https:\/\/api\.scicontext\.com\/mcp"/);
    assert.match(codexToml, /\[mcp_servers\.scicontext\.http_headers\]/);
    assert.ok(codexToml.includes(`Authorization = "Bearer ${secret}"`));
    assert.equal(fs.statSync(path.join(codexDir, "config.toml")).mode & 0o777, 0o600);

    const codexRerun = await runCli(["setup", "--home", tmpHome, "--url", srv.baseUrl, "--api-key", "sc_live_rotatedkey1234", "--host", "codex"]);
    assert.equal(codexRerun.code, 0, codexRerun.stderr);
    const codexToml2 = fs.readFileSync(path.join(codexDir, "config.toml"), "utf8");
    assert.equal((codexToml2.match(/\[mcp_servers\.scicontext\]/g) || []).length, 1);
    assert.ok(codexToml2.includes("Bearer sc_live_rotatedkey1234"));
    assert.equal(codexToml2.includes(secret), false);

    assert.equal(fs.readFileSync(path.join(cursorDir, "mcp.json"), "utf8"), jsoncOriginal);
    assert.equal(globalOut.hosts.find((h) => h.host === "cursor").status, "manual_required");

    const projRes = await runCli(["setup", "--home", tmpHome, "--url", srv.baseUrl, "--project", "--project-dir", tmpProj, "--api-key", secret, "--host", "claude,cursor,codex,antigravity,gemini,vscode", "--json"]);
    assert.equal(projRes.code, 0, projRes.stderr);
    const projOut = JSON.parse(projRes.stdout);

    for (const f of [
      path.join(tmpProj, ".mcp.json"),
      path.join(tmpProj, ".cursor", "mcp.json"),
      path.join(tmpProj, ".codex", "config.toml"),
      path.join(tmpProj, ".gemini", "settings.json"),
      path.join(tmpProj, ".vscode", "mcp.json"),
    ]) {
      const content = fs.readFileSync(f, "utf8");
      assert.equal(content.includes(secret), false, `Project file ${f} leaked plaintext key`);
      assert.match(content, /SCICONTEXT_API_KEY/);
    }
    const agHost = projOut.hosts.find((h) => h.host === "antigravity");
    assert.equal(agHost.scope, "global_fallback");
    assert.equal(JSON.parse(fs.readFileSync(agHost.path, "utf8")).mcpServers.scicontext.serverUrl, "https://api.scicontext.com/mcp");
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});

test("strict flag/command validation rejects unknown flags (--section-kind, typos) with exit 2, suggestions, and stderr-only --json errors", async () => {
  const tmpHome = makeTempDir();
  try {
    const typoFlag = await runCli(["resolve", "gravity", "--limti", "5", "--json", "--home", tmpHome]);
    assert.equal(typoFlag.code, 2);
    assert.equal(typoFlag.stdout, "");
    const err1 = JSON.parse(typoFlag.stderr).error;
    assert.equal(err1.code, "unknown_parameter");
    assert.equal(err1.param, "--limti");
    assert.ok(err1.suggestions.includes("--limit"));
    assert.match(err1.docs_url, /docs\/errors#unknown_parameter/);

    const secKind = await runCli(["sections", "loops", "--section-kind", "appendix", "--json", "--home", tmpHome]);
    assert.equal(secKind.code, 2);
    assert.equal(secKind.stdout, "");
    assert.equal(JSON.parse(secKind.stderr).error.code, "unknown_parameter");

    const typoCmd = await runCli(["reslove", "gravity", "--json", "--home", tmpHome]);
    assert.equal(typoCmd.code, 2);
    assert.equal(typoCmd.stdout, "");
    const err3 = JSON.parse(typoCmd.stderr).error;
    assert.equal(err3.code, "unknown_command");
    assert.ok(err3.suggestions.includes("resolve"));

    const badDate = await runCli(["resolve", "gravity", "--published-before", "2024/01/01", "--json", "--home", tmpHome]);
    assert.equal(badDate.code, 2);
    assert.equal(badDate.stdout, "");
    assert.equal(JSON.parse(badDate.stderr).error.code, "invalid_parameter");

    const helpRes = await runCli(["audit-bib", "--help"]);
    assert.equal(helpRes.code, 0);
    assert.match(helpRes.stdout, /Usage:/);
    assert.match(helpRes.stdout, /When:/);
    assert.match(helpRes.stdout, /Avoid when:/);
    assert.match(helpRes.stdout, /Credits:/);
    assert.match(helpRes.stdout, /Flags:/);
    assert.match(helpRes.stdout, /license_redacted/);
    assert.match(helpRes.stdout, /when indexed_version metadata is present/);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("rejects unexpanded placeholder API keys cleanly with exit 2", async () => {
  const tmpHome = makeTempDir();
  try {
    const res1 = await runCli(["whoami", "--home", tmpHome, "--api-key", "${SCICONTEXT_API_KEY}"]);
    assert.equal(res1.code, 2);
    assert.match(res1.stderr, /unexpanded variable placeholder/);

    const res2 = await runCli(["whoami", "--home", tmpHome], { env: { SCICONTEXT_API_KEY: "$SCICONTEXT_API_KEY" } });
    assert.equal(res2.code, 2);
    assert.match(res2.stderr, /unexpanded variable placeholder/);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("all query commands support --dry-run offline (zero network, key masked) and @file / - stdin works for complex LaTeX and IDs", async () => {
  const tmpHome = makeTempDir();
  const tmpDir = makeTempDir();
  const secret = "sc_live_drysecret4321";
  try {
    const deadUrl = "http://127.0.0.1:1";
    const checks = [
      ["whoami"],
      ["stats"],
      ["doctor"],
      ["resolve", "gravity", "--published-before", "2024-06-01"],
      ["works-batch", "arxiv:2112.06663", "--detail", "minimal"],
      ["card", "arxiv:2112.06663"],
      ["query", "vacuum energy", "--published-before", "2024-06-01"],
      ["dossier", "arxiv:2112.06663#thm1"],
      ["claims-batch", "arxiv:2112.06663#thm1"],
      ["similar", "E=mc^2", "--published-before", "2024-06-01"],
      ["proof-search", "compactness", "--published-before", "2024-06-01"],
      ["proof-tex", "arxiv:2112.06663"],
      ["experiments", "neutron EDM"],
      ["observations-facets", "neutron"],
      ["sections", "renormalization"],
      ["tables", "cosmology", "--expand-rows"],
      ["artifacts", "lean4"],
      ["concept", "unimodular gravity"],
      ["gaps", "torsion"],
      ["journals", "JHEP"],
      ["audit-bib", SAMPLE_BIB],
    ];
    for (const args of checks) {
      const r = await runCli([...args, "--dry-run", "--json", "--home", tmpHome, "--url", deadUrl, "--api-key", secret]);
      assert.equal(r.code, 0, `${args[0]} --dry-run failed: ${r.stderr}`);
      assert.equal(r.stdout.includes(secret), false, `${args[0]} --dry-run leaked API key`);
      const parsed = JSON.parse(r.stdout);
      assert.equal(parsed.dry_run, true);
    }

    // Stdin complex LaTeX with $, \, "
    const latex = '$\\frac{c_3}{c_2} = -\\frac{9}{4} - "quote"$';
    const simStdin = await runCli(["similar", "-", "--dry-run", "--json", "--home", tmpHome, "--url", deadUrl], { stdin: latex });
    assert.equal(simStdin.code, 0, simStdin.stderr);
    assert.equal(JSON.parse(simStdin.stdout).body.statement_latex, latex);

    // @file IDs for works-batch and claims-batch
    const idFile = path.join(tmpDir, "ids.txt");
    fs.writeFileSync(idFile, "# comment\narxiv:2112.06663\ndoi:10.1000/a,b#c\n");
    const wbFile = await runCli(["works-batch", `@${idFile}`, "--dry-run", "--json", "--home", tmpHome, "--url", deadUrl]);
    assert.equal(wbFile.code, 0, wbFile.stderr);
    assert.deepEqual(JSON.parse(wbFile.stdout).body.ids, ["arxiv:2112.06663", "doi:10.1000/a,b#c"]);

    const cbFile = await runCli(["claims-batch", `@${idFile}`, "--dry-run", "--json", "--home", tmpHome, "--url", deadUrl]);
    assert.equal(cbFile.code, 0, cbFile.stderr);
    assert.deepEqual(JSON.parse(cbFile.stdout).body.ids, ["arxiv:2112.06663", "doi:10.1000/a,b#c"]);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("all /v1/* endpoints, expand_rows, published_before, audit-bib, doctor, and Tolerant Reader work end-to-end", async () => {
  const tmpHome = makeTempDir();
  const seen = [];
  const srv = await startMockServer(async (req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    seen.push({ method: req.method, path: u.pathname, query: u.search, idem: req.headers["idempotency-key"] || null });
    const meta = (extra = {}) => ({ request_id: "req_test_1", api_version: "1", dataset_version: "v1-abc123", retrieval: { mode: "lexical_only", match_mode: "and", degraded_reason: null }, notices: [], usage: { charged: 1, remaining: 99, unlimited: false }, ...extra });

    if (u.pathname === "/healthz") return sendJson(res, 200, { status: "ok", service: "scicontext", api_version: "1" });
    if (u.pathname === "/v1/account") {
      return sendJson(res, 200, { data: { tier: "pro", label: "researcher", key_prefix: "sc_live_abc", credits_remaining: 2950, monthly_credits: 3000, rpm: 120, limits: { works_batch_minimal: 100, works_batch_toc: 50, works_batch_full: 10, claims_batch: 10 }, features: { similar_full_matches: true }, future_unknown_field: true }, meta: meta({ usage: { charged: 0, remaining: 2950, unlimited: false } }) });
    }
    if (u.pathname === "/v1/stats") {
      return sendJson(res, 200, { data: { status: "ok", service: "scicontext", api_version: "1", works: 1736969, tier2_plus: 420000, propositions: 980000, derivations: 310000, dataset_version: "v1-641792fe2805" }, meta: meta({ usage: { charged: 0, remaining: 2950, unlimited: false } }) });
    }
    if (u.pathname === "/v1/works/search" && req.method === "GET") {
      assert.equal(u.searchParams.get("query"), "unimodular gravity");
      assert.equal(u.searchParams.get("sort"), "citations");
      assert.equal(u.searchParams.get("published_before"), "2024-06-01");
      return sendJson(res, 200, { data: [{ work_id: "arxiv:hep-th/9308115", title: "Unimodular Gravity\u001b[31m\u0007Injected", year: 1993, publication_status: "future_status_enum", citation_count: 42, quality_grade: "A", fulltext_available: false, summary_one_liner: "Classic volume-preserving gravity." }], meta: meta({ retrieval: { mode: "lexical_fallback", match_mode: "or_fallback", degraded_reason: "vector_store_unavailable" }, notices: ["copyright_redacted"], page: { limit: 5, count: 1, has_more: true, next_cursor: "cur_xyz" } }) });
    }
    if (u.pathname === "/v1/works/search" && req.method === "POST") {
      const body = await readJsonBody(req);
      assert.deepEqual(body.queries, ["unimodular gravity", "vacuum energy"]);
      assert.deepEqual(body.categories, ["hep-th", "gr-qc"]);
      return sendJson(res, 200, { data: [{ work_id: "arxiv:2409.20482", title: "Batch Search Hit", year: 2024, publication_status: "preprint", citation_count: 5 }], meta: meta({ usage: { charged: 2, remaining: 97, unlimited: false } }) });
    }
    if (u.pathname === "/v1/works/card" && req.method === "GET") {
      assert.equal(u.searchParams.get("id"), "doi:10.1000/a,b#sec1");
      return sendJson(res, 200, { data: { requested_id: "doi:10.1000/a,b#sec1", work_id: "doi:10.1000/a,b#sec1", title: "Special Chars DOI Paper", quality_grade: "A", publication_status: "published", citation_count: 10, license_tier: "arxiv_nonexclusive", license_redacted: true, indexed_version: "v2", propositions: [{ claim_id: "doi:10.1000/a,b#thm1", verification_tier: "V2", claim_kind: "theorem", one_liner: "Holds for all D >= 4." }] }, meta: meta({ notices: ["copyright_redacted", "version_mismatch"] }) });
    }
    if (u.pathname === "/v1/works/batch" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (body.ids.includes("arxiv:2112.06663v1")) {
        return sendJson(res, 200, {
          data: [
            { requested_id: "doi:10.1002/andp.19053221004", work_id: "doi:10.1002/andp.19053221004", title: "Electrodynamics", propositions: [{ claim_id: "c1", assumptions: ["inertial frame"], regime: "v < c", evidence_counts: { supports: 10, refutes: 0 } }] },
            { requested_id: "arxiv:2112.06663v1", work_id: "arxiv:2112.06663", indexed_version: "v2", title: "Nonconservative unimodular gravity: Gravitational waves", propositions: [{ claim_id: "c2", claim_kind: "theorem", scope_status: "narrowed", assumptions: ["unitarity", "analyticity"], regime: "E << M", evidence_counts: { narrows: 1 } }] },
            { requested_id: "arxiv:hep-th/9308115", work_id: "arxiv:hep-th/9308115", title: "Unimodular Gravity", propositions: [{ claim_id: "c3", claim_kind: "no_go", one_liner: "Global shift symmetry obstructed.", evidence_counts: { refutes: 1 } }] },
          ],
          missing: [{ requested_id: "arxiv:9999.99999", reason: "not_found" }],
          meta: meta({ notices: ["version_mismatch"] }),
        });
      }
      assert.deepEqual(body.ids, ["arxiv:hep-th/9308115", "doi:10.1000/a,b#c", "arxiv:9999.99999"]);
      assert.equal(body.detail, "minimal");
      return sendJson(res, 200, { data: [{ work_id: "arxiv:hep-th/9308115", title: "Hep-th 93", quality_grade: "A", publication_status: "published", citation_count: 100 }, { work_id: "doi:10.1000/a,b#c", title: "Comma Hash DOI", quality_grade: "B", publication_status: "published", citation_count: 5 }], missing: [{ requested_id: "arxiv:9999.99999", reason: "not_found" }], meta: meta() });
    }
    if (u.pathname === "/v1/claims/search") {
      assert.equal(u.searchParams.get("query"), "vacuum energy");
      assert.equal(u.searchParams.get("published_before"), "2024-06-01");
      return sendJson(res, 200, { data: [{ claim_id: "arxiv:2409.20482#thm1", work_id: "arxiv:2409.20482", verification_tier: "V3", claim_kind: "theorem", label: "Theorem 1", one_liner: "Vacuum energy decouples." }], meta: meta() });
    }
    if (u.pathname === "/v1/claims/dossier") {
      assert.equal(u.searchParams.get("id"), "arxiv:2409.20482#thm1");
      return sendJson(res, 200, { data: { claim_id: "arxiv:2409.20482#thm1", work_id: "arxiv:2409.20482", work_title: "Unimodular Gravity", verification_tier: "V3", scope_status: "corroborated", one_liner: "Decouples.", statement_latex: "\\delta \\sqrt{-g} = 0", scoped_evidence_edges: [{ polarity: "supports", modality: "theory", citing_work_id: "arxiv:2501.00001", citing_work_year: 2025, verbatim_quote: "Confirmed." }] }, meta: meta() });
    }
    if (u.pathname === "/v1/claims/batch" && req.method === "POST") {
      const body = await readJsonBody(req);
      assert.deepEqual(body.ids, ["arxiv:2409.20482#thm1", "arxiv:hep-th/9308115#eq,2"]);
      return sendJson(res, 200, { data: [{ claim_id: "arxiv:2409.20482#thm1", work_id: "arxiv:2409.20482", verification_tier: "V3", scope_status: "corroborated", one_liner: "Claim A" }, { claim_id: "arxiv:hep-th/9308115#eq,2", work_id: "arxiv:hep-th/9308115", verification_tier: "V2", scope_status: "open", one_liner: "Claim B" }], missing: [], meta: meta() });
    }
    if (u.pathname === "/v1/claims/similar" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (body.claim_id) return sendJson(res, 200, { data: { visibility: "preview", redacted: true, external_risk: "high", collision_count: 3, matches: null, preview_titles: ["Paper X"] }, meta: meta() });
      assert.equal(body.statement_latex, "\\delta \\sqrt{-g} = 0");
      assert.equal(body.published_before, "2024-06-01");
      return sendJson(res, 200, { data: { visibility: "full", redacted: false, external_risk: "medium", matches: [{ claim_id: "arxiv:2409.20482#thm1", work_title: "Unimodular", verification_tier: "V3", score: 8.7, reasons: ["match"], one_liner: "Hits." }] }, meta: meta() });
    }
    if (u.pathname === "/v1/proofs/search") {
      assert.equal(u.searchParams.get("query"), "compactness");
      assert.equal(u.searchParams.get("l2_only"), "true");
      assert.equal(u.searchParams.get("published_before"), "2024-06-01");
      return sendJson(res, 200, { data: [{ proof_id: "arxiv:1410.2798::proof:1", work_id: "arxiv:1410.2798", target_label: "Theorem 1", proof_status: "formal_verified", technique_tags: ["bootstrap"], machinery: { extraction_tier: "L2_mined", obstacle_summary: "Cutoff argument." } }], meta: meta() });
    }
    if (u.pathname === "/v1/proofs/tex") {
      if (u.searchParams.get("label") === "Missing") return sendJson(res, 404, { error: { code: "not_found", message: "Slice not found", retryable: false, candidates: [{ target_label: "Theorem 1" }, { target_label: "Lemma 2" }], hint: "Use one of the available labels.", request_id: "req_404" } });
      return sendJson(res, 200, { data: { work_id: "arxiv:hep-th/9308115", license_tier: "arxiv_nonexclusive", license_redacted: true, charged: 0, slices: [], available_proof_ids: ["arxiv:hep-th/9308115::proof:1"], source_links: { arxiv_abs_url: "https://arxiv.org/abs/hep-th/9308115", arxiv_pdf_url: "https://arxiv.org/pdf/hep-th/9308115", doi_url: "", code_urls: ["https://github.com/example/unimodular"] } }, meta: meta({ notices: ["copyright_redacted"], usage: { charged: 0, remaining: 99, unlimited: false } }) });
    }
    if (u.pathname === "/v1/observations/search") return sendJson(res, 200, { data: [{ obs_id: "obs:nedm-2020", credibility_tier: "E4", subject_slug: "neutron", metric_slug: "edm", value_raw: "< 1.8e-26 e cm", one_liner: "|d_n| < 1.8e-26" }], meta: meta() });
    if (u.pathname === "/v1/observations/facets") return sendJson(res, 200, { data: { subjects: [{ slug: "neutron", count: 44 }], metrics: [{ slug: "edm", count: 12 }], units: [{ slug: "e cm", count: 10 }] }, meta: meta() });
    if (u.pathname === "/v1/sections/search") return sendJson(res, 200, { data: [{ work_id: "arxiv:2409.20482", heading: "Section 3: Loops", snippet: "Short anchor snippet.", license_redacted: true }], meta: meta({ notices: ["copyright_redacted"] }) });
    if (u.pathname === "/v1/tables/search") {
      assert.equal(u.searchParams.get("expand_rows"), "true");
      assert.equal(u.searchParams.get("include_rows"), null);
      return sendJson(res, 200, { data: [{ work_id: "arxiv:2409.20482", label: "Table 1", caption: "Parameters", row_count: 8, rows: [], license_redacted: true }], meta: meta() });
    }
    if (u.pathname === "/v1/artifacts/search") return sendJson(res, 200, { data: [{ work_id: "arxiv:2409.20482", kind: "formal_proof", framework: "lean4", zero_sorry_verified: true, url: "https://github.com/example/proof" }], meta: meta() });
    if (u.pathname === "/v1/concepts/lookup") return sendJson(res, 200, { data: { canonical_name: "Unimodular Gravity", maturity_status: "established", work_count: 142, published_work_count: 98, earliest_year: 1989 }, meta: meta() });
    if (u.pathname === "/v1/gaps/search") return sendJson(res, 200, { data: [{ gap_type: "regime_limitation", status: "open", work_id: "arxiv:2409.20482", one_liner: "Two-loop torsion open." }], meta: meta() });
    if (u.pathname === "/v1/journals/search") return sendJson(res, 200, { data: [{ journal: "JHEP", paper_count: 484, avg_citations: 35.8, free_path: true, double_blind: false }], meta: meta() });
    return sendJson(res, 404, { error: { code: "not_found", message: "Unknown route" } });
  });

  try {
    const baseFlags = ["--home", tmpHome, "--url", srv.baseUrl, "--api-key", "sc_live_abc"];

    // Setup a Codex config with legacy invalid key to verify doctor catches it
    fs.mkdirSync(path.join(tmpHome, ".codex"), { recursive: true });
    fs.writeFileSync(path.join(tmpHome, ".codex", "config.toml"), "[mcp_servers.scicontext]\nurl = \"https://api.scicontext.com/mcp\"\ntransport = \"streamable-http\"\n");
    const docRes = await runCli(["doctor", "--json", ...baseFlags]);
    assert.equal(docRes.code, 0, docRes.stderr);
    const doc = JSON.parse(docRes.stdout);
    assert.equal(doc.ok, true);
    assert.equal(doc.checks.healthz.ok, true);
    assert.equal(doc.checks.auth.account.tier, "pro");
    assert.equal(doc.checks.auth.account.rpm_limit, 120);
    assert.equal(doc.checks.stats.works, 1736969);
    const codexDiag = doc.checks.hosts.find((h) => h.host === "codex");
    assert.equal(codexDiag.status, "misconfigured");
    const docTxt = await runCli(["doctor", ...baseFlags]);
    assert.equal(docTxt.code, 0, docTxt.stderr);
    assert.match(docTxt.stdout, /rpm=120/);

    // Audit-bib on sample.bib
    const bibRes = await runCli(["audit-bib", SAMPLE_BIB, "--json", ...baseFlags]);
    assert.equal(bibRes.code, 0, bibRes.stderr);
    const bib = JSON.parse(bibRes.stdout);
    assert.equal(bib.summary.total_entries, 5);
    assert.equal(bib.summary.verified, 3);
    assert.equal(bib.summary.missing_or_ghost, 1);
    assert.equal(bib.summary.no_identifier, 1);
    assert.equal(bib.summary.version_mismatches, 1);
    assert.ok(bib.summary.claims_with_assumptions_or_regime >= 2);
    assert.ok(bib.summary.caution_warnings >= 2);
    assert.equal(bib.verified.find((v) => v.citekey === "einstein1905").lookup_id, "doi:10.1002/andp.19053221004");

    const acc = await runCli(["whoami", ...baseFlags]);
    assert.equal(acc.code, 0, acc.stderr);
    assert.match(acc.stdout, /Batch limits: works\(minimal=100, toc=50, full=10\) \| claims=10/);

    const st = await runCli(["stats", ...baseFlags]);
    assert.equal(st.code, 0, st.stderr);
    assert.match(st.stdout, /v1-641792fe2805/);

    const ws = await runCli(["resolve", "unimodular gravity", "--sort", "citations", "--published-before", "2024-06-01", "--limit", "5", ...baseFlags]);
    assert.equal(ws.code, 0, ws.stderr);
    assert.equal(ws.stdout.includes("\u001b"), false);
    assert.equal(ws.stdout.includes("\u0007"), false);
    assert.match(ws.stdout, /future_status_enum/);
    assert.match(ws.stdout, /next_cursor=cur_xyz/);

    const wsb = await runCli(["works-search", "--query", "unimodular gravity", "--query", "vacuum energy", "--categories", "hep-th,gr-qc", ...baseFlags]);
    assert.equal(wsb.code, 0, wsb.stderr);

    const cardOne = await runCli(["card", "doi:10.1000/a,b#sec1", ...baseFlags]);
    assert.equal(cardOne.code, 0, cardOne.stderr);
    assert.match(cardOne.stdout, /Indexed version: v2/);

    const cardMany = await runCli(["card", "arxiv:hep-th/9308115", "doi:10.1000/a,b#c", "arxiv:9999.99999", "--detail", "minimal", ...baseFlags]);
    assert.equal(cardMany.code, 0, cardMany.stderr);
    assert.match(cardMany.stdout, /Missing \(1\):/);

    const cs = await runCli(["query", "vacuum energy", "--published-before", "2024-06-01", ...baseFlags]);
    assert.equal(cs.code, 0, cs.stderr);

    const dos1 = await runCli(["dossier", "arxiv:2409.20482#thm1", ...baseFlags]);
    assert.equal(dos1.code, 0, dos1.stderr);

    const dosMany = await runCli(["dossier", "arxiv:2409.20482#thm1", "arxiv:hep-th/9308115#eq,2", ...baseFlags]);
    assert.equal(dosMany.code, 0, dosMany.stderr);

    const simBad = await runCli(["similar", "x=1", "--claim-id", "arxiv:2409.20482#thm1", ...baseFlags]);
    assert.equal(simBad.code, 2);

    const simPreview = await runCli(["similar", "--claim-id", "arxiv:2409.20482#thm1", ...baseFlags]);
    assert.equal(simPreview.code, 0, simPreview.stderr);

    const simFull = await runCli(["similar", "\\delta \\sqrt{-g} = 0", "--published-before", "2024-06-01", ...baseFlags]);
    assert.equal(simFull.code, 0, simFull.stderr);

    const ps = await runCli(["proof-search", "compactness", "--l2-only", "--published-before", "2024-06-01", ...baseFlags]);
    assert.equal(ps.code, 0, ps.stderr);

    const ptRed = await runCli(["proof-tex", "arxiv:hep-th/9308115", ...baseFlags]);
    assert.equal(ptRed.code, 0, ptRed.stderr);
    assert.match(ptRed.stdout, /Source links: https:\/\/arxiv\.org\/abs\/hep-th\/9308115, https:\/\/arxiv\.org\/pdf\/hep-th\/9308115, https:\/\/github\.com\/example\/unimodular/);

    const ptMiss = await runCli(["proof-tex", "arxiv:hep-th/9308115", "--label", "Missing", ...baseFlags]);
    assert.equal(ptMiss.code, 1);
    assert.match(ptMiss.stderr, /Candidates: Theorem 1, Lemma 2/);

    const obs = await runCli(["experiments", "neutron EDM", ...baseFlags]);
    assert.equal(obs.code, 0, obs.stderr);

    const facets = await runCli(["observations-facets", "neutron", ...baseFlags]);
    assert.equal(facets.code, 0, facets.stderr);

    const sec = await runCli(["sections", "renormalization", ...baseFlags]);
    assert.equal(sec.code, 0, sec.stderr);

    const tbl1 = await runCli(["tables", "cosmology", "--include-rows", ...baseFlags]);
    assert.equal(tbl1.code, 0, tbl1.stderr);
    const tbl2 = await runCli(["tables", "cosmology", "--expand-rows", ...baseFlags]);
    assert.equal(tbl2.code, 0, tbl2.stderr);

    const art = await runCli(["artifacts", "lean4", "--zero-sorry-only", ...baseFlags]);
    assert.equal(art.code, 0, art.stderr);
    assert.match(art.stdout, /\[formal_proof\|lean4\|zero_sorry\]/);

    const con = await runCli(["concept", "unimodular gravity", ...baseFlags]);
    assert.equal(con.code, 0, con.stderr);

    const gap = await runCli(["gaps", "torsion", ...baseFlags]);
    assert.equal(gap.code, 0, gap.stderr);

    const jrn = await runCli(["journals", "JHEP", ...baseFlags]);
    assert.equal(jrn.code, 0, jrn.stderr);

    for (const req of seen) {
      assert.ok(req.path === "/healthz" || req.path.startsWith("/v1/"), `Unexpected path: ${req.path}`);
      assert.ok(req.idem, `Missing Idempotency-Key on ${req.method} ${req.path}`);
    }
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("GET retries on 503 and 429 reusing the exact same Idempotency-Key; POST never retries", async () => {
  const tmpHome = makeTempDir();
  const getAttempts = [];
  let postAttempts = 0;
  const srv = await startMockServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    if (u.pathname === "/v1/stats" && req.method === "GET") {
      getAttempts.push(req.headers["idempotency-key"]);
      if (getAttempts.length === 1) return sendJson(res, 503, { error: { code: "service_unavailable", message: "Transient" } });
      if (getAttempts.length === 2) return sendJson(res, 429, { error: { code: "rate_limited", message: "Slow down", retry_after_s: 0 } }, { "Retry-After": "0" });
      return sendJson(res, 200, { data: { status: "ok", api_version: "1", works: 42 }, meta: { usage: { charged: 0, remaining: 100 } } });
    }
    if (u.pathname === "/v1/claims/similar" && req.method === "POST") {
      postAttempts += 1;
      return sendJson(res, 503, { error: { code: "service_unavailable", message: "No POST retry" } });
    }
    return sendJson(res, 404, { error: { code: "not_found", message: "Not found" } });
  });

  try {
    const ok = await runCli(["stats", "--home", tmpHome, "--url", srv.baseUrl]);
    assert.equal(ok.code, 0, ok.stderr);
    assert.equal(getAttempts.length, 3);
    assert.equal(getAttempts[0], getAttempts[1]);
    assert.equal(getAttempts[1], getAttempts[2]);

    const postFail = await runCli(["similar", "E=mc^2", "--home", tmpHome, "--url", srv.baseUrl]);
    assert.equal(postFail.code, 1);
    assert.equal(postAttempts, 1);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("401/402/403 exit 3, 410/429 exit 1, and --json error outputs structured JSON to stderr only", async () => {
  const tmpHome = makeTempDir();
  const srv = await startMockServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    if (u.pathname === "/healthz") return sendJson(res, 200, { status: "ok" });
    if (u.pathname === "/v1/stats") return sendJson(res, 200, { data: { status: "ok", works: 1 } });
    if (req.headers.authorization === "Bearer sc_bad") return sendJson(res, 401, { error: { code: "invalid_api_key", message: "Bad key.", request_id: "req_401" } });
    if (req.headers.authorization === "Bearer sc_broke") return sendJson(res, 402, { error: { code: "insufficient_credits", message: "Out of credits." } });
    if (req.headers.authorization === "Bearer sc_limited") return sendJson(res, 429, { error: { code: "rate_limited", message: "Quota hit.", retry_after_s: 42 } }, { "Retry-After": "42" });
    if (u.pathname === "/v1/concepts/lookup") return sendJson(res, 410, { error: { code: "endpoint_moved", message: "Moved.", details: { successor: "/v1/concepts/vnext" } } });
    return sendJson(res, 200, { data: {} });
  });

  try {
    const bad = await runCli(["whoami", "--home", tmpHome, "--url", srv.baseUrl, "--api-key", "sc_bad", "--json"]);
    assert.equal(bad.code, 3);
    assert.equal(bad.stdout, "");
    const badErr = JSON.parse(bad.stderr).error;
    assert.equal(badErr.code, "invalid_api_key");
    assert.equal(badErr.request_id, "req_401");

    const broke = await runCli(["whoami", "--home", tmpHome, "--url", srv.baseUrl, "--api-key", "sc_broke"]);
    assert.equal(broke.code, 3);

    const docBad = await runCli(["doctor", "--home", tmpHome, "--url", srv.baseUrl, "--api-key", "sc_bad", "--json"]);
    assert.equal(docBad.code, 3);
    assert.equal(JSON.parse(docBad.stdout).checks.auth.account.ok, false);

    const lim = await runCli(["whoami", "--home", tmpHome, "--url", srv.baseUrl, "--api-key", "sc_limited"]);
    assert.equal(lim.code, 1);
    assert.match(lim.stderr, /Retry after 42s/);

    const moved = await runCli(["concept", "foo", "--home", tmpHome, "--url", srv.baseUrl]);
    assert.equal(moved.code, 1);
    assert.match(moved.stderr, /Successor: \/v1\/concepts\/vnext/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("request timeout covers slow response body reads", async () => {
  const tmpHome = makeTempDir();
  const srv = await startMockServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.write('{"data": {"status": "ok"');
    const timer = setTimeout(() => { res.end("}}"); }, 2500);
    req.on("close", () => clearTimeout(timer));
  });
  try {
    const res = await runCli(["stats", "--home", tmpHome, "--url", srv.baseUrl, "--timeout", "0.3"]);
    assert.equal(res.code, 1);
    assert.match(res.stderr, /timed out|timeout|aborted/i);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("setup writes Antigravity global skill path and respects CLAUDE_CONFIG_DIR & CODEX_HOME", async () => {
  const tmpHome = makeTempDir("scicontext-env-home-");
  const customClaude = path.join(tmpHome, "custom-claude");
  const customCodex = path.join(tmpHome, "custom-codex");
  fs.mkdirSync(customClaude, { recursive: true });
  fs.mkdirSync(customCodex, { recursive: true });
  const srv = await startMockServer((req, res) => sendJson(res, 200, { data: { tier: "pro", credits_remaining: 42 } }));
  try {
    const res = await runCli(["setup", "--home", tmpHome, "--url", srv.baseUrl, "--api-key", "sc_live_envtest", "--json"], {
      env: { CLAUDE_CONFIG_DIR: customClaude, CODEX_HOME: customCodex, XDG_CONFIG_HOME: path.join(tmpHome, "ignored-xdg") },
    });
    assert.equal(res.code, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.deepEqual(out.detected_hosts.sort(), ["claude", "codex"]);
    assert.ok(fs.existsSync(path.join(tmpHome, ".gemini", "config", "skills", "scicontext", "SKILL.md")));
    assert.ok(fs.existsSync(path.join(customClaude, "skills", "scicontext", "SKILL.md")));
    assert.ok(JSON.parse(fs.readFileSync(path.join(customClaude, ".claude.json"), "utf8")).mcpServers.scicontext.headers.Authorization.includes("sc_live_envtest"));
    assert.match(fs.readFileSync(path.join(customCodex, "config.toml"), "utf8"), /Bearer sc_live_envtest/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("login - verifies via GET /v1/account before atomic 0600 write, guards Bearer prefix, and updates configured hosts", async () => {
  const tmpHome = makeTempDir("scicontext-login-home-");
  const cfgDir = path.join(tmpHome, ".scicontext");
  const cfgPath = path.join(cfgDir, "config.json");
  fs.mkdirSync(cfgDir, { recursive: true, mode: 0o700 });
  const origCfg = JSON.stringify({ api_key: "sc_live_existing_old", api_url: "https://api.scicontext.com" }, null, 2);
  fs.writeFileSync(cfgPath, origCfg, { mode: 0o600 });

  fs.mkdirSync(path.join(tmpHome, ".cursor"), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { scicontext: { type: "http", url: "https://api.scicontext.com/mcp", headers: { Authorization: "Bearer sc_live_existing_old" } } } }));

  const srv = await startMockServer((req, res) => {
    if (req.url === "/v1/account" && req.headers.authorization === "Bearer sc_live_valid_new") {
      return sendJson(res, 200, { data: { tier: "pro", credits_remaining: 2999 } });
    }
    return sendJson(res, 401, { error: { code: "invalid_api_key", message: "Invalid key" } });
  });
  try {
    // 1. Bearer prefix rejected before network call
    const bearerRes = await runCli(["login", "-", "--home", tmpHome, "--url", srv.baseUrl], { stdin: "Bearer sc_live_valid_new\n" });
    assert.equal(bearerRes.code, 2);
    assert.match(bearerRes.stderr, /Bearer/);
    assert.equal(fs.readFileSync(cfgPath, "utf8"), origCfg);

    // 2. Failed /v1/account verification exits 3 and does NOT overwrite old config
    const badRes = await runCli(["login", "-", "--home", tmpHome, "--url", srv.baseUrl], { stdin: "sc_live_bad\n" });
    assert.equal(badRes.code, 3);
    assert.equal(fs.readFileSync(cfgPath, "utf8"), origCfg);

    // 3. setup --api-key reuses verify-before-write and preserves old config on 401
    const badSetup = await runCli(["setup", "--home", tmpHome, "--url", srv.baseUrl, "--api-key", "sc_live_bad"]);
    assert.equal(badSetup.code, 3);
    assert.equal(fs.readFileSync(cfgPath, "utf8"), origCfg);

    // 4. Successful login - atomically writes 0600, updates configured host header, prints 2-line receipt
    const okRes = await runCli(["login", "-", "--home", tmpHome, "--url", srv.baseUrl], { stdin: "sc_live_valid_new\n" });
    assert.equal(okRes.code, 0, okRes.stderr);
    const lines = okRes.stdout.trim().split(/\r?\n/);
    assert.equal(lines.length, 2);
    assert.match(lines[0], /✓ Verified \(pro, 2999 credits\) & saved to ~\/\.scicontext\/config\.json/);
    assert.equal(lines[1], 'Return to your AI agent and reply "continue".');
    assert.equal(fs.statSync(cfgPath).mode & 0o777, 0o600);
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, "utf8")).api_key, "sc_live_valid_new");
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmpHome, ".cursor", "mcp.json"), "utf8")).mcpServers.scicontext.headers.Authorization, "Bearer sc_live_valid_new");
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("GET 429 daily_quota_exceeded (retryable: false) performs zero retries, exits 3, and outputs error.action without hint swallowing", async () => {
  const tmpHome = makeTempDir("scicontext-quota-home-");
  let hits = 0;
  const srv = await startMockServer((req, res) => {
    hits += 1;
    const u = new URL(req.url, "http://127.0.0.1");
    if (u.pathname === "/v1/works/search") {
      return sendJson(res, 429, {
        error: {
          code: "daily_quota_exceeded",
          message: "Anonymous daily quota exhausted.",
          retryable: false,
          hint: "Daily anonymous quota reached.",
          details: { action_url: "https://scicontext.com/settings/apikeys?from=quota&action=create", recovery_command: "npx scicontext login" },
        },
      }, { "X-RateLimit-Reason": "anonymous_daily_quota", "Retry-After": "0" });
    }
    return sendJson(res, 402, { error: { code: "insufficient_credits", message: "Out of credits.", hint: "Upgrade plan." } });
  });
  try {
    // 1. --json mode: zero retries, exit 3, structured error.action on stderr
    const jsonRes = await runCli(["resolve", "gravity", "--home", tmpHome, "--url", srv.baseUrl, "--json"]);
    assert.equal(jsonRes.code, 3);
    assert.equal(hits, 1, "Must not retry non-retryable 429 daily_quota_exceeded");
    assert.equal(jsonRes.stdout, "");
    const errObj = JSON.parse(jsonRes.stderr).error;
    assert.equal(errObj.code, "daily_quota_exceeded");
    assert.equal(errObj.action.url, "https://scicontext.com/settings/apikeys?from=quota&action=create");
    assert.equal(errObj.action.command, "npx scicontext login");
    assert.match(errObj.action.resume_hint, /continue/);

    // 2. Human mode: zero retries, exit 3, 3-line recovery card printed even when backend hint is present
    const txtRes = await runCli(["resolve", "gravity", "--home", tmpHome, "--url", srv.baseUrl]);
    assert.equal(txtRes.code, 3);
    assert.equal(hits, 2);
    assert.match(txtRes.stderr, /1\. .*https:\/\/scicontext\.com\/settings\/apikeys\?from=quota&action=create/);
    assert.match(txtRes.stderr, /2\. Run: npx scicontext login/);
    assert.match(txtRes.stderr, /3\. Reply "continue" to your agent\./);

    // 3. 402 insufficient_credits fallback billing URL (no re-login command required)
    const brokeJson = await runCli(["whoami", "--home", tmpHome, "--url", srv.baseUrl, "--json"]);
    assert.equal(brokeJson.code, 3);
    const brokeAct = JSON.parse(brokeJson.stderr).error.action;
    assert.equal(brokeAct.url, "https://scicontext.com/settings/billing?from=credits");
    assert.equal(brokeAct.command, null);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("mergeToml ignores commented [mcp_servers.scicontext] and setup --project verifies key on global_fallback", async () => {
  const tmpHome = makeTempDir("scicontext-p2-home-");
  const tmpProj = makeTempDir("scicontext-p2-proj-");
  const srv = await startMockServer((req, res) => {
    if (req.url === "/healthz") return sendJson(res, 200, { status: "ok" });
    if (req.url === "/v1/stats") return sendJson(res, 200, { data: { status: "ok", works: 1 } });
    if (req.url === "/v1/account" && req.headers.authorization === "Bearer sc_live_good") {
      return sendJson(res, 200, { data: { tier: "pro", credits_remaining: 100 } });
    }
    return sendJson(res, 401, { error: { code: "invalid_api_key", message: "Invalid key" } });
  });
  try {
    // 1. Commented header in config.toml must not be matched/truncated by mergeToml or inspectHost
    const codexDir = path.join(tmpHome, ".codex");
    fs.mkdirSync(codexDir, { recursive: true });
    const tomlPath = path.join(codexDir, "config.toml");
    const commented = '# [mcp_servers.scicontext]\n[mcp_servers.keep]\nurl = "https://keep.example/mcp"\n';
    fs.writeFileSync(tomlPath, commented);
    const docBefore = await runCli(["doctor", "--home", tmpHome, "--url", srv.baseUrl, "--api-key", "sc_live_good", "--json"]);
    assert.equal(docBefore.code, 0, docBefore.stderr);
    assert.equal(JSON.parse(docBefore.stdout).checks.hosts.find((h) => h.host === "codex").status, "not_configured");
    const setupCodex = await runCli(["setup", "--home", tmpHome, "--url", srv.baseUrl, "--api-key", "sc_live_good", "--host", "codex"]);
    assert.equal(setupCodex.code, 0, setupCodex.stderr);
    const afterToml = fs.readFileSync(tomlPath, "utf8");
    assert.match(afterToml, /^# \[mcp_servers\.scicontext\]$/m);
    assert.match(afterToml, /\[mcp_servers\.keep\]\nurl = "https:\/\/keep\.example\/mcp"/);
    assert.match(afterToml, /^\[mcp_servers\.scicontext\]$/m);

    // 2. setup --project --host antigravity --api-key <bad> must verify and refuse to write global_fallback
    const agPath = path.join(tmpHome, ".gemini", "config", "mcp_config.json");
    const badProj = await runCli(["setup", "--home", tmpHome, "--url", srv.baseUrl, "--project", "--project-dir", tmpProj, "--host", "antigravity", "--api-key", "sc_live_bad"]);
    assert.equal(badProj.code, 3);
    assert.equal(fs.existsSync(agPath), false);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});
