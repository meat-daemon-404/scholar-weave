/**
 * 传智杯 id=10040 典型科研场景内置基准语料与测试夹具：
 * 1. Attention Is All You Need (1706.03762v1 vs 1706.03762v7) 跨版本语义去重与差异
 * 2. 1706.03762v1_img.pdf 扫描件 OCR 选页与重建模拟
 * 3. Understanding Deep Learning (541 页超长教材) 章节分层索引示例
 * 4. 局域引用网络 + arXiv 候选论文 + 消融实验 CSV 数据集
 */

import type { ArxivCandidate, GraphPaperNode } from './citation-graph';
import type { PaperInput } from './pdf-dedup';

export const DEMO_PAPER_V1: PaperInput = {
  id: 'arxiv-1706.03762v1',
  arxivId: '1706.03762v1',
  title: 'Attention Is All You Need',
  text: [
    'Abstract\nThe dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely [1, 2]. Experiments on two machine translation tasks show these models to be superior in quality while being more parallelizable and requiring significantly less time to train.',
    '1 Introduction\nRecurrent neural networks, long short-term memory [13] and gated recurrent neural networks in particular, have been firmly established as state of the art approaches in sequence modeling and transduction problems [2, 3].',
    '3.2 Attention\nAn attention function can be described as mapping a query and a set of key-value pairs to an output. We compute the matrix of outputs as: Attention(Q, K, V) = softmax(Q K^T / sqrt(d_k)) V.',
    '5 Training\nWe trained on the standard WMT 2014 English-German dataset consisting of about 4.5 million sentence pairs. Our big model achieves 28.4 BLEU on the WMT 2014 English-to-German translation task.',
    'References\n[1] Dzmitry Bahdanau, Kyunghyun Cho, and Yoshua Bengio. Neural machine translation by jointly learning to align and translate. ICLR 2015.\n[2] Sepp Hochreiter and Jurgen Schmidhuber. Long short-term memory. Neural computation, 1997.\n[3] Ilya Sutskever, Oriol Vinyals, and Quoc V. Le. Sequence to sequence learning with neural networks. NeurIPS 2014.\n[13] Yoon Kim, Carl Denton, Luong Hoang, and Alexander M. Rush. Structured attention networks. ICLR 2017.',
  ].join('\n\n\f'),
};

export const DEMO_PAPER_V7: PaperInput = {
  id: 'arxiv-1706.03762v7',
  arxivId: '1706.03762v7',
  title: 'Attention Is All You Need',
  text: [
    'Abstract\nThe dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. The best performing models also connect the encoder and decoder through an attention mechanism. We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely [1, 2]. Experiments on two machine translation tasks show these models to be superior in quality while being more parallelizable and requiring significantly less time to train.',
    '1 Introduction\nRecurrent neural networks, long short-term memory [13] and gated recurrent neural networks in particular, have been firmly established as state of the art approaches in sequence modeling and transduction problems [2, 3].',
    '3.2 Attention\nAn attention function can be described as mapping a query and a set of key-value pairs to an output. We compute the matrix of outputs as: Attention(Q, K, V) = softmax(Q K^T / sqrt(d_k)) V. We divide the dot products by sqrt(d_k) to counteract the effect of small gradients in softmax for large d_k.',
    '5 Training\nWe trained on the standard WMT 2014 English-German dataset consisting of about 4.5 million sentence pairs. Our big Transformer model achieves 28.4 BLEU on WMT 2014 English-to-German and 41.8 BLEU on WMT 2014 English-to-French after training for 3.5 days on 8 P100 GPUs.',
    '6.2 Model Variations\nTo evaluate the importance of different components of the Transformer, we varied our base model in different ways, measuring the change in performance on English-to-German translation on development set newstest2013.',
    'References\n[1] Dzmitry Bahdanau, Kyunghyun Cho, and Yoshua Bengio. Neural machine translation by jointly learning to align and translate. ICLR 2015.\n[2] Sepp Hochreiter and Jurgen Schmidhuber. Long short-term memory. Neural computation, 1997.\n[3] Ilya Sutskever, Oriol Vinyals, and Quoc V. Le. Sequence to sequence learning with neural networks. NeurIPS 2014.\n[13] Yoon Kim, Carl Denton, Luong Hoang, and Alexander M. Rush. Structured attention networks. ICLR 2017.',
  ].join('\n\n\f'),
};

export const DEMO_SCANNED_PAGES = [
  { num: 1, text: '' },
  { num: 2, text: '   ' },
  { num: 3, text: 'Existing text layer with 120 characters already extracted cleanly from page 3 so OCR can skip this page safely.' },
  { num: 4, text: '' },
];

