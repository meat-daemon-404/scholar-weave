import type { Issue } from '../model';
import { makeRuleResult, type RuleContext } from './context';

export function evaluateR12(ctx: RuleContext) {
  const { durationTerms } = ctx.snapshot.program;
  const issues: Issue[] = [];

  for (const item of ctx.plan.items) {
    if (Number.isInteger(item.term) && item.term >= 1 && item.term <= durationTerms) {
      continue;
    }

    const courseName = ctx.courseMap.get(item.courseId)?.name ?? item.courseId;
    issues.push({
      ruleId: 'R12',
      code: 'TERM_OUT_OF_RANGE',
      severity: 'blocking',
      message: `第 ${item.term} 学期超出该专业 ${durationTerms} 学期的学制。`,
      suggestion: `请将《${courseName}》调整到第 1–${durationTerms} 学期之间。`,
      courseIds: [item.courseId],
      term: item.term,
    });
  }

  return makeRuleResult('R12', issues);
}
