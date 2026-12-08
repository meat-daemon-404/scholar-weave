import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_TEXTBOOK_EXCERPT,
  SEED_RESEARCH_ANTIBODIES,
  buildChunkSearchIndex,
  computePaperFingerprint,
  extractFiguresAndTables,
  extractOutlineTree,
  hierarchicalChunk,
  searchChunksIndexed,
  type ChunkSearchIndex,
  type DuplicateMatch,
  type ExtractedCaption,
  type HierarchicalChunk,
  type OutlineNode,
  type PaperFingerprint,
  type PdfPage,
  type ResearchAntibody,
} from '@scholarweave/research-engine';
import {
  deletePaperAll,
  loadPaperMetaList,
  loadPaperPages,
  savePaperColdHot,
} from './pdf-idb';
import { analyzePaperInWorker } from './research-worker-client';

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
  fingerprint?: PaperFingerprint;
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
  temperature?: number;
  enableReAct?: boolean;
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

export interface CitationTarget {
  paperId: string;
  page: number;
  snippet: string;
}

export type StudioTab = 'reader' | 'dedup' | 'graph' | 'viz' | 'audit';
export type AuditSubTab = 'audit' | 'immune' | 'llm' | 'profile';

export interface PromptAuditRecord {
  id: string;
  timestamp: string;
  goal: string;
  mode: 'llm-grounded' | 'deterministic';
  modelUsed: string;
  systemPrompt: string;
  reasoningText?: string;
  recalledAntibodies: ResearchAntibody[];
  plannedTools: string[];
  toolTrace: Array<{ phase: string; title: string; detail: string; passed?: boolean }>;
  groundednessScore: number;
  unverifiedNumbersBlocked: string[];
  unverifiedCitationsBlocked?: string[];
  latencyMs: number;
}

const STORAGE_KEYS = {
  manifest: 'sw_workspace_manifest_v3',
  antibodies: 'sw_immune_antibodies_v2',
  llm: 'sw_llm_config_v2',
  audits: 'sw_prompt_audits_v2',
  profile: 'sw_research_profile_v1',
};

const DEFAULT_LLM_CONFIG: LlmConfig = {
  mode: 'auto',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-flash',
  apiKey: '',
  temperature: 0.2,
  enableReAct: true,
};

const LEGACY_DEPRECATED_MODELS = new Set([
  'deepseek-chat',
  'deepseek-reasoner',
  'gpt-4o',
  'gpt-4o-mini',
  'qwen-plus',
  'glm-4-flash',
]);

function loadInitialLlmConfig(): LlmConfig {
  const saved = safeReadJson<Partial<LlmConfig> | null>(STORAGE_KEYS.llm, null);
  if (!saved || typeof saved !== 'object') return DEFAULT_LLM_CONFIG;

  const apiKey = typeof saved.apiKey === 'string' ? saved.apiKey : '';
  const hasKey = apiKey.trim().length > 0;
  const rawModel = typeof saved.model === 'string' ? saved.model.trim() : '';
  const rawBaseUrl = typeof saved.baseUrl === 'string' ? saved.baseUrl.trim() : '';

  // Auto-upgrade legacy deprecated 2024 presets when no custom key is stored
  const isLegacyDefault = !hasKey && (!rawModel || LEGACY_DEPRECATED_MODELS.has(rawModel));
  const mode: LlmConfig['mode'] =
    saved.mode === 'deterministic'
      ? 'deterministic'
      : saved.mode === 'byok' || (hasKey && saved.mode === 'auto')
        ? 'byok'
        : 'auto';

  const temperature =
    typeof saved.temperature === 'number' && Number.isFinite(saved.temperature)
      ? Math.min(Math.max(saved.temperature, 0), 1)
      : DEFAULT_LLM_CONFIG.temperature;
  const enableReAct = typeof saved.enableReAct === 'boolean' ? saved.enableReAct : true;

  return {
    mode,
    baseUrl: isLegacyDefault
      ? DEFAULT_LLM_CONFIG.baseUrl
      : rawBaseUrl || DEFAULT_LLM_CONFIG.baseUrl,
    model: isLegacyDefault ? DEFAULT_LLM_CONFIG.model : rawModel || DEFAULT_LLM_CONFIG.model,
    apiKey,
    temperature,
    enableReAct,
  };
}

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
    fingerprint: computePaperFingerprint(title, text, opts.arxivId),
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

