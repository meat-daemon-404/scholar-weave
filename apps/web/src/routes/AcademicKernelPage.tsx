import { useMemo, useState } from 'react';
import {
  auditProgram,
  validate,
  weightedGpa,
  type Plan,
  type StudentSnapshot,
} from '@zhicheng/kernel';
import { WarpWeftProgress } from '../components/WarpWeftProgress';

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
    termLoad: {
      default: { min: 2, max: 16 },
      overrides: {},
    },
    modules: [
      {
        id: 'mod-core',
        code: 'CORE',
        name: '光电数理核心模块',
        requiredCredits: 13,
        selectRule: 'all',
      },
      {
        id: 'mod-ai4s',
        code: 'AI4S',
        name: '智能计算与科研训练',
        requiredCredits: 11,
        selectRule: 'credits',
      },
    ],
    courses: [
      {
        id: 'math-101',
        code: 'MATH101',
        name: '高等数学 A',
        credits: 5,
        moduleId: 'mod-core',
        nature: 'required',
        offering: { pattern: 'autumn_only' },
      },
      {
        id: 'opt-201',
        code: 'OPT201',
        name: '物理光学',
        credits: 4,
        moduleId: 'mod-core',
        nature: 'required',
        offering: { pattern: 'autumn_only' },
      },
      {
        id: 'laser-301',
        code: 'LASER301',
        name: '激光原理与光电子技术',
        credits: 4,
        moduleId: 'mod-core',
        nature: 'required',
        offering: { pattern: 'autumn_only' },
      },
      {
        id: 'ai-301',
        code: 'AI301',
        name: '深度学习与科学计算',
        credits: 4,
        moduleId: 'mod-ai4s',
        nature: 'elective',
        offering: { pattern: 'every_term' },
      },
      {
        id: 'res-401',
        code: 'RES401',
        name: '科研文献研读与论文写作',
        credits: 4,
        moduleId: 'mod-ai4s',
        nature: 'elective',
        offering: { pattern: 'every_term' },
      },
      {
        id: 'res-402',
        code: 'RES402',
        name: '交叉科研实训项目',
        credits: 3,
        moduleId: 'mod-ai4s',
        nature: 'elective',
        offering: { pattern: 'spring_only' },
      },
    ],
    prereqs: [
      {
        targetCourseId: 'opt-201',
        logic: 'AND',
        minCourses: 1,
        items: [{ courseId: 'math-101' }],
        allowConcurrent: false,
      },
      {
        targetCourseId: 'laser-301',
        logic: 'AND',
        minCourses: 1,
        items: [{ courseId: 'opt-201' }],
        allowConcurrent: false,
      },
      {
        targetCourseId: 'ai-301',
        logic: 'AND',
        minCourses: 1,
        items: [{ courseId: 'math-101' }],
        allowConcurrent: false,
      },
      {
        targetCourseId: 'res-402',
        logic: 'AND',
        minCourses: 1,
        items: [{ courseId: 'ai-301' }],
        allowConcurrent: false,
      },
    ],
  },
  records: [
    { courseId: 'math-101', term: 1, status: 'passed', score: 92, creditsEarned: 5, attempt: 1 },
    { courseId: 'opt-201', term: 3, status: 'in_progress', attempt: 1 },
  ],
};

