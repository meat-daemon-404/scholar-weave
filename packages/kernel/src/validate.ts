import type { Issue, Plan, Report, RuleResult, StudentSnapshot } from './model';
import { ALL_RULES, buildRuleContext } from './rules';

export function validate(snapshot: StudentSnapshot, plan: Plan): Report {
  const ctx = buildRuleContext(snapshot, plan);
  const rules: RuleResult[] = [];
  const issues: Issue[] = [];
  let blocking = 0;
  let warning = 0;

  for (const evaluate of ALL_RULES) {
    const result = evaluate(ctx);
    rules.push(result);
    for (const issue of result.issues) {
      issues.push(issue);
      if (issue.severity === 'blocking') {
        blocking += 1;
      } else {
        warning += 1;
      }
    }
  }

  return {
    passed: blocking === 0,
    blocking,
    warning,
    issues,
    rules,
  };
}
