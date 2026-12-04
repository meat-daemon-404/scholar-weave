import { useMemo, useState } from 'react';
import {
  auditProgram,
  validate,
  weightedGpa,
  type Plan,
  type StudentSnapshot,
} from '@zhicheng/kernel';
import { useWorkspace } from '../lib/workspace-store';

const BASE_SNAPSHOT: StudentSnapshot = {
  currentTerm: 3,
  constraints: [],
  program: {
    id: 'ynu-opto-2025',
    school: '示例高校',
    major: '光电信息科学与工程',
    grade: 2025,
    version: '2025.1',
    totalCredits: 24,
    durationTerms: 8,
    termLoad: { default: { min: 2, max: 16 }, overrides: {} },
    modules: [
      { id: 'mod-core', code: 'CORE', name: '光电数理核心', requiredCredits: 13, selectRule: 'all' },
      { id: 'mod-ai4s', code: 'AI4S', name: '智能计算与科研训练', requiredCredits: 11, selectRule: 'credits' },
    ],
    courses: [
      { id: 'math-101', code: 'MATH101', name: '高等数学 A', credits: 5, moduleId: 'mod-core', nature: 'required', offering: { pattern: 'autumn_only' } },
      { id: 'opt-201', code: 'OPT201', name: '物理光学', credits: 4, moduleId: 'mod-core', nature: 'required', offering: { pattern: 'autumn_only' } },
      { id: 'laser-301', code: 'LASER301', name: '激光原理', credits: 4, moduleId: 'mod-core', nature: 'required', offering: { pattern: 'autumn_only' } },
      { id: 'ai-301', code: 'AI301', name: '深度学习与科学计算', credits: 4, moduleId: 'mod-ai4s', nature: 'elective', offering: { pattern: 'every_term' } },
      { id: 'res-401', code: 'RES401', name: '科研文献研读', credits: 4, moduleId: 'mod-ai4s', nature: 'elective', offering: { pattern: 'every_term' } },
      { id: 'res-402', code: 'RES402', name: '交叉科研实训', credits: 3, moduleId: 'mod-ai4s', nature: 'elective', offering: { pattern: 'spring_only' } },
    ],
    prereqs: [
      { targetCourseId: 'opt-201', logic: 'AND', minCourses: 1, items: [{ courseId: 'math-101' }], allowConcurrent: false },
      { targetCourseId: 'laser-301', logic: 'AND', minCourses: 1, items: [{ courseId: 'opt-201' }], allowConcurrent: false },
      { targetCourseId: 'ai-301', logic: 'AND', minCourses: 1, items: [{ courseId: 'math-101' }], allowConcurrent: false },
      { targetCourseId: 'res-402', logic: 'AND', minCourses: 1, items: [{ courseId: 'ai-301' }], allowConcurrent: false },
    ],
  },
  records: [
    { courseId: 'math-101', term: 1, status: 'passed', score: 92, creditsEarned: 5, attempt: 1 },
    { courseId: 'opt-201', term: 3, status: 'in_progress', attempt: 1 },
  ],
};

