import type { MeasurementGroup, Observation } from './consistency';
import type { BenchmarkPage } from './benchmark-records';

type Evidence = Pick<Observation, 'page' | 'location' | 'anchorLine' | 'value' | 'kind'> &
  Partial<Observation>;

// These are conservative locators. A number alone never identifies a table row.
// Keep the abstract's wording, physical column and any missing qualifiers separate.
export function contextLinks(pages: BenchmarkPage[], direction?: (s: string) => string) {
  const result: MeasurementGroup[] = [];
  const intro = pages.find((p) => p.num === 1)?.lines ?? [];
  const start = intro.findIndex((s) => /^a\s*bstract\b/i.test(s));
  const end = intro.findIndex((s, i) => i > start && /^(?:1\.? )?introduction\b/i.test(s));
  const abstract = start < 0 ? [] : intro.slice(start, end < 0 ? start + 65 : end);
  const text = abstract.join(' ');
  const pairedScores = new Map<string, Observation[]>();
  const multi = text.match(
    /(\d+(?:\.\d+)?)% and (\d+(?:\.\d+)?)% F1 on ([\w-]+) (\d+\.\d+) and (?:\3 )?(\d+\.\d+) respectively/i,
  );
  function pair(
    metric: string,
    dataset: string,
    scope: string,
    claim: Evidence,
    cell: Evidence,
    reason: string,
  ) {
    const base = { metric, dataset, scope, variant: '', unit: '' };
    result.push({
      ...base,
      records: [
        { ...base, ...claim },
        { ...base, ...cell },
      ],
      differs: false,
      status: 'uncertain',
      reason,
      attribution: '按任务、指标和表头定位。请在原件中确认实验设置。',
    });
  }
  function origin(value: string, excerpt: string) {
    const hits = abstract.filter(
      (s) => s.match(/\d+(?:\.\d+)?/g)?.includes(value) && excerpt.includes(value),
    );
    if (hits.length !== 1) return;
    return {
      page: 1,
      location: '摘要',
      kind: 'abstract' as const,
      anchorLine: hits[0]!,
      value,
      excerpt,
    };
  }
  for (const { lines, num } of pages) {
    for (const [i, caption] of lines.entries()) {
      const tag = caption.match(/^Table\s+(\d+)\s*[:.]\s+/i)?.[1];
      if (!tag) continue;
      const row = (anchorLine: string, value: string, tablePosition: string): Evidence => ({
        page: num,
        location: '表 ' + tag,
        kind: 'table',
        anchorLine,
        value,
        tablePosition,
      });
      const before = lines.slice(Math.max(0, i - 52), i);
      const prev = before.findLastIndex((x) => /^(?:Table|Figure)\s*\d+/i.test(x));
      const body = before.slice(prev + 1);
      const after = lines.slice(i + 1, i + 55);
      const next = after.findIndex((s) => /^(?:Table|Figure)\s*\d+/i.test(s));
      const below = next < 0 ? after : after.slice(0, next);
      // Parallel EM/F1 tables: only the last two fields belong to the right
      // panel. Require an explicit task, split, and a matching labelled model.
      const context = caption + ' ' + (lines[i + 1] ?? '');
      const dev = context.match(/\bdev (?:data|set) of ([A-Za-z][\w-]+)/i)?.[1];
      const sub = body
        .map((s) => s.match(/^\(([a-z])\) .+ on (?:the )?([\w-]+) dev set$/i))
        .find(Boolean);
      const columns = body.findLastIndex((s) => /^(?:EM F1 ){0,3}EM F1$/i.test(s));
      if (columns >= 0 && (dev || sub)) {
        const dataset = dev ?? sub![2]!;
        const parallel = body[columns]!.length > 5;
        if (parallel === !!sub)
          for (const line of body.slice(columns + 1)) {
            const cell = line.match(
              /(?:^|\d+\.\d+ )([A-Za-z][\w -]{1,34} \((?:single|ensemble)\)) (\d+\.\d+) (\d+\.\d+)$/i,
            );
            if (!cell || parallel !== (cell.index !== 0)) continue;
            const variant = cell[1]!;
            const key = JSON.stringify([dataset.toLowerCase(), variant.toLowerCase()]);
            const list = pairedScores.get(key) ?? [];
            list.push({
              metric: 'EM',
              dataset,
              scope: '验证集',
              variant,
              unit: '',
              kind: 'table',
              page: num,
              location: '表 ' + tag + (sub?.[1] ?? ''),
              anchorLine: line,
              excerpt: cell[0].slice(cell[0].indexOf(variant)),
              value: cell[2]!,
              tablePosition: variant + ' × EM',
            });
            pairedScores.set(key, list);
          }
      }
      // Two versioned tasks share EM/F1 subcolumns. Respect "respectively".
      const pos = body.findLastIndex((s) => /^EM F1 EM F1$/i.test(s));
      const versions = body[pos - 1]?.match(/^([A-Za-z][\w-]+) (\d+\.\d+) \1 (\d+\.\d+)$/i);

      if (
        multi &&
        versions &&
        multi[3]!.toLowerCase() === versions[1]!.toLowerCase() &&
        caption.includes(versions[1]!)
      ) {
        const candidates = body
          .slice(pos + 1)
          .map((s) =>
            s.match(/^(.+?) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)$/),
          )
          .filter(
            (m) =>
              m &&
              !/\b(?:human|baseline)\b/i.test(m[1]!) &&
              [0, 1].every((j) => {
                const slot = versions.slice(2).indexOf(multi[4 + j]!);
                return slot >= 0 && m[3 + 2 * slot] === multi[j + 1];
              }),
          );
        if (candidates.length === 1)
          for (const j of [0, 1]) {
            const m = candidates[0]!,
              v = multi[j + 1]!,
              task = versions[1] + ' ' + multi[j + 4];
            const a = origin(v, multi[0]);
            if (!a) continue;
            pair(
              'F1',
              task,
              m[1]!,
              { ...a, unit: '%' },
              row(m[0], v, m[1] + ' × ' + task + ' F1'),
              '两列同值指向同一行，摘要未明确划分，表中未标百分号',
            );
          }
      }
      // A model row may have equal scores on Dev and Test. Never pick one.
      const split = body.findLastIndex((s) => /^Dev Test Dev Test$/i.test(s));
      if (/^Exact Match F1$/i.test(body[split - 1] ?? '')) {
        for (const s of body.slice(split + 1)) {
          const m = s.match(
            /^([A-Za-z][A-Za-z -]{2,42}) (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%$/,
          );
          if (!m || m[4] !== m[5]) continue;
          const claim = text.match(
            /(?:build|train|use|present|evaluate) (?:a |an |our )?(?:strong )?([a-z -]{2,42}) model,? (?:which )?(?:achieves|obtains) (?:an? )?F1 (?:score )?of (\d+(?:\.\d+)?)%/i,
          );
          if (!claim || claim[1]!.toLowerCase() !== m[1]!.toLowerCase() || claim[2] !== m[4])
            continue;
          const a = origin(claim[2]!, claim[0]);
          if (a)
            pair(
              'F1',
              '',
              m[1]!,
              { ...a, unit: '%' },
              { ...row(s, m[4]!, m[1] + ' × F1 · Dev / Test 同值'), unit: '%' },
              '摘要未注明数据划分，验证集与测试集均有此值',
            );
        }
      }
      // Dual reporting channels such as publication and leaderboard.
      const task = caption.match(/\bon (?:the )?([\w-]+) dataset\b/i)?.[1];
      if (
        task &&
        text.includes(task) &&
        body.some((s) => /^Single Model EM\s*\/\s*F1 EM\s*\/\s*F1$/i.test(s))
      ) {
        const claim = text.match(
          /single model,? (?:trained )?with (?:augmented data|data augmentation),? (?:achieves|obtains|reaches|reports) (\d+(?:\.\d+)?) F1(?: score)?(?: \d+)? on the test set/i,
        );
        const matching = body
          .filter((s) => /^Test set:\s+.*\baugmentation\b/i.test(s))
          .map((s) =>
            s.match(/^Test set: (.+?) \d+(?:\.\d+)? \/ (\d+(?:\.\d+)?) \d+(?:\.\d+)? \/ \2$/i),
          )
          .filter((m) => m && claim && m[2] === claim[1]);
        if (claim && matching.length === 1) {
          const m = matching[0]!,
            a = origin(m[2]!, claim[0]);
          if (a)
            pair(
              'F1',
              task,
              '测试集 · 数据增强',
              a,
              row(m[0], m[2]!, m[1] + ' × Test F1'),
              '两组 EM / F1 的 F1 同值，摘要未注明增强倍数',
            );
        }
      }
      // Require both an exact model name and the named benchmark. Sharing
      // a top-1 score with a different architecture is insufficient.
      const top = text.match(
        /\b([A-Za-z][\w-]+) (?:achieves|obtains|reaches|reports) (?:state-of-the-art )?(\d+(?:\.\d+)?)% top-1 accuracy on ([\w-]+)/i,
      );
      if (
        top &&
        caption.includes(top[3]!) &&
        /^Model Top-1 Acc(?:uracy|\.)\s/i.test(below.find((s) => /^Model /.test(s)) ?? '')
      ) {
        const hits = below.filter((s) => s.startsWith(top[1] + ' ' + top[2] + '% '));
        const a = origin(top[2]!, top[0]);
        if (a && hits.length === 1)
          pair(
            '准确率',
            top[3]!,
            top[1] + ' · Top 1',
            { ...a, unit: '%' },
            { ...row(hits[0]!, top[2]!, top[1] + ' × Top-1'), unit: '%' },
            '模型、指标与数值对应，摘要未明确评测划分',
          );
      }
      if (
        direction &&
        /ensemble/i.test(caption) &&
        direction(caption) &&
        below.some((s) => /^Model BLEU$/i.test(s))
      ) {
        const translation = direction(caption);
        for (const source of pages.filter((p) => p.num === num - 1 || p.num === num))
          for (const [n, line] of source.lines.entries()) {
            const excerpt = line + ' ' + (source.lines[n + 1] ?? '');
            const ensemble = excerpt.match(
              /\bensemble (\d+) ([\w-]+) models\b.{0,80}?\b(\d+\.\d+) BLEU\b/i,
            );
            if (
              !ensemble ||
              !line.includes(ensemble[3]!) ||
              direction(excerpt) !== translation ||
              excerpt.match(/reported in Table (\d+)/i)?.[1] !== tag
            )
              continue;
            const hits = below.filter(
              (s) =>
                s.startsWith(ensemble[2] + ' ') &&
                s.endsWith('(' + ensemble[1] + ' models) ' + ensemble[3]),
            );
            if (hits.length !== 1) continue;
            const v = ensemble[3]!;
            pair(
              'BLEU',
              caption.includes('WMT') && excerpt.includes('WMT') ? 'WMT' : '',
              translation,
              {
                page: source.num,
                location: '正文',
                kind: 'body',
                value: v,
                anchorLine: line,
                excerpt,
              },
              row(hits[0]!, v, hits[0]!.slice(0, -v.length).trim() + ' × BLEU'),
              '方向、集成数量与表号一致，正文未明确分词配置',
            );
          }
      }
    }
  }
  for (const records of pairedScores.values()) {
    const [a, b] = records;
    if (records.length !== 2 || !a || !b || a.page === b.page || a.value === b.value) continue;
    pair(
      'EM',
      a.dataset,
      a.scope + ' · ' + a.variant,
      a,
      b,
      '两表的模型名与验证集一致，配置和消融范围仍需确认',
    );
  }
  return result;
}

