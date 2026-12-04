import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_TEXTBOOK_EXCERPT,
  SEED_RESEARCH_ANTIBODIES,
  extractFiguresAndTables,
  extractOutlineTree,
  findDuplicateInLibrary,
  hierarchicalChunk,
  type DuplicateMatch,
  type ExtractedCaption,
  type HierarchicalChunk,
  type OutlineNode,
  type PdfPage,
  type ResearchAntibody,
} from '@scholarweave/research-engine';
import { deletePdfBinary, savePdfBinary } from './pdf-idb';

export interface WorkspacePaper {
  id: string;
  title: string;
  arxivId?: string;
  year?: number;
  pageCount: number;
  text: string;
  pages?: PdfPage[];
  outline: OutlineNode[];
  captions: ExtractedCaption[];
  chunks: HierarchicalChunk[];
  mathLines: number;
  ocrPagesRun: number;
  hasBinary: boolean;
  source: 'demo' | 'upload' | 'arxiv';
  addedAt: string;
}

export interface LlmConfig {
  mode: 'auto' | 'byok' | 'deterministic';
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface ResearchProfile {
  major: string;
  direction: string;
  courseTopics: string[];
}

export interface ServerLlmStatus {
  ready: boolean;
  model: string;
}

export interface PromptAuditRecord {
  id: string;
  timestamp: string;
  goal: string;
  mode: 'llm-grounded' | 'deterministic';
  modelUsed: string;
  systemPrompt: string;
  recalledAntibodies: ResearchAntibody[];
  plannedTools: string[];
  toolTrace: Array<{ phase: string; title: string; detail: string; passed?: boolean }>;
  groundednessScore: number;
  unverifiedNumbersBlocked: string[];
  latencyMs: number;
}

const STORAGE_KEYS = {
  papers: 'sw_workspace_papers_v2',
  antibodies: 'sw_immune_antibodies_v2',
  llm: 'sw_llm_config_v2',
  audits: 'sw_prompt_audits_v2',
  profile: 'sw_research_profile_v1',
};

const DEFAULT_LLM_CONFIG: LlmConfig = {
  mode: 'auto',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKey: '',
};

const DEFAULT_RESEARCH_PROFILE: ResearchProfile = {
  major: '光电信息科学与工程',
  direction: 'AI4S 智能科研与多模态光计算',
  courseTopics: ['物理光学', '深度学习与科学计算', '矩阵分析'],
};

function buildPagesFromText(fullText: string): PdfPage[] {
  return String(fullText || '')
    .split('\f')
    .map((pageText, idx) => ({
      num: idx + 1,
      text: pageText.trim(),
      lines: pageText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((str, lineIdx) => ({
          str,
          x: 40,
          y: Math.max(20, 760 - lineIdx * 18),
          w: 480,
          h: 14,
        })),
    }));
}

function makeSeedPaper(
  id: string,
  title: string,
  text: string,
  opts: { arxivId?: string; year?: number; pageCount?: number } = {},
): WorkspacePaper {
  const pages = buildPagesFromText(text);
  const chunks = hierarchicalChunk(id, text);
  return {
    id,
    title,
    arxivId: opts.arxivId,
    year: opts.year,
    pageCount: opts.pageCount ?? pages.length,
    text,
    pages,
    outline: extractOutlineTree(text),
    captions: extractFiguresAndTables(text),
    chunks,
    mathLines: chunks.filter((c) => c.hasMath).length,
    ocrPagesRun: 0,
    hasBinary: false,
    source: 'demo',
    addedAt: '2026-12-01T00:00:00Z',
  };
}

const SEED_PAPERS: WorkspacePaper[] = [
  makeSeedPaper(DEMO_PAPER_V7.id, 'Attention Is All You Need (v7)', DEMO_PAPER_V7.text, {
    arxivId: '1706.03762v7',
    year: 2017,
  }),
  makeSeedPaper(DEMO_PAPER_V1.id, 'Attention Is All You Need (v1)', DEMO_PAPER_V1.text, {
    arxivId: '1706.03762v1',
    year: 2017,
  }),
  makeSeedPaper('udl-541', 'Understanding Deep Learning (541p 教材节选)', DEMO_TEXTBOOK_EXCERPT, {
    arxivId: '2312.00001',
    year: 2023,
    pageCount: 541,
  }),
];

function safeReadJson<T>(key: string, fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, val: unknown): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore quota errors cleanly
  }
}

