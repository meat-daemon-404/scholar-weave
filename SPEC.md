# 织程 · 重写版产品与工程规格（SPEC v1）

> 本文是「织程」重写版的**唯一需求来源**。实现者（AI 编码代理或人）只依据本文从零实现，**不得参考旧仓库 `D:\大创\_repo_sync` 中的任何代码**。
> 旧项目只贡献三样东西，已全部内化在本文中：业务规则（§6）、视觉规范（§10）、踩过的坑（§13）。
> 成文：2026-11-16 ｜ 目标：先交付大创申报/答辩可用版本，架构按可长期运营的产品级设计。

---

## 0. 怎么读这份文档

| 章节 | 内容 | 谁必须读 |
|---|---|---|
| §1–§2 | 产品是什么、给谁用、范围 | 所有人 |
| §3 | 技术栈与仓库结构（已定，不再讨论） | 实现者 |
| §4 | 领域模型与数据库 | 实现者 |
| §5 | 学业内核（整个产品的心脏） | 实现者 |
| §6 | 12 条培养方案规则（业务真相） | 实现者 |
| §7 | 功能规格（F1–F10） | 所有人 |
| §8 | 小织对话（动作协议） | 实现者 |
| §9 | API 契约 | 实现者 |
| §10 | 视觉与交互规范 | 实现者 |
| §11 | 测试与质量标准 | 实现者 |
| §12 | 里程碑与交付顺序 | 所有人 |
| §13 | 必须通过的验收用例（含旧项目教训） | 所有人 |
| §14 | 启动重写窗口的指令（交接用） | 负责人 |

术语：**学期序号**（term ordinal）＝ 1..学制学期数；**奇数 = 秋季，偶数 = 春季**。**草案**＝一份规划（课程→学期的分配）。**内核**＝`packages/kernel`，纯计算、无 IO。

---

## 1. 产品定义

**一句话**：一位记得住你目标、能把四年课程与经历一步步"织"成完整学程的学业规划伙伴。

**是什么**：只做「学业规划」一件事的个人 Agent。学生导入培养方案和成绩，系统**用程序算出**合规的四年规划、学分缺口、关键路径和达成目标所需的成绩，并在关键时间点主动提醒。小织（吉祥物与对话入口）负责听懂学生的话、调用内核、把结果讲清楚。

**不是什么**：不是校园综合平台、不是课表/成绩查询换皮、不是通用聊天机器人、**没有任何社交功能**（无评论、点赞、关注、同侪统计）。

**核心原则（实现时任何取舍都以此为准）**

1. **模型负责听懂，内核负责算对。** 所有数字、合规结论、可行性判断都由内核确定性计算；LLM 只做自然语言⇄结构化动作的翻译与措辞，**不得陈述内核未给出的数据**。
2. **宁可追问，不可错答。** 课程有歧义、学期已过去、数据缺失时，必须明说或追问，不能用近似值顶替。
3. **写操作必须可确认、可撤销。** 对话或自动流程产生的任何删除/修改都先出确认卡；所有用户数据软删除。
4. **每个结论可回溯。** 校验问题、学分要求、先修关系都附出处（培养方案原件页码）。
5. **一套代码、两种屏幕。** 手机与电脑共用同一前端，响应式布局；不维护两套页面。
6. **克制。** 主动提醒只在有事时出现，可关、可调阈值。

**目标用户**：大一、大二本科生为主（先修链与学分结构仍可调整的阶段）。样板：云南大学 · 光电信息科学与工程 · 2025 级。架构面向任意高校（通过导入培养方案）。

**样板人设**（演示数据、截图、测试夹具统一使用，不得自相矛盾）：云南大学 · 光电信息科学与工程 · 2025 级（大二在读）· 预计 2029 年 6 月毕业。

---

## 2. 范围

### 2.1 第一期必须交付（全部）

| 编号 | 功能 | 一句话 |
|---|---|---|
| F1 | 账号与学业档案 | 注册登录；学校/专业/年级/当前学期/毕业去向目标 |
| F2 | 培养方案导入与解析 | PDF 或 CSV → 结构化规则集 → 人工确认 → 生效 |
| F3 | 修读记录 | 录入/粘贴导入成绩：已修、在修、挂科、退课 |
| F4 | 四本账与学业画像 | 课程账 + 第二课堂 / 竞赛科研 / 校外实践；各去向缺口 |
| F5 | 学分核对与对账 | 模块学分进度、剩余要求；计划 vs 实际偏差 |
| F6 | 学期规划生成 + 规则校验 | 合规排课 / 目标倒推两种模式；12 条规则校验；手动微调即时重校 |
| F7 | 关键路径与目标倒推 | 哪些课是延毕风险；达到目标绩点剩余课程需要多少分 |
| F8 | 与小织对话 | 问答、记账、可行性、改账（带确认）、记忆 |
| F9 | 主动提醒与学期简报 | 定时 + 事件触发的提醒流与建议卡 |
| F10 | PDF 导出 | 四年规划报告、学业简历 |

### 2.2 明确不做

- 社交/社区、同侪聚合统计、排名（系统没有该数据）。
- 对接学校教务系统 API。
- 多轮自主 Agent 任务工坊（被「内核规划器 + 对话」取代）。
- 旧数据迁移：**全部不迁移**，培养方案通过 F2 重新导入，用户重新注册。

---

## 3. 技术栈与仓库结构（已定）

### 3.1 选型

| 层 | 选型 | 理由 |
|---|---|---|
| 语言 | **TypeScript（strict）** 全栈 | 内核在服务端与浏览器复用；类型即契约 |
| 包管理 | **pnpm workspace** | monorepo，内核独立成包 |
| 运行时 | **Cloudflare Workers** | 域名 `zhicheng.app` 已在 Cloudflare；边缘部署 |
| 后端框架 | **Hono** | 轻量、Workers 原生、自带 RPC 类型推导 |
| 数据库 | **Cloudflare D1** + **Drizzle ORM**（drizzle-kit 管迁移） | 类型安全的 schema 与查询，迁移可审计 |
| 校验 | **Zod** | 请求/响应/LLM 输出统一用一套 schema |
| 前端 | **React 19 + Vite + TanStack Router + TanStack Query** | 单套响应式 SPA，路由类型安全，数据缓存统一 |
| 样式 | **Tailwind CSS v4**，设计令牌映射为 CSS 变量（§10） | 令牌唯一真源，无手写散乱 CSS |
| PWA | vite-plugin-pwa | 手机"添加到主屏幕" |
| 静态资源 | Workers Static Assets（同一个 Worker 托管 SPA + API；单文件上限 25 MiB） | 单次部署；大字体走 `ASSETS` 不占代码包 |
| 定时任务 | Workers Cron Triggers | F9 主动提醒 |
| LLM | OpenAI 兼容 HTTP 接口（`LLM_BASE_URL` / `LLM_MODEL` / secret `LLM_API_KEY`）；当前端点：微信兼容端点 `https://chatapi.weixin.qq.com/openai/v1`，模型 `Deepseek-v4-flash` | 沿用现有可用通道；支持 tool calling 时用之，否则用 JSON 模式 |
| PDF 解析 | `unpdf`（`extractText(pdf, { mergePages: false })` 按页提取，Workers 原生可用）→ LLM 结构化 | 无需外部服务且保留页码 |
| PDF 导出 | `pdf-lib` + `@pdf-lib/fontkit` + 常用汉字全集子集字体（≥3,500 字，存 Static Assets 通过 `env.ASSETS.fetch` 读取）+ 缺失字形安全替换 + 前端 `@media print` 备用 | 防止生僻字或仅含数百字的小子集报错 |
| 测试 | **Vitest**（内核、服务）、`@cloudflare/vitest-pool-workers`（API + D1 迁移集成）、`fast-check`（性质测试）、**Playwright**（端到端） | 只测行为 |
| 代码规范 | ESLint + Prettier + `tsc --noEmit` | |

