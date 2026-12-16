import { tokenizeForSearch } from './rag-verify';

export interface CitationEvidence extends BibliographyEntry {
  method: 'doi' | 'arxiv' | 'title' | 'manual';
  corroborated?: boolean;
}

export interface CitationReview {
  source: string;
  target: string;
  entry: BibliographyEntry;
  reason: string;
}

export interface PaperStatement {
  page: number;
  snippet: string;
}

interface EvidencePaper {
  id: string;
  title: string;
  year: number;
  text?: string;
  doi?: string;
  arxivId?: string;
  bibliographicTitle?: string;
  authors?: string[];
}

const REFERENCES =
  /^\s*(?:(?:\d+(?:\.\d+)*\.?|[ivx]+\.)\s+)?(?:r\s?eferences(?: and notes)?|bibliography|works cited|literature cited|参考文献|參考文獻)\s*(?:[:：]|$)/i;
const END_REFERENCES =
  /^\s*(?:\d+\.?\s+)?(?:appendix|appendices|supplementary materials?|acknowledg[e]?ments?|附录|附錄|致谢|致謝)(?:\s+[a-z0-9])?\s*(?:[:：.]|$)/i;
const NUMBERED_ENTRY =
  /^\s*(?:\[\s*(?:\d+|[^\]]{2,55}(?:18|19|20)\d{2}[a-z]?)\s*\]|\d{1,3}[.)](?!\d))\s*/;
const AUTHOR_ENTRY =
  /^(?!In |The |Proceedings |International |Journal )(?:\p{Lu}\.\s*\p{L}|\p{Lu}[\p{L}’'-]+[,，]\s*\p{Lu}|.{3,70}\s+\((?:18|19|20)\d{2}[a-z]?\)\.|\p{Lu}[\p{L}’'-]+ (?:\p{Lu}\.? )?\p{Lu}[\p{L}’'-]+(?:[,.]| and | et al\b))/u;
const DOI = /\b10\.\d{4,9}\/[a-z0-9%._;()/:+-]+/gi;
const ARXIV =
  /(?:\barxiv\s*:\s*|\barxiv\.org\/(?:abs|pdf)\/|\b(?:corr|arxiv(?: preprint)?)[,\s]+abs\/|\b10\.48550\/arxiv\.)(\d{4}\.\d{4,5}(?:v\d+)?|[a-z][a-z.-]+\/\d{7}(?:v\d+)?)(?![\w/])/gi;

export function citationArxivKey(id: string): string {
  return normalizeArxivId(id).replace(/v\d+$/, '');
}

export function inferCitationYear(text: string, arxivId?: string): number {
  const serial = citationArxivKey(arxivId ?? '').match(
    /^(?:[a-z][a-z.-]+\/)?(\d{2})\d{2}(?:\.\d{4,5}|\d{3})$/,
  )?.[1];
  if (serial) return (Number(serial) >= 91 ? 1900 : 2000) + Number(serial);
  const front = text.split(/\babstract\b|摘要|\f/i, 1)[0]?.slice(0, 1600) ?? '';
  const dated = front.match(
    /(?:published|copyright|©|出版|发表)\s*[^\d\n]{0,35}((?:18|19|20)\d{2})/i,
  );
  return dated ? Number(dated[1]) : 0;
}

export function normalizeArxivId(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/^(?:arxiv:\s*|https?:\/\/arxiv\.org\/(?:abs|pdf)\/)/, '')
    .replace(/\.pdf$/, '');
}

function cleanDoi(text: string): string {
  const value = text.toLowerCase().match(DOI)?.[0] ?? '';
  const punctuationRemoved = value.replace(/[.,;:]+$/, '');
  const open = (punctuationRemoved.match(/\(/g) ?? []).length;
  const close = (punctuationRemoved.match(/\)/g) ?? []).length;
  return close > open ? punctuationRemoved.replace(/\)+$/, '') : punctuationRemoved;
}

function normalize(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}|\u00ad/gu, '')
    .toLowerCase();
}

export interface BibliographyEntry extends PaperStatement {
  anchor: string;
  /** Literal lines of a wrapped entry on its anchor page only. */
  referenceLines?: string[];
}

