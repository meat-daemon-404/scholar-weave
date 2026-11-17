import type { Issue } from '../model';
import { formatCredits, makeRuleResult, type RuleContext } from './context';

const EPS = 1e-6;

export function evaluateR02(ctx: RuleContext) {
  const issues: Issue[] = [];

  for (const mod of ctx.snapshot.program.modules) {
    if (!ctx.leafModuleIds.has(mod.id) || mod.selectRule === 'choose_n') {
      continue;
    }

    const courses = ctx.directCoursesByModule.get(mod.id) ?? [];
    let got = 0;
    const missingRequiredIds: string[] = [];
    const missingRequiredNames: string[] = [];

    for (const course of courses) {
      const rec = ctx.effectiveRecords.get(course.id);
      const isPlanned = ctx.plannedItemsByCourse.has(course.id);

      if (rec?.status === 'passed') {
        got += rec.creditsEarned ?? course.credits;
      } else if (rec?.status === 'in_progress' || isPlanned) {
        got += course.credits;
      } else if (mod.selectRule === 'all') {
        missingRequiredIds.push(course.id);
        missingRequiredNames.push(`《${course.name}》`);
      }
    }

    if (got < mod.requiredCredits - EPS) {
      const delta = mod.requiredCredits - got;
      issues.push({
        ruleId: 'R02',
        code: 'MODULE_CREDIT_SHORT',
        severity: 'blocking',
        message: `「${mod.name}」模块要求 ${formatCredits(mod.requiredCredits)} 学分，当前 ${formatCredits(got)} 学分，差 ${formatCredits(delta)} 学分。`,
        suggestion:
          missingRequiredNames.length > 0
            ? `补充安排未选必修课：${missingRequiredNames.join('、')}。`
            : `在「${mod.name}」中再选够 ${formatCredits(delta)} 学分。`,
        courseIds: missingRequiredIds,
        source: mod.source,
      });
    } else if (mod.selectRule === 'all' && missingRequiredIds.length > 0) {
      issues.push({
        ruleId: 'R02',
        code: 'MODULE_CREDIT_SHORT',
        severity: 'blocking',
        message: `「${mod.name}」模块仍有 ${missingRequiredIds.length} 门必修课未修且未纳入规划。`,
        suggestion: `请将 ${missingRequiredNames.join('、')} 纳入规划。`,
        courseIds: missingRequiredIds,
        source: mod.source,
      });
    } else if (mod.selectRule !== 'free' && got > mod.requiredCredits + EPS) {
      const excess = got - mod.requiredCredits;
      issues.push({
        ruleId: 'R02',
        code: 'MODULE_CREDIT_EXCESS',
        severity: 'warning',
        message: `「${mod.name}」模块要求 ${formatCredits(mod.requiredCredits)} 学分，当前累计 ${formatCredits(got)} 学分，超出 ${formatCredits(excess)} 学分。`,
        suggestion: `若无需多修，可从「${mod.name}」中减少 ${formatCredits(excess)} 学分。`,
        courseIds: [],
        source: mod.source,
      });
    }
  }

  return makeRuleResult('R02', issues);
}
