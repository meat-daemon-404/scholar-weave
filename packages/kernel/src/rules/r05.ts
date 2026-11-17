import type { Issue, PrereqGroup } from '../model';
import { makeRuleResult, type RuleContext } from './context';

export function evaluateR05(ctx: RuleContext) {
  const groupsByTarget = new Map<string, PrereqGroup[]>();
  for (const group of ctx.snapshot.program.prereqs) {
    const list = groupsByTarget.get(group.targetCourseId) ?? [];
    list.push(group);
    groupsByTarget.set(group.targetCourseId, list);
  }

  const issues: Issue[] = [];
  const emittedPairs = new Set<string>();

  for (const item of ctx.plan.items) {
    const targetCourse = ctx.courseMap.get(item.courseId);
    if (!targetCourse) continue;

    const groups = groupsByTarget.get(item.courseId) ?? [];
    for (const group of groups) {
      for (const reqItem of group.items) {
        const prereqTerm = ctx.plannedTermByCourse.get(reqItem.courseId);
        if (prereqTerm === undefined) continue;

        const prereqRec = ctx.effectiveRecords.get(reqItem.courseId);
        if (
          prereqRec?.status === 'passed' &&
          (reqItem.minScore === undefined ||
            (prereqRec.score !== undefined && prereqRec.score >= reqItem.minScore))
        ) {
          // Already passed prior to planning (even if retaking in plan)
          continue;
        }

        const violated = group.allowConcurrent ? prereqTerm > item.term : prereqTerm >= item.term;
        if (!violated) continue;

        const pairKey = `${item.courseId}:${item.term}:${reqItem.courseId}:${prereqTerm}`;
        if (emittedPairs.has(pairKey)) continue;
        emittedPairs.add(pairKey);

        const prereqName = ctx.courseMap.get(reqItem.courseId)?.name ?? reqItem.courseId;
        const suggestion = group.allowConcurrent
          ? `把《${prereqName}》调到第 ${item.term} 学期或更早。`
          : item.term > 1
            ? `把《${prereqName}》调到第 ${item.term - 1} 学期或更早。`
            : `把《${targetCourse.name}》调到第 ${prereqTerm + 1} 学期或更晚。`;

        issues.push({
          ruleId: 'R05',
          code: 'PREREQ_ORDER_VIOLATION',
          severity: 'blocking',
          message: `《${targetCourse.name}》排在第 ${item.term} 学期，但其先修《${prereqName}》排在第 ${prereqTerm} 学期。`,
          suggestion,
          courseIds: [item.courseId, reqItem.courseId],
          term: item.term,
          source: group.source ?? targetCourse.source,
        });
      }
    }
  }

  return makeRuleResult('R05', issues);
}
