import type { RuleEvaluator } from './context';
import { evaluateR01 } from './r01';
import { evaluateR02 } from './r02';
import { evaluateR03 } from './r03';
import { evaluateR04 } from './r04';
import { evaluateR05 } from './r05';
import { evaluateR06 } from './r06';
import { evaluateR07 } from './r07';
import { evaluateR08 } from './r08';
import { evaluateR09 } from './r09';
import { evaluateR10 } from './r10';
import { evaluateR11 } from './r11';
import { evaluateR12 } from './r12';

export const ALL_RULES: readonly RuleEvaluator[] = [
  evaluateR01,
  evaluateR02,
  evaluateR03,
  evaluateR04,
  evaluateR05,
  evaluateR06,
  evaluateR07,
  evaluateR08,
  evaluateR09,
  evaluateR10,
  evaluateR11,
  evaluateR12,
];

export { buildRuleContext } from './context';
