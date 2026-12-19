import type { Observation, MeasurementGroup } from './consistency';

export const corpusName =
  /\b(?:ag[- ]?news|yelp|sst[- ]?2|imdb|cifar[- ]?\d+|imagenet(?:[- ]?\d+)?|mnist|squad(?:\s*v?\d\.\d)?|glue|coco(?:\s*20\d\d)?)\b/gi;
export const namedModel =
  /\b(?:(?:ConvNeXt|DeiT|EfficientNet|Swin|ViT)(?:[- ](?:tiny|small|base|large|XL|XXL|[BSTLH]\d?))?|(?:ResNet|BERT|RoBERTa|GPT|T5|LSTM|CNN)(?:[- ]?(?:base|large|\d+))?)\b/gi;

const device =
  /\b(?:cpus?|gpus?|tpus?|(?:NVIDIA (?:[A-Z]\d{2,4}|RTX\s*\d+)|[AHV]\d00|T4|L4|RTX\s*\d+)(?: GPUs?)?|(?:smart)?phones?|tablets?|laptops?|desktops?|workstations?)\b|手机|平板(?:电脑)?|笔记本(?:电脑)?|台式机|工作站/i;
const aggregationRule = /\b(?:micro|macro|weighted|samples averaged)\b|宏平均|微平均|加权平均/i;
function splitLabel(split: string) {
  return /train|训练/i.test(split) ? '训练集' : /test|测试/i.test(split) ? '测试集' : '验证集';
}

/** An entire parent label must identify a single condition. Do not promote
 * a substring of a combined label (e.g. "Test without augmentation"). */
export function tableAxis(label: string) {
  if (
    /^(?:(?:train(?:ing)?|validation|dev|test(?:ing)?)(?:[ -]+(?:set|data|split))?|训练集|验证集|测试集)$/i.test(
      label,
    )
  )
    return { kind: 'split', value: splitLabel(label) };
  if (label.match(corpusName)?.[0] === label)
    return { kind: 'corpus', value: label.toUpperCase().replace(/[- ]/g, '') };
  return { kind: 'other', value: label.toLowerCase() };
}

// A counted training population describes the input budget, not the
// evaluation split. Keep the original text for the size comparison.
function evaluationText(text: string) {
  return text.replace(/\b\d+(?:,\d{3})*\s+(?:labelled |labeled )?training samples\b/gi, ' ');
}
const splitRule =
  /\b(?:train(?:ing)?|validation|dev|test(?:ing)?)\b(?=[ -]+(?:set|data|split|accuracy|precision|recall|macro|micro|F1|AUC|sample|queries|cohort))|训练集|测试集|验证集|(?:测试|训练|验证)(?=准确率|精确率|召回率|F1|误差率)/i;
// Papers often omit "set" after a benchmark name. Require a proper name
// and a split at the end of a phrase, not just any occurrence of "test".
const shortSplit =
  /\b(?:[Oo]n|[Ii]n|[Ff]or|[Uu]sing|[Ff]rom|[Ww]ith) (?:the )?([A-Z][\w-]+(?: [A-Z][\w-]+){0,2}) (test|train|dev|validation)(?=$|[.,;:!?]|\s+(?:for|is|was|at|using|with)\b)/;
const regionRule =
  /(?:[东西南北中]部?|[A-Z])区(?=和|与|或|、|及|的|留出|测试|样本|数据|[，。])|\b(?:east|west|north|south|central)(?:ern)? (?:region|district|site)\b/i;

// Preserve a named test set even when it isn't a catalogued benchmark.
// Bare "the test set" and "该测试集" supply only the split, not a name.
function splitName(text: string) {
  const chinese = text.match(
    /(?:^|在|于|[，。])((?:(?![在于该的])\p{Script=Han}){1,10}?)(?:测试|训练|验证)集/u,
  )?.[1];
  if (chinese && !/^(?:同一|此|上述|独立|留出|全部|完整|整个|该)$/.test(chinese)) return chinese;
  const english = text
    .match(
      /(?:\b(?:on|in|for|using|from|with) |^)(?:the |an? )?([a-z][\w-]*(?: [a-z][\w-]*){0,2}) (?:test|training|validation|dev) (?:set|split|data|cohort|queries|recall|accuracy|precision)\b/i,
    )?.[1]
    ?.toLowerCase();
  if (
    english &&
    // In "Model R test accuracy", the model is already the subject,
    // not a second, named evaluation set.
    !/^(?:model|method) [a-z0-9][\w-]*$/.test(english) &&
    english.match(namedModel)?.[0] !== english &&
    !/\b(?:on|a|an|the|using|our|this|same|entire|full|held-out|in|for|with|and|of)\b/.test(english)
  )
    return english;
}