### 3.1.1 Worker 绑定与环境变量契约（`apps/api/wrangler.jsonc`）

- D1 绑定：`DB`；Static Assets 绑定：`ASSETS`（托管 `apps/web/dist` 与字体）。
- 明文环境变量 `[vars]`：`LLM_BASE_URL`、`LLM_MODEL`、`APP_ENV`（`preview` / `production`）。
- 机密 `wrangler secret put`：`LLM_API_KEY`（默认 LLM 密钥）、`SESSION_SECRET`（会话令牌 HMAC/签名）、`ENCRYPTION_KEY`（32 字节 Base64，AES-256-GCM 加密用户 BYOK Key）。本地开发通过 `.dev.vars` 提供，不入库。

### 3.2 仓库结构

```
zhicheng-next/
├─ AGENTS.md                 # 给编码代理的入口说明
├─ SPEC.md                   # 本文
├─ package.json / pnpm-workspace.yaml / tsconfig.base.json
├─ packages/
│  ├─ kernel/                # 学业内核：纯 TS，无 IO，无依赖 DB/网络
│  │  ├─ src/model.ts        # 领域类型
│  │  ├─ src/rules/          # R01..R12，每条一个文件
│  │  ├─ src/validate.ts     # validate(snapshot, plan) → Report
│  │  ├─ src/planner.ts      # 规划器
│  │  ├─ src/whatif.ts       # 假设评估（delta 校验）
│  │  ├─ src/critical-path.ts
│  │  ├─ src/gpa.ts          # 绩点计算与目标倒推
│  │  ├─ src/audit.ts        # 学分核对
│  │  └─ src/terms.ts        # 学期表达解析（"大二下" → 4）
│  └─ shared/                # Zod schema、API 类型、卡片类型、常量
├─ apps/
│  ├─ api/                   # Hono on Workers：路由、D1、LLM、cron
│  │  ├─ src/modules/<domain>/   # auth, profile, program, records, ledger, plan, chat, feed, export
│  │  ├─ src/db/schema.ts    # Drizzle schema
│  │  ├─ drizzle/            # 迁移
│  │  └─ wrangler.jsonc
│  └─ web/                   # React SPA
│     ├─ src/routes/
│     ├─ src/components/     # 含经纬进度组件、卡片组件
│     └─ src/styles/tokens.css
├─ e2e/                      # Playwright
└─ fixtures/                 # 样板培养方案 PDF/CSV、样板成绩
```

**依赖方向（强制）**：`kernel` 不依赖任何包；`shared` 只依赖 `zod`；`api` 与 `web` 依赖 `kernel` + `shared`；`web` 不直接访问 D1。

---

## 4. 领域模型与数据库

### 4.1 领域对象（kernel/model.ts）

```ts
type TermOrdinal = number;                 // 1..durationTerms；奇数秋、偶数春
type OfferingPattern = 'autumn_only' | 'spring_only' | 'specified' | 'every_term' | 'irregular';

interface Course { id: string; code: string; name: string; credits: number;
  nature: 'required' | 'elective' | 'practice' | 'general'; moduleId: string;
  offering: { pattern: OfferingPattern; terms?: TermOrdinal[] };
  slots?: { weekday: 1|2|3|4|5|6|7; periodFrom: number; periodTo: number; weeksFrom?: number; weeksTo?: number; parity: 'all'|'odd'|'even' }[];
  source?: Source; }

interface Module { id: string; code: string; name: string; parentId?: string;
  requiredCredits: number; selectRule: 'all' | 'credits' | 'choose_n' | 'free';
  chooseN?: number; candidateCourseIds?: string[]; source?: Source; }

interface PrereqGroup { targetCourseId: string; logic: 'AND' | 'OR'; minCourses: number;
  items: { courseId: string; minScore?: number }[]; allowConcurrent: boolean; source?: Source; }

interface Program { id: string; school: string; major: string; grade: number; version: string;
  totalCredits: number; durationTerms: number;
  termLoad: { default: { min?: number; max: number }; overrides: Record<TermOrdinal, { min?: number; max: number }> };
  // 默认学期上限缺省常量：28 学分（可在导入时覆盖）
  modules: Module[]; courses: Course[]; prereqs: PrereqGroup[]; }

interface Source { docId: string; page?: number; note?: string }   // 出处：原件 + 页码

interface CourseRecord { courseId: string; term: TermOrdinal; status: 'passed'|'in_progress'|'failed'|'withdrawn';
  score?: number; gradePoint?: number; creditsEarned?: number; attempt: number; }

type GoalType = 'postgrad_exam' | 'recommend' | 'employment' | 'abroad' | 'compliance';
interface Goal { type: GoalType; targetSchoolMajor?: string; targetGpa?: number;
  targetTerm?: TermOrdinal; requiredCourseIds?: string[]; }

type Constraint =
  | { type: 'max_term_credits'; value: number; hard: boolean; sourceMemoryId?: string }
  | { type: 'avoid_slot'; weekday: 1|2|3|4|5|6|7; periodFrom: number; periodTo: number; hard: boolean; sourceMemoryId?: string }
  | { type: 'lock_course_term'; courseId: string; term: TermOrdinal; hard: boolean; sourceMemoryId?: string }
  | { type: 'exclude_course'; courseId: string; hard: boolean; sourceMemoryId?: string };

interface PlanItem { courseId: string; term: TermOrdinal; action: 'take' | 'retake' }
interface Plan { items: PlanItem[]; mode: 'compliance' | 'goal'; generator: 'kernel' | 'manual' }

interface StudentSnapshot { program: Program; currentTerm: TermOrdinal; records: CourseRecord[];
  goal?: Goal; constraints: Constraint[]; }   // constraints 来自个人记忆，见 §5.6
```

### 4.2 数据库表（Drizzle，D1）

通用约定：主键用 `text` ULID；所有业务表带 `created_at`、`updated_at`（UTC ISO 字符串）、`deleted_at`（软删除）；所有用户数据表带 `user_id` 且**每个查询都按 `user_id` 过滤**（在数据访问层统一封装，不允许裸查询）。

