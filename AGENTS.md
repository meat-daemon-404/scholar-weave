# ScholarWeave 维护约定

- 当前产品是科研工作台。先读 [README](README.md)、[技术架构](docs/architecture.md) 和 [复测指南](docs/finals-replay.md)。早期学业规划的 [工程规格](https://github.com/meat-daemon-404/scholar-weave/blob/32c968003304b31491cfacdf555fb30f07cc32a9/SPEC.md) 仅用于解释独立内核的历史约束。
- 只在本仓库工作，不读取、复制或参考 D 盘“大创”目录下旧代码。保留现有技术栈、依赖方向和 Worker 绑定。学分、绩点、合规和关键路径只在 `packages/kernel` 实现；改动前阅读原规格和 [合成夹具说明](fixtures/README.md)。
- 只测试可观察行为。科研数值对照保留原始读数、来源与归属；示例、OCR、原件分开。不得将草稿隔离、模型连通或生成完成表述为语义已核验。
- 变更后运行 `pnpm check`、`pnpm build`，涉及用户流程时运行对应的 `pnpm e2e` 用例。记录真实结果和未覆盖范围，避免在测试中发送个人资料或请求付费模型。
- 机密仅放在本地 `apps/web/.dev.vars` 或部署端私密变量。未授权不得发布。ScholarWeave 使用 Cloudflare Pages 项目 `scholar-weave`；禁止覆盖历史 Worker `zhizhi`。