// Match a season in a time or collection phrase. "Fall prevention" and
// proper names containing a season are not evidence of a sampling period.
function samplingSeason(text: string) {
  const chinese = text.match(
    /([春夏秋冬])(?:季|天)(?=采集|采样|调查|样本|观测|抽样|的|[，。])/,
  )?.[1];
  if (chinese) return chinese + '季';
  const season =
    text.match(
      /\b(spring|summer|autumn|fall|winter) (?:survey|campaign|visit|wave|sampling|samples?|collection|observations?|cohort)\b/i,
    )?.[1] ??
    text.match(
      /\b(?:in|during) (?:the )?(spring|summer|autumn|fall|winter)\b(?=$|[.,;:]|\s+\d{4}\b)/i,
    )?.[1];
  const labels: Record<string, string> = {
    spring: '春季',
    summer: '夏季',
    autumn: '秋季',
    fall: '秋季',
    winter: '冬季',
  };
  return season && labels[season.toLowerCase()];
}

// Only compare qualifiers actually present in the claim. Absence is unknown,
// not a default value (e.g. a missing batch size is not a batch size of 1).
function precisionModes(text: string) {
  return new Set(
    Array.from(text.matchAll(/\b(?:fp(?:8|16|32|64)|bf16|int[48]|float(?:16|32|64))\b/gi), (m) =>
      m[0].toUpperCase().replace('FLOAT', 'FP'),
    ),
  );
}