interface WorkspaceContextValue {
  papers: WorkspacePaper[];
  activePaperId: string;
  activePaper: WorkspacePaper;
  allChunks: HierarchicalChunk[];
  setActivePaperId: (id: string) => void;
  addPaper: (
    paper: Omit<WorkspacePaper, 'outline' | 'captions' | 'chunks' | 'addedAt'>,
    binary?: ArrayBuffer,
  ) => Promise<{ paper: WorkspacePaper; duplicate: DuplicateMatch | null }>;
  removePaper: (id: string) => Promise<void>;
  antibodies: ResearchAntibody[];
  addAntibody: (ab: ResearchAntibody) => void;
  removeAntibody: (id: string) => void;
  resetAntibodies: () => void;
  llmConfig: LlmConfig;
  setLlmConfig: (cfg: LlmConfig) => void;
  serverLlm: ServerLlmStatus;
  researchProfile: ResearchProfile;
  setResearchProfile: (next: ResearchProfile) => void;
  auditLogs: PromptAuditRecord[];
  appendAuditLog: (record: PromptAuditRecord) => void;
  clearAuditLogs: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [papers, setPapers] = useState<WorkspacePaper[]>(() => {
    const saved = safeReadJson<WorkspacePaper[]>(STORAGE_KEYS.papers, []);
    return saved.length > 0 ? saved : SEED_PAPERS;
  });
  const [activePaperId, setActivePaperId] = useState<string>(() => papers[0]?.id ?? DEMO_PAPER_V7.id);
  const [antibodies, setAntibodies] = useState<ResearchAntibody[]>(() => {
    const saved = safeReadJson<ResearchAntibody[]>(STORAGE_KEYS.antibodies, []);
    return saved.length > 0 ? saved : SEED_RESEARCH_ANTIBODIES;
  });
  const [llmConfig, setLlmConfigState] = useState<LlmConfig>(() =>
    safeReadJson<LlmConfig>(STORAGE_KEYS.llm, DEFAULT_LLM_CONFIG),
  );
  const [serverLlm, setServerLlm] = useState<ServerLlmStatus>({
    ready: false,
    model: 'Deepseek-v4-flash',
  });
  const [researchProfile, setResearchProfileState] = useState<ResearchProfile>(() => {
    const saved = safeReadJson<Partial<ResearchProfile> | null>(STORAGE_KEYS.profile, null);
    if (!saved || typeof saved.major !== 'string') return DEFAULT_RESEARCH_PROFILE;
    return {
      major: saved.major.trim() || DEFAULT_RESEARCH_PROFILE.major,
      direction:
        typeof saved.direction === 'string' && saved.direction.trim()
          ? saved.direction.trim()
          : DEFAULT_RESEARCH_PROFILE.direction,
      courseTopics: Array.isArray(saved.courseTopics)
        ? saved.courseTopics.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        : DEFAULT_RESEARCH_PROFILE.courseTopics,
    };
  });
  const [auditLogs, setAuditLogs] = useState<PromptAuditRecord[]>(() =>
    safeReadJson<PromptAuditRecord[]>(STORAGE_KEYS.audits, []),
  );

  useEffect(() => {
    let cancelled = false;
    async function probeServerLlm() {
      try {
        const resp = await fetch('/api/research/health');
        if (!resp.ok) return;
        const data = (await resp.json()) as {
          defaultLlmConfigured?: boolean;
          defaultModel?: string;
        };
        if (!cancelled && data.defaultLlmConfigured) {
          setServerLlm({
            ready: true,
            model: data.defaultModel || 'Deepseek-v4-flash',
          });
        }
      } catch {
        // Offline / local unit test fallback
      }
    }
    void probeServerLlm();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // Persist lightweight metadata (strip huge raw pages lines for localStorage safety)
    const compact = papers.slice(0, 12).map((p) => ({
      ...p,
      text: p.text.slice(0, 60_000),
      pages: p.pages ? p.pages.slice(0, 30) : undefined,
      chunks: p.chunks.slice(0, 120),
    }));
    safeWriteJson(STORAGE_KEYS.papers, compact);
  }, [papers]);

