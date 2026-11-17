import { isAutumnTerm, isSpringTerm, type Issue, type TermOrdinal } from '../model';
import { makeRuleResult, type RuleContext } from './context';

function collectValidTerms(
  durationTerms: number,
  predicate: (term: TermOrdinal) => boolean,
): TermOrdinal[] {
  const out: TermOrdinal[] = [];
  for (let t = 1; t <= durationTerms; t++) {
    if (predicate(t)) out.push(t);
  }
  return out;
}

export function evaluateR06(ctx: RuleContext) {
  const { durationTerms } = ctx.snapshot.program;
  const issues: Issue[] = [];

  for (const item of ctx.plan.items) {
    const course = ctx.courseMap.get(item.courseId);
    if (!course) continue;

    const { pattern, terms } = course.offering;
    if (pattern === 'every_term') {
      continue;
    }

    if (pattern === 'irregular') {
      issues.push({
        ruleId: 'R06',
        code: 'TERM_OFFERING_CONFLICT',
        severity: 'warning',
        message: `《${course.name}》开课规律不固定，排在第 ${item.term} 学期前请先核实开课通知。`,
        suggestion: '向教务或学院确认该学期是否开设。',
        courseIds: [course.id],
        term: item.term,
        source: course.source,
      });
      continue;
    }

    let valid = true;
    let patternText = '';
    let validTerms: TermOrdinal[] = [];

    if (pattern === 'autumn_only') {
      valid = isAutumnTerm(item.term);
      patternText = '秋季学期';
      validTerms = collectValidTerms(durationTerms, isAutumnTerm);
    } else if (pattern === 'spring_only') {
      valid = isSpringTerm(item.term);
      patternText = '春季学期';
      validTerms = collectValidTerms(durationTerms, isSpringTerm);
    } else if (pattern === 'specified') {
      const allowed = terms ?? [];
      valid = allowed.includes(item.term);
      patternText = `第 ${allowed.join('、')} 学期`;
      validTerms = allowed;
    }

    if (!valid) {
      issues.push({
        ruleId: 'R06',
        code: 'TERM_OFFERING_CONFLICT',
        severity: 'blocking',
        message: `《${course.name}》仅在${patternText}开课，却排在第 ${item.term} 学期。`,
        suggestion:
          validTerms.length > 0
            ? `调整到第 ${validTerms.join('、')} 学期。`
            : '请核对该课程的开课学期设置。',
        courseIds: [course.id],
        term: item.term,
        source: course.source,
      });
    }
  }

  return makeRuleResult('R06', issues);
}