export interface LibraryContextValue {
  papers: WorkspacePaper[];
  activePaperId: string;
  activePaper: WorkspacePaper;
  allChunks: HierarchicalChunk[];
  chunkIndex: ChunkSearchIndex;
  selectedPaperIds: string[];
  selectedChunks: HierarchicalChunk[];
  searchSelectedChunks: (query: string, topK?: number) => ReturnType<typeof searchChunksIndexed>;
  togglePaperSelection: (id: string) => void;
  setActivePaperId: (id: string) => void;
  addPaper: (
    paper: Omit<WorkspacePaper, 'outline' | 'captions' | 'chunks' | 'addedAt'>,
    binary?: ArrayBuffer,
  ) => Promise<{ paper: WorkspacePaper; duplicate: DuplicateMatch | null }>;
  removePaper: (id: string) => Promise<void>;
}

export interface StudioUiContextValue {
  activeCitationTarget: CitationTarget | null;
  setActiveCitationTarget: (target: CitationTarget | null) => void;
  openCitationInReader: (target: CitationTarget) => void;
  studioTab: StudioTab | null;
  setStudioTab: (tab: StudioTab | null) => void;
  auditSubTab: AuditSubTab;
  setAuditSubTab: (tab: AuditSubTab) => void;
  openModelSettings: () => void;
  studioExpanded: boolean;
  setStudioExpanded: (expanded: boolean) => void;
}

export interface RuntimeContextValue {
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

export type WorkspaceContextValue = LibraryContextValue &
  StudioUiContextValue &
  RuntimeContextValue;

const LibraryContext = createContext<LibraryContextValue | null>(null);
const StudioUiContext = createContext<StudioUiContextValue | null>(null);
const RuntimeContext = createContext<RuntimeContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [papers, setPapers] = useState<WorkspacePaper[]>(SEED_PAPERS);
  const [selectedPaperIds, setSelectedPaperIds] = useState<string[]>(() =>
    SEED_PAPERS.map((p) => p.id),
  );
  const [activePaperId, setActivePaperId] = useState<string>(DEMO_PAPER_V7.id);
  const [activeCitationTarget, setActiveCitationTarget] = useState<CitationTarget | null>(null);
  const [studioTab, setStudioTab] = useState<StudioTab | null>(null);
  const [auditSubTab, setAuditSubTab] = useState<AuditSubTab>('audit');
  const [studioExpanded, setStudioExpanded] = useState(false);

  const hydratedRef = useRef(false);

  const [antibodies, setAntibodies] = useState<ResearchAntibody[]>(() => {
    const saved = safeReadJson<ResearchAntibody[]>(STORAGE_KEYS.antibodies, []);
    return saved.length > 0 ? saved : SEED_RESEARCH_ANTIBODIES;
  });
  const [llmConfig, setLlmConfigState] = useState<LlmConfig>(loadInitialLlmConfig);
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