// Compare only like-for-like observations. A missing facet is unknown,
// never a wildcard. Shared Chinese/English keys survive bilingual abstracts.
const cohortFacets: Record<string, Record<string, RegExp>> = {
  人群: {
    成人: /\badults?\b|成年人?|成人/i,
    儿童: /\b(?:child(?:ren)?|pa?ediatric|kids?)\b|儿童|儿科|小儿/i,
    青少年: /\b(?:adolescents?|teenagers?)\b|青少年/i,
    老年: /\b(?:elderly|seniors?|geriatrics?)\b|老年/i,
    新生儿: /\b(?:neonates?|newborns?)\b|新生儿/i,
  },
  性别亚组: {
    女性: /\b(?:women|female (?:patients?|participants?|subjects?|cohort|arm|group|adults?)|females)\b|女性|女患者|女受试者/i,
    男性: /\b(?:men|male (?:patients?|participants?|subjects?|cohort|arm|group|adults?)|males)\b|男性|男患者|男受试者/i,
  },
  实验阶段: {
    微调前:
      /\b(?:(?:prior to|before|without|pre[- ])\s*(?:task[- ]specific )?fine[- ]?tuning|not fine[- ]?tuned)\b|微调(?:之)?前|未经微调|未微调/i,
    微调后:
      /\b(?:following|after|post[- ])\s*(?:task[- ]specific )?fine[- ]?tuning\b|微调(?:之)?后|(?<!未)经微调的/i,
    干预前: /\b(?:before |pre[- ])(?:the )?(?:intervention|treatment)\b|干预前|治疗前/i,
    干预后: /\b(?:after |post[- ])(?:the )?(?:intervention|treatment)\b|干预后|治疗后/i,
  },
  模型角色: {
    教师: /\bteacher(?: model| network| classifier)?\b(?![- ]student)|教师(?:模型|网络)/i,
    学生: /\bstudent(?: model| network| classifier)\b|学生(?:模型|网络)/i,
  },
  预热: {
    预热前: /\b(?:before|prior to|without|pre[- ])\s*(?:a |the )?warm[- ]?up\b|预热前|未预热/i,
    预热后: /\b(?:after|following|post[- ])\s*(?:a |the )?warm[- ]?up\b|预热后|完成预热/i,
  },
  校准: {
    校准前:
      /\b(?:before|prior to|without|pre[- ])\s*(?:the )?calibration\b|\buncalibrated\b|校准前|未校准/i,
    校准后: /\b(?:after|following|post[- ])\s*(?:the )?calibration\b|校准后|完成校准/i,
  },
  样本扰动: {
    干净: /\b(?:clean|unperturbed) (?:test )?(?:examples?|data|images?|inputs?|samples?|set)\b|干净样本|未扰动/i,
    对抗: /\b(?:adversarial|perturbed) (?:test )?(?:examples?|data|images?|inputs?|samples?|set)\b|对抗(?:样本|输入|图像)/i,
  },
  // Keep the measured operation separate from training data, model names
  // and "before/after fine-tuning". One unspecified operation stays unknown.
  计时阶段: {
    预训练:
      /\bpre[- ]?training(?= (?:\w+ ){0,2}(?:latency|time|throughput|speed)\b)|预训练(?=.{0,6}(?:时延|延迟|耗时|吞吐量|速度))/i,
    微调: /\bfine[- ]?tuning(?= (?:\w+ ){0,2}(?:latency|time|throughput|speed)\b)|微调(?=.{0,6}(?:时延|延迟|耗时|吞吐量|速度))/i,
    训练: /(?<!pre[- ])\btraining(?= (?:mean |median |step |average |p\d+ )?(?:latency|time|throughput|speed)\b)|\bduring training\b|(?<!预)训练(?=.{0,6}(?:时延|延迟|耗时|吞吐量|速度))/i,
    推理: /\b(?:inference|prediction)(?= (?:mean |median |step |average |p\d+ )?(?:latency|time|throughput|speed)\b)|\b(?:during|at) inference\b|推理(?=.{0,6}(?:时延|延迟|耗时|吞吐量|速度))/i,
    部署: /\b(?:serving|deployment|online) (?:latency|time|throughput|speed)\b|(?:服务端|部署|线上)(?=.{0,6}(?:时延|延迟|耗时|吞吐量|速度))/i,
  },
  样本阶段: {
    筛查: /\bscreened\b|筛查(?=了|人数|共|\s*\d)|初筛/i,
    入组: /\b(?:(?:enrolled|recruited|(?<!final sample )included)\s+[\d,]+\s+(?:patients|participants|subjects))\b|纳入(?!分析)|入组|招募/i,
    随访: /\b(?:completed (?:the )?follow[- ]?up|at follow[- ]?up)\b|完成随访|随访结束/i,
    分析: /\b(?:analytic(?:al)? sample|final sample|included in (?:the )?(?:final )?analysis)\b|纳入分析|最终分析/i,
  },
};
// Prepositional modifiers can precede the subject or follow the value.
// Require a timed quantity and an end boundary so "for training data"
// cannot assign the training phase to an inference benchmark.
function timedContext(text: string) {
  if (!/\b(?:latency|throughput|speed|time|ms|seconds?)\b|时延|延迟|耗时|吞吐量|速度/i.test(text))
    return text;
  return text
    .replace(
      /\b(?:for|in|during|at)\s+(?:the\s+)?(pre[- ]?training|training|fine[- ]?tuning|inference|prediction|deployment|serving)(?:\s+(?:stage|phase))?(?=\s*(?:[,;:.，。)]|$))/gi,
      '$1 latency',
    )
    .replace(/(微调|预训练|训练|推理|部署)(?:时|阶段|期间)(?=[，。；、）)\s]|$)/g, '$1延迟');
}
function facetValues(text: string, key: string) {
  if (key === '计时阶段') text = timedContext(text);
  return Object.entries(cohortFacets[key]!)
    .filter(([, rule]) => rule.test(text))
    .map(([value]) => value);
}
export function conditions(text: string) {
  const fields: Record<string, string> = {};
  for (const key of Object.keys(cohortFacets)) {
    const values = facetValues(text, key);
    if (values.length === 1) fields[key] = values[0]!;
  }
  const capture = (key: string, rule: RegExp) => {
    const match = text.match(rule);
    if (match) fields[key] = (match[1] ?? match[0]).toLowerCase().replace(/\s+/g, ' ');
  };
  capture(
    '统计口径',
    /\b(?:mean|average|median|p\d{1,2}(?:\.\d+)?|(?:\d+)(?:st|nd|rd|th) percentile|best(?! (?:previously|prior|existing) )|worst|maximum|minimum|min|max|peak)\b|(?<!宏|微|加权)平均值?|均值|中位数|最佳|最优|最大值|最小值/i,
  );
  if (/^(?:平均值?|均值|average)$/.test(fields['统计口径'] ?? '')) fields['统计口径'] = 'mean';
  if (fields['统计口径'] === '中位数') fields['统计口径'] = 'median';
  const percentile = text.match(
    /(?:第\s*)?(\d{1,2}(?:\.\d+)?)\s*(?:百分位|(?:st|nd|rd|th) percentile)/i,
  );
  if (percentile) fields['统计口径'] = 'p' + percentile[1];
  const trainingSizes = new Set(
    Array.from(
      text.matchAll(
        /(?:\b(\d+(?:,\d{3})*)\s+(?:(?:labelled|labeled)\s+)?training (?:examples|samples|instances)\b|(\d+(?:,\d{3})*)\s*(?:个|条|份)?训练样本)/gi,
      ),
      (m) => (m[1] ?? m[2]!).replaceAll(',', ''),
    ),
  );
  if (trainingSizes.size)
    fields['训练样本数'] =
      trainingSizes.size === 1 ? [...trainingSizes][0]! : '多组 · ' + [...trainingSizes].join('/');
  capture('聚合方式', aggregationRule);
  // An unqualified AUC carries no evidence of the curve family.
  if (/\b(?:ROC[- ]?AUC|AUC[- ]?ROC|AUROC)\b/i.test(text)) fields['曲线类型'] = 'ROC';
  else if (/\b(?:PR[- ]?AUC|AUC[- ]?PR|AUPRC?)\b/i.test(text)) fields['曲线类型'] = 'PR';
  // Image dimensions and decoding settings change the experiment, not its score.
  const resolution = text.match(/(?:^|[^\d.])(\d{2,5})\s*[x×✕*]\s*(\d{2,5})(?!\d)/i);
  if (
    resolution &&
    /(?:resolution|pixels?|image|input|resize|crop|分辨率|像素|图像|输入|尺寸|裁剪)/i.test(text)
  )
    fields['分辨率'] = resolution[1] + ' × ' + resolution[2];
  const temp = text.match(
    /(?:\b(?:sampling |decoding )?temperature|(?:采样|解码)?温度)\s*(?:of|is|was|为|设为|=|:|：)?\s*(\d+(?:\.\d+)?|\.\d+)(?![\d%])/i,
  );
  if (temp) fields['温度'] = String(Number(temp[1]));
  capture('解码束宽', /(?:\bbeam (?:width|size)|束宽)\s*(?:of|is|was|为|=|:|：)?\s*(\d+)/i);
  capture('交叉验证折次', /(?:\bfold\s*(\d+)\b|第\s*\d+\s*折)/i);
  if (/\b(?:fine[- ]?tuned|pre[- ]?trained) on\b|预训练数据/i.test(text))
    fields['训练阶段'] = /fine[- ]?tuned/i.test(text) ? '微调' : '预训练';
  if (/\b(?:without|no) (?:external|additional) (?:training )?data|无额外数据/i.test(text))
    fields['额外数据'] = '未使用';
  else if (/\b(?:with|using) (?:external|additional) (?:training )?data|使用额外数据/i.test(text))
    fields['额外数据'] = '使用';
  capture('设备', device);
  capture('地区', regionRule);
  capture(
    '调查轮次',
    /\b(baseline|follow[- ]?up|initial|final|first|second|third) (?:survey|visit|assessment|wave|cohort)\b|(?:基线|初次|随访|复访|第[一二三四五\d]+轮)调查/i,
  );
  const season = samplingSeason(text);
  if (season) fields['采样季节'] = season;
  capture(
    '统计层级',
    /(?:实体|字符|词|句子?|文档|事件|片段|样本)级|\b(?:entity|token|word|sentence|document)[- ]level\b/i,
  );
  if (/\bwarm cache\b|\bcache (?:is )?warm\b|热缓存|缓存预热后/i.test(text)) fields['缓存'] = '热';
  else if (/\bcold cache\b|\bcache (?:is )?cold\b|冷缓存|缓存预热前/i.test(text))
    fields['缓存'] = '冷';
  if (fields['设备'])
    fields['设备'] = fields['设备']
      .toUpperCase()
      .replace(/^NVIDIA /, '')
      .replace(/ GPUS?$/, '')
      .replace(/^((?:C|G|T)PU)S$/, '$1');
  const precision = [...precisionModes(text)];
  if (precision.length === 1) fields['计算精度'] = precision[0]!;
  const without =
    /\b(?:without|no|not using|before|excluding)\s+(?:any\s+)?post[ -]?processing\b|(?:不使用|不含|未使用|没有|不做|不进行|无|未进行)后处理|后处理前/i.test(
      text,
    );
  const withPost =
    /\b(?:with|after|including|(?<!not )using)\s+(?:the\s+)?post[ -]?processing\b|(?<!未|不)(?:使用|含|进行|加入)后处理|后处理后/i.test(
      text,
    );
  if (without !== withPost) fields['后处理'] = without ? '未使用' : '已使用';
  const epochs = text.match(/\b(\d+)\s*epochs?\b|(?:训练|经过|第)\s*(\d+)\s*轮/i);
  if (epochs) fields['训练轮数'] = epochs[1] ?? epochs[2]!;
  capture(
    '批大小',
    /(?:\bbatch(?:[ _-]?size)?|批(?:量|次)?大小|批量|每批样本数)\s*(?:of|is|为|=|:|：)?\s*(\d+)/i,
  );
  if (/\bbatch(?:[ _-]?size)?\s+(?:(?:of|is)\s+)?one\b/i.test(text)) fields['批大小'] = '1';
  capture(
    '阈值',
    /(?:\b(?:cutoff|threshold)\b|阈值)\s*(?:of|is|was|(?:was )?set (?:at|to)|设(?:置)?为|调(?:整)?(?:为|至)|(?:降|升|提高|降低)至|为|=|:|：)?\s*(\d*\.?\d+%?)/i,
  );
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
    /随机森林|线性判别分析|支持向量机|逻辑回归|决策树|朴素贝叶斯|梯度提升|线性分类器|\b(?:random forest|linear discriminant analysis|support vector machine|logistic (?:regression|model)|decision tree|naive bayes|gradient boosting|linear classifier)\b/i,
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
    /(?:输入|音频|序列|视频)(?:长度|时长)?(?:固定)?(?:为|是|=|：)?\s*(\d+(?:\.\d+)?\s*(?:秒|毫秒|分钟|帧|个字符|(?:个\s*)?(?:词元|标记|tokens?)))/i,
  );
  const length =
    fields['输入长度'] ??
    text
      .match(
        /\b(?:inputs?|sequences?)(?:\s+lengths?)?(?:\s+(?:of|is|was)|\s*[:=])?\s*(\d+(?:\.\d+)?\s*tokens?)\b|\b(\d+)[- ]token (?:inputs?|sequences?)\b|\b(?:at|with|for)\s+(\d+)\s+tokens?\b(?!\s*(?:\/|per\b))/i,
      )
      ?.slice(1)
      .find(Boolean);
  if (length)
    fields['输入长度'] =
      length.replace(/\s+/g, '').replace(/(?:个)?(?:词元|标记|tokens?)$/i, '') +
      (/词元|标记|token/i.test(length) || /^\d+$/.test(length) ? ' tokens' : '');
  if (/未分词|不分词|\b(?:un|de)tokeni[sz]ed\b/i.test(text)) fields['分词方式'] = '未分词';
  else if (/分词(?:评估|计算|后)|使用分词|\btokeni[sz]ed\b/i.test(text))
    fields['分词方式'] = '分词';
  if (/(?:阳性|正)(?:类别|类)|\bpositive[- ]class\b/i.test(text)) fields['目标类别'] = '阳性';
  else if (/(?:阴性|负)(?:类别|类)|\bnegative[- ]class\b/i.test(text)) fields['目标类别'] = '阴性';
  capture(
    '重复次数',
    /\b(?:across|over|of)\s+(\d+|two|three|four|five|ten)\s+(?:runs?|trials?)\b|(?:\d+|[一二三四五六七八九十]+)次(?:运行|试验)/i,
  );
  capture('随机种子', /(?:\bseed|随机种子)\s*(?:of|is|为|=|:|：)?\s*(\d+)/i);
  capture(
    '实验组',
    /\b(?:control|intervention|treatment|placebo|experimental|adult|child|pediatric)\s+(?:group|cohort|arm|participants?)\b|对照组|实验组|干预组|成人组|儿童组/i,
  );
  capture('年份', /(?:\b(?:in|during|for|year)\s+|于)((?:19|20)\d{2})\b/i);
  const evaluated = evaluationText(text);
  const explicitSplit = evaluated.match(splitRule);
  if (explicitSplit) fields['数据划分'] = explicitSplit[0]!;
  const abbreviated = !fields['数据划分'] && evaluated.match(shortSplit);
  const split = fields['数据划分'] || (abbreviated && abbreviated[2]);
  const name = abbreviated ? abbreviated[1]?.toLowerCase() : split && splitName(text);
  if (name) fields['评测集'] = name;
  if (split) fields['数据划分'] = splitLabel(split);
  if (
    /\b(?:without|no|w\/o)\s+(?:data )?augmentation|未使用增强|(?:未采用|未使用|不使用)数据增强/i.test(
      text,
    )
  )
    fields['数据增强'] = '关闭';
  else if (/\bwith\s+(?:data )?augmentation|使用数据增强/i.test(text)) fields['数据增强'] = '开启';
  if (/\bensemble\b|集成模型/i.test(text)) fields['推理方式'] = '集成';
  else if (/\bsingle model\b|单模型/i.test(text)) fields['推理方式'] = '单模型';
  return fields;
}

