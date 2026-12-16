import type { Observation, MeasurementGroup } from './consistency';

// Only compare qualifiers actually present in the claim. Absence is unknown,
// not a default value (e.g. a missing batch size is not a batch size of 1).
export function conditions(text: string) {
  const fields: Record<string, string> = {};
  const capture = (key: string, rule: RegExp) => {
    const match = text.match(rule);
    if (match) fields[key] = (match[1] ?? match[0]).toLowerCase().replace(/\s+/g, ' ');
  };
  capture(
    '统计口径',
    /\b(?:mean|average|median|p\d{1,2}(?:\.\d+)?|(?:\d+)(?:st|nd|rd|th) percentile|best|worst|maximum|minimum|min|max|peak)\b|(?<!宏|微|加权)平均值?|均值|中位数|最佳|最优|最大值|最小值/i,
  );
  if (/^(?:平均值?|均值|average)$/.test(fields['统计口径'] ?? '')) fields['统计口径'] = 'mean';
  if (fields['统计口径'] === '中位数') fields['统计口径'] = 'median';
  const percentile = text.match(
    /(?:第\s*)?(\d{1,2}(?:\.\d+)?)\s*(?:百分位|(?:st|nd|rd|th) percentile)/i,
  );
  if (percentile) fields['统计口径'] = 'p' + percentile[1];
  capture('聚合方式', /\b(?:micro|macro|weighted|samples averaged)\b|宏平均|微平均|加权平均/i);
  capture(
    '设备',
    /\b(?:cpus?|gpus?|tpus?|NVIDIA (?:[A-Z]\d{2,4}|RTX\s*\d+)|[AHV]\d00|T4|L4|RTX\s*\d+)\b/i,
  );
  if (fields['设备'])
    fields['设备'] = fields['设备']
      .toUpperCase()
      .replace(/^NVIDIA /, '')
      .replace(/^((?:C|G|T)PU)S$/, '$1');
  capture('批大小', /(?:\bbatch(?:[ _-]?size)?|批大小|批次大小)\s*(?:of|is|为|=|:|：)?\s*(\d+)/i);
  if (/\bbatch(?:[ _-]?size)?\s+(?:(?:of|is)\s+)?one\b/i.test(text)) fields['批大小'] = '1';
  capture('阈值', /(?:\b(?:cutoff|threshold)\b|阈值)\s*(?:of|is|为|=|:|：)?\s*(\d*\.?\d+%?)/i);
  const threshold = fields['阈值'];
  if (threshold)
    fields['阈值'] = String(parseFloat(threshold) / (threshold.endsWith('%') ? 100 : 1));
  capture('检索范围', /(?:前\s*(\d+)\s*(?:条|个|项|名|篇))/);
  const top = text.match(/\btop[- ]?(\d+)\b|(?:recall|precision|召回率|精确率)\s*@\s*(\d+)/i);
  if (top) fields['检索范围'] = top[1] ?? top[2]!;
  if (fields['检索范围']) fields['检索范围'] = 'Top ' + fields['检索范围'];
  if (/\b(?:after|following) deduplication\b|去重后/i.test(text)) fields['数据处理'] = '去重后';
  else if (/\bbefore deduplication\b|去重前/i.test(text)) fields['数据处理'] = '去重前';
  const aggregation = fields['聚合方式'];
  if (aggregation === '宏平均') fields['聚合方式'] = 'macro';
  if (aggregation === '微平均') fields['聚合方式'] = 'micro';
  if (aggregation === '加权平均') fields['聚合方式'] = 'weighted';
  capture(
    '验证方案',
    /(?:受试者间|受试者内|留一法?|\d+\s*折)?交叉验证|\b(?:leave-one-out|(?:\d+-fold )?cross[- ]validation)\b/i,
  );
  capture(
    '预测提前量',
    /\b(?:[\w-]+ (?:weeks?|hours?|days?|months?|years?) (?:in advance|ahead))\b|提前\s*\d+\s*(?:天|周|个月|年)/i,
  );
  capture('数据子集', /(?:(?!在|于|的|用|从)\p{Script=Han}){0,8}子集|\b[\w-]+ subset\b/iu);
  if (/严格(?:边界)?匹配|exact match(?:ing)?\b/i.test(text)) fields['匹配标准'] = '严格匹配';
  else if (/部分(?:匹配|重合|重叠)|partial (?:match|overlap)/i.test(text))
    fields['匹配标准'] = '部分匹配';
  if (/延迟|\blatency\b/i.test(text)) {
    if (/\b(?:locally|on-device|on-board)\b|本地执行|端侧运行/i.test(text))
      fields['执行位置'] = '本机';
    else if (
      /\b(?:remotely|(?:via|through|to) (?:the |a )?(?:base station|server|cloud))\b|云端执行|远程处理/i.test(
        text,
      )
    )
      fields['执行位置'] = '远端';
  }
  capture(
    '算法',
    /随机森林|线性判别分析|支持向量机|逻辑回归|决策树|朴素贝叶斯|\b(?:random forest|linear discriminant analysis|support vector machine|logistic regression|decision tree|naive bayes)\b/i,
  );
  // Collection and training settings describe distinct populations, even
  // when neither the benchmark name nor its test split changes.
  if (/\b(?:daytime|daylight)\b|白天|日间|白昼/i.test(text)) fields['采集时段'] = '白天';
  else if (/\b(?:at night|nighttime|night-time)\b|夜间|夜晚|夜景/i.test(text))
    fields['采集时段'] = '夜间';
  if (/\btrain(?:ing|ed)?\b|训练/i.test(text)) {
    const portion = text.match(
      /(\d{1,3}(?:\.\d+)?)\s*%\s*(?:of (?:the )?(?:label(?:l)?ed |training )?(?:images|data|samples|examples)|的?训练(?:数据|集|样本))/i,
    );
    if (portion) fields['训练数据占比'] = portion[1] + '%';
    else if (
      /\bhalf (?:of )?(?:the )?(?:label(?:l)?ed |training )?(?:images|data|samples|examples)\b|一半(?:的)?训练/i.test(
        text,
      )
    )
      fields['训练数据占比'] = '50%';
    else if (
      /\b(?:the )?(?:full (?:set of )?|all (?:of )?(?:the )?)(?:label(?:l)?ed |training )?(?:images|data|samples|examples)\b|(?:全部|全量)训练/i.test(
        text,
      )
    )
      fields['训练数据占比'] = '100%';
  }
  capture(
    '输入长度',
    /(?:输入|音频|序列|视频)(?:长度|时长)?(?:固定)?(?:为|是|=|：)?\s*(\d+(?:\.\d+)?\s*(?:秒|毫秒|分钟|帧|个字符|tokens?))/i,
  );
  capture('随机种子', /(?:\bseed|随机种子)\s*(?:of|is|为|=|:|：)?\s*(\d+)/i);
  capture(
    '实验组',
    /\b(?:control|intervention|treatment|placebo|experimental|adult|child|pediatric|female|male)\s+(?:group|cohort|arm|participants?)\b|对照组|实验组|干预组|成人组|儿童组/i,
  );
  capture('年份', /(?:\b(?:in|during|for|year)\s+|于)((?:19|20)\d{2})\b/i);
  capture(
    '数据划分',
    /\b(?:train(?:ing)?|validation|dev|test(?:ing)?)\b(?=[ -]+(?:set|data|split|accuracy|precision|recall|macro|micro|F1|AUC|sample))|训练集|测试集|验证集/i,
  );
  const split = fields['数据划分'];
  if (split)
    fields['数据划分'] = /train|训练/i.test(split)
      ? '训练集'
      : /test|测试/i.test(split)
        ? '测试集'
        : '验证集';
  if (/\b(?:without|no|w\/o)\s+(?:data )?augmentation|未使用增强|不使用数据增强/i.test(text))
    fields['数据增强'] = '关闭';
  else if (/\bwith\s+(?:data )?augmentation|使用数据增强/i.test(text)) fields['数据增强'] = '开启';
  if (/\bensemble\b|集成模型/i.test(text)) fields['推理方式'] = '集成';
  else if (/\bsingle model\b|单模型/i.test(text)) fields['推理方式'] = '单模型';
  return fields;
}

