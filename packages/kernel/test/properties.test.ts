import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  auditProgram,
  parseTerm,
  validate,
  weightedGpa,
  type CourseRecord,
  type Plan,
  type Program,
} from '../src/index';

const arbRecordStatus = fc.constantFrom(
  'passed' as const,
  'in_progress' as const,
  'failed' as const,
  'withdrawn' as const,
);

const arbProgramAndData = fc
  .integer({ min: 2, max: 8 })
  .chain((courseCount) => {
    const courseIds = Array.from({ length: courseCount }, (_, i) => `C${i + 1}`);
    return fc.record({
      courseCount: fc.constant(courseCount),
      credits: fc.array(fc.double({ min: 0.5, max: 6, noNaN: true }), {
        minLength: courseCount,
        maxLength: courseCount,
      }),
      records: fc.array(
        fc.record({
          courseId: fc.constantFrom(...courseIds),
          term: fc.integer({ min: 1, max: 8 }),
          status: arbRecordStatus,
          gradePoint: fc.option(fc.double({ min: 0, max: 4.0, noNaN: true }), { nil: undefined }),
          attempt: fc.integer({ min: 1, max: 4 }),
        }),
        { maxLength: courseCount * 2 },
      ),
      planItems: fc.array(
        fc.record({
          courseId: fc.constantFrom(...courseIds),
          term: fc.integer({ min: 1, max: 10 }),
          action: fc.constantFrom('take' as const, 'retake' as const),
        }),
        { maxLength: courseCount + 2 },
      ),
      currentTerm: fc.integer({ min: 1, max: 8 }),
    });
  });

describe('kernel property-based invariants (fast-check)', () => {
  it('validate always returns 12 rules and passed === (blocking === 0)', () => {
    fc.assert(
      fc.property(arbProgramAndData, ({ credits, records, planItems, currentTerm }) => {
        const totalCredits = credits.reduce((a, b) => a + b, 0);
        const program: Program = {
          id: 'p-prop',
          school: 'YNU',
          major: 'Opto',
          grade: 2025,
          version: 'v1',
          totalCredits,
          durationTerms: 8,
          termLoad: { default: { max: 28 }, overrides: {} },
          modules: [
            {
              id: 'M1',
              code: 'M1',
              name: '主模块',
              requiredCredits: totalCredits,
              selectRule: 'credits',
            },
          ],
          courses: credits.map((cr, idx) => ({
            id: `C${idx + 1}`,
            code: `C${idx + 1}`,
            name: `课程${idx + 1}`,
            credits: Math.round(cr * 2) / 2,
            nature: 'required',
            moduleId: 'M1',
            offering: { pattern: 'every_term' },
          })),
          prereqs: [],
        };

        const plan: Plan = { items: planItems, mode: 'compliance', generator: 'manual' };
        const report = validate({ program, currentTerm, records, constraints: [] }, plan);

        expect(report.rules).toHaveLength(12);
        const actualBlocking = report.issues.filter((i) => i.severity === 'blocking').length;
        const actualWarning = report.issues.filter((i) => i.severity === 'warning').length;
        expect(report.blocking).toBe(actualBlocking);
        expect(report.warning).toBe(actualWarning);
        expect(report.passed).toBe(actualBlocking === 0);
      }),
    );
  });

  it('weightedGpa is invariant to record array ordering and stays bounded in [0, 4]', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            courseId: fc.constantFrom('A', 'B', 'C', 'D'),
            term: fc.integer({ min: 1, max: 8 }),
            status: arbRecordStatus,
            gradePoint: fc.option(fc.double({ min: 0, max: 4.0, noNaN: true }), { nil: undefined }),
            creditsEarned: fc.constant(3),
            attempt: fc.integer({ min: 1, max: 5 }),
          }),
          { maxLength: 16 },
        ),
        (records: CourseRecord[]) => {
          const reversed = [...records].reverse();
          const r1 = weightedGpa(records);
          const r2 = weightedGpa(reversed);
          expect(r1.gpa).toBe(r2.gpa);
          expect(r1.gradedCredits).toBe(r2.gradedCredits);
          if (r1.gpa !== null) {
            expect(r1.gpa).toBeGreaterThanOrEqual(0);
            expect(r1.gpa).toBeLessThanOrEqual(4.0);
          }
        },
      ),
    );
  });

  it('auditProgram never yields negative shortfalls and covers totalCredits consistently', () => {
    fc.assert(
      fc.property(arbProgramAndData, ({ credits, records, planItems, currentTerm }) => {
        const roundedCredits = credits.map((cr) => Math.round(cr * 2) / 2);
        const totalCredits = roundedCredits.reduce((a, b) => a + b, 0);
        const program: Program = {
          id: 'p-audit',
          school: 'YNU',
          major: 'Opto',
          grade: 2025,
          version: 'v1',
          totalCredits,
          durationTerms: 8,
          termLoad: { default: { max: 28 }, overrides: {} },
          modules: [
            {
              id: 'M1',
              code: 'M1',
              name: 'M1',
              requiredCredits: totalCredits,
              selectRule: 'credits',
            },
          ],
          courses: roundedCredits.map((cr, idx) => ({
            id: `C${idx + 1}`,
            code: `C${idx + 1}`,
            name: `C${idx + 1}`,
            credits: cr,
            nature: 'required',
            moduleId: 'M1',
            offering: { pattern: 'every_term' },
          })),
          prereqs: [],
        };

        const audit = auditProgram(
          { program, currentTerm, records, constraints: [] },
          { items: planItems, mode: 'compliance', generator: 'manual' },
        );
        expect(audit.total.shortfallCredits).toBeGreaterThanOrEqual(0);
        expect(audit.total.remainingCreditsToGraduate).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it('parseTerm assigns exact relation consistent with currentTerm for any 第N学期', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 4, max: 10 }),
        (n, currentTerm, durationTerms) => {
          const parsed = parseTerm(`第${n}学期`, { currentTerm, durationTerms });
          expect(parsed.kind).toBe('exact');
          if (parsed.kind === 'exact') {
            expect(parsed.term).toBe(n);
            expect(parsed.outOfRange).toBe(n < 1 || n > durationTerms);
            expect(parsed.relation).toBe(
              n < currentTerm ? 'past' : n === currentTerm ? 'current' : 'future',
            );
          }
        },
      ),
    );
  });
});
