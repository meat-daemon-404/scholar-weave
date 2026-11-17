import {
  DEFAULT_TERM_MAX_CREDITS,
  type Course,
  type CourseRecord,
  type Module,
  type Plan,
  type PlanItem,
  type RuleId,
  type RuleResult,
  type StudentSnapshot,
  type TermOrdinal,
} from '../model';
import { resolveEffectiveRecords } from '../records';

export interface RuleContext {
  snapshot: StudentSnapshot;
  plan: Plan;
  courseMap: Map<string, Course>;
  moduleMap: Map<string, Module>;
  directCoursesByModule: Map<string, Course[]>;
  leafModuleIds: Set<string>;
  effectiveRecords: Map<string, CourseRecord>;
  plannedItemsByCourse: Map<string, PlanItem[]>;
  plannedTermByCourse: Map<string, TermOrdinal>;
  plannedItemsByTerm: Map<TermOrdinal, PlanItem[]>;
  inProgressByTerm: Map<TermOrdinal, Course[]>;
  getTermMaxLimit(term: TermOrdinal): number;
  getTermMinLimit(term: TermOrdinal): number | undefined;
}

export type RuleEvaluator = (ctx: RuleContext) => RuleResult;

export function formatCredits(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

export function buildRuleContext(snapshot: StudentSnapshot, plan: Plan): RuleContext {
  const { program, records, constraints } = snapshot;

  const courseMap = new Map<string, Course>();
  const directCoursesByModule = new Map<string, Course[]>();
  for (const course of program.courses) {
    courseMap.set(course.id, course);
    const list = directCoursesByModule.get(course.moduleId) ?? [];
    list.push(course);
    directCoursesByModule.set(course.moduleId, list);
  }

  const moduleMap = new Map<string, Module>();
  const parentIds = new Set<string>();
  for (const mod of program.modules) {
    moduleMap.set(mod.id, mod);
    if (mod.parentId) {
      parentIds.add(mod.parentId);
    }
  }

  const leafModuleIds = new Set<string>();
  for (const mod of program.modules) {
    if (!parentIds.has(mod.id)) {
      leafModuleIds.add(mod.id);
    }
  }

  const effectiveRecords = resolveEffectiveRecords(records);

  const plannedItemsByCourse = new Map<string, PlanItem[]>();
  const plannedTermByCourse = new Map<string, TermOrdinal>();
  const plannedItemsByTerm = new Map<TermOrdinal, PlanItem[]>();

  for (const item of plan.items) {
    const byCourse = plannedItemsByCourse.get(item.courseId) ?? [];
    byCourse.push(item);
    plannedItemsByCourse.set(item.courseId, byCourse);

    if (!plannedTermByCourse.has(item.courseId)) {
      plannedTermByCourse.set(item.courseId, item.term);
    }

    const byTerm = plannedItemsByTerm.get(item.term) ?? [];
    byTerm.push(item);
    plannedItemsByTerm.set(item.term, byTerm);
  }

  const inProgressByTerm = new Map<TermOrdinal, Course[]>();
  for (const rec of effectiveRecords.values()) {
    if (rec.status !== 'in_progress') continue;
    const course = courseMap.get(rec.courseId);
    if (!course) continue;
    const list = inProgressByTerm.get(rec.term) ?? [];
    list.push(course);
    inProgressByTerm.set(rec.term, list);
  }

  let hardMaxConstraint: number | undefined;
  for (const constraint of constraints) {
    if (constraint.type === 'max_term_credits' && constraint.hard) {
      hardMaxConstraint =
        hardMaxConstraint === undefined
          ? constraint.value
          : Math.min(hardMaxConstraint, constraint.value);
    }
  }

  return {
    snapshot,
    plan,
    courseMap,
    moduleMap,
    directCoursesByModule,
    leafModuleIds,
    effectiveRecords,
    plannedItemsByCourse,
    plannedTermByCourse,
    plannedItemsByTerm,
    inProgressByTerm,
    getTermMaxLimit(term: TermOrdinal): number {
      const baseMax =
        program.termLoad.overrides[term]?.max ??
        program.termLoad.default.max ??
        DEFAULT_TERM_MAX_CREDITS;
      return hardMaxConstraint !== undefined ? Math.min(baseMax, hardMaxConstraint) : baseMax;
    },
    getTermMinLimit(term: TermOrdinal): number | undefined {
      return program.termLoad.overrides[term]?.min ?? program.termLoad.default.min;
    },
  };
}

export function makeRuleResult(
  ruleId: RuleId,
  issues: RuleResult['issues'],
  skippedReason?: string,
): RuleResult {
  if (skippedReason !== undefined) {
    return { ruleId, status: 'skipped', reason: skippedReason, issues: [] };
  }
  return {
    ruleId,
    status: issues.length === 0 ? 'passed' : 'failed',
    issues,
  };
}
