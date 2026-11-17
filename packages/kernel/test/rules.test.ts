import { describe, expect, it } from 'vitest';
import { validate } from '../src/index';
import { makeCourse, makeModule, makePlan, makeProgram, makeSnapshot } from './helpers';

describe('R01-R12 validation rules & SPEC §13.1 acceptance cases', () => {
  describe('R01 total credits', () => {
    it('passes when passed + planned equals totalCredits (deduplicating repeated courses)', () => {
      const program = makeProgram({ totalCredits: 6 });
      const snapshot = makeSnapshot({
        program,
        records: [{ courseId: 'C1', term: 1, status: 'passed', attempt: 1 }],
      });
      const plan = makePlan([
        { courseId: 'C1', term: 3, action: 'retake' },
        { courseId: 'C2', term: 3, action: 'take' },
      ]);
      const report = validate(snapshot, plan);
      expect(report.rules.find((r) => r.ruleId === 'R01')?.status).toBe('passed');
    });

    it('blocks with CREDIT_TOTAL_SHORT when under totalCredits', () => {
      const program = makeProgram({ totalCredits: 6 });
      const snapshot = makeSnapshot({ program });
      const plan = makePlan([{ courseId: 'C1', term: 3, action: 'take' }]);
      const report = validate(snapshot, plan);
      const issue = report.issues.find((i) => i.ruleId === 'R01');
      expect(issue?.code).toBe('CREDIT_TOTAL_SHORT');
      expect(issue?.severity).toBe('blocking');
      expect(issue?.message).toContain('累计 3 学分');
      expect(issue?.message).toContain('还差 3 学分');
      expect(report.passed).toBe(false);
    });

    it('warns (non-blocking) with CREDIT_TOTAL_EXCESS when exceeding totalCredits', () => {
      const program = makeProgram({
        totalCredits: 5,
        modules: [makeModule({ id: 'M1', requiredCredits: 5, selectRule: 'credits' })],
      });
      const snapshot = makeSnapshot({ program });
      const plan = makePlan([
        { courseId: 'C1', term: 3, action: 'take' },
        { courseId: 'C2', term: 4, action: 'take' },
      ]);
      const report = validate(snapshot, plan);
      const issue = report.issues.find((i) => i.ruleId === 'R01');
      expect(issue?.code).toBe('CREDIT_TOTAL_EXCESS');
      expect(issue?.severity).toBe('warning');
      expect(report.passed).toBe(true);
    });
  });

  describe('R02 leaf module credits', () => {
    it('passes when leaf modules satisfy required credits and skips parent modules', () => {
      const program = makeProgram({
        totalCredits: 6,
        modules: [
          makeModule({ id: 'ROOT', name: '专业', requiredCredits: 6, selectRule: 'all' }),
          makeModule({ id: 'L1', parentId: 'ROOT', name: '核心', requiredCredits: 6, selectRule: 'all' }),
        ],
        courses: [
          makeCourse({ id: 'C1', moduleId: 'L1', credits: 3 }),
          makeCourse({ id: 'C2', moduleId: 'L1', credits: 3 }),
        ],
      });
      const report = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'C1', term: 3, action: 'take' },
          { courseId: 'C2', term: 4, action: 'take' },
        ]),
      );
      expect(report.rules.find((r) => r.ruleId === 'R02')?.status).toBe('passed');
    });

    it('blocks when leaf module credits are short and points to missing courses', () => {
      const program = makeProgram({
        totalCredits: 6,
        modules: [
          makeModule({ id: 'L1', name: '专业核心', requiredCredits: 6, selectRule: 'all' }),
        ],
        courses: [
          makeCourse({ id: 'C1', moduleId: 'L1', credits: 3 }),
          makeCourse({ id: 'C2', moduleId: 'L1', credits: 3 }),
        ],
      });
      const report = validate(
        makeSnapshot({ program }),
        makePlan([{ courseId: 'C1', term: 3, action: 'take' }]),
      );
      const issue = report.issues.find((i) => i.ruleId === 'R02');
      expect(issue?.code).toBe('MODULE_CREDIT_SHORT');
      expect(issue?.severity).toBe('blocking');
      expect(issue?.courseIds).toEqual(['C2']);
    });

    it('triggers R02 when selectRule=all has an unscheduled required course even if credit sum was met by others', () => {
      const program = makeProgram({
        totalCredits: 6,
        modules: [makeModule({ id: 'M1', name: '必修', requiredCredits: 3, selectRule: 'all' })],
        courses: [
          makeCourse({ id: 'C1', moduleId: 'M1', credits: 3 }),
          makeCourse({ id: 'C2', moduleId: 'M1', credits: 3 }),
        ],
      });
      const report = validate(
        makeSnapshot({ program }),
        makePlan([{ courseId: 'C1', term: 3, action: 'take' }]),
      );
      const issue = report.issues.find((i) => i.ruleId === 'R02');
      expect(issue?.code).toBe('MODULE_CREDIT_SHORT');
      expect(issue?.courseIds).toEqual(['C2']);
    });
  });

  describe('R03 choose_n module selection count', () => {
    const chooseProgram = makeProgram({
      totalCredits: 12,
      modules: [
        makeModule({
          id: 'SEL',
          name: '专业选修（5选3）',
          requiredCredits: 12,
          selectRule: 'choose_n',
          chooseN: 3,
          candidateCourseIds: ['E4'],
        }),
      ],
      courses: [
        makeCourse({ id: 'E1', name: '光电子技术', moduleId: 'SEL', credits: 4, nature: 'elective' }),
        makeCourse({ id: 'E2', name: '光学设计', moduleId: 'SEL', credits: 4, nature: 'elective' }),
        makeCourse({ id: 'E3', name: '光纤通信', moduleId: 'SEL', credits: 4, nature: 'elective' }),
        makeCourse({ id: 'E4', name: '显示技术', moduleId: 'SEL', credits: 4, nature: 'elective' }),
        makeCourse({ id: 'E5', name: '机器视觉', moduleId: 'SEL', credits: 4, nature: 'elective' }),
      ],
    });

    it('passes when picked count reaches chooseN (including passed + in_progress + planned)', () => {
      const snapshot = makeSnapshot({
        program: chooseProgram,
        records: [{ courseId: 'E1', term: 3, status: 'passed', attempt: 1 }],
      });
      const report = validate(
        snapshot,
        makePlan([
          { courseId: 'E2', term: 4, action: 'take' },
          { courseId: 'E3', term: 5, action: 'take' },
        ]),
      );
      expect(report.rules.find((r) => r.ruleId === 'R03')?.status).toBe('passed');
    });

    it('warns with MODULE_CHOOSE_N_MISMATCH when fewer than chooseN are selected', () => {
      const snapshot = makeSnapshot({ program: chooseProgram });
      const report = validate(
        snapshot,
        makePlan([
          { courseId: 'E1', term: 3, action: 'take' },
          { courseId: 'E2', term: 4, action: 'take' },
        ]),
      );
      const issue = report.issues.find((i) => i.ruleId === 'R03');
      expect(issue?.code).toBe('MODULE_CHOOSE_N_MISMATCH');
      expect(issue?.severity).toBe('warning');
      expect(issue?.message).toContain('从 5 门中选够 3 门，当前只选 2 门');
    });

    it('treats chooseN boundary exactly met even with candidateCourseIds union deduplication', () => {
      const program = makeProgram({
        totalCredits: 8,
        modules: [
          makeModule({
            id: 'SEL',
            name: '选修2',
            requiredCredits: 8,
            selectRule: 'choose_n',
            chooseN: 2,
            candidateCourseIds: ['E1', 'EXT'],
          }),
          makeModule({ id: 'OTHER', requiredCredits: 0, selectRule: 'free' }),
        ],
        courses: [
          makeCourse({ id: 'E1', moduleId: 'SEL', credits: 4, nature: 'elective' }),
          makeCourse({ id: 'EXT', moduleId: 'OTHER', credits: 4, nature: 'elective' }),
        ],
      });
      const report = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'E1', term: 3, action: 'take' },
          { courseId: 'EXT', term: 4, action: 'take' },
        ]),
      );
      expect(report.rules.find((r) => r.ruleId === 'R03')?.status).toBe('passed');
    });
  });

  describe('R04 prerequisites satisfied (§13.1 #1, #2, #3)', () => {
    it('§13.1 #1: passed prereq A with record.term >= target.term (A not in plan) satisfies R04', () => {
      const program = makeProgram({
        totalCredits: 6,
        prereqs: [
          {
            targetCourseId: 'C2',
            logic: 'AND',
            minCourses: 1,
            items: [{ courseId: 'C1' }],
            allowConcurrent: false,
          },
        ],
      });
      const snapshot = makeSnapshot({
        program,
        records: [{ courseId: 'C1', term: 4, status: 'passed', attempt: 1 }],
      });
      const report = validate(snapshot, makePlan([{ courseId: 'C2', term: 3, action: 'take' }]));
      expect(report.rules.find((r) => r.ruleId === 'R04')?.status).toBe('passed');
      expect(report.rules.find((r) => r.ruleId === 'R05')?.status).toBe('passed');
    });

    it('§13.1 #2: OR prerequisite group minCourses=1 passes when 1 of 3 is passed and fails when 0', () => {
      const program = makeProgram({
        totalCredits: 12,
        courses: [
          makeCourse({ id: 'P1', moduleId: 'M1', credits: 3 }),
          makeCourse({ id: 'P2', moduleId: 'M1', credits: 3 }),
          makeCourse({ id: 'P3', moduleId: 'M1', credits: 3 }),
          makeCourse({ id: 'T', moduleId: 'M1', credits: 3 }),
        ],
        prereqs: [
          {
            targetCourseId: 'T',
            label: '三选一前置',
            logic: 'OR',
            minCourses: 1,
            items: [{ courseId: 'P1' }, { courseId: 'P2' }, { courseId: 'P3' }],
            allowConcurrent: false,
          },
        ],
      });

      const passSnap = makeSnapshot({
        program,
        records: [{ courseId: 'P2', term: 2, status: 'passed', attempt: 1 }],
      });
      const passReport = validate(passSnap, makePlan([{ courseId: 'T', term: 3, action: 'take' }]));
      expect(passReport.rules.find((r) => r.ruleId === 'R04')?.status).toBe('passed');

      const failReport = validate(
        makeSnapshot({ program }),
        makePlan([{ courseId: 'T', term: 3, action: 'take' }]),
      );
      const r04Issue = failReport.issues.find((i) => i.ruleId === 'R04');
      expect(r04Issue?.code).toBe('PREREQ_UNMET');
      expect(r04Issue?.message).toContain('0/1');
    });

    it('§13.1 #3: in_progress prereq at term 3 fails R04 when target at term 3, passes when target at term 4', () => {
      const program = makeProgram({
        totalCredits: 6,
        prereqs: [
          {
            targetCourseId: 'C2',
            logic: 'AND',
            minCourses: 1,
            items: [{ courseId: 'C1' }],
            allowConcurrent: false,
          },
        ],
      });
      const snapshot = makeSnapshot({
        program,
        currentTerm: 3,
        records: [{ courseId: 'C1', term: 3, status: 'in_progress', attempt: 1 }],
      });

      const sameTerm = validate(snapshot, makePlan([{ courseId: 'C2', term: 3, action: 'take' }]));
      expect(sameTerm.rules.find((r) => r.ruleId === 'R04')?.status).toBe('failed');

      const nextTerm = validate(snapshot, makePlan([{ courseId: 'C2', term: 4, action: 'take' }]));
      expect(nextTerm.rules.find((r) => r.ruleId === 'R04')?.status).toBe('passed');
    });

    it('enforces minScore threshold on passed prereq records', () => {
      const program = makeProgram({
        totalCredits: 6,
        prereqs: [
          {
            targetCourseId: 'C2',
            logic: 'AND',
            minCourses: 1,
            items: [{ courseId: 'C1', minScore: 75 }],
            allowConcurrent: false,
          },
        ],
      });
      const lowSnap = makeSnapshot({
        program,
        records: [{ courseId: 'C1', term: 1, status: 'passed', score: 65, attempt: 1 }],
      });
      const report = validate(lowSnap, makePlan([{ courseId: 'C2', term: 3, action: 'take' }]));
      expect(report.rules.find((r) => r.ruleId === 'R04')?.status).toBe('failed');
    });
  });

  describe('R05 prerequisite ordering (§13.1 #1)', () => {
    it('§13.1 #1: blocks with R05 when prereq A and target B are both in plan with A term >= B term', () => {
      const program = makeProgram({
        totalCredits: 6,
        prereqs: [
          {
            targetCourseId: 'C2',
            logic: 'AND',
            minCourses: 1,
            items: [{ courseId: 'C1' }],
            allowConcurrent: false,
          },
        ],
      });
      const sameTermReport = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'C1', term: 3, action: 'take' },
          { courseId: 'C2', term: 3, action: 'take' },
        ]),
      );
      expect(sameTermReport.issues.some((i) => i.ruleId === 'R05')).toBe(true);
      expect(sameTermReport.passed).toBe(false);
    });

    it('allows same-term placement when allowConcurrent=true and passes when prereq is earlier', () => {
      const program = makeProgram({
        totalCredits: 6,
        prereqs: [
          {
            targetCourseId: 'C2',
            logic: 'AND',
            minCourses: 1,
            items: [{ courseId: 'C1' }],
            allowConcurrent: true,
          },
        ],
      });
      const concurrentReport = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'C1', term: 3, action: 'take' },
          { courseId: 'C2', term: 3, action: 'take' },
        ]),
      );
      expect(concurrentReport.rules.find((r) => r.ruleId === 'R05')?.status).toBe('passed');
      expect(concurrentReport.rules.find((r) => r.ruleId === 'R04')?.status).toBe('passed');
    });
  });

  describe('R06 term offering patterns (§13.1 #4)', () => {
    it('§13.1 #4: blocks autumn_only in term 4, spring_only in term 3, specified outside list; warns on irregular', () => {
      const program = makeProgram({
        totalCredits: 12,
        modules: [makeModule({ id: 'M1', requiredCredits: 12, selectRule: 'all' })],
        courses: [
          makeCourse({ id: 'AUT', name: '数据结构', moduleId: 'M1', offering: { pattern: 'autumn_only' } }),
          makeCourse({ id: 'SPR', name: '信号与系统', moduleId: 'M1', offering: { pattern: 'spring_only' } }),
          makeCourse({
            id: 'SPEC',
            name: '激光原理',
            moduleId: 'M1',
            offering: { pattern: 'specified', terms: [5, 7] },
          }),
          makeCourse({ id: 'IRR', name: '专题研讨', moduleId: 'M1', offering: { pattern: 'irregular' } }),
        ],
      });

      const badReport = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'AUT', term: 4, action: 'take' },
          { courseId: 'SPR', term: 3, action: 'take' },
          { courseId: 'SPEC', term: 6, action: 'take' },
          { courseId: 'IRR', term: 5, action: 'take' },
        ]),
      );
      const r06Issues = badReport.issues.filter((i) => i.ruleId === 'R06');
      expect(r06Issues.filter((i) => i.severity === 'blocking')).toHaveLength(3);
      expect(r06Issues.filter((i) => i.severity === 'warning')).toHaveLength(1);

      const goodReport = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'AUT', term: 3, action: 'take' },
          { courseId: 'SPR', term: 4, action: 'take' },
          { courseId: 'SPEC', term: 5, action: 'take' },
        ]),
      );
      expect(goodReport.rules.find((r) => r.ruleId === 'R06')?.status).toBe('passed');
    });
  });

  describe('R07 time overlap & skipped when no slots (§13.1 #6)', () => {
    it('returns skipped (not silently passed) when no time slot data is present', () => {
      const program = makeProgram({ totalCredits: 6 });
      const report = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'C1', term: 3, action: 'take' },
          { courseId: 'C2', term: 3, action: 'take' },
        ]),
      );
      const r07 = report.rules.find((r) => r.ruleId === 'R07');
      expect(r07?.status).toBe('skipped');
      expect(r07?.reason).toBeTruthy();
    });

    it('§13.1 #6: odd vs even on Wed 3-4 does not conflict; odd vs all conflicts', () => {
      const program = makeProgram({
        totalCredits: 9,
        modules: [makeModule({ id: 'M1', requiredCredits: 9, selectRule: 'all' })],
        courses: [
          makeCourse({
            id: 'ODD',
            name: '单周课',
            moduleId: 'M1',
            slots: [{ weekday: 3, periodFrom: 3, periodTo: 4, parity: 'odd' }],
          }),
          makeCourse({
            id: 'EVEN',
            name: '双周课',
            moduleId: 'M1',
            slots: [{ weekday: 3, periodFrom: 3, periodTo: 4, parity: 'even' }],
          }),
          makeCourse({
            id: 'ALL',
            name: '每周课',
            moduleId: 'M1',
            slots: [{ weekday: 3, periodFrom: 3, periodTo: 4, parity: 'all' }],
          }),
        ],
      });

      const okReport = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'ODD', term: 3, action: 'take' },
          { courseId: 'EVEN', term: 3, action: 'take' },
          { courseId: 'ALL', term: 5, action: 'take' },
        ]),
      );
      expect(okReport.rules.find((r) => r.ruleId === 'R07')?.status).toBe('passed');

      const conflictReport = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'ODD', term: 3, action: 'take' },
          { courseId: 'ALL', term: 3, action: 'take' },
          { courseId: 'EVEN', term: 5, action: 'take' },
        ]),
      );
      const issue = conflictReport.issues.find((i) => i.ruleId === 'R07');
      expect(issue?.code).toBe('TIME_OVERLAP');
      expect(issue?.message).toContain('周三 第 3–4 节');
    });

    it('does not conflict when week ranges are disjoint', () => {
      const program = makeProgram({
        totalCredits: 6,
        courses: [
          makeCourse({
            id: 'C1',
            moduleId: 'M1',
            slots: [{ weekday: 1, periodFrom: 1, periodTo: 2, weeksFrom: 1, weeksTo: 8, parity: 'all' }],
          }),
          makeCourse({
            id: 'C2',
            moduleId: 'M1',
            slots: [{ weekday: 1, periodFrom: 1, periodTo: 2, weeksFrom: 9, weeksTo: 16, parity: 'all' }],
          }),
        ],
      });
      const report = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'C1', term: 3, action: 'take' },
          { courseId: 'C2', term: 3, action: 'take' },
        ]),
      );
      expect(report.rules.find((r) => r.ruleId === 'R07')?.status).toBe('passed');
    });
  });

  describe('R08 term load exceeded (§13.1 #5) & R09 underflow', () => {
    it('§13.1 #5: planned 22 + in_progress 6 = 28 > max 26 triggers R08 with split text', () => {
      const program = makeProgram({
        totalCredits: 28,
        termLoad: { default: { min: 12, max: 28 }, overrides: { 3: { min: 12, max: 26 } } },
        modules: [makeModule({ id: 'M1', requiredCredits: 28, selectRule: 'all' })],
        courses: [
          makeCourse({ id: 'IN1', moduleId: 'M1', credits: 6 }),
          makeCourse({ id: 'P1', moduleId: 'M1', credits: 11 }),
          makeCourse({ id: 'P2', moduleId: 'M1', credits: 11 }),
        ],
      });
      const snapshot = makeSnapshot({
        program,
        currentTerm: 3,
        records: [{ courseId: 'IN1', term: 3, status: 'in_progress', attempt: 1 }],
      });
      const report = validate(
        snapshot,
        makePlan([
          { courseId: 'P1', term: 3, action: 'take' },
          { courseId: 'P2', term: 3, action: 'take' },
        ]),
      );
      const issue = report.issues.find((i) => i.ruleId === 'R08');
      expect(issue?.code).toBe('TERM_LOAD_EXCEEDED');
      expect(issue?.severity).toBe('blocking');
      expect(issue?.message).toContain('计划 22 ＋ 在修 6 ＝ 28 学分');
      expect(issue?.message).toContain('超出上限 26 学分');
      expect(issue?.suggestion).toContain('仅调整计划课程');
    });

    it('respects hard max_term_credits memory constraint in R08 and triggers R09 below min', () => {
      const program = makeProgram({
        totalCredits: 6,
        termLoad: { default: { min: 8, max: 28 }, overrides: {} },
      });
      const snapshot = makeSnapshot({
        program,
        currentTerm: 3,
        constraints: [{ type: 'max_term_credits', value: 5, hard: true }],
      });
      const overReport = validate(
        snapshot,
        makePlan([
          { courseId: 'C1', term: 3, action: 'take' },
          { courseId: 'C2', term: 3, action: 'take' },
        ]),
      );
      expect(overReport.issues.some((i) => i.ruleId === 'R08')).toBe(true);

      const underReport = validate(
        makeSnapshot({ program, currentTerm: 3 }),
        makePlan([
          { courseId: 'C1', term: 3, action: 'take' },
          { courseId: 'C2', term: 4, action: 'take' },
        ]),
      );
      const underIssues = underReport.issues.filter((i) => i.ruleId === 'R09');
      expect(underIssues).toHaveLength(2);
      expect(underIssues[0]?.severity).toBe('warning');
    });
  });

  describe('R10 duplicate, R11 availability, R12 out of range', () => {
    it('warns on R10 when scheduling an already passed course without retake, or twice in plan; allows explicit retake', () => {
      const program = makeProgram({ totalCredits: 6 });
      const snapshot = makeSnapshot({
        program,
        records: [{ courseId: 'C1', term: 1, status: 'passed', attempt: 1 }],
      });

      const dupReport = validate(
        snapshot,
        makePlan([
          { courseId: 'C1', term: 3, action: 'take' },
          { courseId: 'C2', term: 3, action: 'take' },
          { courseId: 'C2', term: 4, action: 'take' },
        ]),
      );
      const r10Issues = dupReport.issues.filter((i) => i.ruleId === 'R10');
      expect(r10Issues).toHaveLength(2);
      expect(r10Issues.every((i) => i.severity === 'warning')).toBe(true);

      const retakeReport = validate(
        snapshot,
        makePlan([
          { courseId: 'C1', term: 3, action: 'retake' },
          { courseId: 'C2', term: 4, action: 'take' },
        ]),
      );
      expect(retakeReport.rules.find((r) => r.ruleId === 'R10')?.status).toBe('passed');
    });

    it('blocks with R11 when plan references unknown/deleted course', () => {
      const program = makeProgram({ totalCredits: 3 });
      const report = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'C1', term: 3, action: 'take' },
          { courseId: 'GHOST_999', term: 3, action: 'take' },
        ]),
      );
      const issue = report.issues.find((i) => i.ruleId === 'R11');
      expect(issue?.code).toBe('COURSE_NOT_AVAILABLE');
      expect(issue?.severity).toBe('blocking');
    });

    it('blocks with R12 when planned term < 1 or > durationTerms', () => {
      const program = makeProgram({ totalCredits: 6, durationTerms: 8 });
      const report = validate(
        makeSnapshot({ program }),
        makePlan([
          { courseId: 'C1', term: 0, action: 'take' },
          { courseId: 'C2', term: 9, action: 'take' },
        ]),
      );
      const r12Issues = report.issues.filter((i) => i.ruleId === 'R12');
      expect(r12Issues).toHaveLength(2);
      expect(r12Issues.every((i) => i.severity === 'blocking')).toBe(true);
    });
  });
});
