import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  Course,
  CourseNature,
  CourseRecord,
  CourseRecordStatus,
  CourseSlot,
  Module,
  ModuleSelectRule,
  OfferingPattern,
  Plan,
  PrereqGroup,
  Program,
  StudentSnapshot,
  TermLoadRange,
} from '../src/index';

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, '../../..');

export function makeModule(overrides: Partial<Module> & { id: string }): Module {
  return {
    code: overrides.code ?? overrides.id,
    name: overrides.name ?? overrides.id,
    requiredCredits: overrides.requiredCredits ?? 0,
    selectRule: overrides.selectRule ?? ('all' as ModuleSelectRule),
    ...overrides,
  };
}

export function makeCourse(overrides: Partial<Course> & { id: string; moduleId: string }): Course {
  return {
    code: overrides.code ?? overrides.id,
    name: overrides.name ?? overrides.id,
    credits: overrides.credits ?? 3,
    nature: overrides.nature ?? ('required' as CourseNature),
    offering: overrides.offering ?? { pattern: 'every_term' as OfferingPattern },
    ...overrides,
  };
}

export function makeProgram(overrides: Partial<Program> = {}): Program {
  return {
    id: overrides.id ?? 'prog-1',
    school: overrides.school ?? '云南大学',
    major: overrides.major ?? '光电信息科学与工程',
    grade: overrides.grade ?? 2025,
    version: overrides.version ?? 'v1',
    totalCredits: overrides.totalCredits ?? 6,
    durationTerms: overrides.durationTerms ?? 8,
    termLoad: overrides.termLoad ?? {
      default: { max: 28 },
      overrides: {},
    },
    modules: overrides.modules ?? [
      makeModule({ id: 'M1', name: '核心模块', requiredCredits: 6, selectRule: 'all' }),
    ],
    courses: overrides.courses ?? [
      makeCourse({ id: 'C1', name: '课程一', credits: 3, moduleId: 'M1' }),
      makeCourse({ id: 'C2', name: '课程二', credits: 3, moduleId: 'M1' }),
    ],
    prereqs: overrides.prereqs ?? [],
  };
}

export function makeSnapshot(overrides: Partial<StudentSnapshot> = {}): StudentSnapshot {
  return {
    program: overrides.program ?? makeProgram(),
    currentTerm: overrides.currentTerm ?? 3,
    records: overrides.records ?? [],
    goal: overrides.goal,
    constraints: overrides.constraints ?? [],
  };
}

export function makePlan(items: Plan['items'], mode: Plan['mode'] = 'compliance'): Plan {
  return {
    items,
    mode,
    generator: 'manual',
  };
}

function parseCsvLines(content: string): string[][] {
  return content
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .filter((line) => line.trim().length > 0)
    .map((line) => line.split(',').map((cell) => cell.trim()));
}

export function loadYnuOptoFixture(): {
  program: Program;
  transcript: CourseRecord[];
} {
  const dir = resolve(repoRoot, 'fixtures/ynu-opto-2025');
  const meta = JSON.parse(readFileSync(resolve(dir, 'program.json'), 'utf8')) as {
    school: string;
    major: string;
    grade: number;
    version: string;
    total_credits: number;
    duration_terms: number;
    default_max_credits: number;
  };

  const modules: Module[] = parseCsvLines(readFileSync(resolve(dir, 'modules.csv'), 'utf8')).map(
    ([code, name, parentCode, reqCredits, selectRule, chooseN, page]) => ({
      id: code!,
      code: code!,
      name: name!,
      parentId: parentCode || undefined,
      requiredCredits: Number(reqCredits),
      selectRule: selectRule as ModuleSelectRule,
      chooseN: chooseN ? Number(chooseN) : undefined,
      source: { docId: 'ynu-opto-2025', page: page ? Number(page) : undefined },
    }),
  );

  const slotsByCourse = new Map<string, CourseSlot[]>();
  for (const [code, weekday, pFrom, pTo, wFrom, wTo, parity] of parseCsvLines(
    readFileSync(resolve(dir, 'course_slots.csv'), 'utf8'),
  )) {
    const list = slotsByCourse.get(code!) ?? [];
    list.push({
      weekday: Number(weekday) as CourseSlot['weekday'],
      periodFrom: Number(pFrom),
      periodTo: Number(pTo),
      weeksFrom: Number(wFrom),
      weeksTo: Number(wTo),
      parity: parity as CourseSlot['parity'],
    });
    slotsByCourse.set(code!, list);
  }

  const courses: Course[] = parseCsvLines(readFileSync(resolve(dir, 'courses.csv'), 'utf8')).map(
    ([code, name, credits, nature, moduleCode, pattern, termsRaw, page]) => ({
      id: code!,
      code: code!,
      name: name!,
      credits: Number(credits),
      nature: nature as CourseNature,
      moduleId: moduleCode!,
      offering: {
        pattern: pattern as OfferingPattern,
        terms: termsRaw ? termsRaw.split('|').map((t) => Number(t)) : undefined,
      },
      slots: slotsByCourse.get(code!),
      source: { docId: 'ynu-opto-2025', page: page ? Number(page) : undefined },
    }),
  );

  const prereqGroupMap = new Map<string, PrereqGroup>();
  for (const [
    targetCode,
    label,
    logic,
    minCourses,
    requiredCode,
    minScore,
    allowConcurrent,
    page,
  ] of parseCsvLines(readFileSync(resolve(dir, 'prereqs.csv'), 'utf8'))) {
    const key = `${targetCode}::${label}`;
    let group = prereqGroupMap.get(key);
    if (!group) {
      group = {
        targetCourseId: targetCode!,
        label: label!,
        logic: logic as 'AND' | 'OR',
        minCourses: Number(minCourses),
        items: [],
        allowConcurrent: allowConcurrent === '1',
        source: { docId: 'ynu-opto-2025', page: page ? Number(page) : undefined },
      };
      prereqGroupMap.set(key, group);
    }
    group.items.push({
      courseId: requiredCode!,
      minScore: minScore ? Number(minScore) : undefined,
    });
  }

  const overrides: Record<number, TermLoadRange> = {};
  for (const [termRaw, minRaw, maxRaw] of parseCsvLines(
    readFileSync(resolve(dir, 'term_load_limits.csv'), 'utf8'),
  )) {
    overrides[Number(termRaw)] = {
      min: minRaw ? Number(minRaw) : undefined,
      max: Number(maxRaw),
    };
  }

  const transcript: CourseRecord[] = readFileSync(resolve(dir, 'sample-transcript.tsv'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [code, , term, status, score, gp, credits] = line.split('\t');
      return {
        courseId: code!.trim(),
        term: Number(term),
        status: status!.trim() as CourseRecordStatus,
        score: score ? Number(score) : undefined,
        gradePoint: gp ? Number(gp) : undefined,
        creditsEarned: credits ? Number(credits) : undefined,
        attempt: 1,
      };
    });

  return {
    program: {
      id: 'ynu-opto-2025',
      school: meta.school,
      major: meta.major,
      grade: meta.grade,
      version: meta.version,
      totalCredits: meta.total_credits,
      durationTerms: meta.duration_terms,
      termLoad: {
        default: { max: meta.default_max_credits },
        overrides,
      },
      modules,
      courses,
      prereqs: [...prereqGroupMap.values()],
    },
    transcript,
  };
}
