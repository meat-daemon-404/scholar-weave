import { namedModel, corpusName } from './measurement-context';
import type { BenchmarkPage } from './benchmark-records';
import type { MeasurementGroup, Observation } from './consistency';

type Hit = { page: number; line: string; value: string; label: string; unit?: string };
function row(metric: string, scope: string, hit: Hit, table: boolean): Observation {
  return {
    metric,
    scope,
    page: hit.page,
    value: hit.value,
    anchorLine: hit.line,
    unit: hit.unit ?? '',
    location: hit.label,
    kind: table ? 'table' : 'body',
    variant: '',
    dataset: '',
  };
}

// Only pair explicit, opposed statements. Missing mentions are not negative evidence.
export function protocolLinks(pages: BenchmarkPage[]): MeasurementGroup[] {
  const pairs = [
    {
      metric: '训练增强',
      scope: '训练集 · 数据增强',
      reason: '训练时是否使用数据增强的陈述不一致，请核实增强范围、模型和阶段',
      no: /\bno (?:data |image )?augmentation (?:was |is )?(?:used|applied)\b|\bwithout (?:data |image )?augmentation\b|(?:未采用|未使用|不进行|未进行|不使用)\s*数据增强/i,
      yes: /\bwe (?:apply|applied|use|used) (?:random (?:crops?|cropping|flips?|rotations?)|horizontal flips?|data augmentation)\b|(?:采用|使用|进行)(?:了)?(?:随机裁剪|随机翻转|数据增强)/i,
    },
    {
      metric: '数据划分',
      scope: '训练集与测试集 · 样本交集',
      reason: '两处对训练集和测试集是否重叠的描述不一致，请核实数据版本和去重规则',
      no: /\b(?:no (?:overlap|overlapping (?:examples|samples))|(?:were|are) disjoint)\b|(?:互不重叠|没有交集|无重叠)/i,
      yes: /\b(?:we (?:include|included|put|use|used) (?:all|every|some) (?:of the )?test (?:samples?|examples?) (?:in|for)|shared (?:some|\d+) samples)\b|(?:将|把)(?:全部|部分)?测试(?:集)?样本(?:加入|放入)训练集/i,
    },
  ];
  const out: MeasurementGroup[] = [];
  for (const rule of pairs) {
    const negative: Hit[] = [],
      positive: Hit[] = [];
    for (const { num, lines } of pages)
      for (const line of lines) {
        if (
          line.length > 300 ||
          !/\btrain(?:ed|ing|s)?\b|训练/i.test(line) ||
          /\b(?:not|never|if|before|after|then|only|except|baseline|prior|might|may|could|should|would|pre[- ]?training|fine[- ]?tuning|ablation)\b|基线|预训练|微调|消融|仅|可能|如果|先前|随后|未使用随机/i.test(
            line,
          )
        )
          continue;
        if (rule.metric === '数据划分' && !/\btest\b|测试/i.test(line)) continue;
        const no = line.match(rule.no),
          yes = line.match(rule.yes);
        if (
          (!no && !yes) ||
          (no && yes && !no[0].includes(yes[0])) ||
          (!no && yes && /未采用|未使用|没有|不进行|未进行|不使用|\bno\b/i.test(line))
        )
          continue;
        const value = (no ?? yes)![0];
        (no ? negative : positive).push({ page: num, line, value, label: '方法陈述' });
      }
    if (negative.length !== 1 || positive.length !== 1) continue;
    // Different (or missing on just one side) owners are not an opposed pair.
    const owners = [negative[0]!, positive[0]!].map(({ line }) => {
      const explicit = Array.from(
        line.matchAll(/\b[Mm]odel\s+([A-Z0-9][\w-]*)\b|模型\s*([甲乙丙丁戊己庚辛A-Z0-9][\w-]*)/g),
        (m) => m[1] ?? m[2],
      );
      const keys = [
        ...explicit,
        ...(line.match(namedModel) ?? []),
        ...(line.match(corpusName) ?? []),
      ];
      return [...new Set(keys.map((k) => k!.toLowerCase()))].sort().join('|');
    });
    if (
      owners[0] !== owners[1] ||
      [negative[0]!, positive[0]!].some((h) =>
        /\bmodels\b|(?:and|与|和)\s*(?:[Mm]odel|模型)/.test(h.line),
      )
    )
      continue;
    const labels = rule.metric === '训练增强' ? ['未使用', '使用增强'] : ['无交集', '可能重叠'];
    const records = [negative[0]!, positive[0]!].map((h, i) => ({
      ...row(rule.metric, rule.scope, h, false),
      conditions: { 陈述: labels[i]! },
    }));
    out.push({
      metric: rule.metric,
      scope: rule.scope,
      reason: rule.reason,
      records,
      status: 'uncertain',
      differs: false,
      dataset: '',
      variant: '',
    });
  }
  return out;
}

