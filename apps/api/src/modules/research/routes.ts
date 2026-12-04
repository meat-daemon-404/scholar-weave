import { Hono } from 'hono';
import { z } from 'zod';
import {
  DEMO_ABLATION_CSV,
  DEMO_ARXIV_CANDIDATES,
  DEMO_BILINGUAL_PAIRS,
  DEMO_GRAPH_PAPERS,
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_SCANNED_PAGES,
  DEMO_TEXTBOOK_EXCERPT,
  alignBilingualParagraphs,
  answerQuestionFromCorpus,
  auditWritingDraft,
  buildBidirectionalIndex,
  buildCitationGraph,
  comparePaperVersions,
  hierarchicalChunk,
  planOcrPages,
  runResearchAgent,
  runVizCopilot,
  scoreArxivRecommendations,
} from '@scholarweave/research-engine';
import { auditProgram, validate, type Plan, type StudentSnapshot } from '@zhicheng/kernel';
import type { AppVariables, Env } from '../../env';
import { validateJson } from '../../lib/zod-validator';

const dedupSchema = z.object({
  paperA: z.object({
    id: z.string().min(1),
    title: z.string().min(1),
    arxivId: z.string().optional(),
    text: z.string().min(1),
  }),
  paperB: z.object({
    id: z.string().min(1),
    title: z.string().min(1),
    arxivId: z.string().optional(),
    text: z.string().min(1),
  }),
});

const ragSchema = z.object({
  question: z.string().min(1),
  paperId: z.string().optional(),
  documents: z
    .array(
      z.object({
        id: z.string().min(1),
        text: z.string().min(1),
      }),
    )
    .optional(),
});

const refsSchema = z.object({
  text: z.string().min(1),
});

const arxivSchema = z.object({
  query: z.string().min(1),
  major: z.string().optional(),
  courseTopics: z.array(z.string()).optional(),
});

const vizSchema = z.object({
  csv: z.string().min(1),
  title: z.string().optional(),
  theme: z.enum(['nature', 'science', 'ieee', 'okabeIto']).optional(),
  yCol: z.string().optional(),
  draft: z.string().optional(),
});

const agentSchema = z.object({
  goal: z.string().min(1),
  csv: z.string().optional(),
  claimToVerify: z.string().optional(),
  major: z.string().optional(),
});

const SAMPLE_SNAPSHOT: StudentSnapshot = {
  currentTerm: 3,
  constraints: [],
  program: {
    id: 'ynu-opto-2025',
    school: '示例高校',
    major: '光电信息科学与工程',
    grade: 2025,
    version: '2025.1',
    totalCredits: 12,
    durationTerms: 8,
    termLoad: {
      default: { min: 0, max: 16 },
      overrides: {},
    },
    modules: [
      {
        id: 'mod-core',
        code: 'CORE',
        name: '专业核心课程',
        requiredCredits: 9,
        selectRule: 'all',
      },
      {
        id: 'mod-ai4s',
        code: 'AI4S',
        name: '交叉科研与智能计算',
        requiredCredits: 3,
        selectRule: 'credits',
      },
    ],
    courses: [
      {
        id: 'math-101',
        code: 'MATH101',
        name: '高等数学 A',
        credits: 5,
        moduleId: 'mod-core',
        nature: 'required',
        offering: { pattern: 'autumn_only' },
      },
      {
        id: 'opt-201',
        code: 'OPT201',
        name: '物理光学',
        credits: 4,
        moduleId: 'mod-core',
        nature: 'required',
        offering: { pattern: 'autumn_only' },
      },
      {
        id: 'ai-301',
        code: 'AI301',
        name: '深度学习与科学计算',
        credits: 3,
        moduleId: 'mod-ai4s',
        nature: 'elective',
        offering: { pattern: 'every_term' },
      },
    ],
    prereqs: [
      {
        targetCourseId: 'opt-201',
        logic: 'AND',
        minCourses: 1,
        items: [{ courseId: 'math-101' }],
        allowConcurrent: false,
      },
      {
        targetCourseId: 'ai-301',
        logic: 'AND',
        minCourses: 1,
        items: [{ courseId: 'math-101' }],
        allowConcurrent: false,
      },
    ],
  },
  records: [
    {
      courseId: 'math-101',
      term: 1,
      status: 'passed',
      score: 91,
      creditsEarned: 5,
      attempt: 1,
    },
    {
      courseId: 'opt-201',
      term: 3,
      status: 'in_progress',
      attempt: 1,
    },
  ],
};

const SAMPLE_PLAN: Plan = {
  mode: 'compliance',
  generator: 'manual',
  items: [{ courseId: 'ai-301', term: 4, action: 'take' }],
};

