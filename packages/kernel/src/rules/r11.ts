import type { Issue } from '../model';
import { makeRuleResult, type RuleContext } from './context';

export function evaluateR11(ctx: RuleContext) {
  const issues: Issue[] = [];

  for (const item of ctx.plan.items) {
    if (ctx.courseMap.has(item.courseId)) continue;

    issues.push({
      ruleId: 'R11',
      code: 'COURSE_NOT_AVAILABLE',
      severity: 'blocking',
      message: `《${item.courseId}》当前不可用（不在当前生效培养方案中）。`,
      suggestion: '请从规划中移除该课程或核对当前生效培养方案。',
      courseIds: [item.courseId],
      term: item.term,
    });
  }

  return makeRuleResult('R11', issues);
}
