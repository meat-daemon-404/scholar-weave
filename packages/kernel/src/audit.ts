import type { ModuleSelectRule, Plan, StudentSnapshot } from './model';
import { getUnresolvedFailedCourseIds, resolveEffectiveRecords } from './records';

export interface ModuleAuditEntry {
  moduleId: string;
  code: string;
  name: string;
  parentId?: string;
  isLeaf: boolean;
  selectRule: ModuleSelectRule;
  requiredCredits: number;
  passedCredits: number;
  inProgressCredits: number;
  plannedCredits: number;
  shortfallCredits: number;
  passedCount: number;
  inProgressCount: number;
  plannedCount: number;
  chooseN?: number;
  pickedCount?: number;
}

export interface AuditReport {
  total: {
    requiredCredits: number;
    passedCredits: number;
    inProgressCredits: number;
    plannedCredits: number;
    shortfallCredits: number;
    remainingCreditsToGraduate: number;
    remainingTerms: number;
  };
  modules: ModuleAuditEntry[];
  pendingRequiredCourseIds: string[];
  unresolvedFailedCourseIds: string[];
}

function roundCredits(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}

export function auditProgram(snapshot: StudentSnapshot, plan?: Plan): AuditReport {
  const { program, currentTerm, records } = snapshot;
  const effective = resolveEffectiveRecords(records);
  const courseMap = new Map(program.courses.map((c) => [c.id, c]));

  const plannedCourseIds = new Set<string>();
  if (plan) {
    for (const item of plan.items) {
      if (courseMap.has(item.courseId)) {
        plannedCourseIds.add(item.courseId);
      }
    }
  }

  const childrenByParent = new Map<string, string[]>();
  for (const mod of program.modules) {
    if (mod.parentId) {
      const list = childrenByParent.get(mod.parentId) ?? [];
      list.push(mod.id);
      childrenByParent.set(mod.parentId, list);
    }
  }

  // Classify each course once for overall totals (deduplicated across passed/in_progress/planned)
  let totalPassed = 0;
  let totalInProgress = 0;
  let totalPlanned = 0;

  const courseState = new Map<string, 'passed' | 'in_progress' | 'planned' | 'unscheduled'>();
  for (const course of program.courses) {
    const rec = effective.get(course.id);
    if (rec?.status === 'passed') {
      courseState.set(course.id, 'passed');
      totalPassed = roundCredits(totalPassed + (rec.creditsEarned ?? course.credits));
    } else if (rec?.status === 'in_progress') {
      courseState.set(course.id, 'in_progress');
      totalInProgress = roundCredits(totalInProgress + course.credits);
    } else if (plannedCourseIds.has(course.id)) {
      courseState.set(course.id, 'planned');
      totalPlanned = roundCredits(totalPlanned + course.credits);
    } else {
      courseState.set(course.id, 'unscheduled');
    }
  }

  // Direct courses belonging to each module
  const directCoursesByModule = new Map<string, string[]>();
  for (const course of program.courses) {
    const list = directCoursesByModule.get(course.moduleId) ?? [];
    list.push(course.id);
    directCoursesByModule.set(course.moduleId, list);
  }

  const moduleMap = new Map(program.modules.map((m) => [m.id, m]));
  const computedByModule = new Map<string, ModuleAuditEntry>();

  function computeModule(moduleId: string, visiting = new Set<string>()): ModuleAuditEntry {
    const cached = computedByModule.get(moduleId);
    if (cached) return cached;

    const mod = moduleMap.get(moduleId)!;
    const childIds = childrenByParent.get(moduleId) ?? [];
    const isLeaf = childIds.length === 0;

    let passedCredits = 0;
    let inProgressCredits = 0;
    let plannedCredits = 0;
    let passedCount = 0;
    let inProgressCount = 0;
    let plannedCount = 0;

    const countedDirect = new Set<string>();
    for (const cid of directCoursesByModule.get(moduleId) ?? []) {
      countedDirect.add(cid);
      const course = courseMap.get(cid)!;
      const state = courseState.get(cid);
      if (state === 'passed') {
        const rec = effective.get(cid);
        passedCredits = roundCredits(passedCredits + (rec?.creditsEarned ?? course.credits));
        passedCount += 1;
      } else if (state === 'in_progress') {
        inProgressCredits = roundCredits(inProgressCredits + course.credits);
        inProgressCount += 1;
      } else if (state === 'planned') {
        plannedCredits = roundCredits(plannedCredits + course.credits);
        plannedCount += 1;
      }
    }

    if (!visiting.has(moduleId)) {
      visiting.add(moduleId);
      for (const childId of childIds) {
        const childEntry = computeModule(childId, visiting);
        passedCredits = roundCredits(passedCredits + childEntry.passedCredits);
        inProgressCredits = roundCredits(inProgressCredits + childEntry.inProgressCredits);
        plannedCredits = roundCredits(plannedCredits + childEntry.plannedCredits);
        passedCount += childEntry.passedCount;
        inProgressCount += childEntry.inProgressCount;
        plannedCount += childEntry.plannedCount;
      }
      visiting.delete(moduleId);
    }

    let pickedCount: number | undefined;
    if (mod.selectRule === 'choose_n') {
      const pool = new Set<string>([
        ...(directCoursesByModule.get(moduleId) ?? []),
        ...(mod.candidateCourseIds ?? []),
      ]);
      let picked = 0;
      for (const cid of pool) {
        const state = courseState.get(cid);
        if (state === 'passed' || state === 'in_progress' || state === 'planned') {
          picked += 1;
        }
      }
      pickedCount = picked;
    }

    const coveredCredits = roundCredits(passedCredits + inProgressCredits + plannedCredits);
    const shortfallCredits = Math.max(0, roundCredits(mod.requiredCredits - coveredCredits));

    const entry: ModuleAuditEntry = {
      moduleId: mod.id,
      code: mod.code,
      name: mod.name,
      parentId: mod.parentId,
      isLeaf,
      selectRule: mod.selectRule,
      requiredCredits: mod.requiredCredits,
      passedCredits,
      inProgressCredits,
      plannedCredits,
      shortfallCredits,
      passedCount,
      inProgressCount,
      plannedCount,
      chooseN: mod.chooseN,
      pickedCount,
    };

    computedByModule.set(moduleId, entry);
    return entry;
  }

  const modules = program.modules.map((m) => computeModule(m.id));

  const pendingRequiredCourseIds: string[] = [];
  for (const course of program.courses) {
    const mod = moduleMap.get(course.moduleId);
    const isRequiredCourse = course.nature === 'required' || mod?.selectRule === 'all';
    if (isRequiredCourse && courseState.get(course.id) === 'unscheduled') {
      pendingRequiredCourseIds.push(course.id);
    }
  }

  const coveredTotal = roundCredits(totalPassed + totalInProgress + totalPlanned);
  const shortfallTotal = Math.max(0, roundCredits(program.totalCredits - coveredTotal));
  const remainingToGraduate = Math.max(0, roundCredits(program.totalCredits - totalPassed));
  const remainingTerms = Math.max(0, program.durationTerms - currentTerm + 1);

  return {
    total: {
      requiredCredits: program.totalCredits,
      passedCredits: totalPassed,
      inProgressCredits: totalInProgress,
      plannedCredits: totalPlanned,
      shortfallCredits: shortfallTotal,
      remainingCreditsToGraduate: remainingToGraduate,
      remainingTerms,
    },
    modules,
    pendingRequiredCourseIds,
    unresolvedFailedCourseIds: getUnresolvedFailedCourseIds(records),
  };
}