| 表 | 关键字段 | 说明 |
|---|---|---|
| `users` | email/username、password_hash（PBKDF2-SHA256，WebCrypto）、created_at | |
| `sessions` | user_id、token_hash、expires_at | HttpOnly Cookie 会话 |
| `profiles` | user_id、program_id、entry_year、current_term、goal_type（`postgrad_exam`/`recommend`/`employment`/`abroad`/`compliance`）、goal_target（目标院校专业，可空）、goal_gpa（可空） | |
| `source_docs` | user_id、filename、sha256、pages | 原件台账 |
| `programs` | owner_user_id（可空＝公共）、school、major、grade、version、total_credits、duration_terms、status（`draft`/`active`）、ruleset_hash | 同 (school, major, grade, version) 公共方案唯一 |
| `modules` / `courses` / `module_candidates` / `prereq_groups` / `prereq_items` / `course_offerings` / `course_slots` / `term_load_limits` | 字段对应 §4.1，均带 `source_doc_id`、`source_page` | |
| `course_records` | user_id、course_id、term、status、score、grade_point、credits_earned、attempt | |
| `plans` | user_id、mode、generator、status（`draft`/`active`/`archived`）、version、ruleset_hash、report_json | 同一用户同时只有一个 `active` |
| `plan_items` | plan_id、course_id、term、action | |
| `activities` | user_id、ledger（`second_class`/`contest_research`/`practice`）、category、title、occurred_on、credits（可空）、note | 分类白名单见 §7 F4 |
| `memories` | user_id、kind（`preference`/`constraint`/`fact`）、key、value_json、status（`proposed`/`confirmed`）、source（`user`/`inferred`） | 约束类记忆会进入内核（§5.6） |
| `chat_sessions` / `chat_messages` | message：role、kind（`text`/`card`）、payload_json、action_json | |
| `pending_actions` | user_id、type（`correct_activity` / `remember`）、payload_json、expires_at（默认 24h）、status（`pending` / `confirmed` / `cancelled`） | 所有"待确认写操作"；只允许 `pending` 态流转，防重复确认 |
| `feed_items` | user_id、type、priority、title、body、card_json、dedupe_key、read_at、dismissed_at | 主动提醒与建议卡 |
| `audit_log` | user_id、entity、entity_id、op、before_json、after_json、actor（`user`/`system`/`agent`） | 关键写入留痕，支撑撤销 |

---

## 5. 学业内核（packages/kernel）

内核是纯函数集合：输入 `StudentSnapshot`（+ 可选 `Plan`），输出结构化结果。**API、对话、定时任务、前端预览全部调用同一份内核**，规则只有这一份实现。

### 5.1 校验 `validate(snapshot, plan): Report`

- 执行 §6 的 R01–R12，返回 `{ passed, blocking, warning, issues: Issue[], rules: RuleResult[] }`。
- `Issue = { ruleId, code, severity, message, suggestion, courseIds, term?, source? }`，`message`/`suggestion` 使用 §6 的模板。
- 数据缺失导致某条规则无法判断时（如没有时间片数据），该规则结果为 `skipped` 并说明原因，**不得静默通过**。

### 5.2 假设评估 `evaluatePlacement(snapshot, plan, { courseId, term }): Placement`

- 步骤：先判定「已通过」「已在该学期」「学期已过去（term < currentTerm）」「越界（term > durationTerms）」；否则构造 `plan' = plan 去掉该课 + 放入 term`，分别 `validate(plan)` 与 `validate(plan')`，**取差集作为新增问题**（避免把计划中已存在的问题算到这门课头上）。
- 返回 `verdict: 'feasible' | 'conflict' | 'already_done' | 'already_planned' | 'past_term' | 'out_of_range'`、`newIssues`、`projectedLoad`、`termLimit`、`suggestedTerms`（满足 R04–R08 的最近可行学期，最多 3 个）。
- `term === currentTerm` 时附提示「本学期选课可能已截止，以教务系统为准」。

### 5.3 规划器 `plan(snapshot, { mode, goal?, constraints }): PlanResult`

- 目标：输出**一次即通过所有阻断规则**的规划；无法满足时给出**最小冲突解释**。
- 算法（第一期）：
  1. 待排集合＝未通过且未在修的必修课 + `selectRule='all'` 模块未修课程 + 为满足 `credits`/`choose_n`/`free` 模块缺口需要选入的选修课（按学分匹配度与开课稳定性选择，可被 `lock_course_term` / `exclude_course` 锁定或排除）。
  2. 在先修图上计算每门课的最早可排学期 ES（考虑已修、在修、有效开课学期 `offering`）与最晚可排学期 LS（由关键路径反推，§5.4）。
  3. **增量约束传播回溯**（性能红线：回溯节点内**禁止**整表克隆跑 `validate()`，只维护递增的 `termCredits[]`、已排课程学期表与时间片占位数组；确保 60 门课 × 8 学期在实际运行中毫秒级完成，Workers CPU 不超时）：按「松弛度（LS − ES）升序、学分降序」选择课程，依次尝试合法学期并即时检查 R04–R08/R12。
  4. 时间预算 1.5 s（搜索步数上限兜底）；超时返回已找到的最优可行解；若无可行解，返回 `infeasible` + 冲突解释（导致失败的最小约束集合，例如「第 3 学期上限 26 学分 + 数据结构仅秋季开设 + 程序设计未修」）。
  5. 软约束（`hard=false`）作为学期排序打分惩罚项；硬约束（`hard=true`）进入可行性阻断。
- `mode='goal'` 与 `mode='compliance'` 的差异：
  - 若 `goal.requiredCourseIds` 非空，视为必排课程；若 `goal.targetTerm` 存在（默认不晚于第 6 学期用于保研/出国准备），关键基础与核心课优先安排在 `<= targetTerm`；
  - `postgrad_exam` / `employment`：在满足先修与毕业要求前提下，第 7–8 学期尽量控制较低负荷，留出备考或实习时间；
  - `recommend` / `abroad`：核心课与高学分课程均衡分布，避免单学期负荷贴近上限。
- 规划结果必须且仅在收尾阶段经 `validate` 复核一次，结果附带完整报告；`generator='kernel'`。
- 性能目标：60 门待排课程 × 8 学期，Worker 与浏览器 P95 < 1.5 s（常规情况 < 50 ms）；前端先本地运行实时预览，服务端以同一内核复核后落库。

### 5.4 关键路径 `criticalPath(snapshot, plan?): CriticalPathResult`

- 作用域：只对**必选待修链**（未通过且未在修的 `nature='required'` / `selectRule='all'` 模块课程 + 当前在修课 + 若传入 `plan` 则包含其已选修课）构建先修有向图（不把 `choose_n` 中未选中的备选课程全部当作必选，以免虚报延毕）。
- 计算：正向传播求最早可执行学期 ES（受先修 `allowConcurrent` 与课程允许开课学期约束向上取整到最近合法学期）；反向传播从毕业上限 `durationTerms` 求最晚可排学期 LS（向下取整到最近合法学期）；**缓冲 `slack = LS − ES`**。
- 输出：关键链（`slack <= 0` 的最长依赖链）、每门课 `{ es, ls, slack }`、延毕风险课程（`slack <= 0`，尤其已发生挂科或当前学期已接近/超过 `es` 的课程）。
- 文案示例：「数据结构 → 操作系统 → 编译原理 是你的关键路径，缓冲 0 学期：数据结构挂科将直接导致延毕。」
- 用于：首页风险卡、四年地图高亮、F9 提醒、对话回答。

### 5.5 绩点与目标倒推 `gpa.ts`

- `weightedGpa(records, { term? })`：每门课取**最终有效记录**（passed 优先，同状态取 attempt 最大），只计 `gradePoint` 非空且学分 > 0 的已通过记录；`term` 给定时按该记录的修读学期过滤。**全项目只有这一个绩点函数。**
- `requiredAverage({ targetGpa, byTerm? })`：`需要的剩余平均绩点 = (目标 × (已计学分 + 剩余学分) − 已有加权和) / 剩余学分`；剩余学分取到 `byTerm` 为止的计划课程。结果 > 满绩点时返回 `unreachable` 与「最高可达绩点」。
- `leverageCourses()`：剩余课程按学分权重排序，给出「对总绩点影响最大的 N 门课」。
- 绩点口径说明随结果返回：「按你录入的成绩绩点计算，可能与教务口径略有差异」。

### 5.6 记忆即约束