  // Hydrate hot-path metadata from IndexedDB v3 (zero heavy pages[] eager load)
  useEffect(() => {
    let cancelled = false;
    async function hydrateFromIdb() {
      try {
        const stored = await loadPaperMetaList<WorkspacePaper>();
        if (cancelled) return;
        if (stored.length > 0) {
          const sorted = stored
            .slice()
            .sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''));
          setPapers(sorted);
          setSelectedPaperIds(sorted.map((p) => p.id));
          setActivePaperId(sorted[0]?.id ?? DEMO_PAPER_V7.id);
        }
      } finally {
        if (!cancelled) {
          hydratedRef.current = true;
        }
      }
    }
    void hydrateFromIdb();
    return () => {
      cancelled = true;
    };
  }, []);

  // Probe server-side default DeepSeek model health once on mount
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

  // Only write lightweight manifest (<5 KB) to localStorage after hydration barrier
  useEffect(() => {
    if (!hydratedRef.current) return;
    const manifest = papers.map((p) => ({
      id: p.id,
      title: p.title,
      arxivId: p.arxivId,
      year: p.year,
      pageCount: p.pageCount,
      hasBinary: p.hasBinary,
      source: p.source,
      addedAt: p.addedAt,
    }));
    safeWriteJson(STORAGE_KEYS.manifest, manifest);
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

  // Lazy-load cold pages[] & full text from IDB v3 LRU when opening an active paper
  const activePaperHasPages = Boolean(activePaper.pages && activePaper.pages.length > 0);
  useEffect(() => {
    if (activePaperHasPages) return;
    let cancelled = false;
    void loadPaperPages(activePaper.id).then((cold) => {
      if (cancelled || !cold) return;
      setPapers((prev) =>
        prev.map((p) =>
          p.id === cold.id ? { ...p, text: cold.text, pages: cold.pages } : p,
        ),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [activePaper.id, activePaperHasPages]);

  const allChunks = useMemo(() => papers.flatMap((p) => p.chunks), [papers]);

  const chunkIndex = useMemo(() => buildChunkSearchIndex(allChunks), [allChunks]);

  const selectedChunks = useMemo(() => {
    const selectedSet = new Set(selectedPaperIds);
    const scoped = papers.filter((p) => selectedSet.has(p.id));
    return (scoped.length > 0 ? scoped : papers).flatMap((p) => p.chunks);
  }, [papers, selectedPaperIds]);

  const searchSelectedChunks = useCallback(
    (query: string, topK = 5) =>
      searchChunksIndexed(chunkIndex, query, {
        topK,
        paperIds: selectedPaperIds.length > 0 ? selectedPaperIds : undefined,
      }),
    [chunkIndex, selectedPaperIds],
  );

  const papersRef = useRef(papers);
  useEffect(() => {
    papersRef.current = papers;
  }, [papers]);

  const togglePaperSelection = useCallback((id: string) => {
    setSelectedPaperIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }, []);

  const openCitationInReader = useCallback((target: CitationTarget) => {
    setActivePaperId(target.paperId);
    setActiveCitationTarget(target);
    setStudioTab('reader');
  }, []);

  const addPaper = useCallback(
    async (
      input: Omit<WorkspacePaper, 'outline' | 'captions' | 'chunks' | 'addedAt'>,
      binary?: ArrayBuffer,
    ): Promise<{ paper: WorkspacePaper; duplicate: DuplicateMatch | null }> => {
      const analyzed = await analyzePaperInWorker(
        { id: input.id, title: input.title, arxivId: input.arxivId, text: input.text },
        papersRef.current.map((p) => ({
          id: p.id,
          title: p.title,
          arxivId: p.arxivId,
          text: p.text,
          fingerprint: p.fingerprint,
        })),
      );

      const fullPaper: WorkspacePaper = {
        ...input,
        pages: input.pages ?? buildPagesFromText(input.text),
        outline: analyzed.outline,
        captions: analyzed.captions,
        chunks: analyzed.chunks,
        fingerprint: analyzed.fingerprint,
        addedAt: new Date().toISOString(),
      };

      await savePaperColdHot(fullPaper, binary);

      hydratedRef.current = true;
      setPapers((prev) => [fullPaper, ...prev.filter((p) => p.id !== fullPaper.id)]);
      setSelectedPaperIds((prev) =>
        prev.includes(fullPaper.id) ? prev : [fullPaper.id, ...prev],
      );
      setActivePaperId(fullPaper.id);
      return { paper: fullPaper, duplicate: analyzed.duplicate };
    },
    [],
  );

  const removePaper = useCallback(async (id: string): Promise<void> => {
    await deletePaperAll(id);
    setPapers((prev) => {
      const next = prev.filter((p) => p.id !== id);
      return next.length > 0 ? next : SEED_PAPERS;
    });
    setSelectedPaperIds((prev) => prev.filter((item) => item !== id));
  }, []);

  const addAntibody = useCallback((ab: ResearchAntibody) => {
    setAntibodies((prev) => [ab, ...prev.filter((item) => item.id !== ab.id)]);
  }, []);

  const removeAntibody = useCallback((id: string) => {
    setAntibodies((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const resetAntibodies = useCallback(() => {
    setAntibodies(SEED_RESEARCH_ANTIBODIES);
  }, []);

  const setLlmConfig = useCallback((cfg: LlmConfig) => {
    setLlmConfigState(cfg);
  }, []);

  const setResearchProfile = useCallback((next: ResearchProfile) => {
    setResearchProfileState(next);
  }, []);

  const appendAuditLog = useCallback((record: PromptAuditRecord) => {
    setAuditLogs((prev) => [record, ...prev].slice(0, 40));
  }, []);

  const clearAuditLogs = useCallback(() => {
    setAuditLogs([]);
  }, []);

  const openModelSettings = useCallback(() => {
    setAuditSubTab('llm');
    setStudioTab('audit');
  }, []);

  const libraryValue = useMemo<LibraryContextValue>(
    () => ({
      papers,
      activePaperId: activePaper.id,
      activePaper,
      allChunks,
      chunkIndex,
      selectedPaperIds,
      selectedChunks,
      searchSelectedChunks,
      togglePaperSelection,
      setActivePaperId,
      addPaper,
      removePaper,
    }),
    [
      papers,
      activePaper,
      allChunks,
      chunkIndex,
      selectedPaperIds,
      selectedChunks,
      searchSelectedChunks,
      togglePaperSelection,
      addPaper,
      removePaper,
    ],
  );

  const studioUiValue = useMemo<StudioUiContextValue>(
    () => ({
      activeCitationTarget,
      setActiveCitationTarget,
      openCitationInReader,
      studioTab,
      setStudioTab,
      auditSubTab,
      setAuditSubTab,
      openModelSettings,
      studioExpanded,
      setStudioExpanded,
    }),
    [
      activeCitationTarget,
      openCitationInReader,
      studioTab,
      auditSubTab,
      openModelSettings,
      studioExpanded,
    ],
  );

  const runtimeValue = useMemo<RuntimeContextValue>(
    () => ({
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
    }),
    [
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
    ],
  );

  return (
    <LibraryContext.Provider value={libraryValue}>
      <StudioUiContext.Provider value={studioUiValue}>
        <RuntimeContext.Provider value={runtimeValue}>{children}</RuntimeContext.Provider>
      </StudioUiContext.Provider>
    </LibraryContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useLibrary(): LibraryContextValue {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error('useLibrary must be used inside WorkspaceProvider');
  return ctx;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useStudioUi(): StudioUiContextValue {
  const ctx = useContext(StudioUiContext);
  if (!ctx) throw new Error('useStudioUi must be used inside WorkspaceProvider');
  return ctx;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useRuntime(): RuntimeContextValue {
  const ctx = useContext(RuntimeContext);
  if (!ctx) throw new Error('useRuntime must be used inside WorkspaceProvider');
  return ctx;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useWorkspace(): WorkspaceContextValue {
  const library = useLibrary();
  const studioUi = useStudioUi();
  const runtime = useRuntime();
  return useMemo(
    () => ({ ...library, ...studioUi, ...runtime }),
    [library, studioUi, runtime],
  );
}
