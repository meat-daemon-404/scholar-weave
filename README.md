# 智阅织程 ScholarWeave —— 全流程科研助手 Agent

在线演示：**https://scholar-weave.pages.dev**

> 「模型负责听懂，内核负责算对；执行前唤醒因果免疫记忆，输出前逐句核验原文数字。」

## 1. 项目介绍

**智阅织程（ScholarWeave）** 是一款面向全流程科研场景的 AI4S Agent 应用，基于 **「确定性科研内核 + 因果免疫记忆 + 边缘全栈工作台」** 三核融合架构设计，覆盖从文献解析、抗幻觉溯源问答、双语双向精读、arXiv 推荐、20+ 论文引用图谱发现，到学术写作自查与实验 CSV 一键出图（SVG / TikZ / Mermaid）及培养方案核对的完整闭环。

## 2. 技术架构

| 包 / 目录 | 技术选型 | 核心职责 |
| --- | --- | --- |
| `packages/research-engine` | TypeScript Strict（零 IO） | `agent-loop`、`immune-memory`、`pdf-dedup`、`rag-verify`、`ref-jump`、`citation-graph`、`copilot-viz` |
| `packages/kernel` | TypeScript Strict（零 IO） | 12 条培养方案规则校验、先修链检测、学分核算与加权 GPA 计算 |
| `packages/shared` | Zod + TypeScript | 前后端共享契约与数据校验 Schema |
| `apps/api` | Hono + Drizzle ORM + Cloudflare D1 | `/api/research/*`、`/api/auth/*`、`/api/profile/*`、`/api/health` |
| `apps/web` | React 19 + Vite 8 + Tailwind v4 + pdfjs-dist + tesseract.js + KaTeX | 深色科研对话工作台、真实 PDF/OCR 解析、22 节点引用图谱、CSV 制图 |

## 3. 安装与本地运行

### 环境依赖
- Node.js `>= 22.18`（推荐 Node 24）
- `pnpm@11.7.0`

### 快速启动
```bash
git clone <your-repo-url>
cd scholar-weave
cp .env.example apps/api/.dev.vars
pnpm install
pnpm check       # 全仓 TypeScript + ESLint + Vitest（65 项测试）
pnpm dev:web     # 启动前端工作台（默认 http://127.0.0.1:5173）
```

### 生产构建与部署
```bash
pnpm build
# 部署前端至 Cloudflare Pages
cd apps/web && npx wrangler pages deploy dist --project-name scholar-weave --branch main
```

## 4. 关键测试结果
- 全仓静态检查与测试 `pnpm check` + `@scholarweave/research-engine test`：**65 / 65 通过**。
- 线上真实浏览器巡检（`https://scholar-weave.pages.dev`）：桌面端 1080p 与移动端 `390×844` 全路由通过，控制台 `0` 报错。
