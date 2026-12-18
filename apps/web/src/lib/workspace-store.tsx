import type { ServiceIssue } from './model-service';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
  type SetStateAction,
} from 'react';
import {
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_TEXTBOOK_EXCERPT,
  SEED_RESEARCH_ANTIBODIES,
  buildChunkSearchIndex,
  compareFingerprints,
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
  pdfDigest,
  setArchived,
  loadPaperMetaList,
  loadPaperPages,
  savePaperColdHot,
} from './pdf-idb';
import { analyzePaperInWorker } from './research-worker-client';
import { comparisonExcerpts } from './inspect-paper';
import { failedOcr, finishPendingOcr } from './pending-ocr';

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
  archived?: boolean;
  sha256?: string;
}

export type WorkspacePaperInput = Omit<
  WorkspacePaper,
  'outline' | 'captions' | 'chunks' | 'addedAt'
> & { outline?: OutlineNode[] };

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

type Delivery = {
  model?: string;
  state: 'complete' | 'failed' | 'available';
  issue?: ServiceIssue;
};
export interface ServerLlmStatus {
  ready: boolean;
  model: string;
}

export interface CitationTarget {
  tableReading?: { location: string; context: string; value: string };
  /** Consecutive original lines supplied by the bibliography parser. */
  referenceLines?: string[];
  /** Optional same-line context disambiguates a repeated value on one page. */
  anchorLine?: string;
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
  fallbackFrom?: string;
  systemPrompt: string;
  reasoningText?: string;
  recalledAntibodies: ResearchAntibody[];
  plannedTools: string[];
  toolTrace: Array<{ phase: string; title: string; detail: string; passed?: boolean }>;
  groundednessScore: number;
  isolatedDraft?: string;
  memoryEnabled?: boolean;
  evidenceStatus?: string;
  unverifiedNumbersBlocked: string[];
  unverifiedCitationsBlocked?: string[];
  latencyMs: number;
  delivery?: 'complete' | 'failed' | 'cancelled' | 'cooldown';
  firstTextMs?: number;
  candidateCount?: number;
  citedSources?: number;
  resolvedSources?: number;
}