- 已确认的 `memories.kind='constraint'` 解析为 `Constraint`：`{ type: 'max_term_credits', value }`、`{ type: 'avoid_slot', weekday, periodFrom, periodTo }`、`{ type: 'lock_course_term', courseId, term }`、`{ type: 'exclude_course', courseId }`，`hard: boolean`。
- 规划器与可行性评估读取约束；违反软约束的结果须在报告中列出。

### 5.7 学期表达解析 `parseTerm(text, { currentTerm, durationTerms })`

支持：`第N学期`（阿拉伯/中文数字）、`这/本学期`、`下(个|一)?学期`、`下下学期`、`上(个|一)?学期`、`大[一二三四五][上下]`（＝(年−1)×2 + 上1/下2）、`大N第一/第二学期`。单独「大二」返回 `ambiguous_year`（需追问上/下）。结果附 `relation: past|current|future` 与 `outOfRange`。

---

## 6. 培养方案规则（R01–R12，业务真相）

> 已核实的真实数字仅：光电专业总学分 **147**、通识 **45.5**、专业教育 **62.5**，以及专业教育中存在「5 选 3」模块。其他数字一律以导入的官方原件为准。

| ID | 规则 | 级别 | 错误码 | 判定 |
|---|---|---|---|---|
| R01 | 学分总量 | 不足阻断 / 超出警告 | `CREDIT_TOTAL_SHORT` / `CREDIT_TOTAL_EXCESS` | 已通过 + 计划学分（同一门课只计一次）与 `totalCredits` 比较 |
| R02 | 模块学分 | 阻断 | `MODULE_CREDIT_SHORT` / `MODULE_CREDIT_EXCESS` | 对每个叶子模块且 `selectRule ≠ choose_n`：已通过 + 计划学分 < `requiredCredits`；当 `selectRule='all'` 时若该模块下仍有未通过且未在修/未计划的必修课亦触发 |
| R03 | 模块选修数量 | 警告 | `MODULE_CHOOSE_N_MISMATCH` | `choose_n` 模块：候选池中（已通过 ∪ 计划）的去重门数 < `chooseN`；候选池来源为所属模块课程 + `module_candidates` |
| R04 | 先修未满足 | 阻断 | `PREREQ_UNMET` | 对计划中的目标课，每个先修组：满足门数 < `minCourses`（AND 组即全部）。某先修课「满足」＝已通过（且达 `minScore`），或在修且在修学期 < 目标学期，或计划学期 < 目标学期 |
| R05 | 先修顺序 | 阻断 | `PREREQ_ORDER_VIOLATION` | 先修课与目标课都在计划中，先修课学期 ≥ 目标课学期（`allowConcurrent` 时允许同学期） |
| R06 | 开课学期 | 阻断 | `TERM_OFFERING_CONFLICT` | `autumn_only` 排在偶数学期、`spring_only` 排在奇数学期、`specified` 不在指定学期；`every_term` 不校验；`irregular` 只提示 |
| R07 | 时间冲突 | 阻断（无时间片数据则 `skipped`） | `TIME_OVERLAP` | 同学期两门课：同一天、节次相交、周次范围相交、单双周相容（`all` 与任意相容，`odd` 与 `even` 不相容） |
| R08 | 学期负荷超上限 | 阻断 | `TERM_LOAD_EXCEEDED` | 某学期（计划 + 在修）学分 > 上限（单学期覆盖优先，否则默认值）。文案拆分「计划 X ＋ 在修 Y」，建议只针对可调整的计划部分 |
| R09 | 学期负荷过低 | 警告 | `TERM_LOAD_UNDERFLOW` | 有下限时，某学期学分 < 下限 |
| R10 | 重复修读 | 警告 | `DUPLICATE_COURSE` | 计划中的课已通过且 `action ≠ retake`；或同一课在计划中出现多次 |
| R11 | 课程可用性 | 阻断 | `COURSE_NOT_AVAILABLE` | 计划引用的课程不在当前生效方案中（已删除/未确认） |
| R12 | 学期越界 | 阻断 | `TERM_OUT_OF_RANGE` | 计划学期 > `durationTerms` 或 < 1 |

**提示与建议模板**（`{}` 为插值）：

- R01：「按当前规划累计 {have} 学分，距离毕业要求的 {need} 学分还差 {delta} 学分。」/「在剩余 {remaining_terms} 个学期中补足 {delta} 学分。」
- R02：「「{module}」模块要求 {required} 学分，当前 {got} 学分，差 {delta} 学分。」
- R03：「「{module}」要求从 {from} 门中选够 {n} 门，当前只选 {picked} 门。」/「从候选池（{names}）中再选 {delta} 门。」
- R04：「《{target}》要求先修「{group}」，当前满足 {met}/{required} 门。」/「先修 {missing} 后再安排《{target}》。」
- R05：「《{target}》排在第 {t1} 学期，但其先修《{prereq}》排在第 {t2} 学期。」/「把《{prereq}》调到第 {t1−1} 学期或更早。」
- R06：「《{course}》仅在{pattern_text}开课，却排在第 {term} 学期。」/「调整到第 {valid_terms} 学期。」
- R07：「《{a}》与《{b}》都在周{weekday} 第 {p1}–{p2} 节，时间冲突。」
- R08：「第 {term} 学期{detail}，超出上限 {max} 学分。」
- R09：「第 {term} 学期仅 {load} 学分，低于建议下限 {min} 学分，后续学期压力会集中。」
- R10：「《{course}》已于第 {past_term} 学期通过，计划中又安排了一次。」/「若为提高成绩重修，请标记为"重修"。」
- R11：「《{course}》当前不可用（{reason}）。」
- R12：「第 {term} 学期超出该专业 {duration} 学期的学制。」

**界面纪律**：存在阻断问题时，保存按钮必须禁用或显示「修正后保存」；只有全部阻断规则通过才出现「确认并保存」。

---

## 7. 功能规格

每个功能列出：用户故事 → 行为要点 → 验收标准（AC）。

### F1 账号与学业档案

- 注册（用户名 + 密码，密码 ≥ 8 位）、登录、登出；会话 30 天，HttpOnly + Secure + SameSite=Lax Cookie。
- 首次登录进入引导：选择/导入培养方案 → 填入学年份与当前学期 → 选目标（考研 / 保研 / 就业 / 出国 / 只想合规毕业）→ 可选填目标院校专业与目标绩点。
- 档案随时可在设置页修改；修改当前学期后，首页、关键路径、提醒全部按新学期重算。
- AC：未登录访问任何 `/api/*`（除 auth、health）返回 401；用户 A 无法读写用户 B 的任何数据（集成测试覆盖每个资源）。

### F2 培养方案导入与解析

- 两条通道：
  1. **PDF**：上传 → `unpdf` 抽取每页文本 → LLM 按 Zod schema 输出模块、课程、先修、开课学期、学期负荷（每条带页码）→ 进入**确认界面**。
  2. **CSV**：三份模板（模块表、课程表、先修关系表，表头见 §7.2.1）→ 解析 → 确认界面。
- 确认界面：按模块树展示，逐条可编辑；内核自动检查并高亮——模块学分之和 ≠ 总学分、先修环、悬空先修（引用不存在课程）、`choose_n` 候选不足、开课学期与学期奇偶矛盾。存在错误时不可生效。
- 生效后 `status='active'`，计算 `ruleset_hash`；方案变更后既有规划标记「基于旧方案」并提示重校。
- 每条数据保留出处（文档 + 页码），在课程详情、校验问题中可点开查看。
- AC：用 `fixtures/` 中样板 CSV 导入后，总学分 147、通识 45.5、专业教育 62.5 显示正确，「5 选 3」模块正确识别为 `choose_n`；故意制造先修环的 CSV 被拦截并指出环上课程。

