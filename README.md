# 智阅织程 ScholarWeave —— 全流程 AI4S 科研智能体

- 在线演示：**https://scholar-weave.pages.dev**（免填 Key 默认内置 `Deepseek-v4-flash` 云端流式推理与思考链）
- 开源仓库：**https://github.com/meat-daemon-404/scholar-weave**
- 核心理念：**「模型负责听懂，内核负责算对；执行前唤醒因果免疫记忆，输出前逐句核验原文数字与引用。」**

## 1. 项目定位与创新亮点

**智阅织程（ScholarWeave）** 是一款面向全流程科研场景的 AI4S Research Agent 应用，围绕 **「因果免疫记忆（`<immune_memory>`） + 确定性科研内核 + 边缘全栈流式工作台」** 构建，打通从多模态文献解析到出版级图表与综述产出的完整闭环：

1. **统一文献库与多模态解析闭环（IndexedDB + PDF.js + Tesseract.js）**
   - 上传本地 PDF 后自动执行双栏阅读顺序重排、LaTeX 公式特征识别、扫描页精准 OCR 规划与本地识别、层级目录树（TOC）与图表题注提取，并持久化原件二进制与语义切片。
   - 上传瞬间自动执行全库跨版本语义去重（例如 `1706.03762 v1` 与 `v7`），呈现段落级 Diff 并一键保留推荐版本。
2. **真 LLM 流式 Agent + 因果免疫记忆 + Prompt 审计台**
   - 支持 **BYOK（自带 DeepSeek-V3/R1、OpenAI、通义千问等兼容 API Key，仅存浏览器本地）** 经由 Cloudflare Pages Functions（`POST /api/research/agent/stream`）实时 SSE 流式推理；无 Key 时自动无缝降级为本地确定性零幻觉科研引擎。
   - **输出后置抗幻觉门禁**：LLM 输出的每个数字均经 `verifyClaimAgainstSources` 对照原文证据片段核验，未证实数字实时拦截并自动蒸馏新的因果免疫规则。
   - 内置 **Prompt 审计台**：完整留存每轮 System Prompt、`<immune_memory>`、工具调用链、拦截结果与延迟，支持一键导出 Markdown / JSON 审计报告（适配国赛答辩 30% 审查要求）。
3. **版式感知双语联动阅读与行级溯源高亮**
   - 支持 **PDF.js 原件画布渲染** + **层级目录树（TOC）跳转** + **中英双栏同步滚动** + **划词翻译 / 追问原文** + **`[n]` ↔ References 双向跳转**。
   - 右侧溯源问答卡片点击后通过 `locateLine`（精确匹配 + LCS 最长公共子串）自动翻页并金色高亮原文对应行。
4. **PageRank 引用图谱 + 服务端 arXiv 无跨域代理 + 自动综述**
   - 迭代计算 **PageRank** 权威度、**4 类研究社区聚类**、**BFS 最短引用路径追踪** 与 **Swanson 跨脉络 Future Work 桥接**，支持一键生成带 `[1][2]` 引用键的 Markdown 综述。
   - 服务端代理 `GET /api/research/arxiv/search` 消除浏览器 CORS 限制，支持实时检索 arXiv 并一键导入工作区文献库。
5. **多图表科研绘图与学术写作 Copilot**
   - 支持 **柱状图 / 折线图 / 散点线性回归（$R^2$） / 多维雷达图** 与 **Mermaid 架构图实时矢量预览**，提供 Nature / Science / IEEE / Okabe-Ito 配色。
   - 支持一键导出 **矢量 SVG、300-DPI 高清 PNG、LaTeX TikZ、LaTeX booktabs 三线表** 与写作结构自查。

## 2. 技术架构

| 包 / 目录 | 技术选型 | 核心职责 |
| --- | --- | --- |
| `packages/research-engine` | TypeScript Strict（零 IO） | `agent-loop`、`immune-memory`、`pdf-dedup`、`rag-verify`、`ref-jump`、`citation-graph`、`copilot-viz` |
| `packages/kernel` | TypeScript Strict（零 IO） | 12 条培养方案规则校验、先修链检测、学分核算与加权 GPA 计算 |
| `packages/shared` | Zod + TypeScript | 前后端共享契约与校验 Schema |
| `apps/api` | Hono + Drizzle ORM + Cloudflare D1 | `/api/research/*`、`/api/auth/*`、`/api/profile/*`、`/api/health` |
| `apps/web/functions` | Cloudflare Pages Functions | `/api/research/agent/stream`（SSE 流式代理）、`/api/research/arxiv/search`（arXiv 无跨域代理） |
| `apps/web` | React 19 + Vite 8 + Tailwind v4 + PDF.js + Tesseract.js + KaTeX | 深色科研对话工作台、IndexedDB 文献库、PDF 原件阅读、PageRank 图谱、多图表制图 |

## 3. 安装、本地运行与 Docker 一键复现

### 环境依赖
- Node.js `>= 22.18`（推荐 Node 24）+ `pnpm@11.7.0`（或 Docker Desktop）

### 方式 A：源码本地启动
```bash
git clone <your-repo-url>
cd scholar-weave
cp .env.example .env
pnpm install
pnpm check       # 全仓 TypeScript + ESLint + Vitest（67 项测试）
pnpm dev:web     # 启动前端工作台（默认 http://127.0.0.1:5173）
```

### 方式 B：Docker 一键启动
```bash
docker compose up --build
# 前端工作台：http://127.0.0.1:8080
# 后端 API：  http://127.0.0.1:8788
```

### 生产构建与 Cloudflare Pages 部署
```bash
pnpm build
cd apps/web && npx wrangler pages deploy dist --project-name scholar-weave --branch main
```

## 4. 自动化测试与国赛压测基准

运行 `pnpm check`（实测全部 **76 / 76 通过**，`0` 错误、`0` 警告）：

| 压测场景 | 实测耗时 | 核心精度 / 产出指标 |
| --- | --- | --- |
| 跨版本语义去重（`1706.03762 v1 vs v7`） | `4.80 ms` | 文本相似度 `81.35%`，精准判定同源并推荐保留 `v7` |
| 扫描件 OCR 精准选页（15 页混合文档） | `0.28 ms` | 精准调度 4 个无文字层扫描页，跳过 11 个高清电子页 |
| 541 页超长教材分层切分 + 目录树提取 | `7.26 ms` | 稳定切分 `541` 语义切片与 `561` 目录节点 |
| 抗幻觉数值核验门禁（10 组真伪对照） | `0.77 ms` | 伪造数值拦截率 **`5/5 (100%)`**，真实数值判定 `grounded` |
| PageRank 图谱 + 综述 + 散点 $R^2$ + 免疫 Agent | `25.36 ms` | `22` 节点 / `34` 边 / `4` 社区 / `5` 跳最短路径 / 完整 `<immune_memory>` 闭环 |
