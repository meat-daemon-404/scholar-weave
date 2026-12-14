import { extractPaperMetadata } from './pdf-dedup';

const BYLINE_MARK = /[∗†‡§*@{}]|(?:university|institute|laboratory|department|research|school)\b/i;
const ABSTRACT = /^\s*(?:a\s?bstract\b|摘要)/i;
const CONTINUATION = /^(?:and|or|of|for|between|with|by|from|on|to|as|in|using|via)\s/i;
const FRONT_END =
  /^(?:\d+\.?\s+)?(?:references|bibliography|introduction|results|methods?|参考文献|引言|绪论)\b/i;

// PDF.js can put a full-width title at the head of column TWO. Only consider
// this layout when an e-mail group opens before the abstract and closes later.
function displacedTitle(lines: string[], abstract: number) {
  if (abstract < 1 || !lines.slice(0, abstract).some((l) => l.includes('{') && !l.includes('}')))
    return;
  const end = lines.findIndex((l, i) => i > abstract && /}\s*@/.test(l));
  if (end < 0) return;
  return lines
    .slice(Math.max(abstract + 1, end - 6), end)
    .find(
      (line) =>
        /^[A-Z][\p{L}\p{N}: -]{16,180}$/u.test(line) &&
        !BYLINE_MARK.test(line) &&
        (/\s(?:for|in|of|and|with)\s/.test(line) || /^[A-Z][a-z]+(?: [a-z-]+){3,}$/.test(line)),
    );
}

