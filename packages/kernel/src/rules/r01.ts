import type { Issue } from '../model';
import { formatCredits, makeRuleResult, type RuleContext } from './context';

const EPS = 1e-6;

export function evaluateR01(ctx: RuleContext) {
  const { program, currentTerm } = ctx.snapshot;
  const countedIds = new Set<string>();
  let have = 0;

  for (const [courseId, rec] of ctx.effectiveRecords) {
    if (rec.status !== 'passed' && rec.status !== 'in_progress') continue;
    const course = ctx.courseMap.get(courseId);
    if (!course) continue;
    countedIds.add(courseId);
    have += rec.status === 'passed' ? (rec.creditsEarned ?? course.credits) : course.credits;
  }

  for (const item of ctx.plan.items) {
    if (countedIds.has(item.courseId)) continue;
    const course = ctx.courseMap.get(item.courseId);
    if (!course) continue;
    countedIds.add(item.courseId);
    have += course.credits;
  }

  const need = program.totalCredits;
  const issues: Issue[] = [];

  if (have < need - EPS) {
    const delta = need - have;
    const remainingTerms = Math.max(1, program.durationTerms - currentTerm + 1);
    issues.push({
      ruleId: 'R01',
      code: 'CREDIT_TOTAL_SHORT',
      severity: 'blocking',
      message: `按当前规划累计 ${formatCredits(have)} 学分，距离毕业要求的 ${formatCredits(need)} 学分还差 ${formatCredits(delta)} 学分。`,
      suggestion: `在剩余 ${remainingTerms} 个学期中补足 ${formatCredits(delta)} 学分。`,
      courseIds: [],
    });
  } else if (have > need + EPS) {
    const excess = have - need;
    issues.push({
      ruleId: 'R01',
      code: 'CREDIT_TOTAL_EXCESS',
      severity: 'warning',
      message: `按当前规划累计 ${formatCredits(have)} 学分，超出毕业要求的 ${formatCredits(need)} 学分 ${formatCredits(excess)} 学分。`,
      suggestion: '可核对是否存在冗余选修或重复安排，适度精简学期负荷。',
      courseIds: [],
    });
  }

  return makeRuleResult('R01', issues);
}