// A list describes candidates, not a choice. A subsequent explicit choice
// can resolve that dimension (e.g. "both CPU and GPU. On GPU, latency ...").
function unresolved(
  text: string,
  selected: Record<string, string>,
  modelNamed: boolean,
  datasetNamed: boolean,
) {
  const multiple = (rule: RegExp, context = text) =>
    new Set(Array.from(context.matchAll(new RegExp(rule, 'gi')), (m) => m[0].toLowerCase())).size >
    1;
  for (const key of Object.keys(cohortFacets))
    if (!selected[key] && facetValues(text, key).length > 1) return key;
  if (!selected['设备'] && multiple(device)) return '设备';
  if (!selected['聚合方式'] && multiple(aggregationRule)) return '聚合方式';
  if (!selected['地区'] && multiple(regionRule)) return '地区';
  if (
    !selected['数据划分'] &&
    (multiple(splitRule, evaluationText(text)) ||
      /\b(?:training|train|validation|dev|test) and (?:training|train|validation|dev|test) (?:sets?|splits?)\b/i.test(
        text,
      ))
  )
    return '数据划分';
  if (
    !selected['检索范围'] &&
    /不同(?:候选|检索|列表)|\b(?:various|several|different) (?:cutoffs|list lengths|values of k)\b/i.test(
      text,
    )
  )
    return '检索范围';
  if (
    !selected['批大小'] &&
    /不同批大小|\bbatch sizes?\s+(?:of )?\d+\s+(?:and|or)\s+\d+/i.test(text)
  )
    return '批大小';
  if (
    !selected['阈值'] &&
    /不同阈值|\bthresholds?\s+(?:of )?[\d.]+\s+(?:and|or)\s+[\d.]+/i.test(text)
  )
    return '阈值';
  if (
    !datasetNamed &&
    !selected['评测集'] &&
    (multiple(corpusName) ||
      /\b(?:separate|different|multiple|two|three) (?:test )?(?:sets|datasets|corpora|sites|populations)\b|(?:不同|多个|两[个组种])(?:测试集|数据集|语料|地区)|分别在.{1,50}(?:和|与|、)/i.test(
        text,
      ))
  )
    return '数据集或实验分组';
  if (
    !modelNamed &&
    !selected['算法'] &&
    !selected['推理方式'] &&
    (multiple(namedModel) ||
      /\b(?:compared?|comparing)\s+.{1,90}\s+(?:with|to|and)\s+.{1,60}(?:model|classifier|network|transformer|system|detector|encoder)\b/i.test(
        text,
      ) ||
      /\b(?:models?|methods?|groups?|classifiers?|detectors?) [A-Z]\d*\s+(?:and|or|vs\.?)\s+(?:(?:model|method|group|classifier|detector) )?[A-Z]\d*\b/i.test(
        text,
      ) ||
      /(?:模型|方法|组别)\s*[A-Z0-9]+\s*(?:和|与|、)\s*(?:模型|方法|组别)?\s*[A-Z0-9]+|\b(?:both|several|two|multiple|different) (?:models|classifiers|methods|systems)\b|(?:比较|对比|评估).{0,35}(?:分类器|模型|算法)(?:和|与|、).{1,35}(?:分类器|模型|算法)/i.test(
        text,
      ))
  )
    return '模型或方法';
  return '';
}