export const researchRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>()
  .get('/health', (c) => {
    return c.json({
      ok: true,
      service: 'scholar-weave-api',
      features: ['agent-stream', 'arxiv-proxy', 'arxiv-pdf-proxy', 'react-tool-calling'],
      timestamp: new Date().toISOString(),
    });
  })
  .get('/demos', (c) => {
    const dedup = comparePaperVersions(DEMO_PAPER_V1, DEMO_PAPER_V7);
    const ocrPlan = planOcrPages(DEMO_SCANNED_PAGES);
    const textbookChunks = hierarchicalChunk('udl-541', DEMO_TEXTBOOK_EXCERPT);
    const refs = buildBidirectionalIndex(DEMO_PAPER_V7.text);
    const bilingual = alignBilingualParagraphs(DEMO_BILINGUAL_PAIRS.en, DEMO_BILINGUAL_PAIRS.zh);
    const graph = buildCitationGraph(DEMO_GRAPH_PAPERS);
    const viz = runVizCopilot(DEMO_ABLATION_CSV, { theme: 'nature', yCol: 'BLEU' });

    return c.json({
      ok: true,
      data: {
        papers: [DEMO_PAPER_V1, DEMO_PAPER_V7],
        dedup,
        ocrPlan,
        textbookChunksCount: textbookChunks.length,
        textbookSample: textbookChunks.slice(0, 3),
        refs,
        bilingual,
        graph,
        arxivCandidates: DEMO_ARXIV_CANDIDATES,
        ablationCsv: DEMO_ABLATION_CSV,
        viz,
      },
    });
  })
  .post('/dedup', validateJson(dedupSchema), (c) => {
    const body = c.req.valid('json');
    const result = comparePaperVersions(body.paperA, body.paperB);
    return c.json({ ok: true, data: result });
  })
  .post('/rag', validateJson(ragSchema), (c) => {
    const body = c.req.valid('json');
    const docs = body.documents?.length
      ? body.documents
      : [
          { id: DEMO_PAPER_V7.id, text: DEMO_PAPER_V7.text },
          { id: 'udl-541', text: DEMO_TEXTBOOK_EXCERPT },
        ];
    const allChunks = docs.flatMap((d) => hierarchicalChunk(d.id, d.text));
    const result = answerQuestionFromCorpus(allChunks, body.question, {
      paperId: body.paperId,
    });
    return c.json({ ok: true, data: result });
  })
  .post('/refs/jump', validateJson(refsSchema), (c) => {
    const body = c.req.valid('json');
    return c.json({ ok: true, data: buildBidirectionalIndex(body.text) });
  })
  .post('/arxiv/recommend', validateJson(arxivSchema), (c) => {
    const body = c.req.valid('json');
    const recs = scoreArxivRecommendations(DEMO_ARXIV_CANDIDATES, {
      query: body.query,
      major: body.major ?? '光电信息科学与工程',
      courseTopics: body.courseTopics ?? ['物理光学', '深度学习与科学计算'],
    });
    return c.json({ ok: true, data: recs });
  })
  .post('/viz', validateJson(vizSchema), (c) => {
    const body = c.req.valid('json');
    const viz = runVizCopilot(body.csv, {
      title: body.title,
      theme: body.theme,
      yCol: body.yCol,
    });
    const writingAudit = body.draft ? auditWritingDraft(body.draft) : null;
    return c.json({ ok: true, data: { ...viz, writingAudit } });
  })
  .get('/arxiv/search', async (c) => {
    const startedAt = Date.now();
    const q = (c.req.query('q') ?? '').replace(/\s+/g, ' ').trim().slice(0, 200).trim();
    const maxRaw = Number(c.req.query('max') ?? '10');
    const max = Number.isFinite(maxRaw) ? Math.min(Math.max(Math.floor(maxRaw), 1), 20) : 10;
    if (!q) {
      c.header('X-Duration-Ms', String(Date.now() - startedAt));
      return c.json({ ok: false, error: 'Missing query parameter q' }, 400);
    }
    const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(q)}&start=0&max_results=${max}&sortBy=relevance`;
    try {
      const upstream = await fetch(url, {
        signal: AbortSignal.timeout(12_000),
        headers: { 'User-Agent': 'ScholarWeave-Research-Agent/2.0' },
      });
      if (!upstream.ok) {
        c.header('X-Duration-Ms', String(Date.now() - startedAt));
        return c.json({ ok: false, error: `arXiv HTTP ${upstream.status}` }, 502);
      }
      const xml = await upstream.text();
      const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
      const data = entries
        .map((entry) => {
          const arxivId = (entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? '')
            .replace(/^https?:\/\/arxiv\.org\/abs\//i, '')
            .trim();
          const title = (entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '')
            .replace(/\s+/g, ' ')
            .trim();
          const abstract = (entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? '')
            .replace(/\s+/g, ' ')
            .trim();
          const year = Number(entry.match(/<published>(\d{4})/)?.[1] ?? new Date().getFullYear());
          const authors = Array.from(entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g))
            .map((m) => (m[1] ?? '').trim())
            .filter(Boolean)
            .slice(0, 6);
          const categories = Array.from(
            new Set(
              Array.from(entry.matchAll(/<category[^>]*term="([^"]+)"/g))
                .map((m) => m[1] ?? '')
                .filter(Boolean),
            ),
          ).slice(0, 4);
          return {
            arxivId,
            title,
            authors,
            year,
            abstract,
            categories,
            pdfUrl: `https://arxiv.org/pdf/${arxivId}.pdf`,
          };
        })
        .filter((item) => item.arxivId && item.title);
      c.header('X-Duration-Ms', String(Date.now() - startedAt));
      return c.json({ ok: true, query: q, count: data.length, data });
    } catch (err) {
      c.header('X-Duration-Ms', String(Date.now() - startedAt));
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return c.json(
        {
          ok: false,
          error: isTimeout
            ? 'arXiv upstream timed out'
            : err instanceof Error
              ? err.message
              : 'arXiv fetch failed',
        },
        isTimeout ? 504 : 502,
      );
    }
  })
  .post('/agent', validateJson(agentSchema), (c) => {
    const body = c.req.valid('json');
    const result = runResearchAgent(body.goal, {
      csv: body.csv,
      claimToVerify: body.claimToVerify,
      major: body.major,
    });
    return c.json({ ok: true, data: result });
  })
  .get('/academic-audit', (c) => {
    const audit = auditProgram(SAMPLE_SNAPSHOT, SAMPLE_PLAN);
    const validation = validate(SAMPLE_SNAPSHOT, SAMPLE_PLAN);
    return c.json({
      ok: true,
      data: {
        snapshot: SAMPLE_SNAPSHOT,
        plan: SAMPLE_PLAN,
        audit,
        validation,
      },
    });
  });