export function numericValue(value: string) {
  return Number(value.replaceAll(',', ''));
}

function decide(group: MeasurementGroup) {
  const { records, metric } = group;
  const keys = new Set(records.flatMap((r) => Object.keys(r.conditions ?? {})));
  const differences: string[] = [],
    unknown: string[] = [];
  for (const key of keys) {
    const values = [...new Set(records.map((r) => r.conditions?.[key]))];
    if (values.length <= 1) continue;
    const named = values.filter(Boolean);
    (named.length > 1 ? differences : unknown).push(
      key + '（' + named.join(' / ') + (values.includes(undefined) ? ' / 未注明' : '') + '）',
    );
  }
  if (differences.length || unknown.length) {
    group.status = differences.length ? 'conditions' : 'uncertain';
    group.reason = [...differences, ...unknown].join('、');
    return;
  }
  const units = new Set(records.map((r) => r.unit));
  const mixed = units.size > 1;
  let values = records.map((r) => numericValue(r.value));
  let unit = records[0]!.unit;
  if (mixed) {
    if (metric === '延迟' && records.every((r) => /^(?:ms|s|毫秒|秒)$/i.test(r.unit))) {
      unit = 'ms';
      values = values.map((v, i) =>
        /^(?:s|秒)$/i.test(records[i]!.unit) ? Number((v * 1000).toPrecision(14)) : v,
      );
    } else if (
      /^(?:准确率|召回率|精确率|F1|AUC)$/.test(metric) &&
      units.has('%') &&
      records.every((r, i) => r.unit === '%' || (!r.unit && values[i]! > 0 && values[i]! < 1))
    ) {
      unit = '%';
      values = values.map((v, i) =>
        records[i]!.unit === '%' ? v : Number((v * 100).toPrecision(14)),
      );
    } else {
      group.status = 'uncertain';
      group.reason = '单位或比例口径未明确';
      return;
    }
    group.conversion = records
      .flatMap((r, i) => (r.unit === unit ? [] : [r.value + r.unit + ' = ' + values[i] + unit]))
      .join('，');
  }
  group.normalized = values;
  group.comparisonUnit = unit;
  group.differs = new Set(values).size > 1;
  group.status = group.differs ? 'difference' : 'equal';
}

// Preserve conflicts within a condition even if another experiment is present.
export function compareRecords(base: MeasurementGroup): MeasurementGroup[] {
  const byContext = new Map<string, Observation[]>();
  for (const row of base.records) {
    const context = JSON.stringify(row.conditions ?? {});
    if (!byContext.has(context)) byContext.set(context, []);
    byContext.get(context)!.push(row);
  }
  const result: MeasurementGroup[] = [];
  function append(records: Observation[]) {
    const origins = new Set(
      records.map((r) => [r.kind, r.location, r.page, r.paragraph].join('/')),
    );
    if (records.length > 1 && origins.size < 2) return;
    const group = { ...base, records };
    if (records.length > 1) decide(group);
    result.push(group);
  }
  if (byContext.size > 1)
    for (const records of byContext.values()) if (records.length > 1) append(records);
  append(base.records);
  return result;
}