/** Only carry explicit experiment setup across one sentence in one paragraph.
 * Training devices, incidental numbers and unrelated descriptive prose must
 * not silently become conditions of the next reported measurement. */
export function claimContext(
  sentence: string,
  previous: string,
  metric: string,
  modelNamed: boolean,
  datasetNamed: boolean,
) {
  const fields = conditions(sentence);
  // Design targets belong to the count, not to other metrics in the same
  // paragraph. An unqualified figure is unknown, not automatically observed.
  if (metric === '样本量') {
    const design = sentence.match(
      /\b(minimum required|required|minimum|target|planned|anticipated|expected|calculated|estimated|projected|desired)\s+sample size\b|(?:最低所需|最小|所需|目标|计划|预期|预计|估算|拟定|设计)(?:的)?样本量/i,
    );
    if (design) {
      fields['样本口径'] = /minimum|required|最低|最小|所需/i.test(design[0])
        ? '最低要求'
        : /estimated|calculated|估算/i.test(design[0])
          ? '估算值'
          : '计划值';
    }
  }
  const current = /(?:with and without|without and with)\s+post[ -]?processing/i.test(sentence)
    ? '后处理'
    : precisionModes(sentence).size > 1
      ? '计算精度'
      : unresolved(sentence, {}, false, false);
  const prior = previous && unresolved(previous, fields, modelNamed, datasetNamed);
  const ambiguous = current || prior;
  if (ambiguous) {
    delete fields[ambiguous];
    const unresolvedModel = ambiguous === '模型或方法';
    const unresolvedDataset = ambiguous === '数据集或实验分组';
    if (unresolvedModel) delete fields['算法'];
    if (unresolvedDataset) delete fields['评测集'];
    return {
      fields,
      antecedent: prior ? previous : '',
      unresolvedModel,
      unresolvedDataset,
      ambiguity: '存在多个候选' + ambiguous + '，数值归属未注明',
    };
  }
  if (!previous) return { fields, antecedent: '' };
  const setup = conditions(previous);
  const keys = [
    '人群',
    '性别亚组',
    '实验阶段',
    '计时阶段',
    '模型角色',
    '预热',
    '校准',
    '样本扰动',
    '样本阶段',
    '数据划分',
    '评测集',
    '聚合方式',
    '阈值',
    '检索范围',
    '算法',
    '地区',
    '数据子集',
    '采集时段',
    '验证方案',
    '数据增强',
    '目标类别',
    '输入长度',
    '分词方式',
    '后处理',
    '训练轮数',
    '训练样本数',
    '计算精度',
    '分辨率',
    '温度',
    '解码束宽',
    '交叉验证折次',
    '额外数据',
  ];
  if (['延迟', '吞吐量'].includes(metric) && !/\btrain(?:ing|ed)?\b|训练/i.test(previous))
    keys.push('设备', '批大小', '缓存', '执行位置');
  const referencesSetup =
    /\b(?:evaluat\w*|assess\w*|tested|measured|deploy\w*|benchmark\w*|set|using|used|ran|configured|validation|test|split)\b|评估|评测|验证|测试|采用|部署|设为|测量|运行|使用/i.test(
      previous,
    ) ||
    /\b(?:its|the (?:same )?(?:model|system|classifier))\b|该(?:模型|方法|系统|分类器|测试集)|同一/i.test(
      sentence,
    );
  if (!referencesSetup && !setup['缓存'] && !setup['算法']) return { fields, antecedent: '' };
  const splitChanged = fields['数据划分'] && fields['数据划分'] !== setup['数据划分'];
  for (const key of keys) {
    if (key === '评测集' && splitChanged) continue;
    if (!fields[key] && setup[key]) fields[key] = setup[key]!;
  }
  return { fields, antecedent: previous };
}

