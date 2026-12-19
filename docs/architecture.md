# 从一条引用追到原句

[返回首页](../README.md) · [复测与反例](finals-replay.md)

## 两条计算路径

```mermaid
flowchart TD
  A["PDF / CSV"] --> B["浏览器解析 · Web Worker"]
  B --> C["本机文库 · IndexedDB"]
  C --> D["同篇数值提取"]
  D --> E["核对任务、对象、指标与条件"]
  E --> F["原句并排与人工复核"]
  C --> G["按选篇范围检索片段"]
  G --> H["Pages Functions · 模型与工具"]
  H --> I["草稿的数值、归属与引用核对"]
  I -->|有疑点| J["审计区 · 保留原始证据"]
  I -->|比对通过| K["带证据编号的回答"]
  J --> F
  K --> F
  F --> L["草稿 · 引用与复核意见"]
```

**同篇对照不需要模型。** 单篇检测只比较能定位的候选数值，跨篇问答则受文献勾选范围约束。两条路径都保留来源，不把模型响应当成原文。

| 环节       | 代码入口                                                                                                                                          | 复核时看什么                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 数值候选   | [consistency.ts](../packages/research-engine/src/consistency.ts)                                                                                  | 原始读数、单位与关联页码是否完整       |
| 实验条件   | [measurement-context.ts](../packages/research-engine/src/measurement-context.ts)                                                                  | 数据划分、设备、分辨率与上下文能否对齐 |
| 原文回跳   | [review-links.ts](../packages/research-engine/src/review-links.ts) · [ComparisonDetail.tsx](../apps/web/src/components/ComparisonDetail.tsx)      | 复核时能否打开正确的版本与原句         |
| 跨篇检索   | [evidence-search.ts](../apps/web/src/lib/evidence-search.ts)                                                                                      | 中文提问时是否覆盖每篇选中的英文资料   |
| 工具与模型 | [stream.ts](../apps/web/functions/api/research/agent/stream.ts) · [evidence-tools.ts](../apps/web/functions/api/research/agent/evidence-tools.ts) | 接口连通、流式完成、工具执行分别记录   |
| 引用归属   | [citation-evidence.ts](../packages/research-engine/src/citation-evidence.ts) · [use-research-chat.ts](../apps/web/src/lib/use-research-chat.ts)   | 证据中的同一数字是否确实描述该对象     |

## 哪些结果可以采纳

| 观察                                 | 处理方式                                                         |
| ------------------------------------ | ---------------------------------------------------------------- |
| 摘要写 41.8，正文写 41.0             | 保留读数、页码和推定标志。是否同一口径仍要核实。                 |
| 同名模型在不同分辨率下报告两个准确率 | 列出条件，避免将差异直接判为冲突。                               |
| 模型完成生成但证据不支持陈述         | 草稿留在审计区，用户仍可直接阅读命中片段。                       |
| 没有找到可比记录                     | 检查覆盖页码与提取质量，必要时手动对照。没有命中不代表没有矛盾。 |

默认解析前 600 页。英文 OCR 资源随站点提供，识别结果不能替代原件，扫描页跳过自动数值比较。复杂表头、跨页句子、缩写和省略主语可能导致误配或漏配。

## 模型与数据边界

- 浏览器负责文库、查重、引用图谱与 CSV 统计。清除站点数据会移除本机文库，回收站也占用浏览器空间。
- 只有需要联网的功能才需要相应服务。首次载入远程原件依赖 arXiv；本地 PDF 检查不需要下载论文。
- 联网问答会发送问题、研究画像、相关历史提示与最多 32 个候选片段，首轮提示最多含 5 段。工具在已有证据上查找、读页、对照陈述，或按需查 arXiv。最多两轮工具决策，每轮最多三次调用。翻译会发送相应原文。
- 模型通过兼容接口接入。服务器配置只放在部署端私密变量或本地的 `apps/web/.dev.vars`。自带密钥经服务端转发；不要在公共设备保存个人密钥。审计导出可能含论文内容。
- 共享 DeepSeek 证据问答的首连预算为 48 秒。工具执行后，下一轮连接单独计时，最长 40 秒，且所有后续连接须在请求开始后 60 秒内建立。连接成功后按实际流内容续期，空闲上限为 25 秒。浏览器给服务端留出 5 秒反馈时间。超时不会触发切换模型或重发已接受的请求。
- 普通模式下明确要求检索所选文献时，可先执行一次检索工具。仅当命中全部已提供候选且原文已在提示中时直接归纳，仍须逐项报告未命中的指标。
- 连接建立后清除连接超时，改用流式空闲超时。对限流和模型权限不足分别处理；模型不可用不应妨碍用户阅读已有证据。健康接口只能证明服务配置状态，并不证明上游推理一定可用。

## 仓库边界

`apps/web` 是工作台与 Pages Functions；`packages/research-engine` 是科研逻辑；`packages/shared` 保存共享契约。`packages/kernel` 及 `fixtures` 中的学业计算样例是独立模块，不作为科研检测效果的证据。

历史工程规格与旧展示材料可按 [上一个版本的目录](https://github.com/meat-daemon-404/scholar-weave/tree/32c968003304b31491cfacdf555fb30f07cc32a9) 查阅。国赛请使用 [v1.0.0 发行页](https://github.com/meat-daemon-404/scholar-weave/releases/tag/v1.0.0)。
