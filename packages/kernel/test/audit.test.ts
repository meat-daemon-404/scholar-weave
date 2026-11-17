import { describe, expect, it } from 'vitest';
import { auditProgram, validate, weightedGpa } from '../src/index';
import { loadYnuOptoFixture, makePlan } from './helpers';

describe('ynu-opto-2025 fixture end-to-end kernel verification', () => {
  const { program, transcript } = loadYnuOptoFixture();

  it('audits the 147-credit structure (45.5 GEN, 62.5 MAJ with 5-choose-3, 39 PRAC) and 44-credit freshman transcript', () => {
    const gpa = weightedGpa(transcript, { program });
    expect(gpa.gradedCredits).toBe(44);
    expect(gpa.courseCount).toBe(15);
    expect(gpa.gpa).toBeGreaterThan(3.4);
    expect(gpa.gpa).toBeLessThan(3.7);

    const audit = auditProgram({
      program,
      currentTerm: 3,
      records: transcript,
      constraints: [],
    });

    expect(audit.total.requiredCredits).toBe(147);
    expect(audit.total.passedCredits).toBe(44);
    expect(audit.total.remainingCreditsToGraduate).toBe(103);
    expect(audit.total.remainingTerms).toBe(6);

    const gen = audit.modules.find((m) => m.moduleId === 'GEN');
    const maj = audit.modules.find((m) => m.moduleId === 'MAJ');
    const prac = audit.modules.find((m) => m.moduleId === 'PRAC');
    const majSel = audit.modules.find((m) => m.moduleId === 'MAJ-SEL');

    expect(gen?.requiredCredits).toBe(45.5);
    expect(maj?.requiredCredits).toBe(62.5);
    expect(prac?.requiredCredits).toBe(39);
    expect(majSel?.selectRule).toBe('choose_n');
    expect(majSel?.chooseN).toBe(3);
    expect(majSel?.pickedCount).toBe(0);
  });

  it('validates a compliant remaining-term plan across all 12 rules and detects R06 when moving CS2001 to term 4', () => {
    // Schedule all remaining required courses + 4 GEN-EL (8 credits) + 3 MAJ-SEL (12 credits) = 103 credits
    const validPlan = makePlan([
      // Term 3 (autumn) = 3 + 2 + 1 + 3 + 3.5 + 4 + 4 + 2 = 22.5
      { courseId: 'POL2001', term: 3, action: 'take' },
      { courseId: 'ENG2001', term: 3, action: 'take' },
      { courseId: 'PE2001', term: 3, action: 'take' },
      { courseId: 'MATH1003', term: 3, action: 'take' },
      { courseId: 'CS2001', term: 3, action: 'take' },
      { courseId: 'OPT2001', term: 3, action: 'take' },
      { courseId: 'OPT2002', term: 3, action: 'take' },
      { courseId: 'PRAC2001', term: 3, action: 'take' },
      // Term 4 (spring) = 3 + 2 + 1 + 1.5 + 3 + 3 + 3 + 3 = 19.5
      { courseId: 'POL2002', term: 4, action: 'take' },
      { courseId: 'ENG2002', term: 4, action: 'take' },
      { courseId: 'PE2002', term: 4, action: 'take' },
      { courseId: 'WRT2001', term: 4, action: 'take' },
      { courseId: 'MATH2003', term: 4, action: 'take' },
      { courseId: 'OPT2003', term: 4, action: 'take' },
      { courseId: 'PRAC2002', term: 4, action: 'take' },
      { courseId: 'PRAC2003', term: 4, action: 'take' },
      // Term 5 (autumn) = 3 + 3 + 4 + 4 + 4 + 2 = 20
      { courseId: 'POL2003', term: 5, action: 'take' },
      { courseId: 'OPT3001', term: 5, action: 'take' },
      { courseId: 'OPT3S01', term: 5, action: 'take' }, // specified 5|7
      { courseId: 'OPT3S03', term: 5, action: 'take' }, // autumn_only
      { courseId: 'PRAC3001', term: 5, action: 'take' },
      { courseId: 'GEN3001', term: 5, action: 'take' },
      // Term 6 (spring) = 3 + 4 + 4 + 4 + 2 = 17
      { courseId: 'OPT3002', term: 6, action: 'take' },
      { courseId: 'OPT3S02', term: 6, action: 'take' }, // spring_only
      { courseId: 'PRAC3004', term: 6, action: 'take' }, // specified 6|7
      { courseId: 'GEN3002', term: 6, action: 'take' },
      { courseId: 'GEN3003', term: 6, action: 'take' },
      // Term 7 (autumn) = 3 + 4 + 3 + 2 + 2 = 14 (without slots overlap with OPT3S03)
      { courseId: 'CS3001', term: 7, action: 'take' },
      { courseId: 'PRAC3002', term: 6, action: 'take' }, // spring_only, prereq OPT3002 at term 6? Wait! Put OPT3002 at 4? No, OPT3002 requires OPT2001 & OPT2002 (term 3), so OPT3002 at 4, PRAC3002 at 6!
      { courseId: 'PRAC3003', term: 7, action: 'take' },
      { courseId: 'PRAC4001', term: 7, action: 'take' },
      { courseId: 'GEN3004', term: 7, action: 'take' },
      // Term 8 (spring) = 12
      { courseId: 'PRAC4002', term: 8, action: 'take' }, // specified 8, requires PRAC3004 & PRAC3002
    ]);

    // Move OPT3002 to term 4 (spring, prereqs OPT2001 & OPT2002 are in term 3!)
    const fixedItems = validPlan.items.map((item) =>
      item.courseId === 'OPT3002' ? { ...item, term: 4 } : item,
    );
    const snapshot = {
      program,
      currentTerm: 3,
      records: transcript,
      constraints: [],
    };

    const report = validate(snapshot, makePlan(fixedItems));
    expect(report.blocking).toBe(0);
    expect(report.passed).toBe(true);
    expect(report.issues).toHaveLength(0);

    // Drag CS2001 (autumn_only) from term 3 to term 4 -> R06 blocks
    const brokenItems = fixedItems.map((item) =>
      item.courseId === 'CS2001' ? { ...item, term: 4 } : item,
    );
    const brokenReport = validate(snapshot, makePlan(brokenItems));
    expect(brokenReport.passed).toBe(false);
    expect(brokenReport.issues.some((i) => i.ruleId === 'R06' && i.courseIds.includes('CS2001'))).toBe(
      true,
    );
  });
});