// Surface narrow, explicit method conflicts for review, never as measured differences.
export function methodLinks(pages: BenchmarkPage[]) {
  const groups: MeasurementGroup[] = [];
  const byTarget = new Map<string, Observation[]>();
  for (const { num, lines } of pages) {
    for (const line of lines) {
      if (
        line.length > 350 ||
        /\b(?:not|never|except|initially|then|before|after|baseline|previous|if|could|may|but|only)\b|没有|未|之后|最初|先|再|基线|如果|除外|仅|随后/i.test(
          line,
        )
      )
        continue;
      const training =
        line.match(
          /\b(?:during|throughout|in) (?:the )?(fine[- ]?tuning|pre[- ]?training|training)\b/i,
        )?.[1] ?? line.match(/(微调|预训练|训练)(?:阶段|期间|过程|时|中)/)?.[1];
      if (!training) continue;
      const action =
        line.match(
          /\bwe (froze|freeze|updated|update|trained|train) (?:all (?:the )?parameters of )?(?:the )?((?:(?:image|text|vision|audio|visual|language) )?(?:encoder|decoder|backbone))\b/i,
        ) ??
        line.match(
          /(?:我们|本文)(?:在(?:预训练|微调|训练)(?:阶段|中|时|期间))?(冻结|更新|训练)了?((?:图像|视觉|文本|音频|语言)?(?:编码器|解码器|主干网络))/,
        );
      if (!action) continue;
      const target = action[2]!.toLowerCase(),
        phase = training.toLowerCase().replace(/[ -]/g, '');
      const value = action[1]!;
      const k = target + ' · ' + phase,
        list = byTarget.get(k) ?? [];
      if (list.length < 3)
        list.push({
          page: num,
          kind: 'body',
          location: '方法陈述',
          metric: '参数更新',
          scope: k,
          variant: '',
          dataset: '',
          unit: '',
          value,
          anchorLine: line,
          conditions: { 训练阶段: phase, 对象: target },
        });
      byTarget.set(k, list);
    }
  }
  for (const [scope, records] of byTarget) {
    if (
      records.length !== 2 ||
      records.filter((r) => /冻结|froze|freeze/i.test(r.value)).length !== 1
    )
      continue;
    groups.push({
      scope,
      metric: '参数更新',
      records,
      status: 'uncertain',
      differs: false,
      variant: '',
      dataset: '',
      reason: '同一阶段出现冻结和更新两种描述，请核实模型版本、层范围与训练顺序',
    });
  }
  return groups;
}