function splitPaper(text: string): { entries: BibliographyEntry[]; body: PaperStatement[] } {
  const body: PaperStatement[] = [];
  const entries: BibliographyEntry[] = [];
  let inBibliography = false;
  let numbered = false;
  let entry: BibliographyEntry | undefined;
  function flushEntry() {
    if (entry) entries.push(entry);
    entry = undefined;
  }
  for (const [pageIndex, pageText] of text.split('\f').entries()) {
    const page = pageIndex + 1;
    const bodyLines: string[] = [];
    for (const rawLine of pageText.split(/\r?\n/)) {
      let line = rawLine.trim();
      if (!line || /^\d{1,4}$/.test(line)) continue;
      const heading = line.match(REFERENCES);
      if (heading) {
        flushEntry();
        inBibliography = true;
        numbered = false;
        line = line.slice(heading[0].length).trim();
        if (!line) continue;
      }
      if (inBibliography && END_REFERENCES.test(line)) {
        flushEntry();
        inBibliography = false;
      }
      if (!inBibliography) {
        bodyLines.push(line);
        continue;
      }

      const marker = NUMBERED_ENTRY.test(line);
      if (marker) numbered = true;
      // A byline can break between a given name and its surname. In that
      // case "Surname, Next Author" is a continuation, not a fresh entry.
      const wrapsName =
        entry &&
        !/\b(?:18|19|20)\d{2}\b/.test(entry.snippet) &&
        /(?:,\s+|\band\s+)\p{Lu}[\p{L}’'-]+$/u.test(entry.snippet) &&
        /^\p{Lu}[\p{L}’'-]+[,，]/u.test(line);
      const beginsEntry =
        marker ||
        (!numbered && !wrapsName && !entry?.snippet.endsWith(',') && AUTHOR_ENTRY.test(line));
      if (beginsEntry || (!entry && /\b(?:18|19|20)\d{2}\b/.test(line))) {
        flushEntry();
        entry = { page, snippet: line, anchor: line };
      } else if (entry) {
        // PDF line breaks may split a word across a hyphen.
        const hyphenated = /\p{L}-$/u.test(entry.snippet) && /^\p{Ll}/u.test(line);
        entry.snippet = hyphenated ? entry.snippet + line : `${entry.snippet} ${line}`;
        if (entry.page === page) (entry.referenceLines ??= [entry.anchor]).push(line);
      }
    }
    if (bodyLines.length) body.push({ page, snippet: bodyLines.join(' ') });
  }
  flushEntry();
  return { entries, body };
}

function titleKey(title: string): string {
  return (normalize(title).match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
}

// Only use the title field. The conference, publisher or journal can itself
// be a title in the library. Do not scan those fields for a fallback match.
function referenceParts(reference: string) {
  const quoted = reference.match(/["“«《]([^"”»》]+)["”»》]/u);
  const year = Number(reference.match(/\b((?:18|19|20)\d{2})[a-z]?\b(?!\.\d)/i)?.[1]) || 0;
  if (quoted?.[1])
    return { title: titleKey(quoted[1]), authors: reference.slice(0, quoted.index), year };
  // Split after the byline, never after initials or at an arbitrary occurrence
  // of the title later in an entry (e.g. a journal or proceedings name).
  const apa = reference.match(/^.{1,300}?\s+\((?:18|19|20)\d{2}[a-z]?\)\.\s+/u)?.[0];
  const initials = reference.match(/^\p{Lu}[\p{L}’'-]+,\s*(?:\p{Lu}\.\s*)+(?=\p{Lu}\p{Ll})/u)?.[0];
  const byline = reference.match(/^.{2,360}?(?<!\b\p{Lu})\.\s+/u)?.[0];
  const authors = apa ?? initials ?? (byline && AUTHOR_ENTRY.test(byline) ? byline : '');
  const remainder = reference.slice(authors.length).replace(/^(?:18|19|20)\d{2}[a-z]?\.\s+/, '');
  const title = titleKey(
    remainder.split(/(?:[.?!]\s|[。；;]|\s*\[[A-Z]\]|\s+\((?:18|19|20)\d{2}\))/u)[0] ?? '',
  );
  const uncertainByline = /^\p{Lu}[\p{L}-]+ \p{Lu}[\p{L}-]+\.\s+$/u.test(authors);
  return { title, authors, year, uncertainByline };
}

function identity(paper: EvidencePaper): { doi: string; arxiv: string } {
  const frontMatter = (paper.text?.split(/\babstract\b|摘要|\f/i, 1)[0] ?? '').slice(0, 2200);
  const identifiers = frontMatter
    .split(/\r?\n/)
    .filter((line) =>
      /^\s*(?:doi\s*[:：]|https?:\/\/(?:dx\.)?doi\.org\/|arxiv\s*:|https?:\/\/arxiv\.org\/(?:abs|pdf)\/|10\.\d{4,9}\/)/i.test(
        line,
      ),
    )
    .join('\n');
  return {
    doi: cleanDoi(paper.doi ?? identifiers),
    arxiv: normalizeArxivId(paper.arxivId ?? identifiers.matchAll(ARXIV).next().value?.[1] ?? ''),
  };
}

interface Candidate {
  id: string;
  doi: string;
  arxiv: string;
  title: string;
  authors: Set<string>;
  year: number;
}

function addCandidate(index: Map<string, Candidate[]>, key: string, candidate: Candidate) {
  if (!key) return;
  const bucket = index.get(key);
  if (bucket) bucket.push(candidate);
  else index.set(key, [candidate]);
}

export function matchCitationEvidence(papers: EvidencePaper[], confirmed: CitationReview[] = []) {
  const parsed = new Map(papers.map((paper) => [paper.id, splitPaper(paper.text ?? '')]));
  // Keep every collision in paper order: ambiguity must not turn into a first-hit edge.
  const dois = new Map<string, Candidate[]>();
  const versions = new Map<string, Candidate[]>();
  const families = new Map<string, Candidate[]>();
  const titles = new Map<string, Candidate[]>();
  const compactTitles = new Map<string, Candidate[]>();
  for (const paper of papers) {
    const title = titleKey(paper.bibliographicTitle || paper.title);
    const authors = new Set(
      titleKey(paper.authors?.join(' ') ?? '')
        .split(' ')
        .filter((name) => name.length > 1 && name !== 'and'),
    );
    const candidate = { id: paper.id, ...identity(paper), title, year: paper.year, authors };
    addCandidate(dois, candidate.doi, candidate);
    addCandidate(versions, candidate.arxiv, candidate);
    addCandidate(families, citationArxivKey(candidate.arxiv), candidate);
    addCandidate(titles, title, candidate);
    if (title.length >= 18) addCandidate(compactTitles, title.replaceAll(' ', ''), candidate);
  }
  const pending: CitationReview[] = [];
  const unmatched = new Map<string, BibliographyEntry[]>();
  const citations = new Map<string, Map<string, CitationEvidence>>();
  for (const [source, { entries }] of parsed) {
    const matches = new Map<string, CitationEvidence>();
    const missing: BibliographyEntry[] = [];
    unmatched.set(source, missing);
    for (const entry of entries) {
      const doi = cleanDoi(entry.snippet);
      const arxiv = normalizeArxivId(entry.snippet.matchAll(ARXIV).next().value?.[1] ?? '');
      const byDoi = dois.get(doi);
      const base = citationArxivKey(arxiv);
      // A versioned reference may fall back to an unversioned paper, never a sibling.
      const byArxiv =
        arxiv === base ? families.get(base) : (versions.get(arxiv) ?? versions.get(base));
      // Both hits require intersection. Never fall back to a title after conflicting hits.
      const intersection = byDoi && byArxiv ? new Set(byArxiv) : null;
      let pool = byDoi ?? byArxiv;
      let parts: ReturnType<typeof referenceParts> | undefined;
      if (!pool) {
        parts = referenceParts(entry.snippet.replace(NUMBERED_ENTRY, ''));
        if (parts.title.length >= 4) {
          pool = titles.get(parts.title) ?? compactTitles.get(parts.title.replaceAll(' ', ''));
        }
      }
      const candidates = (pool ?? []).filter(
        (candidate) =>
          (!candidate.doi || !doi || candidate.doi === doi) &&
          (!intersection || intersection.has(candidate)) &&
          (!candidate.arxiv || !arxiv || byArxiv !== undefined),
      );
      if (!candidates.length) {
        if (NUMBERED_ENTRY.test(entry.snippet) || doi || arxiv || parts?.year) missing.push(entry);
        continue;
      }
      const candidate = candidates[0]!;
      const names = (parts?.authors ?? '').split(/,|\band\b|&/i).flatMap((author) => {
        const name = titleKey(author.replace(/\(\d{4}[a-z]?\)/i, ''))
          .split(' ')
          .filter((part) => part.length > 1)
          .at(-1);
        return name ? [name] : [];
      });
      const hasAuthors = !!parts?.authors && candidate.authors.size > 0;
      const authorAgrees = hasAuthors && names.some((name) => candidate.authors.has(name));
      const dated = !!parts?.year && candidate.year > 0;
      // A conference year may follow the preprint. Keep weaker pairs out of
      // graph counts, paths and PageRank unless the reader explicitly confirms.
      const yearAgrees = dated && Math.abs(candidate.year - parts!.year) <= 1;
      const reason =
        candidates.length > 1
          ? '同一条目对应多篇文献或多个版本'
          : parts?.uncertainByline && !authorAgrees
            ? '作者和题名的分界不明确'
            : hasAuthors && !authorAgrees
              ? '题名相同，作者未能对上'
              : hasAuthors && dated && !yearAgrees
                ? '题名相同，年份相差超过一年'
                : parts && parts.title !== candidate.title && !(authorAgrees && yearAgrees)
                  ? '题名断词不同，作者或年份不完整'
                  : '';
      let target = candidate.id;
      if (reason) {
        const choices = candidates
          .filter((item) => item.id !== source && !matches.has(item.id))
          .map(({ id }) => ({ source, target: id, entry, reason }));
        const manual = choices.find((choice) =>
          confirmed.some(
            (item) =>
              item.source === source &&
              item.target === choice.target &&
              item.entry.page === entry.page &&
              item.entry.snippet === entry.snippet,
          ),
        );
        if (!manual) {
          pending.push(...choices);
          continue;
        }
        target = manual.target;
      }
      if (target === source || matches.has(target)) continue;
      matches.set(target, {
        ...entry,
        method: reason ? 'manual' : byDoi ? 'doi' : byArxiv ? 'arxiv' : 'title',
        ...(authorAgrees && yearAgrees && !reason ? { corroborated: true } : {}),
      });
    }
    citations.set(source, matches);
  }
  return {
    citations,
    pending: pending.filter((item) => !citations.get(item.source)?.has(item.target)),
    unmatched,
    bodyById: new Map(Array.from(parsed, ([id, item]) => [id, item.body])),
  };
}

const FUTURE =
  /\bfuture (?:work|research|studies|directions?)\b|\bremains? (?:an open|unexplored|unsolved|unanswered|unclear)\b|\b(?:open question|open problem|we leave|we plan to)\b|未来(?:工作|研究)|尚待|仍未解决|有待.{0,10}(?:验证|研究)/i;
const RESOLUTION =
  /\b(?:we|this (?:work|study|paper))\s+(?:successfully\s+)?(?:demonstrat\w+|establish\w+|verif\w+|resolv\w+|solv\w+|validat\w+|confirm\w+|address\w+)\b|\b(?:results?|experiments?)\s+(?:demonstrat\w+|show\w+|confirm\w+)\b|本(?:文|研究)(?:证实|解决|验证)|实验(?:证实|验证)/i;
const UNCERTAIN =
  /\b(?:not|never|may|might|could|cannot|unable|fail(?:ed|s)?|partially)\b|未能|尚未|可能|有待|部分/i;
const GENERIC =
  /^(?:future|research|work|paper|study|studies|open|problem|question|we|this|plan|investigate|explore|results?|show|demonstrat\w*|validat\w*|address\w*|confirm\w*|solv\w*|resolv\w*|验证|未来|研究|工作|本文|证实|解决)$/i;

function subjectTerms(text: string): Set<string> {
  return new Set(
    tokenizeForSearch(text).filter((term) => !GENERIC.test(term) && !/^\d+$/.test(term)),
  );
}

function workKey(paper: EvidencePaper) {
  if (paper.arxivId) return 'arxiv:' + citationArxivKey(paper.arxivId);
  if (paper.doi) return 'doi:' + cleanDoi(paper.doi);
  return 'paper:' + paper.id;
}

const RESOURCE =
  /^(?:to (?:enable|support|facilitate|encourage) future (?:research|work).{0,150}?\b(?:we )?(?:release[ds]?|publish(?:ed)?|provide|make available|open[- ]source)\b|(?:we |our ).{0,60}\b(?:release[ds]?|publish(?:ed)?|open[- ]source)\b.{0,120}\b(?:facilitate|enable|support) future (?:work|research)|为(?:了)?(?:促进|支持|方便)(?:未来|后续)研究.{0,50}(?:开源|发布|公开))/i;
const LIMIT =
  /\b(?:a (?:major |key )?limitation (?:of|is)|our (?:method|approach|model) (?:cannot|fails to|is limited)|we are unable to)\b|本(?:文|研究|方法)(?:的局限|无法|尚不能)/i;
export function collectContextNotes(bodyById: Map<string, PaperStatement[]>) {
  const notes: Array<PaperStatement & { paperId: string; kind: '资源发布' | '研究局限' }> = [];
  const seen = new Set<string>();
  for (const [paperId, pages] of bodyById)
    for (const { page, snippet } of pages) {
      for (const raw of snippet.split(
        /(?<=[.!?])\s+(?=[A-Z“"]|\d+(?:\.\d+)*\s)|(?<=[。！？])\s*/u,
      )) {
        const line = raw.trim();
        if (line.length < 14 || line.length > 800) continue;
        const kind = RESOURCE.test(line) ? '资源发布' : LIMIT.test(line) ? '研究局限' : undefined;
        if (!kind || seen.has(paperId + ':' + line)) continue;
        notes.push({ paperId, page, snippet: line, kind });
        seen.add(paperId + ':' + line);
        if (notes.length >= 60) return notes;
      }
    }
  return notes;
}

export function collectGroundedDirections(
  papers: EvidencePaper[],
  bodyById: Map<string, PaperStatement[]>,
) {
  const statements = papers.flatMap((paper) =>
    (bodyById.get(paper.id) ?? []).flatMap((page) =>
      page.snippet
        .split(/(?<=[.!?])\s+(?=[A-Z“"]|\d+(?:\.\d+)*\s)|(?<=[。！？])\s*/u)
        .map((snippet, i, parts) => {
          // A footnote can interrupt a running sentence in a two-column PDF.
          const previous = (parts[i - 1]?.trim() ?? '').replace(
            /^.*?\s\d+\s+(?=It is possible that\b)/,
            '',
          );
          const needsContext =
            /^we leave (?:this|that|it)(?: (?:exploration|question|problem|direction|investigation|analysis))? (?:to|for) future work/i.test(
              snippet.trim(),
            );
          const source =
            needsContext &&
            previous.length >= 24 &&
            previous.length <= 480 &&
            !RESOURCE.test(previous)
              ? previous + ' ' + snippet.trim()
              : needsContext
                ? ''
                : snippet.trim();
          return { paper, page: page.page, snippet: source };
        })
        .filter(({ snippet }) => snippet.length >= 32 && snippet.length <= 800),
    ),
  );
  const findings = statements
    .filter(({ snippet }) => RESOLUTION.test(snippet) && !UNCERTAIN.test(snippet))
    .map((item) => ({ ...item, terms: subjectTerms(item.snippet) }));
  const directions = statements
    .map((item) => ({
      ...item,
      snippet: item.snippet
        .replace(
          /^(?:\d+(?:\.\d+)*\.?\s+)?(?:conclusions?\s+(?:and|&)\s+)?future (?:work|directions?)\s*[:.]?\s+(?=(?:we |this |in |our |the ))/i,
          '',
        )
        .replace(
          /^(?:第?[一二三四五六七八九十\d]+[节.、\s]*)?(?:结论与|总结与)?(?:未来工作|展望)\s*(?=本[文研究]|我们)/,
          '',
        ),
    }))
    .filter(
      ({ snippet }) =>
        FUTURE.test(snippet) &&
        // Availability announcements are not research questions.
        !RESOURCE.test(snippet) &&
        !/^(?:we|this (?:work|paper)) (?:present|propose|show|introduce|demonstrate)\w* .{0,240}(?:discuss|outline|describe)\w* (?:possible )?future work[. ]*$/i.test(
          snippet,
        ),
    )
    .flatMap((item) => {
      const terms = subjectTerms(item.snippet);
      if (terms.size < 3) return [];
      let later: (typeof findings)[number] | undefined;
      let overlap: string[] = [];
      for (const finding of findings) {
        if (
          workKey(finding.paper) === workKey(item.paper) ||
          !item.paper.year ||
          finding.paper.year <= item.paper.year
        )
          continue;
        const common = [...terms].filter((term) => finding.terms.has(term));
        if (
          common.length >= 3 &&
          common.length / terms.size >= 0.6 &&
          common.length > overlap.length
        ) {
          later = finding;
          overlap = common;
        }
      }
      return [{ ...item, later, overlap, termCount: terms.size, terms: [...terms].slice(0, 4) }];
    });
  // A preprint revision is another source for the same statement, not a
  // second open problem. Never collapse identical claims by unrelated papers.
  const unique = new Map<
    string,
    (typeof directions)[number] & {
      sources: Array<PaperStatement & { paperId: string }>;
    }
  >();
  for (const item of directions) {
    const statement = normalize(item.snippet)
      .replace(/(\p{L})-\s+(?=\p{Ll})/gu, '$1')
      .replace(/\s+/g, ' ');
    const key = JSON.stringify([workKey(item.paper), statement]);
    const group = unique.get(key) ?? { ...item, sources: [] };
    group.sources.push({ paperId: item.paper.id, page: item.page, snippet: item.snippet });
    unique.set(key, group);
  }
  return [...unique.values()];
}
