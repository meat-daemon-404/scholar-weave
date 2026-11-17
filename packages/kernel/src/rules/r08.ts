import type { Issue } from '../model';
import { formatCredits, makeRuleResult, type RuleContext } from './context';

const EPS = 1e-6;

export function evaluateR08(ctx: RuleContext) {
  const issues: Issue[] = [];

  for (const [term, items] of ctx.plannedItemsByTerm) {
    let plannedCredits = 0;
    const plannedCourseIds = new Set<string>();
    for (const item of items) {
      const course = ctx.courseMap.get(item.courseId);
      if (!course) continue;
      plannedCourseIds.add(course.id);
      plannedCredits += course.credits;
    }

    let inProgressCredits = 0;
    for (const course of ctx.inProgressByTerm.get(term) ?? []) {
      if (!plannedCourseIds.has(course.id)) {
        inProgressCredits += course.credits;
      }
    }

    const total = plannedCredits + inProgressCredits;
    const max = ctx.getTermMaxLimit(term);

    if (total > max + EPS) {
      const excess = total - max;
      const detail =
        inProgressCredits > 0
          ? `计划 ${formatCredits(plannedCredits)} ＋ 在修 ${formatCredits(inProgressCredits)} ＝ ${formatCredits(total)} 学分`
          : `计划 ${formatCredits(total)} 学分`;

      issues.push({
        ruleId: 'R08',
        code: 'TERM_LOAD_EXCEEDED',
        severity: 'blocking',
        message: `第 ${term} 学期${detail}，超出上限 ${formatCredits(max)} 学分。`,
        suggestion:
          inProgressCredits > 0
            ? `请仅调整计划课程：从第 ${term} 学期移出至少 ${formatCredits(excess)} 学分的计划课程（在修 ${formatCredits(inProgressCredits)} 学分保持不变）。`
            : `从第 ${term} 学期移出至少 ${formatCredits(excess)} 学分的计划课程。`,
        courseIds: [...plannedCourseIds],
        term,
      });
    }
  }

  return makeRuleResult('R08', issues);
}
