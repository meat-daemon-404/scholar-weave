import type { Issue } from '../model';
import { makeRuleResult, type RuleContext } from './context';

export function evaluateR03(ctx: RuleContext) {
  const issues: Issue[] = [];

  for (const mod of ctx.snapshot.program.modules) {
    if (mod.selectRule !== 'choose_n') {
      continue;
    }

    const poolIds = new Set<string>();
    for (const c of ctx.directCoursesByModule.get(mod.id) ?? []) {
      poolIds.add(c.id);
    }
    for (const cid of mod.candidateCourseIds ?? []) {
      if (ctx.courseMap.has(cid)) {
        poolIds.add(cid);
      }
    }

    let picked = 0;
    const unpickedNames: string[] = [];
    const unpickedIds: string[] = [];

    for (const cid of poolIds) {
      const rec = ctx.effectiveRecords.get(cid);
      const isPlanned = ctx.plannedItemsByCourse.has(cid);
      if (rec?.status === 'passed' || rec?.status === 'in_progress' || isPlanned) {
        picked += 1;
      } else {
        const course = ctx.courseMap.get(cid);
        if (course) {
          unpickedIds.push(cid);
          unpickedNames.push(`《${course.name}》`);
        }
      }
    }

    const requiredN = mod.chooseN ?? 0;
    if (picked < requiredN) {
      const delta = requiredN - picked;
      issues.push({
        ruleId: 'R03',
        code: 'MODULE_CHOOSE_N_MISMATCH',
        severity: 'warning',
        message: `「${mod.name}」要求从 ${poolIds.size} 门中选够 ${requiredN} 门，当前只选 ${picked} 门。`,
        suggestion:
          unpickedNames.length > 0
            ? `从候选池（${unpickedNames.join('、')}）中再选 ${delta} 门。`
            : `请补充候选课程以选够 ${requiredN} 门。`,
        courseIds: unpickedIds,
        source: mod.source,
      });
    }
  }

  return makeRuleResult('R03', issues);
}
