import { useMemo, useState } from 'react';
import {
  auditProgram,
  validate,
  weightedGpa,
  type Plan,
  type StudentSnapshot,
} from '@zhicheng/kernel';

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
  const [aiTerm, setAiTerm] = useState(4);
  const [laserTerm, setLaserTerm] = useState(5);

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

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="m-0 text-xl font-bold text-ink">培养方案核对</h1>
        <span className="text-xs text-ink-2">
          GPA {gpa.gpa !== null ? gpa.gpa.toFixed(2) : '--'} · 已修 {audit.total.passedCredits} / {audit.total.requiredCredits} 学分
        </span>
      </div>

      <section className="zhicheng-card flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            深度学习与科学计算 (AI301)
            <select value={aiTerm} onChange={(e) => setAiTerm(Number(e.target.value))} className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink">
              {[2, 4, 5, 6].map((t) => <option key={t} value={t}>第 {t} 学期</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            激光原理 (LASER301 · 仅秋季)
            <select value={laserTerm} onChange={(e) => setLaserTerm(Number(e.target.value))} className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink">
              {[2, 3, 4, 5, 7].map((t) => <option key={t} value={t}>第 {t} 学期</option>)}
            </select>
          </label>
        </div>

        <div className="rounded-xl border border-line bg-bg-soft p-3 text-xs">
          <div className={report.passed ? 'font-semibold text-ok-ink' : 'font-semibold text-danger'}>
            {report.passed ? '排课校验通过 ✓' : `发现 ${report.blocking} 项冲突 / ${report.warning} 项提醒`}
          </div>
          {report.issues.length > 0 && (
            <ul className="mt-1.5 mb-0 pl-4 text-ink-2">
              {report.issues.map((iss, idx) => (
                <li key={idx}>[{iss.ruleId}] {iss.message}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {audit.modules.map((m) => (
            <div key={m.moduleId} className="rounded-xl border border-line bg-bg-soft p-3 text-xs">
              <div className="font-semibold text-ink">{m.name}</div>
              <div className="mt-0.5 text-ink-2">
                {m.passedCredits + m.inProgressCredits + m.plannedCredits} / {m.requiredCredits} 学分（缺 {m.shortfallCredits}）
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