const STORAGE_KEYS = {
  selection: 'sw_selected_sources_v1',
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
  // Append reader targets without renumbering the six existing passages.
  // Only an explicit within-paper comparison retrieves these transcriptions.
  const pages = buildPagesFromText(
    id === DEMO_PAPER_V7.id ? [text, ...comparisonExcerpts].join('\f') : text,
  );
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
  makeSeedPaper(DEMO_PAPER_V7.id, '示例节选 · Attention Is All You Need (v7)', DEMO_PAPER_V7.text, {
    arxivId: '1706.03762v7',
    year: 2017,
  }),
  makeSeedPaper(DEMO_PAPER_V1.id, '示例节选 · Attention Is All You Need (v1)', DEMO_PAPER_V1.text, {
    arxivId: '1706.03762v1',
    year: 2017,
  }),
  makeSeedPaper('udl-541', 'Understanding Deep Learning (541p 教材节选)', DEMO_TEXTBOOK_EXCERPT, {
    year: 2023,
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
  searchSelectedChunks: (
    query: string,
    topK?: number,
    paperId?: string,
  ) => ReturnType<typeof searchChunksIndexed>;
  togglePaperSelection: (id: string) => void;
  selectPapers: (ids: string[], selected: boolean) => void;
  setActivePaperId: (id: string) => void;
  addPaper: (
    paper: WorkspacePaperInput,
    binary?: ArrayBuffer,
  ) => Promise<{ paper: WorkspacePaper; duplicate: DuplicateMatch | null }>;
  removePaper: (id: string) => Promise<void>;
  archivedPapers: WorkspacePaper[];
  restorePaper: (id: string) => Promise<void>;
}

export interface StudioUiContextValue {
  activeCitationTarget: CitationTarget | null;
  setActiveCitationTarget: (target: CitationTarget | null) => void;
  openCitationInReader: (target: CitationTarget) => void;
  comparison?: [string, string];
  setComparison: (pair: [string, string] | undefined) => void;
  studioTab: StudioTab | null;
  setStudioTab: (tab: StudioTab | null) => void;
  auditSubTab: AuditSubTab;
  setAuditSubTab: (tab: AuditSubTab) => void;
  selectedAuditId: string | null;
  setSelectedAuditId: (id: string | null) => void;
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
  delivery: Delivery | null;
  setDelivery: (value: Delivery) => void;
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

// Keep a lightweight projection, never old paper objects with hydrated pages.
// Immutable chunk arrays change on import/OCR, but not on cold page reads.
function projectChunks(papers: WorkspacePaper[]) {
  return papers.map(({ id, chunks }) => ({ id, chunks }));
}

function updateLibrary(
  previous: { papers: WorkspacePaper[]; groups: ReturnType<typeof projectChunks> },
  update: SetStateAction<WorkspacePaper[]>,
) {
  const papers = typeof update === 'function' ? update(previous.papers) : update;
  if (papers === previous.papers) return previous;
  const { groups } = previous;
  const unchanged =
    papers.length === groups.length &&
    papers.every((p, i) => p.id === groups[i]?.id && p.chunks === groups[i]?.chunks);
  return { papers, groups: unchanged ? groups : projectChunks(papers) };
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [archivedPapers, setArchivedPapers] = useState<WorkspacePaper[]>([]);
  const [{ papers, groups }, setPapers] = useReducer(updateLibrary, SEED_PAPERS, (initial) => ({
    papers: initial,
    groups: projectChunks(initial),
  }));
  const [selectedPaperIds, setSelectedPaperIds] = useState<string[]>(() =>
    safeReadJson<string[]>(
      STORAGE_KEYS.selection,
      SEED_PAPERS.map((p) => p.id),
    ).filter((id) => SEED_PAPERS.some((p) => p.id === id)),
  );
  const [activePaperId, setActivePaperId] = useState<string>(DEMO_PAPER_V7.id);
  const [activeCitationTarget, setActiveCitationTarget] = useState<CitationTarget | null>(null);
  const [comparison, setComparison] = useState<[string, string]>();
  const [studioTab, setStudioTab] = useState<StudioTab | null>(null);
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);
  const [auditSubTab, setAuditSubTab] = useState<AuditSubTab>('audit');
  const [studioExpanded, setStudioExpanded] = useState(false);

  const hydratedRef = useRef(false);

  const [antibodies, setAntibodies] = useState<ResearchAntibody[]>(() => {
    const saved = safeReadJson<ResearchAntibody[] | null>(STORAGE_KEYS.antibodies, null);
    // An empty list is a deliberate deletion, not a first visit.
    return Array.isArray(saved) ? saved : SEED_RESEARCH_ANTIBODIES;
  });
  const [llmConfig, setLlmConfigState] = useState<LlmConfig>(loadInitialLlmConfig);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  useEffect(() => {
    const until = delivery?.issue?.until;
    if (!until) return;
    const timer = window.setTimeout(
      () => setDelivery((current) => (current === delivery ? { state: 'available' } : current)),
      Math.max(0, until - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [delivery]);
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
        ? saved.courseTopics.filter(
            (t): t is string => typeof t === 'string' && t.trim().length > 0,
          )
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
        const live = stored.filter((p) => !p.archived && p.source !== 'demo');
        setArchivedPapers(stored.filter((p) => p.archived));
        if (live.length > 0) {
          const sorted = live
            .slice()
            .sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''));
          setPapers(sorted);
          const saved = safeReadJson<string[] | null>(STORAGE_KEYS.selection, null);
          setSelectedPaperIds(
            sorted.map((p) => p.id).filter((id) => saved === null || saved.includes(id)),
          );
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

  useEffect(() => {
    if (hydratedRef.current) safeWriteJson(STORAGE_KEYS.selection, selectedPaperIds);
  }, [selectedPaperIds]);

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
  const pendingOcr = papers.findLast(
    (p) => p.hasBinary && p.pages?.some((page) => page.ocrStatus === 'pending'),
  );
  useEffect(() => {
    if (!pendingOcr) return;
    const task = new AbortController();
    void finishPendingOcr(pendingOcr, task.signal)
      .catch(() => failedOcr(pendingOcr))
      .then((result) => {
        if (task.signal.aborted) return;
        setPapers((prev) => prev.map((p) => (p === pendingOcr ? result : p)));
      });
    return () => task.abort();
  }, [pendingOcr]);

  useEffect(() => {
    if (activePaperHasPages) return;
    let cancelled = false;
    void loadPaperPages(activePaper.id).then((cold) => {
      if (cancelled || !cold) return;
      setPapers((prev) =>
        prev.map((p) => (p.id === cold.id ? { ...p, text: cold.text, pages: cold.pages } : p)),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [activePaper.id, activePaperHasPages]);

  const allChunks = useMemo(() => groups.flatMap((p) => p.chunks), [groups]);

  const chunkIndex = useMemo(() => buildChunkSearchIndex(allChunks), [allChunks]);

  const selectedChunks = useMemo(() => {
    const selectedSet = new Set(selectedPaperIds);
    const scoped = groups.filter((p) => selectedSet.has(p.id));
    return scoped.flatMap((p) => p.chunks);
  }, [groups, selectedPaperIds]);

  const searchSelectedChunks = useCallback(
    (query: string, topK = 5, paperId?: string) =>
      selectedPaperIds.length === 0
        ? []
        : searchChunksIndexed(chunkIndex, query, {
            topK,
            paperIds: selectedPaperIds,
            paperId,
          }),
    [chunkIndex, selectedPaperIds],
  );

  const papersRef = useRef(papers);
  useEffect(() => {
    papersRef.current = papers;
  }, [papers]);

  const selectPapers = useCallback((ids: string[], selected: boolean) => {
    const scope = new Set(ids);
    setSelectedPaperIds((prev) =>
      selected ? [...new Set([...prev, ...scope])] : prev.filter((id) => !scope.has(id)),
    );
  }, []);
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
      input: WorkspacePaperInput,
      binary?: ArrayBuffer,
    ): Promise<{ paper: WorkspacePaper; duplicate: DuplicateMatch | null }> => {
      const sha256 = binary ? await pdfDigest(binary) : undefined;
      const updating = papersRef.current.some((p) => p.id === input.id && p.source !== 'demo');
      const library = papersRef.current.filter((p) => p.source !== 'demo' && p.id !== input.id);
      const fp = computePaperFingerprint(input.title, input.text, input.arxivId);
      const existing = await Promise.all(
        library.map(async (p) => {
          let text = p.text;
          if (!p.pages && p.fingerprint) {
            const match = compareFingerprints(fp, p.fingerprint);
            const sameBase = fp.arxivBase && fp.arxivBase === p.fingerprint.arxivBase;
            if (
              (sha256 && sha256 === p.sha256) ||
              sameBase ||
              match.sketchJaccard >= 0.25 ||
              match.simhashSim >= 0.72 ||
              fp.titleNorm === p.fingerprint.titleNorm ||
              fp.textLength <= 3000
            ) {
              text = (await loadPaperPages(p.id))?.text ?? text;
            }
          }
          return {
            id: p.id,
            title: p.title,
            arxivId: p.arxivId,
            text,
            fingerprint: p.fingerprint,
            hasBinary: p.hasBinary,
          };
        }),
      );
      const analyzed = await analyzePaperInWorker(
        {
          id: input.id,
          title: input.title,
          arxivId: input.arxivId,
          text: input.text,
          hasBinary: input.hasBinary,
        },
        existing,
      );
      if (
        analyzed.duplicate &&
        input.hasBinary &&
        !library.find((p) => p.id === analyzed.duplicate?.existingId)?.hasBinary
      ) {
        analyzed.duplicate.diff.recommendedKeepId = input.id;
      }
      const fullPaper: WorkspacePaper = {
        ...input,
        sha256,
        pages: input.pages ?? buildPagesFromText(input.text),
        outline: input.outline?.length ? input.outline : analyzed.outline,
        captions: analyzed.captions,
        chunks: analyzed.chunks,
        fingerprint: analyzed.fingerprint,
        addedAt: new Date().toISOString(),
      };

      await savePaperColdHot(fullPaper, binary);

      hydratedRef.current = true;
      const merge = (prev: WorkspacePaper[]) => [
        fullPaper,
        ...prev.filter((p) => p.source !== 'demo' && p.id !== fullPaper.id),
      ];
      papersRef.current = merge(papersRef.current);
      setPapers(merge);
      setArchivedPapers((prev) => prev.filter((p) => p.id !== fullPaper.id));
      setSelectedPaperIds((prev) =>
        updating
          ? prev
          : [
              fullPaper.id,
              ...prev.filter((id) => id !== fullPaper.id && !SEED_PAPERS.some((p) => p.id === id)),
            ],
      );
      setActivePaperId(fullPaper.id);
      return { paper: fullPaper, duplicate: analyzed.duplicate };
    },
    [],
  );

  const removePaper = useCallback(async (id: string): Promise<void> => {
    const removed = papersRef.current.find((p) => p.id === id);
    if (!removed) return;
    if (removed.source !== 'demo') {
      await setArchived(id, true);
      setArchivedPapers((items) => [
        { ...removed, pages: undefined, text: removed.text.slice(0, 600), archived: true },
        ...items,
      ]);
    }
    setPapers((prev) => {
      const next = prev.filter((p) => p.id !== id);
      return next.length > 0 ? next : SEED_PAPERS;
    });
    setSelectedPaperIds((prev) => prev.filter((item) => item !== id));
  }, []);

  const restorePaper = useCallback(
    async (id: string) => {
      const paper = archivedPapers.find((p) => p.id === id);
      if (!paper) return;
      await setArchived(id, false);
      setPapers((prev) => [
        { ...paper, archived: false },
        ...prev.filter((p) => p.source !== 'demo' && p.id !== id),
      ]);
      setArchivedPapers((prev) => prev.filter((p) => p.id !== id));
      setSelectedPaperIds((prev) => prev.filter((item) => !SEED_PAPERS.some((p) => p.id === item)));
      setActivePaperId(id);
    },
    [archivedPapers],
  );

  const addAntibody = useCallback((ab: ResearchAntibody) => {
    setAntibodies((prev) => [ab, ...prev.filter((item) => item.id !== ab.id)]);
  }, []);

  const removeAntibody = useCallback((id: string) => {
    setAntibodies((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const resetAntibodies = useCallback(() => {
    setAntibodies(SEED_RESEARCH_ANTIBODIES);
  }, []);

  const setLlmConfig = useCallback(
    (cfg: LlmConfig) => {
      // Generation preferences do not change the provider's retry deadline.
      if (
        cfg.mode !== llmConfig.mode ||
        cfg.apiKey !== llmConfig.apiKey ||
        cfg.baseUrl !== llmConfig.baseUrl ||
        cfg.model !== llmConfig.model
      )
        setDelivery(null);
      setLlmConfigState(cfg);
    },
    [llmConfig],
  );

  const setResearchProfile = useCallback((next: ResearchProfile) => {
    setResearchProfileState(next);
  }, []);

  const appendAuditLog = useCallback((record: PromptAuditRecord) => {
    setSelectedAuditId(null);
    setAuditLogs((prev) => [record, ...prev].slice(0, 40));
  }, []);

  const clearAuditLogs = useCallback(() => {
    setSelectedAuditId(null);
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
      selectPapers,
      setActivePaperId,
      addPaper,
      removePaper,
      archivedPapers,
      restorePaper,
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
      selectPapers,
      addPaper,
      removePaper,
      archivedPapers,
      restorePaper,
    ],
  );

  const studioUiValue = useMemo<StudioUiContextValue>(
    () => ({
      activeCitationTarget,
      setActiveCitationTarget,
      openCitationInReader,
      comparison,
      setComparison,
      studioTab,
      setStudioTab,
      auditSubTab,
      selectedAuditId,
      setSelectedAuditId,
      setAuditSubTab,
      openModelSettings,
      studioExpanded,
      setStudioExpanded,
    }),
    [
      activeCitationTarget,
      openCitationInReader,
      comparison,
      studioTab,
      auditSubTab,
      selectedAuditId,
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
      delivery,
      setDelivery,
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
      delivery,
      setDelivery,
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
  return useMemo(() => ({ ...library, ...studioUi, ...runtime }), [library, studioUi, runtime]);
}