#### 7.2.1 导入元数据与 CSV 表头

- 方案元数据（CSV 导入界面填写或附带 `program.json`）：`school, major, grade, version, total_credits, duration_terms, default_max_credits`（缺省上限 28）。
- 模块表（`modules.csv`）：`module_code, module_name, parent_code, required_credits, select_rule, choose_n, source_page`（`select_rule` 取值 `all | credits | choose_n | free`；父模块学分与子模块之和不一致时在确认页标红提醒）。
- 课程表（`courses.csv`）：`course_code, course_name, credits, nature, module_code, offering_pattern, offering_terms, source_page`（`nature` 取值 `required | elective | practice | general`；`offering_terms` 用 `|` 分隔，如 `5|7`；所属 `choose_n` 模块的课程自动加入该模块候选池）。
- 先修关系表（`prereqs.csv`）：`target_code, group_label, logic, min_courses, required_code, min_score, allow_concurrent, source_page`（相同 `target_code + group_label` 的多行归为同一先修组，`logic` 取 `AND | OR`，`allow_concurrent` 取 `0 | 1`）。
- 学期负荷表（`term_load_limits.csv`，可选）：`term_ordinal, min_credits, max_credits`（未配置学期使用 `default_max_credits`）。

### F3 修读记录

- 逐条录入，或把教务系统成绩表**整段粘贴**（制表符/多空格分隔）→ 按课程代码/名称匹配方案课程 → 预览匹配结果（未匹配项可手动选择或忽略）→ 确认导入。
- 字段：课程、学期、状态（`passed | in_progress | failed | withdrawn`）、成绩（百分制 0–100 或五级制 `优/良/中/及格/不及格` / `A–F`）、绩点、实得学分、第几次修读。
- 绩点规则：优先读取成绩表自带绩点；若粘贴文本无绩点列，预览界面默认保留为空，提供「按常见 4.0 口径估算」可选项并显式标注「仅供参考，核对以教务为准」。
- AC：同一课程挂科后重修通过，绩点只计最终通过记录；未解决的挂科（无后续通过）计入「待重修」。

### F4 四本账与学业画像

- **课程账**：由修读记录自动生成（不可手工记账）。
- **活动三本账**（分类白名单）：
  - 第二课堂 `second_class`：思想成长、志愿公益、文体活动、技能证书、体测、劳动；
  - 竞赛科研 `contest_research`：竞赛/大创项目、论文、专利、创新创业；
  - 校外实践 `practice`：实习、校外/社会实践。
- 记账入口：表单或对话（F8）。每条活动可编辑、软删除、撤销删除。
- **学业画像**：对每个去向（保研推免 `recommend` / 考研深造 `postgrad_exam` / 直接就业 `employment` / 出国 `abroad`）列出「已有筹码」与「缺口」。规则判定口径（只用于定性缺口生成，**禁止在 UI/卡片/API 返回百分比与“完成度”数字**）：
  - **保研推免**：核查均绩是否达到目标或 3.5 参考线、是否存在未解决挂科、`contest_research` 竞赛/大创/论文数、英语类课程通过情况；
  - **考研深造**：核查专业核心/基础课平均分或通过情况、是否存在未解决挂科、已获学分与毕业进度、关键路径是否安全；
  - **直接就业**：核查 `practice` 实习/社会实践条数、`contest_research` 项目经历数、`second_class` 技能证书数、核心课程完成状况；
  - **出国留学**：核查均绩是否达到 3.3 参考线、语言/外语类课程与科研/实践经历积累、是否存在挂科。
  - 用户当前目标对应的去向始终排第一；无该目标时按「保研 → 考研 → 就业 → 出国」默认序。
- AC：去向卡片中不出现 `%`；切换目标后排序随之变化。

### F5 学分核对与对账

- **学分核对**：按模块树显示「要求 / 已通过 / 在修 / 计划中 / 缺口」学分与门数；`choose_n` 模块显示已选门数/要求门数；总览给出剩余学分与剩余学期。
- **对账**：比较 active 规划与实际修读：计划在已过去学期但未修/挂科的课、未计划却修了的课、学期负荷偏差。偏差分级（重要/轻微），每条给出建议动作（一键打开规划并定位到该课）。
- AC：样板数据中，把一门第 2 学期计划课程标为挂科后，对账出现 1 项重要偏差，且关键路径（F7）随之更新。

### F6 学期规划生成 + 规则校验

- 入口两种模式：**合规排课**（只求毕业合规、负荷均衡）、**目标倒推**（注入目标层约束）。
- 生成：调用内核规划器；页面实时显示「生成 → 校验 → 结果」，结果页展示 12 条规则逐条结果（通过 / 问题 / 跳过及原因）与每个问题的出处。
- 无解时：展示内核给出的冲突解释与可选的放宽建议（例如「允许第 3 学期上限提高到 28」），用户选择后重新生成。
- **四年地图**：8 个学期泳道，课程卡显示学分与状态（已修 / 在修 / 计划），关键路径课程高亮；拖动课程到其他学期 → 前端用内核即时预校验（< 100 ms）→ 显示新增问题 → 用户确认后保存，服务端以同一内核复核。
- 版本：每次保存生成新版本，可查看历史与对比差异，可设为 active。
- AC：样板数据生成的规划通过全部阻断规则；拖动一门只在秋季开设的课到偶数学期，立即出现 R06 问题且保存按钮禁用。

### F7 关键路径与目标倒推

- 首页「风险」卡：关键链与延毕风险课程（slack ≤ 0），点进四年地图高亮。
- 「目标」卡：当前总绩点、目标绩点、`requiredAverage` 结果、对总绩点影响最大的 3 门剩余课程；不可达时如实说明并给出最高可达绩点。
- AC：构造「数据结构 → 操作系统 → 编译原理」三连先修、剩余学期刚好够的数据，三门课 slack 均为 0；把数据结构标为挂科后显示延毕风险。

### F8 与小织对话

见 §8。

### F9 主动提醒与学期简报

- 触发源：
  - 定时（Cron，每天一次）：学期开始/结束窗口、选课周窗口（日期在设置中配置，默认按秋季 9 月、春季 2–3 月）；
  - 事件：成绩导入后、规划保存后、对账出现重要偏差、关键路径 slack 变为 ≤ 0、目标绩点变为不可达。
- 产出 `feed_items`：提醒（有时效）与建议卡（三类，来源必须可回溯）：
  1. 排课优化（基于学分结构 + 先修链 + 负荷）；
  2. 拉分课程（基于已修成绩 + 目标绩点 + 课程学分权重）；
  3. 备选方案（选课周前由规划器生成最多 3 个备选）。
- **学期简报**：每学期开始生成一份——上学期回顾（学分、绩点变化、四本账新增）、本学期课程与负荷、关键风险、目标差距。
- 克制规则：同一 `dedupe_key` 7 天内不重复；每天最多 3 条；每类提醒可在设置中关闭；不得生成任何同侪对比内容。
- AC：同一偏差连续两天触发只产生一条；关闭「对账提醒」后不再产生该类条目。

### F10 PDF 导出

