import type { Course, CourseSlot, Issue } from '../model';
import { makeRuleResult, type RuleContext } from './context';

const WEEKDAY_NAMES: Record<CourseSlot['weekday'], string> = {
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '日',
};

function findOverlappingSlot(
  slotsA: readonly CourseSlot[],
  slotsB: readonly CourseSlot[],
): { weekday: CourseSlot['weekday']; periodFrom: number; periodTo: number } | null {
  for (const a of slotsA) {
    for (const b of slotsB) {
      if (a.weekday !== b.weekday) continue;

      const pFrom = Math.max(a.periodFrom, b.periodFrom);
      const pTo = Math.min(a.periodTo, b.periodTo);
      if (pFrom > pTo) continue;

      const w1From = a.weeksFrom ?? 1;
      const w1To = a.weeksTo ?? 20;
      const w2From = b.weeksFrom ?? 1;
      const w2To = b.weeksTo ?? 20;
      if (Math.max(w1From, w2From) > Math.min(w1To, w2To)) continue;

      const parityCompatible =
        a.parity === 'all' || b.parity === 'all' || a.parity === b.parity;
      if (!parityCompatible) continue;

      return { weekday: a.weekday, periodFrom: pFrom, periodTo: pTo };
    }
  }
  return null;
}

export function evaluateR07(ctx: RuleContext) {
  const hasAnySlots = ctx.snapshot.program.courses.some(
    (c) => c.slots !== undefined && c.slots.length > 0,
  );
  if (!hasAnySlots) {
    return makeRuleResult('R07', [], '培养方案未提供上课时间片（slots）数据，无法校验时间冲突。');
  }

  const issues: Issue[] = [];

  for (const [term, items] of ctx.plannedItemsByTerm) {
    const termCourses: Course[] = [];
    const seenIds = new Set<string>();

    for (const item of items) {
      if (seenIds.has(item.courseId)) continue;
      const course = ctx.courseMap.get(item.courseId);
      if (course) {
        seenIds.add(course.id);
        termCourses.push(course);
      }
    }

    for (const inProgCourse of ctx.inProgressByTerm.get(term) ?? []) {
      if (seenIds.has(inProgCourse.id)) continue;
      seenIds.add(inProgCourse.id);
      termCourses.push(inProgCourse);
    }

    for (let i = 0; i < termCourses.length; i++) {
      const a = termCourses[i]!;
      if (!a.slots || a.slots.length === 0) continue;

      for (let j = i + 1; j < termCourses.length; j++) {
        const b = termCourses[j]!;
        if (!b.slots || b.slots.length === 0) continue;

        const overlap = findOverlappingSlot(a.slots, b.slots);
        if (!overlap) continue;

        issues.push({
          ruleId: 'R07',
          code: 'TIME_OVERLAP',
          severity: 'blocking',
          message: `《${a.name}》与《${b.name}》都在周${WEEKDAY_NAMES[overlap.weekday]} 第 ${overlap.periodFrom}–${overlap.periodTo} 节，时间冲突。`,
          suggestion: `将《${a.name}》或《${b.name}》调整到其他学期。`,
          courseIds: [a.id, b.id],
          term,
          source: a.source ?? b.source,
        });
      }
    }
  }

  return makeRuleResult('R07', issues);
}
