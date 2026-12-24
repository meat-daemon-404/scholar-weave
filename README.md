# 智阅织程 · ScholarWeave

**同一篇论文，摘要写 41.8，正文写 41.0。写综述时，你会引用哪个数？**

智阅织程把摘要、表格和正文放在一起，先核对实验条件，再把原句、页码和你的复核意见带进草稿。

[打开工作台](https://scholar-weave.pages.dev/) · [历史固定版 v1.0.0](https://github.com/meat-daemon-404/scholar-weave/releases/tag/v1.0.0) · [复现实验](docs/finals-replay.md) · [技术架构](docs/architecture.md)

[![智阅织程首页：同一篇论文，该引用哪个数？英译法 BLEU 41.8 和 41.0 并列展示](docs/images/home.png)](https://scholar-weave.pages.dev/)

第九届传智杯 · AI 大模型创新应用挑战赛　｜　个人作品：**孙梓航**　｜　[手机界面](docs/images/mobile.png)

## 先试两个相反的例子

以下步骤针对本分支。历史标签、在线部署与本地构建分别标识，演示前请用站点的 `/build-info.json` 核对提交号。首页 **版本与反例** 可打开版本对照、分辨率反例和训练方法反例。

两个例子都不需要登录或配置模型。建议用空文库打开工作台，以免与已有文献混淆。

### 01　读数不同，值得回到原文

1. 首页点 **先看三处摘录**，对比摘要、表 2 和正文。此时只展示示例节选。点 **载入原件核对**，联网加载 [Attention Is All You Need · v7](https://arxiv.org/abs/1706.03762v7)，查看[原页高亮](docs/images/linked.png)。
2. 点 **检查全部 15 页**，也可在精读中点 **核对全文 · 15 页**。等到显示 **已检查 15 / 15 页**，选择英译法任务。英译德的 28.4 BLEU 单独列出。
3. 展开 **查看实验条件与原句**，在 **待复核** 中选择 **保留分歧**，再点 **引用到草稿**。核对三处来源，不必先选定一个“正确”答案。

| 摘要 · 第 1 页   | 表 2 · 第 8 页 | §6.1 · 第 8 页 | 复核结论                  |
| ---------------- | -------------- | -------------- | ------------------------- |
| 41.8（型号推定） | 41.8（big）    | 41.0（big）    | 相差 0.8 BLEU，待人工判断 |

![检查 15 页后并列呈现三处原句，保留数值及型号推定标记](docs/images/checked.png)

### 02　读数不同，但不能直接比较

下载 [J12.pdf](examples/J12.pdf)（两页合成样本），在 **导入文献** 中打开，再点 **论文矛盾检测 → 核对分辨率**。同一模型在 224 × 224 和 384 × 384 下的准确率分别为 81.2% 和 84.5%。预期提示 **实验条件不同**，不直接计算差值。[看实测画面](docs/images/sheet.png) · [看自动化用例](e2e/release-example.spec.ts)

> **判断边界**：数值差异是复查线索，不是论文错误的判决。未发现分歧不代表全文一致。模型完成生成、数值与引用通过比对、人工确认语义是三件不同的事。

## 从论文到草稿

| [引用图谱](docs/images/graph.png)                            | [数据制图](docs/images/chart.png)                             |
| ------------------------------------------------------------ | ------------------------------------------------------------- |
| ![独立示例库的 22 篇文献与 34 条引用](docs/images/graph.png) | ![示例数据、BLEU 柱状图与双语图注入口](docs/images/chart.png) |
| 打开示例图谱，选择节点追踪路径。示例关系不写入个人文库。     | 导入 CSV，检查列与指标方向，导出 SVG、PNG 或绘图代码。        |

- **问答与精读**：点「提取数据」后打开 E1，核对证据原句；按 Esc 返回。个人文献翻译和在线问答按需使用模型。
- **文献与版本**：对照 v1 与 v7 的表 2，区分跨版本改动和同篇分歧。扫描页的 OCR 结果需复核。
- **写作与审计**：保留原句、来源和个人复核意见。证据不支持的模型草稿留在审计区，不自动当作结论。

## 本地运行

使用 Node.js 24 和 pnpm 11.7.0。下载发行包后在解压目录运行后 3 条命令；需要提交历史时从 GitHub 克隆。

```sh
git clone --branch v1.0.0 https://github.com/meat-daemon-404/scholar-weave.git
cd scholar-weave
pnpm install --frozen-lockfile
pnpm build
pnpm dev:pages
```

访问 [localhost:8788](http://127.0.0.1:8788/)，另开终端运行 `pnpm verify:pages`。也可使用 `docker compose up --build`，访问端口 8080。仅运行 `pnpm dev:web` 不会启动 Pages Functions。

**可选模型配置**：将 [.env.example](.env.example) 复制到 `apps/web/.dev.vars`，设置 `LLM_BASE_URL`、`LLM_MODEL`、`LLM_API_KEY` 后重启。也可在模型配置中使用自己的密钥。不要提交密钥或在公共设备保存凭据。

原件和索引保存在此浏览器的 IndexedDB。联网问答会将问题、相关上下文和命中片段发往服务端及模型服务，翻译会发送相应原文。请先确认资料可对外发送，并自行保留原件。

## 工程与验证

React 工作台调用本地 TypeScript 科研引擎；Web Worker 负责解析和部分计算，Cloudflare Pages Functions 对接模型和 arXiv。[架构与数据流](docs/architecture.md) · [完整复测指南](docs/finals-replay.md)

```sh
pnpm check
pnpm exec playwright install chromium
pnpm e2e e2e/release-example.spec.ts
pnpm e2e
```

Windows 已安装 Edge 时，可跳过浏览器安装，先在 PowerShell 执行 `$env:E2E_CHANNEL='msedge'`。端到端测试包含受控模型响应，不代表线上模型准确率。源码 ZIP 不含 Git 历史，构建标识为 `source-archive`；Git 克隆版显示短提交号。

开发期间使用 AI 辅助实现、设计反例与定位故障。研究结论与图表解读仍需人工复核。