- **四年规划报告**：封面（学生、专业、生成时间、规则集版本）、四年地图、各学期课程表、校验报告摘要、关键路径与目标差距。
- **学业简历**：基本信息、教育背景（绩点）、竞赛科研、实践经历、第二课堂、技能证书；数据来自四本账，可在导出前逐栏编辑与隐藏。
- 中文正常显示（字体子集嵌入）；A4；文件名 `织程-<类型>-<日期>.pdf`。
- AC：导出文件可在系统 PDF 阅读器中打开，中文无乱码，内容与页面一致。

### 设置

- 账号：改密码、退出所有设备。
- 档案与目标；提醒偏好（分类开关、选课周日期）。
- 模型：默认使用服务端配置；可选填自己的 OpenAI 兼容端点与 Key（AES-256-GCM 加密存储，密钥来自 Worker secret）并测试连通。
- 数据：全量导出 JSON；删除账号（软删除 + 7 天后物理删除）。

---

## 8. 小织对话（动作协议）

### 8.1 流程

```mermaid
flowchart TD
  M["学生消息"] --> FP{"快速通道<br/>高置信模式且槽位齐全"}
  FP -- "命中" --> ACT["Action"]
  FP -- "未命中" --> NLU["LLM 解析<br/>tool calling 或 JSON 模式"]
  NLU --> ACT
  ACT --> CL{"槽位缺失或有歧义?"}
  CL -- "是" --> ASK["追问卡（候选项可点选）"]
  CL -- "否" --> EX["执行器：调用内核/服务"]
  EX --> W{"是写操作?"}
  W -- "是" --> PA["pending_action + 确认卡"]
  W -- "否" --> RES["结果卡 + LLM 措辞"]
```

### 8.2 Action 类型（`packages/shared` 中 Zod 定义）

| type | 槽位 | 执行 | 卡片 |
|---|---|---|---|
| `ask_progress` | `term?`, `metric: 'gpa'|'credits'|'schedule'|'remaining'|'rank'` | `gpa.ts` / `audit.ts` | `progress` |
| `check_placement` | `course`, `term` | `evaluatePlacement` | `placement` |
| `lookup_course` | `course`, `field?: 'prereq'|'offering'|'credits'|'module'|'status'` | 方案查询 | `course` |
| `pending_requirements` | `scope: 'required'|'all'` | `audit.ts` | `requirements` |
| `portrait` | `path?` | 画像规则 | `portrait` |
| `critical_path` | — | `criticalPath` | `critical_path` |
| `goal_gpa` | `targetGpa?`, `byTerm?` | `requiredAverage` | `goal` |
| `reconcile` | — | 对账 | `reconcile` |
| `record_activity` | `ledger`, `category`, `title`, `occurredOn?` | 写 activities | `activity_recorded`（带撤销） |
| `correct_activity` | `target`, `op: 'recategorize'|'delete'`, `category?` | **只生成 pending_action** | `confirm` |
| `remember` | `kind`, `key`, `value` | 写 memories(`proposed`) | `confirm` |
| `generate_plan` | `mode` | 规划器 | `plan_summary`（链接到 F6） |
| `clarify` | `reason: 'ambiguous_course'\|'ambiguous_term'`, `question`, `options[]` | 不执行查询，等待用户点选后带精确槽位重发 | `clarify` |
| `smalltalk` / `advice` | — | LLM 基于快照上下文作答，禁止编造数字 | 无 |

规则：

- **歧义**：课程匹配到多门且无精确匹配 → 追问卡列出候选；学期为 `ambiguous_year` → 追问上/下学期。
- **建议型问题**（「怎么提高绩点」「够不够保研」「下学期排多少学分合适」）→ `advice` 或 `portrait`，可附带相关数据卡，**不得**只回一张数字卡。
- **排名**：系统无排名数据，`metric='rank'` 时回复「织程没有年级/专业排名数据，请以教务系统为准」，并附本人绩点。
- **学期绩点**：问第 N 学期绩点就返回第 N 学期绩点；该学期无数据时明说「第 N 学期还没有带绩点的成绩记录」，**禁止用总绩点代替**。
- **记账识别**：只有陈述已发生事实（含"参加了/完成了/获得/拿了/发表了"等）才是 `record_activity`；疑问句（「大创能加分吗」）不是。
- **纠错识别**：只有明确纠错表达（以「不对/错了/记错了」开头，或含「记成/改成/删掉/撤销」，或「不是 X 是 Y」结构且 X/Y 为分类）才是 `correct_activity`；「是不是」「不是很」「应该是…吧」不是。
- LLM 工具调用只开放只读工具 + 生成 pending_action 的工具；`user_id` 一律由服务端注入，忽略模型传入的身份参数。
- 每轮最多 2 次工具调用；总超时 20 s；失败时退回「直接回答 + 建议可用的说法」。
- 对话上下文：最近 8 条消息 + 学业快照摘要（档案、目标、绩点、学分进度、当前学期课程、已确认记忆）。

### 8.3 快速通道

为最高频、最明确的问法提供正则模板（不经 LLM，零延迟），**必须同时抽到所有槽位才命中**，否则交给 LLM。快速通道与 LLM 解析共用同一套 Action schema 和执行器。

### 8.4 数据飞轮

每条回复下提供「不是这个意思」按钮：记录原句、解析出的 Action、用户更正（可选），写入 `nlu_feedback` 表；开发者定期导出为测试语料（§11.3）。

---

## 9. API 契约（Hono RPC，前缀 `/api`）

所有请求/响应由 `packages/shared` 中的 Zod schema 定义；错误统一 `{ error: { code, message } }`，HTTP 状态码语义化（400 参数、401 未登录、403 越权、404 不存在、409 冲突、422 业务校验失败、500）。

| 方法 路径 | 用途 |
|---|---|
| `POST /auth/register` · `POST /auth/login` · `POST /auth/logout` · `GET /auth/me` | 账号 |
| `GET/PUT /profile` | 档案与目标 |
| `POST /programs/import/pdf` · `POST /programs/import/csv` | 导入，返回草稿方案 + 自动检查结果 |
| `GET/PUT /programs/:id` · `POST /programs/:id/activate` | 方案查看、编辑、生效 |
| `GET /programs/:id/courses?q=` | 课程搜索 |
| `GET/POST /records` · `PUT/DELETE /records/:id` · `POST /records/paste/preview` · `POST /records/paste/commit` | 修读记录 |
| `GET/POST /activities` · `PUT/DELETE /activities/:id` · `POST /activities/:id/restore` | 活动账 |
| `GET /portrait` | 画像 |
| `GET /audit` · `GET /reconcile` | 学分核对、对账 |
| `POST /plans/generate` · `GET /plans` · `GET /plans/:id` · `PUT /plans/:id` · `POST /plans/:id/activate` · `POST /plans/:id/validate` · `POST /plans/placement` | 规划 |
| `GET /insights/critical-path` · `GET /insights/goal` | 关键路径、目标倒推 |
| `GET/POST /chat/sessions` · `GET /chat/sessions/:id/messages` · `POST /chat/sessions/:id/messages` · `POST /chat/actions/:pendingId/confirm` · `POST /chat/actions/:pendingId/cancel` · `POST /chat/feedback` | 对话 |
| `GET /memories` · `POST /memories/:id/confirm` · `DELETE /memories/:id` | 记忆 |
| `GET /feed` · `POST /feed/:id/read` · `POST /feed/:id/dismiss` · `GET /briefs/current` | 提醒与简报 |
| `POST /export/plan-pdf` · `POST /export/resume-pdf` · `GET /export/data` | 导出 |
| `GET/PUT /settings` · `POST /settings/llm/test` · `DELETE /account` | 设置 |
| `GET /health` | `{ ok, version, commit, rulesetEngine }` |