  useEffect(() => {
    safeWriteJson(STORAGE_KEYS.antibodies, antibodies);
  }, [antibodies]);

  useEffect(() => {
    safeWriteJson(STORAGE_KEYS.llm, llmConfig);
  }, [llmConfig]);

  useEffect(() => {
    safeWriteJson(STORAGE_KEYS.profile, researchProfile);
  }, [researchProfile]);

  useEffect(() => {
    safeWriteJson(STORAGE_KEYS.audits, auditLogs.slice(0, 40));
  }, [auditLogs]);

  const activePaper = useMemo(
    () => papers.find((p) => p.id === activePaperId) ?? papers[0] ?? SEED_PAPERS[0]!,
    [papers, activePaperId],
  );

  const allChunks = useMemo(() => papers.flatMap((p) => p.chunks), [papers]);

  async function addPaper(
    input: Omit<WorkspacePaper, 'outline' | 'captions' | 'chunks' | 'addedAt'>,
    binary?: ArrayBuffer,
  ): Promise<{ paper: WorkspacePaper; duplicate: DuplicateMatch | null }> {
    const chunks = hierarchicalChunk(input.id, input.text);
    const fullPaper: WorkspacePaper = {
      ...input,
      pages: input.pages ?? buildPagesFromText(input.text),
      outline: extractOutlineTree(input.text),
      captions: extractFiguresAndTables(input.text),
      chunks,
      addedAt: new Date().toISOString(),
    };

    const duplicate = findDuplicateInLibrary(
      { id: fullPaper.id, title: fullPaper.title, arxivId: fullPaper.arxivId, text: fullPaper.text },
      papers.map((p) => ({ id: p.id, title: p.title, arxivId: p.arxivId, text: p.text })),
    );

    if (binary) {
      await savePdfBinary(fullPaper.id, binary);
    }

    setPapers((prev) => [fullPaper, ...prev.filter((p) => p.id !== fullPaper.id)]);
    setActivePaperId(fullPaper.id);
    return { paper: fullPaper, duplicate };
  }

  async function removePaper(id: string): Promise<void> {
    await deletePdfBinary(id);
    setPapers((prev) => {
      const next = prev.filter((p) => p.id !== id);
      return next.length > 0 ? next : SEED_PAPERS;
    });
  }

  function addAntibody(ab: ResearchAntibody) {
    setAntibodies((prev) => [ab, ...prev.filter((item) => item.id !== ab.id)]);
  }

  function removeAntibody(id: string) {
    setAntibodies((prev) => prev.filter((item) => item.id !== id));
  }

  function resetAntibodies() {
    setAntibodies(SEED_RESEARCH_ANTIBODIES);
  }

  function setLlmConfig(cfg: LlmConfig) {
    setLlmConfigState(cfg);
  }

  function setResearchProfile(next: ResearchProfile) {
    setResearchProfileState(next);
  }

  function appendAuditLog(record: PromptAuditRecord) {
    setAuditLogs((prev) => [record, ...prev].slice(0, 40));
  }

  function clearAuditLogs() {
    setAuditLogs([]);
  }

  const value: WorkspaceContextValue = {
    papers,
    activePaperId: activePaper.id,
    activePaper,
    allChunks,
    setActivePaperId,
    addPaper,
    removePaper,
    antibodies,
    addAntibody,
    removeAntibody,
    resetAntibodies,
    llmConfig,
    setLlmConfig,
    serverLlm,
    researchProfile,
    setResearchProfile,
    auditLogs,
    appendAuditLog,
    clearAuditLogs,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}
