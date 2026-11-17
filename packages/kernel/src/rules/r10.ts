import type { Issue } from '../model';
import { makeRuleResult, type RuleContext } from './context';

export function evaluateR10(ctx: RuleContext) {
  const issues: Issue[] = [];

  for (const [courseId, items] of ctx.plannedItemsByCourse) {
    const courseName = ctx.courseMap.get(courseId)?.name ?? courseId;
    const rec = ctx.effectiveRecords.get(courseId);

    if (rec?.status === 'passed') {
      for (const item of items) {
        if (item.action !== 'retake') {
          issues.push({
            ruleId: 'R10',
            code: 'DUPLICATE_COURSE',
            severity: 'warning',
            message: `《${courseName}》已于第 ${rec.term} 学期通过，计划中又安排了一次。`,
            suggestion: '若为提高成绩重修，请标记为"重修"。',
            courseIds: [courseId],
            term: item.term,
          });
        }
      }
    }

    if (items.length > 1) {
      const terms = items.map((i) => i.term);
      issues.push({
        ruleId: 'R10',
        code: 'DUPLICATE_COURSE',
        severity: 'warning',
        message: `《${courseName}》在规划中重复安排了 ${items.length} 次（第 ${terms.join('、')} 学期）。`,
        suggestion: '同一课程保留一个学期即可，请移除多余安排。',
        courseIds: [courseId],
        term: terms[0],
      });
    }
  }

  return makeRuleResult('R10', issues);
}