---

## 10. 视觉与交互规范

### 10.1 母题

「经纬交织」：8 学期 = 8 根经线；每完成一学期 = 织入一根暖金纬线。进度、徽章、主按钮、高亮用**暖金**；**靛青**少量点缀。吉祥物「小织」：奶茶棕毛绒小熊，圆耳腮红，头顶斜戴金色梭形发夹（任何装扮不摘）。

### 10.2 设计令牌（`apps/web/src/styles/tokens.css`，唯一真源，Tailwind 主题引用这些变量）

| 令牌 | 值 | 用途 |
|---|---|---|
| `--bg` | `#F7EFE1` | 页面底色 |
| `--bg-soft` | `#FBF5EA` | 次级底色 |
| `--card` | `#FFFDF8` | 卡片底 |
| `--gold` | `#C08A2E` | 主强调填充（纬线、进度条、徽章） |
| `--gold-soft` | `#E8C98D` | 未完成纬线、次级进度 |
| `--gold-wash` | `#F6E7CB` | 标签底、高亮块 |
| `--gold-ink` | `#87601E` | 金色文字/描边（`--gold` 不可用于文字） |
| `--gold-fill-deep` | `#916822` | 主按钮底（白字） |
| `--color-focus` | `#8E6622` | 键盘焦点环 |
| `--ink` | `#3A2E22` | 主文字 |
| `--ink-2` | `#6E5F4C` | 次文字 |
| `--ink-3` | `#75654F` | 三级文字/占位 |
| `--teal` | `#2F5D5A` | 链接、次要标签 |
| `--teal-wash` | `#E3EDEA` | 靛青淡底 |
| `--warn` | `#8E4D12` | 打回/冲突 |
| `--warn-wash` | `#F7E3CF` | 打回底色 |
| `--ok` | `#2F7D5A` | 成功填充 |
| `--ok-ink` | `#2A7052` | 成功文字 |
| `--ok-wash` | `#E3EFE8` | 成功淡底 |
| `--danger` | `#A33A2E` | 危险/重大偏离 |
| `--danger-wash` | `#F7DEDA` | 危险淡底 |
| `--line` | `#E7DCC8` | 分割线 |
| `--line-field` | `#8F7E66` | 表单控件边框 |
| `--r-lg` / `--r-md` / `--r-sm` / `--r-pill` | `28px` / `18px` / `10px` / `999px` | 圆角 |
| `--shadow` | `0 6px 24px rgba(122,95,55,.08)` | 常规阴影 |
| `--shadow-strong` | `0 10px 32px rgba(122,95,55,.14)` | 强调阴影 |

字体：字标「织程」用衬线（`"Source Han Serif SC","Songti SC",serif`，`letter-spacing: .06em`）；标题/正文 `"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif`；数字/学分用等宽数字（`font-variant-numeric: tabular-nums`）。卡片内边距 28px（手机）/ 32px（PC），卡片间距 20px / 24px。

### 10.3 经纬进度组件（识别核心）

8 根竖条横向排列（间距 6px），宽 18px、圆角 9px，**高度从 64px 起每根递增 6px**；未开始 `--gold-soft` 透明度 .45；已完成 `--gold` 且顶端 4px 金色圆点「织扣」；当前学期 `--gold` + `0 0 0 3px var(--gold-wash)` 外环。右侧文案：`已完成 N/8 学期`。（画像中不显示百分比；此组件可显示学期数。）

### 10.4 布局与路由（一套代码）

| 路由 | 页面 | 手机（< 768px） | 电脑（≥ 1024px） |
|---|---|---|---|
| `/` | 首页：目标卡、经纬进度、风险卡、目标绩点卡、最新提醒 | 单列卡片流，底部 5 项 Tab（首页/地图/小织/动态/我的） | 左侧导航 + 主区 + 右侧小织速览栏 |
| `/map` | 四年地图 | 学期横向滑动，单学期展开 | 8 列泳道，可拖拽 |
| `/plan` | 规划生成与校验报告、版本 | 分步视图 | 左报告右地图 |
| `/audit` | 学分核对 + 对账 | 折叠模块树 | 模块树 + 偏差列表并排 |
| `/ledger` | 四本账 + 画像 | Tab 切换 | 并排 |
| `/chat` | 小织对话 | 全屏 | 主区；电脑端其他页面右栏也可快速提问 |
| `/feed` | 提醒与建议、学期简报 | 列表 | 列表 + 详情 |
| `/import` | 培养方案导入与确认、成绩导入 | 分步 | 左原件页右结构化编辑 |
| `/settings` · `/export` | 设置、导出 | | |
| `/login` · `/onboarding` | 登录、引导 | | |

768–1023px 使用手机布局的单列但放宽边距。所有页面在 320px 宽、200% 字号下无横向溢出。

### 10.5 交互纪律

- 加载用骨架屏；空状态给出下一步动作（例如「还没有培养方案 → 去导入」）。
- 错误态必须给出可执行的重试或说明，不出现原始错误栈。
- 键盘可达、焦点可见（`--color-focus`）、弹层焦点约束与 Esc 关闭；文字对比度 ≥ 4.5:1。
- 不出现社交元素；不出现同侪数据；不出现"拾级""小拾""台阶"等旧品牌字样。

---

## 11. 测试与质量标准

### 11.1 原则

- **只测行为，不测写法**：不允许"读取源码文件断言包含某字符串"的测试。
- 内核：每条规则至少 3 个用例（通过、触发、边界）；性质测试：`fast-check` 随机生成方案与修读记录，断言「规划器输出要么通过所有阻断规则，要么返回 infeasible 且附冲突解释」「evaluatePlacement 判 feasible ⇔ 把该课写入计划后 validate 无新增阻断问题」。
- API：每个资源的鉴权与越权用例；每个写接口的 Zod 拒绝用例。
- 端到端（Playwright，手机 390×844 与电脑 1440×900 各跑一遍）：注册 → 导入样板 CSV → 粘贴成绩 → 生成规划 → 拖动课程触发 R06 → 修正保存 → 对话问「数据结构能不能放到第3学期」→ 导出 PDF。

### 11.2 质量闸门

- `pnpm check`：`tsc --noEmit` + ESLint + Vitest（全部）——提交前必过。
- `pnpm e2e`：Playwright——部署前必过。
- `pnpm deploy`：先跑 `check` 与 `e2e`，再 `wrangler deploy`，再请求线上 `/api/health` 核对 `commit` 与本地一致。
- 覆盖率：`packages/kernel` 行覆盖 ≥ 90%；其余不设硬指标。

### 11.3 对话语料测试

`apps/api/test/nlu-corpus.json`：每条 `{ text, expect: { type, slots } }`，快速通道 + LLM 解析（LLM 用录制的响应回放）都要跑；首批语料即 §13.2 全部句子。快速通道要求 100% 正确；LLM 解析在回放模式下 100% 正确。

### 11.4 性能预算

- 读接口 P95 < 300 ms；规划生成 P95 < 1.5 s；前端首屏 JS（gzip）< 200 KB；拖拽预校验 < 100 ms。

---

## 12. 里程碑与交付顺序

