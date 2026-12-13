import {
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_TEXTBOOK_EXCERPT,
  readerParagraphs,
} from '@scholarweave/research-engine';

// Optional reading aids for the bundled excerpts only. Look up the entire
// paragraph, not an arXiv id or a page number also found in uploaded PDFs.
// These are never written to the translation cache, the evidence corpus or a model prompt.
const abstract =
  '目前，主流的序列转换模型采用结构复杂的循环神经网络或卷积神经网络，其中包含编码器和解码器。';
const contribution =
  '我们提出了一种简洁的新网络架构 Transformer。它完全依靠注意力机制，去掉了循环和卷积结构 [1, 2]。两项机器翻译任务的实验表明，这些模型的翻译质量更高，并行能力更强，训练所需的时间也显著缩短。';
const introduction =
  '1 引言\n循环神经网络，尤其是长短期记忆网络 [13] 和门控循环神经网络，已成为解决序列建模与转换问题的先进方法 [2, 3]。';
const attention =
  '3.2 注意力\n注意力函数可以看作将一个查询和一组键值对映射到一个输出的函数。输出矩阵的计算公式为 Attention(Q, K, V) = softmax(Q K^T / sqrt(d_k)) V。';
const training =
  '5 训练\n我们使用标准的 WMT 2014 英德数据集进行训练。该数据集包含约 450 万个句对。';
const references = [
  '参考文献',
  '[1] Dzmitry Bahdanau、Kyunghyun Cho 和 Yoshua Bengio。《通过联合学习对齐与翻译实现神经机器翻译》。ICLR，2015 年。',
  '[2] Sepp Hochreiter 和 Jurgen Schmidhuber。《长短期记忆》。Neural Computation，1997 年。',
  '[3] Ilya Sutskever、Oriol Vinyals 和 Quoc V. Le。《使用神经网络进行序列到序列学习》。NeurIPS，2014 年。',
  '[13] Yoon Kim、Carl Denton、Luong Hoang 和 Alexander M. Rush。《结构化注意力网络》。ICLR，2017 年。',
];
const samples = new Map<string, string>();
function register(source: string, translation: string[]) {
  const original = readerParagraphs(source);
  if (original.length !== translation.length) return;
  original.forEach(({ text }, i) => samples.set(text, translation[i]!));
}
register(DEMO_PAPER_V7.text, [
  '摘要\n' + abstract + '表现最好的模型还通过注意力机制连接编码器和解码器。' + contribution,
  introduction,
  attention + '当 d_k 很大时，softmax 的梯度会变小。为抵消这一影响，我们将点积除以 sqrt(d_k)。',
  training +
    '大型 Transformer 模型使用 8 块 P100 GPU 训练 3.5 天后，在 WMT 2014 英译德和英译法任务上分别取得了 28.4 BLEU 和 41.8 BLEU。',
  '6.2 模型变体\n为评估 Transformer 各个组件的重要性，我们以不同方式改变了基础模型，并在开发集 newstest2013 上测量英译德翻译性能的变化。',
  ...references,
]);
register(DEMO_PAPER_V1.text, [
  '摘要\n' + abstract + contribution,
  introduction,
  attention,
  training + '我们的大型模型在 WMT 2014 英译德任务上取得了 28.4 BLEU。',
  ...references,
]);
register(DEMO_TEXTBOOK_EXCERPT, [
  '第 12 章 Transformer\n12.1 文本处理\nTransformer 最初为机器翻译等自然语言处理任务而提出 [1]。',
  '12.2 点积自注意力\n缩放点积注意力通过 softmax(Q K^T / sqrt(d_k)) V 计算权重，使任意两个位置之间的顺序路径长度为 O(1)。',
  '第 15 章 扩散模型\n15.1 去噪得分匹配\n扩散模型学习如何逆转一个分 T 步逐渐添加高斯噪声的过程，从而合成高保真科学数据。',
]);
export function sampleTranslation(source: string, text: string) {
  return source === 'demo' ? samples.get(text) : undefined;
}
