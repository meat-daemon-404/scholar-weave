import {
  DEFAULT_MAX_GPA,
  GPA_DISCLAIMER,
  type Course,
  type CourseRecord,
  type Plan,
  type Program,
  type TermOrdinal,
} from './model';
import { resolveEffectiveRecords } from './records';

export interface WeightedGpaOptions {
  program?: Program;
  courses?: readonly Course[];
  term?: TermOrdinal;
}

export interface WeightedGpaResult {
  gpa: number | null;
  weightedPointsSum: number;
  gradedCredits: number;
  passedCredits: number;
  courseCount: number;
  term?: TermOrdinal;
  disclaimer: string;
}

function roundGpa(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function roundSum(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function buildCourseMap(options?: WeightedGpaOptions): Map<string, Course> {
  const courses = options?.courses ?? options?.program?.courses ?? [];
  const map = new Map<string, Course>();
  for (const course of courses) {
    map.set(course.id, course);
  }
  return map;
}

function resolveRecordCredits(record: CourseRecord, courseMap: Map<string, Course>): number {
  if (record.creditsEarned !== undefined) {
    return record.creditsEarned;
  }
  return courseMap.get(record.courseId)?.credits ?? 0;
}

/**
 * Computes weighted GPA across effective records (`passed` wins; same status takes max `attempt`).
 * Only `passed` records with non-null `gradePoint` and `credits > 0` contribute to GPA.
 * When `term` is specified, filters effective records by that term (never falls back to cumulative GPA).
 */
export function weightedGpa(
  records: readonly CourseRecord[],
  options?: WeightedGpaOptions,
): WeightedGpaResult {
  const effective = resolveEffectiveRecords(records);
  const courseMap = buildCourseMap(options);

  let weightedPointsSum = 0;
  let gradedCredits = 0;
  let passedCredits = 0;
  let courseCount = 0;

  for (const rec of effective.values()) {
    if (rec.status !== 'passed') {
      continue;
    }
    if (options?.term !== undefined && rec.term !== options.term) {
      continue;
    }

    const credits = resolveRecordCredits(rec, courseMap);
    if (credits <= 0) {
      continue;
    }

    passedCredits = roundSum(passedCredits + credits);

    if (rec.gradePoint === undefined || rec.gradePoint === null || Number.isNaN(rec.gradePoint)) {
      continue;
    }

    weightedPointsSum = roundSum(weightedPointsSum + rec.gradePoint * credits);
    gradedCredits = roundSum(gradedCredits + credits);
    courseCount += 1;
  }

  return {
    gpa: gradedCredits > 0 ? roundGpa(weightedPointsSum / gradedCredits) : null,
    weightedPointsSum,
    gradedCredits,
    passedCredits,
    courseCount,
    term: options?.term,
    disclaimer: GPA_DISCLAIMER,
  };
}

export interface RequiredAverageInput {
  program: Program;
  records: readonly CourseRecord[];
  targetGpa: number;
  plan?: Plan;
  byTerm?: TermOrdinal;
  maxGpa?: number;
}

export type RequiredAverageStatus = 'reachable' | 'already_met' | 'unreachable';

export interface RequiredAverageResult {
  status: RequiredAverageStatus;
  reachable: boolean;
  currentGpa: number | null;
  targetGpa: number;
  gradedCredits: number;
  remainingCredits: number;
  requiredGpa: number | null;
  maxAchievableGpa: number | null;
  maxGpa: number;
  byTerm?: TermOrdinal;
  disclaimer: string;
}

export function requiredAverage(input: RequiredAverageInput): RequiredAverageResult {
  const maxGpa = input.maxGpa ?? DEFAULT_MAX_GPA;
  const effective = resolveEffectiveRecords(input.records);
  const current = weightedGpa(input.records, { program: input.program });
  const courseMap = new Map(input.program.courses.map((c) => [c.id, c]));

  let remainingCredits = 0;
  if (input.plan) {
    const countedIds = new Set<string>();
    for (const item of input.plan.items) {
      if (input.byTerm !== undefined && item.term > input.byTerm) {
        continue;
      }
      if (countedIds.has(item.courseId)) {
        continue;
      }
      const existing = effective.get(item.courseId);
      if (existing?.status === 'passed' && item.action !== 'retake') {
        continue;
      }
      const course = courseMap.get(item.courseId);
      if (course && course.credits > 0) {
        countedIds.add(item.courseId);
        remainingCredits = roundSum(remainingCredits + course.credits);
      }
    }
  } else {
    // Include in-progress credits plus remaining credits to reach program total
    let allPassedOrInProgressCredits = 0;
    for (const rec of effective.values()) {
      if (rec.status === 'passed') {
        allPassedOrInProgressCredits = roundSum(
          allPassedOrInProgressCredits + resolveRecordCredits(rec, courseMap),
        );
      }
    }
    remainingCredits = Math.max(0, roundSum(input.program.totalCredits - allPassedOrInProgressCredits));
  }

  const totalGradedAndRemaining = roundSum(current.gradedCredits + remainingCredits);
  const maxAchievableGpa =
    totalGradedAndRemaining > 0
      ? roundGpa((current.weightedPointsSum + remainingCredits * maxGpa) / totalGradedAndRemaining)
      : null;

  if (remainingCredits <= 0) {
    const met = current.gpa !== null && current.gpa >= input.targetGpa;
    return {
      status: met ? 'already_met' : 'unreachable',
      reachable: met,
      currentGpa: current.gpa,
      targetGpa: input.targetGpa,
      gradedCredits: current.gradedCredits,
      remainingCredits: 0,
      requiredGpa: met ? 0 : null,
      maxAchievableGpa,
      maxGpa,
      byTerm: input.byTerm,
      disclaimer: GPA_DISCLAIMER,
    };
  }

  const requiredRaw =
    (input.targetGpa * totalGradedAndRemaining - current.weightedPointsSum) / remainingCredits;
  const requiredRounded = roundGpa(requiredRaw);

  if (requiredRaw > maxGpa + 1e-9) {
    return {
      status: 'unreachable',
      reachable: false,
      currentGpa: current.gpa,
      targetGpa: input.targetGpa,
      gradedCredits: current.gradedCredits,
      remainingCredits,
      requiredGpa: requiredRounded,
      maxAchievableGpa,
      maxGpa,
      byTerm: input.byTerm,
      disclaimer: GPA_DISCLAIMER,
    };
  }

  if (requiredRaw <= 0) {
    return {
      status: 'already_met',
      reachable: true,
      currentGpa: current.gpa,
      targetGpa: input.targetGpa,
      gradedCredits: current.gradedCredits,
      remainingCredits,
      requiredGpa: 0,
      maxAchievableGpa,
      maxGpa,
      byTerm: input.byTerm,
      disclaimer: GPA_DISCLAIMER,
    };
  }

  return {
    status: 'reachable',
    reachable: true,
    currentGpa: current.gpa,
    targetGpa: input.targetGpa,
    gradedCredits: current.gradedCredits,
    remainingCredits,
    requiredGpa: requiredRounded,
    maxAchievableGpa,
    maxGpa,
    byTerm: input.byTerm,
    disclaimer: GPA_DISCLAIMER,
  };
}

export interface LeverageCourse {
  courseId: string;
  code: string;
  name: string;
  credits: number;
  nature: Course['nature'];
  plannedTerm?: TermOrdinal;
  creditShare: number;
}

export function leverageCourses(input: {
  program: Program;
  records: readonly CourseRecord[];
  plan?: Plan;
  limit?: number;
}): LeverageCourse[] {
  const limit = input.limit ?? 3;
  const effective = resolveEffectiveRecords(input.records);
  const current = weightedGpa(input.records, { program: input.program });
  const plannedTermByCourse = new Map<string, TermOrdinal>();
  if (input.plan) {
    for (const item of input.plan.items) {
      if (!plannedTermByCourse.has(item.courseId)) {
        plannedTermByCourse.set(item.courseId, item.term);
      }
    }
  }

  const candidates: Course[] = [];
  for (const course of input.program.courses) {
    if (course.credits <= 0) continue;
    const rec = effective.get(course.id);
    if (rec?.status === 'passed') continue;
    if (input.plan && !plannedTermByCourse.has(course.id) && rec?.status !== 'in_progress') {
      continue;
    }
    candidates.push(course);
  }

  candidates.sort((a, b) => {
    if (b.credits !== a.credits) return b.credits - a.credits;
    const aReq = a.nature === 'required' || a.nature === 'practice' ? 0 : 1;
    const bReq = b.nature === 'required' || b.nature === 'practice' ? 0 : 1;
    if (aReq !== bReq) return aReq - bReq;
    return a.code.localeCompare(b.code);
  });

  const remainingSum = candidates.reduce((acc, c) => acc + c.credits, 0);
  const denom = Math.max(1, current.gradedCredits + remainingSum);

  return candidates.slice(0, limit).map((course) => ({
    courseId: course.id,
    code: course.code,
    name: course.name,
    credits: course.credits,
    nature: course.nature,
    plannedTerm: plannedTermByCourse.get(course.id),
    creditShare: roundGpa(course.credits / denom),
  }));
}
