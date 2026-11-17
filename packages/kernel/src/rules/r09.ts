import type { Issue } from '../model';
import { formatCredits, makeRuleResult, type RuleContext } from './context';

const EPS = 1e-6;

export function evaluateR09(ctx: RuleContext) {
  const { currentTerm, program } = ctx.snapshot;
  const issues: Issue[] = [];

  for (const [term, items] of ctx.plannedItemsByTerm) {
    if (term < currentTerm || term > program.durationTerms) continue;

    const min = ctx.getTermMinLimit(term);
    if (min === undefined) continue;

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

    const load = plannedCredits + inProgressCredits;
    if (load < min - EPS) {
      issues.push({
        ruleId: 'R09',
        code: 'TERM_LOAD_UNDERFLOW',
        severity: 'warning',
        message: `第 ${term} 学期仅 ${formatCredits(load)} 学分，低于建议下限 ${formatCredits(min)} 学分，后续学期压力会集中。`,
        suggestion: `可从后续学期调入 ${formatCredits(min - load)} 学分到第 ${term} 学期以均衡负荷。`,
        courseIds: [...plannedCourseIds],
        term,
      });
    }
  }

  return makeRuleResult('R09', issues);
}
