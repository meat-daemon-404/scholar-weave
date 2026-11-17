import { describe, expect, it } from 'vitest';
import {
  GPA_DISCLAIMER,
  leverageCourses,
  requiredAverage,
  weightedGpa,
} from '../src/index';
import { makeCourse, makeModule, makePlan, makeProgram } from './helpers';

describe('gpa calculations (§5.5 & §13.1 #9, #10)', () => {
  const program = makeProgram({
    totalCredits: 14,
    modules: [makeModule({ id: 'M1', requiredCredits: 14, selectRule: 'all' })],
    courses: [
      makeCourse({ id: 'C1', name: '高数一', credits: 5, moduleId: 'M1' }),
      makeCourse({ id: 'C2', name: '英语一', credits: 3, moduleId: 'M1' }),
      makeCourse({ id: 'C3', name: '物理二', credits: 4, moduleId: 'M1' }),
      makeCourse({ id: 'C4', name: '体育', credits: 2, moduleId: 'M1' }),
    ],
  });

  it('§13.1 #9: failed in term 2 and passed in term 4 counts only term 4; term 2 GPA excludes it', () => {
    const records = [
      { courseId: 'C1', term: 1, status: 'passed' as const, gradePoint: 3.3, attempt: 1 },
      { courseId: 'C2', term: 2, status: 'passed' as const, gradePoint: 4.0, attempt: 1 },
      { courseId: 'C3', term: 2, status: 'failed' as const, gradePoint: 0, attempt: 1 },
      { courseId: 'C3', term: 4, status: 'passed' as const, gradePoint: 3.7, attempt: 2 },
    ];

    const total = weightedGpa(records, { program });
    // (5*3.3 + 3*4.0 + 4*3.7) / (5 + 3 + 4) = (16.5 + 12 + 14.8) / 12 = 43.3 / 12 = 3.6083
    expect(total.gradedCredits).toBe(12);
    expect(total.gpa).toBeCloseTo(3.6083, 4);
    expect(total.disclaimer).toBe(GPA_DISCLAIMER);

    const term2 = weightedGpa(records, { program, term: 2 });
    expect(term2.gradedCredits).toBe(3);
    expect(term2.gpa).toBe(4.0);

    // If a term has only a failed/retaken course and no passed course, returns null (not cumulative!)
    const emptyTerm = weightedGpa(
      [
        { courseId: 'C1', term: 1, status: 'passed', gradePoint: 3.8, attempt: 1 },
        { courseId: 'C3', term: 2, status: 'failed', gradePoint: 0, attempt: 1 },
        { courseId: 'C3', term: 4, status: 'passed', gradePoint: 3.5, attempt: 2 },
      ],
      { program, term: 2 },
    );
    expect(emptyTerm.gpa).toBeNull();
    expect(emptyTerm.gradedCredits).toBe(0);
  });

  it('takes highest attempt when multiple passed records exist and ignores null gradePoint or 0 credits', () => {
    const res = weightedGpa(
      [
        { courseId: 'C1', term: 1, status: 'passed', gradePoint: 2.0, attempt: 1 },
        { courseId: 'C1', term: 3, status: 'passed', gradePoint: 3.6, attempt: 2 },
        { courseId: 'C2', term: 2, status: 'passed', attempt: 1 }, // missing gradePoint
        { courseId: 'C4', term: 2, status: 'in_progress', gradePoint: 4.0, attempt: 1 },
      ],
      { program },
    );
    expect(res.gradedCredits).toBe(5);
    expect(res.passedCredits).toBe(8);
    expect(res.gpa).toBe(3.6);
  });

  it('§13.1 #10: reports unreachable and maxAchievableGpa when remaining credits are insufficient', () => {
    const bigProg = makeProgram({
      totalCredits: 120,
      modules: [makeModule({ id: 'M1', requiredCredits: 120, selectRule: 'all' })],
      courses: [
        makeCourse({ id: 'DONE', credits: 100, moduleId: 'M1' }),
        makeCourse({ id: 'REM', credits: 20, moduleId: 'M1' }),
      ],
    });
    const res = requiredAverage({
      program: bigProg,
      records: [{ courseId: 'DONE', term: 1, status: 'passed', gradePoint: 3.2, attempt: 1 }],
      plan: makePlan([{ courseId: 'REM', term: 7, action: 'take' }]),
      targetGpa: 3.5,
      maxGpa: 4.0,
    });
    expect(res.status).toBe('unreachable');
    expect(res.reachable).toBe(false);
    expect(res.requiredGpa).toBe(5);
    expect(res.maxAchievableGpa).toBeCloseTo(3.3333, 4);
  });

  it('computes reachable requiredAverage with byTerm cutoff and leverageCourses', () => {
    const res = requiredAverage({
      program,
      records: [{ courseId: 'C1', term: 1, status: 'passed', gradePoint: 3.0, attempt: 1 }],
      plan: makePlan([
        { courseId: 'C2', term: 3, action: 'take' },
        { courseId: 'C3', term: 4, action: 'take' },
        { courseId: 'C4', term: 7, action: 'take' },
      ]),
      targetGpa: 3.4,
      byTerm: 4,
    });
    // graded=5 (sum=15), remaining byTerm<=4 = 3+4 = 7, total=12, need 3.4*12=40.8, delta=25.8 / 7 = 3.6857
    expect(res.status).toBe('reachable');
    expect(res.reachable).toBe(true);
    expect(res.remainingCredits).toBe(7);
    expect(res.requiredGpa).toBeCloseTo(3.6857, 4);

    const top = leverageCourses({
      program,
      records: [{ courseId: 'C1', term: 1, status: 'passed', gradePoint: 3.0, attempt: 1 }],
      limit: 2,
    });
    expect(top.map((c) => c.courseId)).toEqual(['C3', 'C2']);
  });

  it('handles already_met, zero remaining credits, and plan-filtered leverageCourses', () => {
    const met = requiredAverage({
      program,
      records: [{ courseId: 'C1', term: 1, status: 'passed', gradePoint: 3.9, attempt: 1 }],
      plan: makePlan([{ courseId: 'C2', term: 3, action: 'take' }]),
      targetGpa: 2.0,
    });
    expect(met.status).toBe('already_met');
    expect(met.reachable).toBe(true);
    expect(met.requiredGpa).toBe(0);

    const zeroRemFail = requiredAverage({
      program: makeProgram({
        totalCredits: 5,
        modules: [makeModule({ id: 'M1', requiredCredits: 5, selectRule: 'all' })],
        courses: [makeCourse({ id: 'C1', credits: 5, moduleId: 'M1' })],
      }),
      records: [{ courseId: 'C1', term: 1, status: 'passed', gradePoint: 3.0, attempt: 1 }],
      targetGpa: 3.5,
    });
    expect(zeroRemFail.status).toBe('unreachable');
    expect(zeroRemFail.reachable).toBe(false);
    expect(zeroRemFail.requiredGpa).toBeNull();

    const planFiltered = leverageCourses({
      program,
      records: [{ courseId: 'C1', term: 1, status: 'passed', gradePoint: 3.5, attempt: 1 }],
      plan: makePlan([{ courseId: 'C4', term: 4, action: 'take' }]),
      limit: 3,
    });
    expect(planFiltered.map((c) => c.courseId)).toEqual(['C4']);
  });
});