| 里程碑 | 内容 | 完成标志 |
|---|---|---|
| M0 骨架 | monorepo、Hono + D1 + Drizzle、React 壳、令牌与经纬组件、鉴权、CI 闸门、部署到预览环境 | 能注册登录，`/api/health` 正常，`pnpm check` 绿 |
| M1 内核 | model、R01–R12、validate、parseTerm、gpa、audit（纯 TS + 测试） | 内核覆盖率 ≥ 90%，§13.1 规则用例全绿 |
| M2 数据进来 | F2（CSV 先、PDF 后）、F3、F1 引导 | 样板方案与成绩可导入并在核对页正确显示 |
| M3 规划 | planner、evaluatePlacement、criticalPath、F5、F6、F7 | 样板数据一键生成合规规划；拖拽即时校验；风险与目标卡正确 |
| M4 小织 | F8 全部、F4 | §13.2 语料全绿；写操作全部经确认 |
| M5 主动与导出 | F9、F10、设置 | 简报生成、提醒去重、PDF 中文正确 |
| M6 打磨上线 | 端到端、性能、无障碍、演示数据 | §11 全部闸门通过，部署 `zhicheng.app` |

每个里程碑结束：部署一次预览环境并截图手机/电脑主要页面。

---

## 13. 必须通过的验收用例

### 13.1 内核规则（节选，每条都写成测试）

1. 先修课 A 已通过但通过学期 ≥ 目标课计划学期，且 A 不在计划中 → R04 满足；A 与目标课同在计划且 A 学期 ≥ 目标学期 → R05 阻断。
2. OR 先修组 `minCourses=1`，三门中通过一门 → 满足。
3. 在修先修课（第 3 学期）→ 目标课排第 3 学期不满足、排第 4 学期满足。
4. `autumn_only` 课程排在第 4 学期 → R06。
5. 计划 22 + 在修 6 = 28 > 上限 26 → R08，文案为「计划 22 ＋ 在修 6 ＝ 28 学分」，建议只针对计划部分。
6. 同学期两门课，周三 3–4 节，一门单周一门双周 → 不冲突；一门 `all` → 冲突。
7. 计划里已存在一处 R08 超限，`evaluatePlacement` 评估另一学期的一门无关课程 → 不应因既有问题判 `conflict`。
8. 当前第 5 学期，评估第 1 学期 → `past_term`；8 学期方案评估第 10 学期 → `out_of_range`。
9. 重修：第 2 学期挂科、第 4 学期通过 → 绩点只计第 4 学期记录；问「第 2 学期绩点」→ 返回第 2 学期口径（该门不计入通过课程）而非总绩点。
10. 目标绩点 3.5，剩余学分不足以达到 → `unreachable`，并给出最高可达绩点。

### 13.2 对话语料（快速通道或 LLM 解析后的 Action 必须如下）

| 输入 | 期望 Action |
|---|---|
| 这学期学分是不是太多了 | `advice`（附本学期负荷数据），**不是** `correct_activity` |
| 我是不是该准备考研了 | `advice` |
| 保研是不是要求绩点3.5 | `advice` |
| 不是很懂培养方案 | `advice` |
| 我不对劲，压力好大 | `smalltalk` |
| 这门课应该是第3学期开的吧 | `lookup_course`（field=offering）或追问课程，**不是** `correct_activity` |
| 不对，那个是竞赛不是实习 | `correct_activity`（op=recategorize, category=竞赛）→ 确认卡 |
| 把刚才那条删掉 | `correct_activity`（op=delete）→ 确认卡，确认前数据不变 |
| 大创能加分吗 | `advice`，**不是** `record_activity` |
| 我在第3学期参加了大创立项 | `record_activity`（contest_research / project） |
| 还要修多少学分才能毕业 | `ask_progress`（metric=remaining） |
| 数据结构能不能放到第3学期 | `check_placement`（course=数据结构, term=3） |
| 数据结构第三学期能修吗 | `check_placement`（数据结构, 3） |
| 第3学期能不能修数据结构 | `check_placement`（数据结构, 3） |
| 大二下能修数据结构吗 | `check_placement`（数据结构, 4） |
| 数据结构大二上可以修吗 | `check_placement`（数据结构, 3） |
| 我想下学期修操作系统 | `check_placement`（操作系统, 当前+1） |
| 下学期选操作系统怎么样 | `check_placement`（操作系统, 当前+1） |
| 操作系统放第5学期会不会冲突 | `check_placement`（操作系统, 5） |
| 英语第2学期能修吗 | `check_placement` → 课程歧义追问（大学英语1/2…） |
| 数学可以放到第3学期吗 | `check_placement` → 课程歧义追问 |
| 大二能修数据结构吗 | `check_placement` → 追问大二上还是大二下 |
| 我绩点多少 | `ask_progress`（metric=gpa） |
| 上学期绩点多少 | `ask_progress`（gpa, term=当前−1），返回学期绩点 |
| 第2学期绩点多少 | `ask_progress`（gpa, term=2），返回学期绩点 |
| 绩点怎么算的 | `advice` |
| 怎么提高绩点 | `advice`（可附 `goal` 卡） |
| 我的绩点够保研吗 | `portrait`（path=保研） |
| 我的GPA排名 | `ask_progress`（metric=rank）→ 明确无排名数据 |
| 我修了多少学分 | `ask_progress`（metric=credits） |
| 这学期有哪些课 | `ask_progress`（metric=schedule, term=当前） |
| 下学期课表 | `ask_progress`（schedule, 当前+1） |
| 下学期多少学分合适 | `advice` |
| 离保研还差什么 | `portrait`（path=保研） |
| 我离直接就业还差什么 | `portrait`（path=就业） |
| 帮我对一次账 | `reconcile` |
| 还差哪些必修课 | `pending_requirements`（required） |
| 学术论文写作这门课几学分 | `lookup_course`（field=credits） |
| 哪些课会让我延毕 | `critical_path` |
| 想保研绩点还要考多少 | `goal_gpa` |
| 记住：周五下午不排课 | `remember`（constraint, avoid_slot）→ 确认卡 |

### 13.3 端到端演示脚本（答辩用，必须一次跑通）

1. 新用户注册 → 引导中导入样板培养方案（CSV）→ 确认界面显示 147 / 45.5 / 62.5 与「5 选 3」。
2. 粘贴样板成绩（大一两学期）→ 核对页显示剩余学分与模块缺口。
3. 选「保研」目标、目标绩点 3.5 → 首页出现关键路径风险卡与目标绩点卡。
4. 生成规划（目标倒推）→ 12 条规则报告全绿 → 地图拖动一门秋季课到春季 → R06 即时报错、保存禁用 → 拖回 → 保存。
5. 对小织说「数据结构能不能放到第3学期」→ 可行性卡；说「我在第3学期参加了大创立项」→ 记账卡（可撤销）；说「把刚才那条删掉」→ 确认卡。
6. 打开动态页 → 学期简报与建议卡。
7. 导出四年规划报告 PDF 与学业简历 PDF。

---

## 14. 启动重写窗口的指令（可直接复制给新代理）

在全新的对话中打开 `D:\大创\zhicheng-next`，发送：

```text
请先完整阅读当前目录的 AGENTS.md、SPEC.md 与 fixtures/README.md，严格禁止读取 D:\大创 下任何其他旧目录。

请按 SPEC.md §12 的里程碑顺序从 M0 开始：
1. 先输出你的 M0 技术初始化计划（pnpm workspace、Hono + D1 + Drizzle 迁移配置、React + Tailwind v4 令牌配置、测试与预览部署脚本）；
2. 开始搭建 M0 骨架，确保 `pnpm check` 全绿，并先只部署预览环境不碰生产；
3. 每个里程碑完成后汇报实测通过的命令、输出数字与已知假设，再推进下一个里程碑。
```
