import type { CourseRecord, Issue, PrereqGroup } from '../model';
import { makeRuleResult, type RuleContext } from './context';

function isPassedMeetingMinScore(rec: CourseRecord | undefined, minScore?: number): boolean {
  if (!rec || rec.status !== 'passed') return false;
  if (minScore === undefined) return true;
  return rec.score !== undefined && rec.score >= minScore;
}

export function formatGroupLabel(group: PrereqGroup, ctx: RuleContext): string {
  if (group.label && group.label.trim()) {
    return group.label.trim();
  }
  const names = group.items.map((item) => `《${ctx.courseMap.get(item.courseId)?.name ?? item.courseId}》`);
  return names.join(group.logic === 'OR' ? ' 或 ' : '、');
}

export function evaluateR04(ctx: RuleContext) {
  const groupsByTarget = new Map<string, PrereqGroup[]>();
  for (const group of ctx.snapshot.program.prereqs) {
    const list = groupsByTarget.get(group.targetCourseId) ?? [];
    list.push(group);
    groupsByTarget.set(group.targetCourseId, list);
  }

  const issues: Issue[] = [];

  for (const item of ctx.plan.items) {
    const targetCourse = ctx.courseMap.get(item.courseId);
    if (!targetCourse) continue;

    const groups = groupsByTarget.get(item.courseId) ?? [];
    for (const group of groups) {
      if (group.items.length === 0) continue;
      const required =
        group.logic === 'AND'
          ? group.items.length
          : Math.min(Math.max(1, group.minCourses), group.items.length);

      let met = 0;
      const missingIds: string[] = [];
      const missingNames: string[] = [];

      for (const reqItem of group.items) {
        const rec = ctx.effectiveRecords.get(reqItem.courseId);
        const plannedTerm = ctx.plannedTermByCourse.get(reqItem.courseId);

        let satisfied = false;
        if (isPassedMeetingMinScore(rec, reqItem.minScore)) {
          satisfied = true;
        } else if (rec?.status === 'in_progress') {
          satisfied = group.allowConcurrent ? rec.term <= item.term : rec.term < item.term;
        } else if (plannedTerm !== undefined) {
          satisfied = group.allowConcurrent ? plannedTerm <= item.term : plannedTerm < item.term;
        }

        if (satisfied) {
          met += 1;
        } else {
          missingIds.push(reqItem.courseId);
          missingNames.push(`《${ctx.courseMap.get(reqItem.courseId)?.name ?? reqItem.courseId}》`);
        }
      }

      if (met < required) {
        const groupLabel = formatGroupLabel(group, ctx);
        issues.push({
          ruleId: 'R04',
          code: 'PREREQ_UNMET',
          severity: 'blocking',
          message: `《${targetCourse.name}》要求先修「${groupLabel}」，当前满足 ${met}/${required} 门。`,
          suggestion: `先修 ${missingNames.join('、')} 后再安排《${targetCourse.name}》。`,
          courseIds: [item.courseId, ...missingIds],
          term: item.term,
          source: group.source ?? targetCourse.source,
        });
      }
    }
  }

  return makeRuleResult('R04', issues);
}