function cleanTitle(title: string) {
  const compact = title
    .replace(/\s+-\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  if (/[a-z]/.test(compact) || (compact.match(/\b[A-Z] [A-Z]{2,}\b/g)?.length ?? 0) < 2)
    return compact;
  // TeX small caps produce “S AMPLE M ETHOD” and “A M ETHOD”. Keep standalone
  // articles and existing all-caps acronyms intact.
  return compact
    .replace(/\b([A-Z]) ([A-Z]{2,})\b/g, (_, first, rest: string) => first + rest.toLowerCase())
    .replace(/\b[A-Z]{6,}\b(?!:)/g, (word) => word[0] + word.slice(1).toLowerCase())
    .replace(/\b(?:OF|FOR|TO|AND|BY|AS|IN|WITH)\b/g, (word) => word.toLowerCase())
    .replace(/^[a-z]/, (letter) => letter.toUpperCase());
}

function paperNames(title: string, intro: string) {
  const aliases = new Set<string>();
  const prefix = title.match(/^([\p{L}\d-]{2,20})[:,]/u)?.[1];
  if (prefix) aliases.add(prefix);
  // Only self-introduced names, never arbitrary frequent mentions of other models.
  const names =
    /(?:\b[Ww]e (?:propose|introduce|present)(?: [^.!?,\n]{1,75}, the| the)? |\b[Ww]e call (?:them|it|our (?:method|approach|model)) |\b[Oo]ur (?:[A-Z][a-z]+ ){2,5}\(|[“"](?=[A-Z][A-Z0-9]+\S? refers to our model))([A-Z][a-zA-Z0-9-]{1,22})(?=[,).”" ]|$)/g;
  for (const match of intro.matchAll(names)) {
    const name = match[1];
    if (
      name &&
      !/^(?:The|An|Our|We|This|In|To|A|It)$/.test(name) &&
      (title.toLowerCase().includes(name.toLowerCase()) ||
        /, the |we call /i.test(match[0]) ||
        intro.split(name, 3).length >= 3)
    )
      aliases.add(name);
  }
  // A CamelCase family repeated with several numeric variants in the body.
  const families = new Map<string, Set<string>>();
  for (const [, name, version] of intro.matchAll(/\b([A-Z][a-z]+[A-Z][a-zA-Z]+)-(\d+)\b/g)) {
    if (!name || !version) continue;
    const variants = families.get(name) ?? new Set<string>();
    variants.add(version);
    families.set(name, variants);
    if (variants.size >= 2 && title.toLowerCase().includes(name.slice(0, 3).toLowerCase()))
      aliases.add(name);
  }
  const sequence = title.match(/^(\w{3,}) to \1\b/i)?.[1];
  if (sequence) aliases.add(sequence.slice(0, 3) + '2' + sequence.slice(0, 3));
  return [...aliases];
}

function shortTitle(title: string, byline?: string) {
  const leading = title.split(/[:：]/)[0] || title;
  if (leading.length <= 14) return leading;
  const words = leading.split(' ');
  if (words.length === 2 && words[1]!.length > 9)
    return words[0] + ' ' + words[1]!.slice(0, 4) + '.';
  // Long descriptive titles can use a byline label without inventing a model name.
  const author = byline?.match(/^\p{Lu}[\p{L}'-]+ (?:\p{Lu}\.? )?(\p{Lu}[\p{L}'-]+)\b/u)?.[1];
  if (author && author.length <= 13) return author;
  return leading;
}

/** Preserve user-supplied names while resolving numeric filenames from the paper itself. */
export function getGraphPaperMetadata(paper: { title: string; text: string; arxivId?: string }) {
  const { text, arxivId } = paper;
  const front = text.slice(0, 9000).split('\f')[0] ?? '';
  const lines = front
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const abstractIndex = lines.findIndex((line) => ABSTRACT.test(line));
  const frontEnd = lines.findIndex((line) => ABSTRACT.test(line) || FRONT_END.test(line));
  const header = lines.slice(0, frontEnd < 0 ? 10 : frontEnd);
  const explicit = header.find((line) => /^(?:title|标题)\s*[:：]/i.test(line));
  const withoutJournal = header.filter(
    (line) => !/^journal of .+\b(?:submitted|published)\b/i.test(line),
  );
  const metadata = extractPaperMetadata(withoutJournal.join('\n'), paper.title, arxivId);
  const first = explicit?.replace(/^(?:title|标题)\s*[:：]\s*/i, '') || metadata.title;
  const index = header.indexOf(explicit || first);
  const continuation = header[index + 1];
  const displaced = !explicit && displacedTitle(lines, abstractIndex);
  const mergeLine =
    index >= 0 &&
    continuation &&
    !BYLINE_MARK.test(continuation) &&
    (CONTINUATION.test(continuation) ||
      (/^[A-Z -]+$/.test(continuation) && /\b[A-Z] [A-Z]{3,}/.test(continuation)) ||
      (/\b(?:for|of|to|with|a) \w+$/i.test(first) && /\b(?:of|on|for|and)\b/.test(continuation)) ||
      /(?:\b(?:for|of|with|and|by|on|to|in)|[,:-])$/i.test(first) ||
      /\b[A-Z][a-z]+-(?:to|by|of)-[A-Z][a-z]+/.test(continuation));
  const bibliographicTitle = cleanTitle(
    displaced || (mergeLine ? first + ' ' + continuation : first),
  );
  const numericName = /^(?:arxiv:\s*)?\d{4}\.\d{4,5}(?:v\d+)?(?:\.pdf)?$/i.test(paper.title);
  const title = numericName || explicit ? bibliographicTitle : paper.title;
  const byline = header.slice(displaced ? 0 : index + (mergeLine ? 2 : 1));
  const authors = byline
    .filter((line) => abstractIndex >= 0 || /^(?:authors?|作者)\s*[:：]/i.test(line))
    .map((line) => line.replace(/\s*\S+@\S+.*$/, ''))
    .filter(
      (line) =>
        !/(?:[{}]|university|institute|department|school|research|laboratory|arxiv|^doi\b|\b(?:USA|UK)\b)/i.test(
          line,
        ),
    )
    .map((line) =>
      line
        .replace(/^(?:authors?|作者)\s*[:：]\s*/i, '')
        .replace(/[∗†‡§*\d]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((line) => line.length >= 3 && line.length <= 200);
  const intro =
    text.slice(0, 36000).split(/^\s*(?:references|bibliography|参考文献)\s*$/im)[0] ?? '';
  const aliases = paperNames(bibliographicTitle, intro.replace(/-\r?\n/g, '').replace(/\s+/g, ' '));
  const abstract = abstractIndex < 0 ? '' : lines.slice(abstractIndex).join(' ').slice(0, 1200);
  return {
    title,
    bibliographicTitle,
    authors,
    aliases,
    abstract,
    shortTitle: aliases[0] ?? shortTitle(title, authors[0]),
  };
}
