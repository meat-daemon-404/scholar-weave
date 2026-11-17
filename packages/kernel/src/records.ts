import type { CourseRecord, CourseRecordStatus } from './model';

const STATUS_PRIORITY: Record<CourseRecordStatus, number> = {
  passed: 4,
  in_progress: 3,
  failed: 2,
  withdrawn: 1,
};

/**
 * Resolves the single effective record per courseId:
 * `passed` always wins; within the same status, the highest `attempt` wins
 * (with `term` breaking ties).
 */
export function resolveEffectiveRecords(
  records: readonly CourseRecord[],
): Map<string, CourseRecord> {
  const map = new Map<string, CourseRecord>();

  for (const record of records) {
    const existing = map.get(record.courseId);
    if (!existing) {
      map.set(record.courseId, record);
      continue;
    }

    const nextRank = STATUS_PRIORITY[record.status];
    const currRank = STATUS_PRIORITY[existing.status];

    if (nextRank > currRank) {
      map.set(record.courseId, record);
    } else if (nextRank === currRank) {
      const aHasGp = record.gradePoint !== undefined && record.gradePoint !== null;
      const bHasGp = existing.gradePoint !== undefined && existing.gradePoint !== null;
      const shouldReplace =
        record.attempt > existing.attempt ||
        (record.attempt === existing.attempt && record.term > existing.term) ||
        (record.attempt === existing.attempt &&
          record.term === existing.term &&
          ((aHasGp && !bHasGp) ||
            (aHasGp === bHasGp && (record.gradePoint ?? -1) > (existing.gradePoint ?? -1)) ||
            (aHasGp === bHasGp &&
              (record.gradePoint ?? -1) === (existing.gradePoint ?? -1) &&
              (record.score ?? -1) > (existing.score ?? -1))));
      if (shouldReplace) {
        map.set(record.courseId, record);
      }
    }
  }

  return map;
}

export function getUnresolvedFailedCourseIds(records: readonly CourseRecord[]): string[] {
  const effective = resolveEffectiveRecords(records);
  const failedIds: string[] = [];
  for (const [courseId, rec] of effective) {
    if (rec.status === 'failed') {
      failedIds.push(courseId);
    }
  }
  return failedIds;
}