export function AcademicKernelPage() {
  const [aiTerm, setAiTerm] = useState<number>(4);
  const [laserTerm, setLaserTerm] = useState<number>(5);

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
  const gpa = useMemo(
    () =>
      weightedGpa(BASE_SNAPSHOT.records, {
        program: BASE_SNAPSHOT.program,
      }),
    [],
  );

  return (
    <div className="flex flex-col gap-5">
      <section className="zhicheng-card">
        <span className="rounded-[var(--r-pill)] bg-gold-wash px-3 py-1 text-xs font-semibold text-gold-ink">
          融合基座 · @zhicheng/kernel 确定性学业核对引擎
        </span>
        <h1 className="mt-2 text-2xl font-bold text-ink">
          12 条培养方案规则校验、先修链检测与科研课程关联
        </h1>
        <p className="mt-1 mb-0 text-sm text-ink-2">
          来自「织程 zhicheng-next」的纯 TypeScript 零 IO 内核，即时重算学分缺口、先修冲突与开课奇偶学期校验；调整下方排课学期即可触发实时重校。
        </p>
        <div className="mt-4">
          <WarpWeftProgress completedTerms={2} currentTerm={3} totalTerms={8} />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="zhicheng-card flex flex-col gap-4">
          <h2 className="m-0 text-lg font-bold text-ink">1. 交互式排课与即时校验（试着把激光原理调到第 2 学期）</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs font-semibold text-ink-2">
              深度学习与科学计算 (AI301) 学期
              <select
                value={aiTerm}
                onChange={(e) => setAiTerm(Number(e.target.value))}
                className="rounded-[var(--r-sm)] border border-line-field bg-bg-soft px-3 py-2 text-sm text-ink"
              >
                {[2, 4, 5, 6].map((t) => (
                  <option key={t} value={t}>
                    第 {t} 学期（{t % 2 === 1 ? '秋' : '春'}）
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-ink-2">
              激光原理与光电子技术 (LASER301 · 仅秋季) 学期
              <select
                value={laserTerm}
                onChange={(e) => setLaserTerm(Number(e.target.value))}
                className="rounded-[var(--r-sm)] border border-line-field bg-bg-soft px-3 py-2 text-sm text-ink"
              >
                {[2, 3, 4, 5, 7].map((t) => (
                  <option key={t} value={t}>
                    第 {t} 学期（{t % 2 === 1 ? '秋' : '春'}）
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="rounded-[var(--r-md)] border border-line bg-bg-soft p-3 text-xs">
            <div className="flex items-center justify-between font-bold">
              <span>内核校验结果（12 条规则）</span>
              <span className={report.passed ? 'text-ok-ink' : 'text-danger'}>
                {report.passed ? '全部阻断规则通过 ✓' : `阻断 ${report.blocking} 项 · 警告 ${report.warning} 项`}
              </span>
            </div>
            {report.issues.length > 0 ? (
              <ul className="mt-2 mb-0 flex flex-col gap-1.5 pl-4 text-ink-2">
                {report.issues.map((iss, idx) => (
                  <li key={idx} className={iss.severity === 'blocking' ? 'text-danger' : 'text-warn'}>
                    <strong>[{iss.ruleId}]</strong> {iss.message}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 mb-0 text-ok-ink">当前排课满足所有先修课、开课季节与学期学分上下限要求。</p>
            )}
          </div>
        </section>

        <section className="zhicheng-card flex flex-col gap-4">
          <h2 className="m-0 text-lg font-bold text-ink">2. 模块学分核对 &amp; GPA 概览</h2>
          <div className="flex flex-wrap gap-3 text-xs">
            <span className="rounded-[var(--r-pill)] bg-ok-wash px-3 py-1 font-semibold text-ok-ink">
              当前 GPA：{gpa.gpa !== null ? gpa.gpa.toFixed(2) : '--'} / 4.00
            </span>
            <span className="rounded-[var(--r-pill)] bg-bg-soft px-3 py-1 font-semibold text-ink-2">
              已通过 {audit.total.passedCredits} 学分 · 缺口 {audit.total.shortfallCredits} 学分
            </span>
          </div>
          <div className="flex flex-col gap-2.5">
            {audit.modules.map((m) => (
              <div key={m.moduleId} className="rounded-[var(--r-md)] border border-line bg-bg-soft p-3 text-xs">
                <div className="flex items-center justify-between font-bold text-ink">
                  <span>{m.name}</span>
                  <span className="text-teal">
                    {m.passedCredits + m.inProgressCredits + m.plannedCredits} / {m.requiredCredits} 学分
                  </span>
                </div>
                <div className="mt-1 text-ink-2">
                  已修 {m.passedCredits} · 在修 {m.inProgressCredits} · 计划 {m.plannedCredits} · 仍缺 {m.shortfallCredits}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