// A prose claim and a cell can be shown together without assuming that the
// experiment, normalization and evaluation settings are identical.
export function layoutLinks(pages: BenchmarkPage[]): MeasurementGroup[] {
  const pairs: MeasurementGroup[] = [];
  // A numbered cross-reference and a unique matching cell are a navigation aid,
  // not proof that prose and table have the same subject.
  const refs = new Map<string, Hit[]>();
  for (const { num, lines } of pages)
    for (const line of lines) {
      const claim = line.match(
        /\b(\d+(?:\.\d+)?)%\s+top[- ](\d+) error on the test set\s*\(Table\s+(\d+)\)/i,
      );
      if (!claim) continue;
      const key = claim[3] + '-' + claim[2];
      const hits = refs.get(key) ?? [];
      hits.push({ page: num, line, value: claim[1]!, label: '正文', unit: '%' });
      refs.set(key, hits);
    }
  if (refs.size)
    for (const { num, lines } of pages)
      lines.forEach((caption, i) => {
        const match = caption.match(
          /^Table (\d+)\.\s+Error rates? \(%\) of ensembles\.\s+The top[- ](\d+) error/i,
        );
        if (!match || !/test set/i.test(caption + ' ' + (lines[i + 1] ?? ''))) return;
        const hits = refs.get(match[1] + '-' + match[2]);
        if (hits?.length !== 1) return;
        const prose = hits[0]!;
        const rows: string[] = [];
        for (let j = i - 1; j >= Math.max(0, i - 16); j--) {
          const line = lines[j]!;
          const cell = line.match(/^[A-Za-z][^.;:]{0,75}\s+(\d+(?:\.\d+)?)%?$/);
          if (!cell) break;
          if (cell[1] === prose.value) rows.push(line);
        }
        if (rows.length !== 1) return;
        const metric = 'Top-' + match[2] + ' 错误率',
          scope = '集成模型 · 测试集';
        pairs.push({
          metric,
          scope,
          dataset: '',
          variant: '',
          differs: false,
          status: 'uncertain',
          reason: '正文引用表 ' + match[1] + '，表内有唯一同值行，仍需确认集成模型归属',
          records: [
            row(metric, scope, prose, false),
            row(
              metric,
              scope,
              { page: num, line: rows[0]!, label: '表 ' + match[1], value: prose.value, unit: '%' },
              true,
            ),
          ],
        });
      });
  const statements = new Map<string, Hit[]>(),
    cells = new Map<string, Hit[]>();
  const add = (map: Map<string, Hit[]>, key: string, hit: Hit) => {
    const hits = map.get(key) ?? [];
    if (hits.length < 4) hits.push(hit);
    map.set(key, hits);
  };
  for (const { num, lines } of pages) {
    for (const [i, line] of lines.entries()) {
      if (line.length > 500) continue;
      const next = lines[i + 1] ?? '';
      const claim = (value: string, unit = ''): Hit => ({
        value,
        unit,
        line,
        page: num,
        label: '正文',
      });
      // Require a dataset and an explicit accuracy, not just a matching score.
      if (/\baccurac(?:y|ies)\b/i.test(line)) {
        for (const m of line.matchAll(
          /\b(\d{1,3}(?:\.\d+)?)%\s+on\s+([A-Za-z][\w-]{2,40})(?=[,.;]|$)/g,
        )) {
          add(statements, '准确率|' + m[2]!.toLowerCase() + '|' + m[1], claim(m[1]!, '%'));
        }
      }
      const score = line.match(
        /^([A-Za-z][\w-]{2,40})\s+(\d{1,3}(?:\.\d+)?)\s*±\s*(\d+(?:\.\d+)?)(?=\s|$)/,
      );
      if (score) {
        const table = lines
          .slice(i + 1, i + 14)
          .find((l) => /^Table\s+\d+\b/i.test(l))
          ?.match(/^Table\s+(\d+)/i);
        const heading = lines
          .slice(Math.max(0, i - 4), i)
          .reverse()
          .find((l) => /^\([^)]+\)\s+\(/.test(l))
          ?.match(/^\(([^)]+)\)/)?.[1];
        if (
          table &&
          heading &&
          /accurac(?:y|ies)|classification/i.test(lines.slice(i + 1, i + 16).join(' '))
        )
          add(cells, '准确率|' + score[1]!.toLowerCase() + '|' + score[2], {
            page: num,
            value: score[2]!,
            line,
            label: '表 ' + table[1] + ' · ' + score[1] + ' × ' + heading + '（± ' + score[3] + '）',
          });
      }
      const speed = line.match(
        /\b((?:Fast |Tiny )?[A-Z][\w.-]{1,25}) (?:model |detector )?(?:processes|runs|operates|achieves).{0,65}?\b(\d+(?:\.\d+)?)\s*(?:fps\b|frames(?: per second|$))/i,
      );
      if (speed && (!/frames$/i.test(line) || /^per second/i.test(next)))
        add(statements, 'FPS|' + speed[1] + '|' + speed[2], claim(speed[2]!, ' FPS'));
      const detector = line.match(
        /^((?:Fast |Tiny )?[A-Za-z][\w.-]{1,25})\s+[\d+.-]+\s+\d+(?:\.\d+)?\s+(\d+(?:\.\d+)?)$/,
      );
      if (
        detector &&
        lines.slice(Math.max(0, i - 16), i).some((l) => /\bTrain\s+mAP\s+FPS$/i.test(l))
      ) {
        const caption = lines
          .slice(i + 1, i + 18)
          .find((l) => /^Table\s+\d+/.test(l))
          ?.match(/^Table\s+(\d+)/);
        if (caption)
          add(cells, 'FPS|' + detector[1] + '|' + detector[2], {
            page: num,
            line,
            label: '表 ' + caption[1] + ' · ' + detector[1] + ' × FPS',
            value: detector[2]!,
            unit: ' FPS',
          });
      }
      const wer = line.match(
        /\bWER\)?\s+(\d+\.\d+)\/(\d+\.\d+) on (?:the )?clean\/other test sets?\b/i,
      );
      if (wer)
        add(
          statements,
          'WER|test-clean / test-other|' + wer[1] + '/' + wer[2],
          claim(wer[1] + '/' + wer[2]),
        );
      const result = line.match(/\s(\d+\.\d+)\s+(\d+\.\d+)\s+(\d+\.\d+)\s+(\d+\.\d+)$/);
      if (result) {
        const headings = lines.slice(Math.max(0, i - 24), i).join(' ');
        const table = headings.match(
          /Table (\d+): WER\b.{0,650}?\bdev test\b.{0,80}\bclean other clean other\b/i,
        );
        if (table && !/Table \d+:/i.test(headings.slice((table.index ?? 0) + table[0].length)))
          add(cells, 'WER|test-clean / test-other|' + result[3] + '/' + result[4], {
            page: num,
            line,
            label: '表 ' + table[1] + ' · test-clean / other',
            value: result[3] + ' ' + result[4],
          });
      }
    }
  }
  for (const [key, claims] of statements) {
    const [metric, scope] = key.split('|'),
      matches = cells.get(key);
    if (
      !metric ||
      !scope ||
      claims.length !== 1 ||
      !matches?.length ||
      matches.length > 2 ||
      (matches.length === 2 && (metric !== 'WER' || matches[0]!.page === matches[1]!.page)) ||
      claims[0]!.page === matches[0]!.page
    )
      continue;
    pairs.push({
      metric,
      scope,
      dataset: '',
      variant: '',
      records: [
        row(metric, scope, claims[0]!, false),
        ...matches.map((hit) => row(metric, scope, hit, true)),
      ],
      differs: false,
      status: 'uncertain',
      reason: '数值与表头提供定位线索，模型配置和评测口径仍需确认',
      attribution: '仅作候选定位，不代表已核验。',
    });
    if (pairs.length === 12) break;
  }
  return pairs;
}
