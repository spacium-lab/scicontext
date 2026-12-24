<p align="left">
  <a href="https://scicontext.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://scicontext.com/logo-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="https://scicontext.com/logo.png" />
      <img src="https://scicontext.com/logo.png" alt="SciContext 标志" width="48" height="48" />
    </picture>
  </a>
</p>

# SciContext（律历）

[English](./README.md) · 简体中文

[![Install in Cursor](https://img.shields.io/badge/Cursor-Install%20MCP-000000?style=flat&logo=cursor)](https://cursor.com/en/install-mcp?name=scicontext&config=eyJ1cmwiOiJodHRwczovL2FwaS5zY2ljb250ZXh0LmNvbS9tY3AifQ==)
[![Install in VS Code](https://img.shields.io/badge/VS%20Code-Install%20MCP-007ACC?style=flat&logo=visualstudiocode)](https://insiders.vscode.dev/redirect/mcp/install?name=scicontext&config=%7B%22name%22%3A%22scicontext%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.scicontext.com%2Fmcp%22%7D)
[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-com.scicontext%2Fscicontext-blue?style=flat)](./server.json)

**172 万+ arXiv 文献目录 · 14.2 万+ 全文 LaTeX 定理图谱** —— 面向 **SciContext Public API v1**（[scicontext.com](https://scicontext.com)）的零依赖命令行工具（CLI）、远程 Streamable HTTP MCP 多宿主配置器与 Agent Skill（Node `>=18`，`dependencies: {}`）。非 `CC BY/CC0` 许可作品仅返回结构化科学事实与 `<=35 words` 原文锚点。

## 快速上手

```bash
# 安装 Agent Skill（支持 Claude Code、Cursor、Codex、Antigravity、Gemini CLI 等）
npx skills add spacium-lab/scicontext

# 自动探测本机已安装的 MCP 宿主并完成接入（支持 8 大宿主）
npx scicontext setup

# 校验并安全保存 API Key（支持终端隐藏回显粘贴、- 标准输入或直接传参）
npx scicontext login

# 手动指定宿主与 API Key
npx scicontext setup --api-key sc_live_your_key --host claude,cursor,codex,windsurf,cline,antigravity,gemini,vscode

# 仅演练不落盘（文本与 --json 输出均严格脱敏 API Key）
npx scicontext setup --api-key sc_live_your_key --host all --dry-run

# 项目级配置（仅写入环境变量引用，绝不把明文 API Key 写进仓库文件）
npx scicontext setup --project --host claude,cursor,codex,vscode

# 无损环境体检（检查 /healthz、鉴权、8 宿主 MCP 配置与 /v1/stats）
npx scicontext doctor

# 查看当前档位、剩余额度与批量上限（0 额度消耗）
npx scicontext whoami

# 查看公开 v1 语料统计与数据集版本（0 额度消耗）
npx scicontext stats
```

## 多生态插件与注册表安装

- **Claude Code 插件市场**：先运行 `/plugin marketplace add spacium-lab/scicontext`，再运行 `/plugin install scicontext@scicontext-marketplace`（对应 [`.claude-plugin/marketplace.json`](./.claude-plugin/marketplace.json) 与 [`.claude-plugin/plugin.json`](./.claude-plugin/plugin.json)）。
- **MCP Registry（`2025-12-11`）**：`com.scicontext/scicontext`（[`server.json`](./server.json)），指向 `https://api.scicontext.com/mcp`。
- **通用 Agent 插件 / MCP 清单**：[`plugin.json`](./plugin.json) 与 [`mcp.json`](./mcp.json)。

## 核心命令（`/v1/*`）

```bash
# 投稿前审计 BibTeX 文件（排查幽灵/缺失 DOI、假设条件、反驳/争议警示、license_redacted；若含 indexed_version 元数据则同步核查版本偏移）
npx scicontext audit-bib refs.bib
# 体验内置样例（2 篇真实 arXiv 论文 + 1 条伪造幽灵 DOI）
npx scicontext audit-bib examples/sample.bib

# 文献检索（传入多个 --query 时自动切换 POST /v1/works/search）
npx scicontext resolve "unimodular gravity" --sort balanced --published-before 2025-01-01 --limit 10
npx scicontext works-search --query "unimodular gravity" --query "vacuum energy"

# 文献卡片（单 ID 走 GET /v1/works/card；多 ID 自动走 POST /v1/works/batch）
npx scicontext card arxiv:2112.06663 --detail toc
npx scicontext works-batch arxiv:2112.06663 arxiv:2409.20482 --detail minimal

# 定理/论断检索与详情档案
npx scicontext query "vacuum energy" --published-before 2025-01-01 --limit 10
npx scicontext dossier arxiv:2112.06663#brg1
npx scicontext claims-batch arxiv:2112.06663#brg1 arxiv:2409.20482#thm1

# 跨符号公式撞车检重（语句与 --claim-id 二选一；支持 @文件 或 - 标准输入）
npx scicontext similar @claim.tex --limit 10
npx scicontext similar --claim-id arxiv:2409.20482#thm1

# 证明检索与源码级 LaTeX 证明切片（自动遵守 license_redacted 许可边界）
npx scicontext proof-search "compactness" --l2-only --limit 5
npx scicontext proof-tex arxiv:2112.06663 --label "Theorem 1" --resolve-refs

# 实验观测数据与零消耗分面探索
npx scicontext observations-facets "neutron"
npx scicontext experiments "neutron EDM"

# 章节、表格（--expand-rows）、形式化产物、概念成熟度、开放问题与期刊指标
npx scicontext sections "renormalization" --limit 5
npx scicontext tables "cosmological parameters" --expand-rows
npx scicontext artifacts "lean4" --zero-sorry-only
npx scicontext concept "unimodular gravity"
npx scicontext gaps "dark energy"
npx scicontext journals "JHEP"
```

- 任意命令加 `--dry-run` 即可离线查看 HTTP 方法、URL、脱敏请求头、请求体、`Idempotency-Key` 与最坏额度消耗，不发任何网络请求。
- 加 `--json` 在 `stdout` 输出原始 `{data, missing?, meta}`（错误时在 `stderr` 输出结构化 `{error: {...}}`）。
- `similar`、`works-batch`、`claims-batch` 与 `audit-bib` 支持 `@<文件路径>` 或 `-`（标准输入），避免 `$`、`\`、`"` 在 Shell 中转义出错。
- 运行 `scicontext <命令> --help` 查看精炼的 `Usage / When / Avoid when / Credits / Flags` 说明。

## 远程 MCP（`https://api.scicontext.com/mcp`）

默认暴露全部 **9 个工具**，也可通过 `?toolsets=` / `?tools=`（或请求头 `X-MCP-Toolsets` / `X-MCP-Tools`）按需裁剪：

- 预设工具集：`default`/`all`、`literature`（`search_works`、`get_works`、`query_context`）、`theory`（`search_claims`、`get_claim_dossiers`、`find_similar_claims`）、`proofs`（`search_proofs`、`get_proof_tex`、`get_claim_dossiers`）、`astro_phys`（`search_works`、`search_observations`、`query_context`）。
- 全部 9 个工具：`search_works`、`get_works`、`search_claims`、`get_claim_dossiers`、`find_similar_claims`、`search_proofs`、`get_proof_tex`、`search_observations`、`query_context`（含 `kind="account"|"stats"`）。

批量计费档位（**20/10/5 阶梯**，`0` 命中扣 `0` 额度）：`works-batch` `minimal` = 20 条/次、`toc` = 10 条/次、`full` = 5 条/次；`claims-batch` = 5 条/次。

## 退出码与宽容解析

- 退出码：`0` 成功、`1` 网络/接口/限流异常、`2` 参数或用法校验错误、`3` 鉴权/权限/额度不足（`401`/`402`/`403` 及 `daily_quota_exceeded`）。
- 未知参数或拼错子命令会在发起网络请求前直接拦截，给出编辑距离纠错建议并以退出码 `2` 结束。
- 非可再分发许可作品自动标记 `license_redacted: true`。仅对幂等 `GET` 请求做最多 2 次重试（`retryable: false` 或 `daily_quota_exceeded` 永不重试），并复用同一个 `Idempotency-Key`。

## 配置优先级

1. 命令行参数：`--api-key <key>`、`--url <api_url>`、`--mcp-url <mcp_url>`、`--home <dir>`
2. 环境变量：`SCICONTEXT_API_KEY`、`SCICONTEXT_API_URL`、`SCICONTEXT_MCP_URL`
3. 配置文件：`~/.scicontext/config.json`（权限 `0600`）
4. 默认值：`https://api.scicontext.com` 与 `https://api.scicontext.com/mcp`