export const DEMO_TEXTBOOK_EXCERPT = [
  'Chapter 12 Transformers\n12.1 Processing text\nTransformers were originally introduced for natural language processing tasks such as machine translation [1].\f',
  '12.2 Dot-product self-attention\nThe scaled dot-product attention computes weights via softmax(Q K^T / sqrt(d_k)) V, enabling O(1) sequential path length between any two positions.\f',
  'Chapter 15 Diffusion Models\n15.1 Denoising score matching\nDiffusion models learn to reverse a gradual Gaussian noising process over T steps to synthesize high-fidelity scientific data.',
].join('');

export const DEMO_BILINGUAL_PAIRS = {
  en: [
    'We propose a new simple network architecture, the Transformer, based solely on attention mechanisms [1, 2].',
    'We compute the matrix of outputs as: Attention(Q, K, V) = softmax(Q K^T / sqrt(d_k)) V.',
    'Our big Transformer model achieves 28.4 BLEU on WMT 2014 English-to-German and 41.8 BLEU on English-to-French.',
  ],
  zh: [
    '我们提出了一种完全基于注意力机制的简洁网络架构——Transformer，彻底摒弃了循环与卷积结构 [1, 2]。',
    '输出矩阵计算公式为：Attention(Q, K, V) = softmax(Q K^T / sqrt(d_k)) V。',
    '我们的 Transformer 大模型在 WMT 2014 英德翻译上取得 28.4 BLEU，在英法翻译上取得 41.8 BLEU。',
  ],
};

export const DEMO_GRAPH_PAPERS: GraphPaperNode[] = [
  {
    id: 'bahdanau-2015',
    title: 'Neural Machine Translation by Jointly Learning to Align and Translate',
    year: 2015,
    arxivId: '1409.0473',
    keywords: ['attention', 'alignment', 'machine-translation', 'seq2seq'],
    cites: [],
  },
  {
    id: 'transformer-2017',
    title: 'Attention Is All You Need',
    year: 2017,
    arxivId: '1706.03762',
    keywords: ['transformer', 'self-attention', 'parallelization', 'machine-translation'],
    cites: ['bahdanau-2015'],
  },
  {
    id: 'bert-2018',
    title: 'BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding',
    year: 2018,
    arxivId: '1810.04805',
    keywords: ['transformer', 'pretraining', 'bidirectional', 'nlp'],
    cites: ['transformer-2017'],
  },
  {
    id: 'vit-2020',
    title: 'An Image is Worth 16x16 Words: Transformers for Image Recognition at Scale',
    year: 2020,
    arxivId: '2010.11929',
    keywords: ['transformer', 'vision', 'self-attention', 'optical-imaging'],
    cites: ['transformer-2017'],
  },
  {
    id: 'pinn-optics-2023',
    title: 'Physics-Informed Transformers for Inverse Optical Nanostructure Design',
    year: 2023,
    arxivId: '2305.01984',
    keywords: ['transformer', 'optics', 'inverse-design', 'physics-informed'],
    cites: ['transformer-2017', 'vit-2020'],
  },
];

export const DEMO_ARXIV_CANDIDATES: ArxivCandidate[] = [
  {
    arxivId: '2502.11402',
    title: 'Sparse Self-Attention for High-Resolution Diffractive Optical Neural Networks',
    authors: ['L. Chen', 'Y. Wang', 'Z. Sun'],
    published: '2025-02-18',
    summary: 'Integrates sparse transformer attention with physical optical diffraction layers for photonic computing.',
    categories: ['physics.optics', 'cs.LG'],
  },
  {
    arxivId: '2411.08912',
    title: 'Hallucination-Free Scientific RAG with Line-Level Provenance Verification',
    authors: ['M. Zhang', 'K. Patel'],
    published: '2024-11-14',
    summary: 'Proposes deterministic LCS line-level grounding and numerical consistency checks for academic PDF QA.',
    categories: ['cs.CL', 'cs.IR'],
  },
  {
    arxivId: '2408.04123',
    title: 'Automated TikZ and Vector Diagram Synthesis from Experimental Ablation Tables',
    authors: ['S. Kim', 'H. Liu'],
    published: '2024-08-09',
    summary: 'Translates CSV experimental metrics into publication-grade LaTeX pgfplots and TikZ schematics.',
    categories: ['cs.CV', 'cs.DL'],
  },
];

export const DEMO_ABLATION_CSV = `Method,BLEU,Params_M,Latency_ms
RNN+Attn,24.6,68,142
ConvS2S,25.2,74,89
Transformer-Base,27.3,65,41
Transformer-Big,28.4,213,58
ScholarWeave-Hybrid,29.1,92,44`;