export function numericValue(value: string) {
  return Number(value.replaceAll(',', ''));
}

function timeInMs(unit: string) {
  if (/^(?:ms(?:ecs?)?|milliseconds?|毫秒)$/i.test(unit)) return 1;
  if (/^(?:s(?:ecs?)?|seconds?|秒钟?)$/i.test(unit)) return 1000;
  if (/^(?:[uμµ]s(?:ecs?)?|microseconds?|微秒)$/i.test(unit)) return 0.001;
  if (/^(?:minutes?|分钟)$/i.test(unit)) return 60000;
  if (/^(?:hours?|hrs?|h|小时)$/i.test(unit)) return 3600000;
  return undefined;
}

function multiplier(unit: string) {
  switch (unit.trim().toLowerCase()) {
    case 'm':
    case 'million':
    case '百万':
      return 1e6;
    case 'b':
    case 'billion':
    case '十亿':
      return 1e9;
    case '亿':
      return 1e8;
    case '万':
      return 1e4;
    case '':
      return 1;
    default:
      return undefined;
  }
}

function decide(group: MeasurementGroup) {
  const { records, metric } = group;
  const ambiguity = [...new Set(records.map((r) => r.ambiguity).filter(Boolean))];
  if (ambiguity.length) {
    group.status = 'uncertain';
    group.reason = ambiguity.join('、');
    return;
  }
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
  // A shared label across sections is insufficient when neither experiment
  // has an identifiable owner. Preserve evidence but withhold the arithmetic.
  if (
    !group.scope &&
    !group.variant &&
    !group.dataset &&
    records.every((r) => r.kind === 'body') &&
    records.some((r) => r.location.startsWith('§')) &&
    new Set(records.map((r) => r.location)).size > 1 &&
    /^(?:准确率|F1|精确率|召回率|RMSE|AUC)$/.test(metric)
  ) {
    group.status = 'uncertain';
    group.reason = '跨章节记录未能对齐实验对象';
    return;
  }
  const percent = /^(?:%|％|per\s?cent)$/i;
  const rate = /^(?:准确率|召回率|精确率|F1|AUC)$/.test(metric);
  const units = new Set(records.map((r) => r.unit));
  const mixed = units.size > 1;
  let values = records.map((r) => numericValue(r.value));
  let unit = records[0]!.unit;
  if (
    (['延迟', '训练耗时'].includes(metric) && records.some((r) => !timeInMs(r.unit))) ||
    (rate &&
      (records.some((r) => r.unit && !percent.test(r.unit)) ||
        (records.some((r, i) => !r.unit && values[i]! > 0 && values[i]! < 1) &&
          records.some((r, i) => !r.unit && values[i]! > 1))))
  ) {
    group.status = 'uncertain';
    group.reason = '单位或比例口径未明确';
    return;
  }
  if (mixed) {
    if (metric === '参数量' && records.every((r) => multiplier(r.unit))) {
      unit = 'M';
      values = values.map((v, i) =>
        Number(((v * multiplier(records[i]!.unit)!) / 1e6).toPrecision(14)),
      );
    } else if (metric === '吞吐量' && records.every((r) => /^(?:samples?|样本)/i.test(r.unit))) {
      unit = 'samples/s';
    } else if (['延迟', '训练耗时'].includes(metric)) {
      unit = metric === '延迟' ? 'ms' : 'min';
      values = values.map((v, i) =>
        Number(
          ((v * timeInMs(records[i]!.unit)!) / (metric === '训练耗时' ? 60000 : 1)).toPrecision(14),
        ),
      );
    } else if (
      rate &&
      records.every((r, i) => percent.test(r.unit) || (!r.unit && values[i]! > 0 && values[i]! < 1))
    ) {
      unit = '%';
      values = values.map((v, i) =>
        percent.test(records[i]!.unit) ? v : Number((v * 100).toPrecision(14)),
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
    const context = JSON.stringify([Object.entries(row.conditions ?? {}).sort(), row.ambiguity]);
    if (!byContext.has(context)) byContext.set(context, []);
    byContext.get(context)!.push(row);
  }
  const result: MeasurementGroup[] = [];
  function append(records: Observation[]) {
    const origins = new Map<string, Set<string>>();
    for (const row of records) {
      const key = JSON.stringify([row.kind, row.location, row.page, row.paragraph]);
      const values = origins.get(key) ?? new Set<string>();
      values.add(numericValue(row.value) + row.unit);
      origins.set(key, values);
    }
    if (records.length > 1 && origins.size < 2) return;
    const group = { ...base, records };
    if (records.length > 1) {
      decide(group);
      if (group.differs && [...origins.values()].some((values) => values.size > 1)) {
        result.push({
          ...base,
          records,
          differs: false,
          status: 'uncertain',
          reason: '同一段落或表格包含多个候选值，无法确定数值归属',
        });
        return;
      }
    }
    result.push(group);
  }
  if (byContext.size > 1)
    for (const records of byContext.values()) if (records.length > 1) append(records);
  append(base.records);
  if (!result.length) {
    for (const row of base.records) result.push({ ...base, records: [row] });
  }
  return result;
}
