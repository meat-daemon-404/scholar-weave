# 智阅织程 ScholarWeave

作者　孙梓航　·　第九届传智杯 AI 大模型创新应用挑战赛个人项目

[项目仓库](https://github.com/meat-daemon-404/scholar-weave) · [线上演示](https://scholar-weave.pages.dev/)

智阅织程将论文原件、证据问答、引用图谱、写作和数据制图放在同一工作区。浏览器负责解析、索引、查重和统计，联网模型按需解释与翻译。在线演示可能与当前分支不同，复测请使用当前提交。

## 启动项目

使用 Node.js 24 与 pnpm 11.7.0。在仓库根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm dev:pages
```

打开 [本地工作区](http://127.0.0.1:8788/)。另开一个终端执行 `pnpm verify:pages`，应显示 `scholar-weave-edge`、构建标识和模型状态。完整服务从 `apps/web` 下加载 Pages Functions。`pnpm dev:web` 仅用于前端调试。也可使用 `docker compose up --build` 在 8080 端口启动本地容器。

无密钥时可以核对原文、查重、建图和计算 CSV。要使用模型，可选择以下一种方式。

- 将 `.env.example` 复制为 `apps/web/.dev.vars`，填写 `LLM_API_KEY`、`LLM_BASE_URL` 与 `LLM_MODEL` 后重启 Pages。线上使用项目私密变量。
- 在「审计与配置」的「模型配置」选择自定义 BYOK。配置保存在浏览器中，请求由 Pages Functions 转发。在公共设备上请勿保存个人密钥。

## 从文献原件开始

1. 上传 [第一版](https://arxiv.org/pdf/1706.03762v1) 和 [第七版](https://arxiv.org/pdf/1706.03762v7) 查看差异。真实库与示例分开，合并需要确认，回收站支持恢复。
2. 勾选文献，提问“两个版本英法翻译任务的 BLEU 得分有何变化？”点击证据编号查看原页。节选编号只在示例内有效。全部取消勾选后主对话不再使用本地文献。
3. 精读支持目录、原文行定位与正文到参考文献的双向跳转。划词、段落和全文翻译需要模型。翻译中断后可以在当前阅读页面继续。
4. arXiv 检索可按需导入 PDF。摘要和全文分开标记。自动追踪只在页面打开时刷新。引用图谱可以逐边查看参考条目。未来工作候选只代表库内可查到的线索。
5. 上传 CSV 后询问均值，或在制图页选择指标、方向和图形。回归分析需要数值自变量。写作提纲引用已勾选文献的原文，评分仅衡量结构与书目匹配程度。

## 数据与能力边界

- 原件和索引保存在 IndexedDB，回收站也占用浏览器空间。清理站点数据会移除本机文献库，请另存原始文件。
- 默认解析 PDF 前 600 页。稀疏页尝试英文 OCR，首次使用需下载识别资源。可逐页查看状态并重试。复杂表格、公式和双栏页面请对照原件。
- 联网问答向 Pages Functions 发送问题、研究画像、命中的历史提示与最多 32 个候选片段。首轮提示含最多 5 段。翻译会发送相应原文。审计记录及导出文件可能含文献内容。
- 模型可调用候选片段检索、按页读取片段、跨文献对比、陈述核对和实时 arXiv 检索。最多两轮工具决策，每轮最多三次调用。最后一轮汇总。具体能力取决于模型服务。
- 数值、组别、版本与引用核对依赖规则。缺少本地证据或出现冲突时，草稿留在审计区。没有检测到冲突也无法保证语义正确。关闭「记忆」可以暂停召回和学习，保留数值与引用核对。

## 工程验证

```sh
pnpm check
pnpm exec playwright install chromium
pnpm e2e
pnpm bench
```

已安装 Edge 时，可在 PowerShell 设置 `$env:E2E_CHANNEL='msedge'` 运行端到端测试。Playwright 会启动独立的 Pages 服务，使用生成的 PDF 和 CSV 及受控模型响应复测空选择、错误归属、刷新查重、恢复和引用回跳。

| 位置 | 用途 |
| --- | --- |
| `apps/web/src` | React 工作台、PDF.js、Web Worker、IndexedDB |
| `apps/web/functions` | 模型流、arXiv 代理和健康接口 |
| `packages/research-engine` | 解析、检索、核对、图谱、写作、统计和图形 |
| `packages/kernel`、`packages/shared` | 独立的学业计算与共享契约，测试单列 |
| `e2e` | 桌面及移动浏览器的工作流验证 |

`pnpm bench` 的合成切块、OCR 选页和示例问答用于算法回归。真实文件的上传、OCR 和建索引耗时应另测。当前分支使用 AI 辅助实现及回归测试，学术结论、书目和图表仍需人工复核。