export function AcademicKernelPage() {
  const { researchProfile, setResearchProfile } = useWorkspace();
  const [aiTerm, setAiTerm] = useState(4);
  const [laserTerm, setLaserTerm] = useState(5);
  const [newTopic, setNewTopic] = useState('');

  function handleAddTopic() {
    const trimmed = newTopic.trim();
    if (!trimmed) return;
    if (!researchProfile.courseTopics.includes(trimmed)) {
      setResearchProfile({
        ...researchProfile,
        courseTopics: [...researchProfile.courseTopics, trimmed],
      });
    }
    setNewTopic('');
  }

  function handleRemoveTopic(topic: string) {
    setResearchProfile({
      ...researchProfile,
      courseTopics: researchProfile.courseTopics.filter((t) => t !== topic),
    });
  }

  const plan: Plan = useMemo(
    () => ({
      mode: 'compliance',
      generator: 'manual',
      items: [
        { courseId: 'ai-301', term: aiTerm, action: 'take' },
        { courseId: 'res-401', term: 4, action: 'take' },
        { courseId: 'laser-301', term: laserTerm, action: 'take' },
        { courseId: 'res-402', term: 6, action: 'take' },
      ],
    }),
    [aiTerm, laserTerm],
  );

  const audit = useMemo(() => auditProgram(BASE_SNAPSHOT, plan), [plan]);
  const report = useMemo(() => validate(BASE_SNAPSHOT, plan), [plan]);
  const gpa = useMemo(() => weightedGpa(BASE_SNAPSHOT.records, { program: BASE_SNAPSHOT.program }), []);

  const totalPlanned =
    audit.total.passedCredits + audit.total.inProgressCredits + audit.total.plannedCredits;
  const completionPct = Math.min(
    100,
    Math.round((totalPlanned / Math.max(1, audit.total.requiredCredits)) * 100),
  );

  return (
    <div className="sw-enter flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
        <div>
          <div className="font-mono text-[10.5px] font-medium tracking-[0.08em] text-ink-3 uppercase">
            RESEARCHER PROFILE &amp; CURRICULUM AUDIT
          </div>
          <h1 className="mt-0.5 mb-0 text-[22px] font-semibold tracking-[-0.02em] text-ink">
            学术画像与培养核验
          </h1>
          <p className="mt-1 mb-0 text-xs text-ink-2">
            {researchProfile.major} · 学术画像实时驱动首页 Agent 与 arXiv 个性化推荐权重
          </p>
        </div>

        <div className="inline-flex items-center gap-2 rounded-full border border-line bg-card px-3 py-1.5 text-xs shadow-card">
          <span
            className={`inline-block h-1.5 w-1.5 rounded-full ${report.passed ? 'bg-teal' : 'bg-danger'}`}
          />
          <span className="font-medium text-ink tabular-nums">
            {report.passed ? '合规校验通过' : `${report.blocking} 项阻断冲突`}
          </span>
          <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">
            v{BASE_SNAPSHOT.program.version}
          </span>
        </div>
      </div>

      {/* 研究者学术画像配置（实时联动首页 Agent 与 arXiv 推荐权重） */}
      <section className="rounded-[14px] border border-line bg-card p-5 shadow-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-mono text-[10px] font-medium tracking-[0.06em] text-ink-3 uppercase">
              RESEARCHER PROFILE · LIVE SYNC
            </div>
            <h2 className="mt-0.5 mb-0 text-sm font-semibold tracking-[-0.01em] text-ink">
              研究者学术画像配置
            </h2>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-teal/30 bg-teal-wash px-2.5 py-0.5 text-[11px] font-medium text-teal">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-teal" />
            <span>已实时联动：首页 Agent 上下文 &amp; 引用图谱 arXiv 个性化推荐权重</span>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-xs text-ink-2">
            <span className="font-medium text-ink">专业方向</span>
            <input
              type="text"
              value={researchProfile.major}
              onChange={(e) =>
                setResearchProfile({ ...researchProfile, major: e.target.value })
              }
              placeholder="例如：光电信息科学与工程"
              className="rounded-[10px] border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink outline-none transition-colors hover:border-line-strong focus:border-line-strong"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-xs text-ink-2">
            <span className="font-medium text-ink">核心研究方向</span>
            <input
              type="text"
              value={researchProfile.direction}
              onChange={(e) =>
                setResearchProfile({ ...researchProfile, direction: e.target.value })
              }
              placeholder="例如：AI4S 智能科研与多模态光计算"
              className="rounded-[10px] border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink outline-none transition-colors hover:border-line-strong focus:border-line-strong"
            />
          </label>
        </div>

        <div className="mt-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-ink">核心课程 / 技能标签</span>
            <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">
              {researchProfile.courseTopics.length} TAGS
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {researchProfile.courseTopics.map((topic) => (
              <span
                key={topic}
                className="inline-flex items-center gap-1.5 rounded-full border border-line-field bg-bg-soft px-2.5 py-1 text-xs text-ink"
              >
                <span>{topic}</span>
                <button
                  type="button"
                  aria-label={`移除标签 ${topic}`}
                  onClick={() => handleRemoveTopic(topic)}
                  className="text-ink-3 transition-colors hover:text-danger"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newTopic}
              onChange={(e) => setNewTopic(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddTopic();
                }
              }}
              placeholder="新增课程或研究关键词（如：光神经网络、Transformer、扩散模型）"
              className="min-w-0 flex-1 rounded-[10px] border border-line-field bg-bg-soft px-3 py-1.5 text-xs text-ink outline-none hover:border-line-strong focus:border-line-strong"
            />
            <button
              type="button"
              onClick={handleAddTopic}
              className="shrink-0 rounded-[10px] bg-cta px-3.5 py-1.5 text-xs font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
            >
              + 添加标签
            </button>
          </div>
        </div>
      </section>

      {/* 3-Metric Telemetry KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-[14px] border border-line bg-card px-4 py-3.5 shadow-card">
          <div className="font-mono text-[10px] font-medium tracking-[0.06em] text-ink-3 uppercase">
            WEIGHTED GPA
          </div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="text-[22px] font-semibold tracking-[-0.02em] text-ink tabular-nums">
              {gpa.gpa !== null ? gpa.gpa.toFixed(2) : '--'}
            </span>
            <span className="text-[11px] text-teal tabular-nums">加权绩点</span>
          </div>
        </div>

        <div className="rounded-[14px] border border-line bg-card px-4 py-3.5 shadow-card">
          <div className="font-mono text-[10px] font-medium tracking-[0.06em] text-ink-3 uppercase">
            CREDITS PROGRESS
          </div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="text-[22px] font-semibold tracking-[-0.02em] text-ink tabular-nums">
              {audit.total.passedCredits}
              <span className="ml-1 text-xs font-normal text-ink-3">
                / {audit.total.requiredCredits} 学分
              </span>
            </span>
            <span className="font-mono text-[11px] text-gold-ink tabular-nums">
              含规划 {completionPct}%
            </span>
          </div>
        </div>

        <div className="rounded-[14px] border border-line bg-card px-4 py-3.5 shadow-card">
          <div className="font-mono text-[10px] font-medium tracking-[0.06em] text-ink-3 uppercase">
            CURRENT TERM
          </div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="text-[22px] font-semibold tracking-[-0.02em] text-ink tabular-nums">
              第 {BASE_SNAPSHOT.currentTerm}
              <span className="ml-1 text-xs font-normal text-ink-3">
                / {BASE_SNAPSHOT.program.durationTerms} 学期
              </span>
            </span>
            <span className="text-[11px] text-ink-2 tabular-nums">
              在修 {audit.total.inProgressCredits} 学分
            </span>
          </div>
        </div>
      </div>

      {/* 交互排课与规则校验面板 */}
      <section className="rounded-[14px] border border-line bg-card p-5 shadow-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-mono text-[10px] font-medium tracking-[0.06em] text-ink-3 uppercase">
              SCHEDULE SIMULATOR
            </div>
            <h2 className="mt-0.5 mb-0 text-sm font-semibold tracking-[-0.01em] text-ink">
              关键课程排期沙盒与先修冲突检测
            </h2>
          </div>
          <span className="rounded-full border border-line bg-surface-1 px-2.5 py-0.5 font-mono text-[10.5px] text-ink-3 tabular-nums">
            {BASE_SNAPSHOT.program.courses.length} 门课程 · {BASE_SNAPSHOT.program.prereqs.length} 条先修约束
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-xs text-ink-2">
            <span className="flex items-center justify-between">
              <span className="font-medium text-ink">深度学习与科学计算</span>
              <span className="rounded border border-line bg-surface-1 px-1.5 py-0.5 font-mono text-[10px] text-ink-3">
                AI301
              </span>
            </span>
            <select
              value={aiTerm}
              onChange={(e) => setAiTerm(Number(e.target.value))}
              className="rounded-[10px] border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink tabular-nums transition-colors duration-150 hover:border-line-strong"
            >
              {[2, 4, 5, 6].map((t) => (
                <option key={t} value={t}>
                  第 {t} 学期
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-xs text-ink-2">
            <span className="flex items-center justify-between">
              <span className="font-medium text-ink">激光原理</span>
              <span className="rounded border border-line bg-surface-1 px-1.5 py-0.5 font-mono text-[10px] text-gold-ink">
                LASER301 · 仅秋季
              </span>
            </span>
            <select
              value={laserTerm}
              onChange={(e) => setLaserTerm(Number(e.target.value))}
              className="rounded-[10px] border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink tabular-nums transition-colors duration-150 hover:border-line-strong"
            >
              {[2, 3, 4, 5, 7].map((t) => (
                <option key={t} value={t}>
                  第 {t} 学期
                </option>
              ))}
            </select>
          </label>
        </div>

        <div
          className={`mt-4 rounded-[12px] border p-3.5 text-xs ${
            report.passed
              ? 'border-teal/30 bg-teal-wash'
              : 'border-danger/35 bg-danger-wash'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div
              className={`flex items-center gap-2 font-semibold tabular-nums ${
                report.passed ? 'text-teal' : 'text-danger'
              }`}
            >
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  report.passed ? 'bg-teal' : 'bg-danger'
                }`}
              />
              <span>
                {report.passed
                  ? '排课校验通过 ✓（先修链与开课季节全部合规）'
                  : `发现 ${report.blocking} 项冲突 / ${report.warning} 项提醒`}
              </span>
            </div>
            <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">
              {report.issues.length} ISSUES
            </span>
          </div>
          {report.issues.length > 0 && (
            <ul className="mt-2.5 mb-0 flex list-none flex-col gap-1.5 p-0 text-ink-2">
              {report.issues.map((iss, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2 rounded-lg border border-line bg-surface-1/90 px-2.5 py-1.5"
                >
                  <span className="shrink-0 rounded bg-danger-wash px-1.5 py-0.5 font-mono text-[10px] text-danger">
                    {iss.ruleId}
                  </span>
                  <span className="leading-relaxed text-ink">{iss.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* 模块学分达成明细 */}
      <section className="rounded-[14px] border border-line bg-card p-5 shadow-card">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <div className="font-mono text-[10px] font-medium tracking-[0.06em] text-ink-3 uppercase">
              MODULE COVERAGE
            </div>
            <h2 className="mt-0.5 mb-0 text-sm font-semibold tracking-[-0.01em] text-ink">
              培养模块学分审计
            </h2>
          </div>
          <span className="text-[11px] text-ink-3 tabular-nums">
            共 {audit.modules.length} 个培养模块
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {audit.modules.map((m) => {
            const covered = m.passedCredits + m.inProgressCredits + m.plannedCredits;
            const pct = Math.min(100, Math.round((covered / Math.max(1, m.requiredCredits)) * 100));
            const satisfied = m.shortfallCredits === 0;
            return (
              <div
                key={m.moduleId}
                className="rounded-[12px] border border-line bg-bg-soft p-3.5 text-xs shadow-card"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{m.name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] tabular-nums ${
                      satisfied
                        ? 'border border-teal/25 bg-teal-wash text-teal'
                        : 'border border-gold/30 bg-gold-wash text-gold-ink'
                    }`}
                  >
                    {satisfied ? '已达标' : `缺 ${m.shortfallCredits} 学分`}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline justify-between text-[11px] text-ink-2 tabular-nums">
                  <span>
                    已覆盖 <strong className="text-ink">{covered}</strong> / {m.requiredCredits} 学分
                  </span>
                  <span className="font-mono text-ink-3">{pct}%</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-1">
                  <div
                    className={`h-full rounded-full transition-all duration-150 ${
                      satisfied ? 'bg-teal' : 'bg-gold'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-[10.5px] text-ink-3 tabular-nums">
                  <span>已修 {m.passedCredits}</span>
                  <span>·</span>
                  <span>在修 {m.inProgressCredits}</span>
                  <span>·</span>
                  <span>规划 {m.plannedCredits}</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
