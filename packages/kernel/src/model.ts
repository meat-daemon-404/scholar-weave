export const RULESET_ENGINE_VERSION = 'kernel-v1.0.0' as const;
export const DEFAULT_TERM_MAX_CREDITS = 28;
export const DEFAULT_DURATION_TERMS = 8;
export const DEFAULT_MAX_GPA = 4.0;
export const GPA_DISCLAIMER = '按你录入的成绩绩点计算，可能与教务口径略有差异' as const;

export type TermOrdinal = number; // 1..durationTerms; odd = autumn, even = spring

export type OfferingPattern =
  | 'autumn_only'
  | 'spring_only'
  | 'specified'
  | 'every_term'
  | 'irregular';

export type CourseNature = 'required' | 'elective' | 'practice' | 'general';

export interface CourseSlot {
  weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  periodFrom: number;
  periodTo: number;
  weeksFrom?: number;
  weeksTo?: number;
  parity: 'all' | 'odd' | 'even';
}

export interface Source {
  docId: string;
  page?: number;
  note?: string;
}

export interface Course {
  id: string;
  code: string;
  name: string;
  credits: number;
  nature: CourseNature;
  moduleId: string;
  offering: {
    pattern: OfferingPattern;
    terms?: TermOrdinal[];
  };
  slots?: CourseSlot[];
  source?: Source;
}

export type ModuleSelectRule = 'all' | 'credits' | 'choose_n' | 'free';

export interface Module {
  id: string;
  code: string;
  name: string;
  parentId?: string;
  requiredCredits: number;
  selectRule: ModuleSelectRule;
  chooseN?: number;
  candidateCourseIds?: string[];
  source?: Source;
}

export interface PrereqItem {
  courseId: string;
  minScore?: number;
}

export interface PrereqGroup {
  targetCourseId: string;
  label?: string;
  logic: 'AND' | 'OR';
  minCourses: number;
  items: PrereqItem[];
  allowConcurrent: boolean;
  source?: Source;
}

export interface TermLoadRange {
  min?: number;
  max: number;
}

export interface Program {
  id: string;
  school: string;
  major: string;
  grade: number;
  version: string;
  totalCredits: number;
  durationTerms: number;
  termLoad: {
    default: TermLoadRange;
    overrides: Record<TermOrdinal, TermLoadRange>;
  };
  modules: Module[];
  courses: Course[];
  prereqs: PrereqGroup[];
}

export type CourseRecordStatus = 'passed' | 'in_progress' | 'failed' | 'withdrawn';

export interface CourseRecord {
  courseId: string;
  term: TermOrdinal;
  status: CourseRecordStatus;
  score?: number;
  gradePoint?: number;
  creditsEarned?: number;
  attempt: number;
}

export type GoalType =
  | 'postgrad_exam'
  | 'recommend'
  | 'employment'
  | 'abroad'
  | 'compliance';

export interface Goal {
  type: GoalType;
  targetSchoolMajor?: string;
  targetGpa?: number;
  targetTerm?: TermOrdinal;
  requiredCourseIds?: string[];
}

export type Constraint =
  | { type: 'max_term_credits'; value: number; hard: boolean; sourceMemoryId?: string }
  | {
      type: 'avoid_slot';
      weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
      periodFrom: number;
      periodTo: number;
      hard: boolean;
      sourceMemoryId?: string;
    }
  | {
      type: 'lock_course_term';
      courseId: string;
      term: TermOrdinal;
      hard: boolean;
      sourceMemoryId?: string;
    }
  | { type: 'exclude_course'; courseId: string; hard: boolean; sourceMemoryId?: string };

export interface PlanItem {
  courseId: string;
  term: TermOrdinal;
  action: 'take' | 'retake';
}

export interface Plan {
  items: PlanItem[];
  mode: 'compliance' | 'goal';
  generator: 'kernel' | 'manual';
}

export interface StudentSnapshot {
  program: Program;
  currentTerm: TermOrdinal;
  records: CourseRecord[];
  goal?: Goal;
  constraints: Constraint[];
}

export type RuleId =
  | 'R01'
  | 'R02'
  | 'R03'
  | 'R04'
  | 'R05'
  | 'R06'
  | 'R07'
  | 'R08'
  | 'R09'
  | 'R10'
  | 'R11'
  | 'R12';

export type RuleSeverity = 'blocking' | 'warning';

export interface Issue {
  ruleId: RuleId;
  code: string;
  severity: RuleSeverity;
  message: string;
  suggestion: string;
  courseIds: string[];
  term?: TermOrdinal;
  source?: Source;
}

export interface RuleResult {
  ruleId: RuleId;
  status: 'passed' | 'failed' | 'skipped';
  reason?: string;
  issues: Issue[];
}

export interface Report {
  passed: boolean;
  blocking: number;
  warning: number;
  issues: Issue[];
  rules: RuleResult[];
}

export type PlacementVerdict =
  | 'feasible'
  | 'conflict'
  | 'already_done'
  | 'already_planned'
  | 'past_term'
  | 'out_of_range';

export interface Placement {
  verdict: PlacementVerdict;
  newIssues: Issue[];
  projectedLoad: number;
  termLimit: number;
  suggestedTerms: TermOrdinal[];
  note?: string;
}

export function isAutumnTerm(term: TermOrdinal): boolean {
  return term >= 1 && term % 2 === 1;
}

export function isSpringTerm(term: TermOrdinal): boolean {
  return term >= 2 && term % 2 === 0;
}

export function formatTermLabel(term: TermOrdinal): string {
  const yearIndex = Math.ceil(term / 2);
  const yearNames = ['大一', '大二', '大三', '大四', '大五'];
  const yearLabel = yearNames[yearIndex - 1] ?? `第${yearIndex}学年`;
  const half = isAutumnTerm(term) ? '上' : '下';
  return `第 ${term} 学期（${yearLabel}${half}）`;
}
