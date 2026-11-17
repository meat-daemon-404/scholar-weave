import { useMemo, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import {
  DEMO_BILINGUAL_PAIRS,
  DEMO_PAPER_V7,
  DEMO_TEXTBOOK_EXCERPT,
  alignBilingualParagraphs,
  answerQuestionFromCorpus,
  buildBidirectionalIndex,
  hierarchicalChunk,
  verifyClaimAgainstSources,
} from '@scholarweave/research-engine';

export function ReaderRagPage() {
  const [selectedRefNum, setSelectedRefNum] = useState<number | null>(1);
  const [activeBlockIdx, setActiveBlockIdx] = useState<number>(0);
  const [question, setQuestion] = useState<string>('Transformer achieves how many BLEU on WMT 2014?');
  const [customClaim, setCustomClaim] = useState<string>('Our model achieves 99.7 BLEU using 512 TPUs.');

  const refIndex = useMemo(() => buildBidirectionalIndex(DEMO_PAPER_V7.text), []);
  const bilingual = useMemo(
    () => alignBilingualParagraphs(DEMO_BILINGUAL_PAIRS.en, DEMO_BILINGUAL_PAIRS.zh),
    [],
  );
  const allChunks = useMemo(
    () => [
      ...hierarchicalChunk(DEMO_PAPER_V7.id, DEMO_PAPER_V7.text),
      ...hierarchicalChunk('udl-541', DEMO_TEXTBOOK_EXCERPT),
    ],
    [],
  );

  const ragResult = useMemo(
    () => answerQuestionFromCorpus(allChunks, question),
    [allChunks, question],
  );
  const hallucinationAudit = useMemo(
    () => verifyClaimAgainstSources(customClaim, ragResult.hits),
    [customClaim, ragResult.hits],
  );

  const formulaHtml = useMemo(
    () =>
      katex.renderToString('\\mathrm{Attention}(Q,K,V) = \\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V', {
        throwOnError: false,
        displayMode: true,
      }),
    [],
  );

  return (
    <div className="flex flex-col gap-5">
      <section className="zhicheng-card">
        <span className="rounded-[var(--r-pill)] bg-gold-wash px-3 py-1 text-xs font-semibold text-gold-ink">
          Module 2 & 3 · 版式感知双向跳转 + 抗幻觉 RAG 行级溯源
        </span>
        <h1 className="mt-2 text-2xl font-bold text-ink">
          正文 [n] ↔ References 双向精准跳转、双语对照与抗幻觉核验
        </h1>
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {/* 左栏：双语对照 + KaTeX + 双向跳转 */}
        <section className="zhicheng-card flex flex-col gap-4">
          <h2 className="m-0 text-lg font-bold text-ink">1. 双语对照阅读 &amp; [n] 双向跳转</h2>
          <div
            className="overflow-x-auto rounded-[var(--r-md)] border border-line bg-bg-soft p-3 text-center"
            dangerouslySetInnerHTML={{ __html: formulaHtml }}
          />
          <div className="flex flex-col gap-3">
            {bilingual.map((b) => (
              <div
                key={b.index}
                onClick={() => setActiveBlockIdx(b.index)}
                className={
                  activeBlockIdx === b.index
                    ? 'cursor-pointer rounded-[var(--r-md)] border-2 border-gold bg-gold-wash/40 p-3'
                    : 'cursor-pointer rounded-[var(--r-md)] border border-line bg-bg-soft p-3'
                }
              >
                <p className="m-0 text-xs font-medium text-ink">{b.en}</p>
                <p className="mt-1.5 mb-0 text-xs text-ink-2">{b.zh}</p>
                {b.refNums.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {b.refNums.map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedRefNum(num);
                        }}
                        className={
                          selectedRefNum === num
                            ? 'rounded bg-teal px-2 py-0.5 text-xs font-semibold text-white'
                            : 'rounded border border-line bg-card px-2 py-0.5 text-xs font-medium text-teal hover:bg-teal-wash'
                        }
                      >
                        跳转至 [{num}]
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="border-t border-line pt-3">
            <h3 className="m-0 text-sm font-bold text-ink">References 参考文献区（点击条目反查正文引用句）</h3>
            <div className="mt-2 flex flex-col gap-2">
              {refIndex.references.map((ref) => {
                const occs = refIndex.byRefNum[ref.num] ?? [];
                const active = selectedRefNum === ref.num;
                return (
                  <div
                    key={ref.num}
                    onClick={() => setSelectedRefNum(ref.num)}
                    className={
                      active
                        ? 'cursor-pointer rounded-[var(--r-sm)] border-2 border-teal bg-teal-wash/50 p-2.5 text-xs'
                        : 'cursor-pointer rounded-[var(--r-sm)] border border-line bg-bg-soft p-2.5 text-xs'
                    }
                  >
                    <div className="font-semibold text-ink">
                      [{ref.num}] {ref.raw}
                    </div>
                    {active && occs.length > 0 && (
                      <div className="mt-2 flex flex-col gap-1 border-t border-line pt-1.5 text-ink-2">
                        <span className="font-semibold text-teal">反查正文出现位置（{occs.length} 处）：</span>
                        {occs.map((o) => (
                          <div key={o.id}>
                            • P.{o.page} [{o.intent}]：{o.sentence}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 右栏：抗幻觉 RAG + 数值核验 */}
        <section className="zhicheng-card flex flex-col gap-4">
          <h2 className="m-0 text-lg font-bold text-ink">2. 抗幻觉 RAG 问答与源头行级溯源</h2>
          <div className="flex flex-col gap-2">
            <label className="text-xs font-semibold text-ink-2" htmlFor="rag-q">
              向已索引论文与教材库提问：
            </label>
            <input
              id="rag-q"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="rounded-[var(--r-md)] border border-line-field bg-bg-soft px-3 py-2 text-sm text-ink"
            />
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setQuestion('Transformer achieves how many BLEU on WMT 2014?')}
                className="rounded-[var(--r-pill)] border border-line bg-bg-soft px-2.5 py-1 text-xs text-ink-2 hover:bg-gold-wash"
              >
                BLEU 实验指标提问
              </button>
              <button
                type="button"
                onClick={() => setQuestion('Diffusion models Gaussian noising steps')}
                className="rounded-[var(--r-pill)] border border-line bg-bg-soft px-2.5 py-1 text-xs text-ink-2 hover:bg-gold-wash"
              >
                教材第 15 章扩散模型
              </button>
              <button
                type="button"
                onClick={() => setQuestion('quantum superconductor room temperature 2099')}
                className="rounded-[var(--r-pill)] border border-line bg-bg-soft px-2.5 py-1 text-xs text-ink-2 hover:bg-gold-wash"
              >
                无依据拒答测试
              </button>
            </div>
          </div>

          <div className="rounded-[var(--r-md)] border border-line bg-bg-soft p-3 text-xs leading-relaxed">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-bold text-ink">RAG 溯源回答</span>
              <span
                className={
                  ragResult.refusedDueToInsufficientEvidence
                    ? 'rounded-[var(--r-pill)] bg-warn-wash px-2.5 py-0.5 font-semibold text-warn'
                    : 'rounded-[var(--r-pill)] bg-ok-wash px-2.5 py-0.5 font-semibold text-ok-ink'
                }
              >
                {ragResult.refusedDueToInsufficientEvidence
                  ? '证据不足 · 安全拒答'
                  : `Grounded · ${(ragResult.audit.groundednessScore * 100).toFixed(0)}%`}
              </span>
            </div>
            <pre className="m-0 whitespace-pre-wrap font-sans text-ink-2">{ragResult.answer}</pre>
          </div>

          <div className="border-t border-line pt-3">
            <h3 className="m-0 text-sm font-bold text-ink">3. 实时幻觉拦截器（对比核验任意模型输出）</h3>
            <p className="mt-1 text-xs text-ink-2">
              输入一段模型声称的结论，内核自动对照上方检索证据校验数值与句子支撑度：
            </p>
            <textarea
              rows={2}
              value={customClaim}
              onChange={(e) => setCustomClaim(e.target.value)}
              className="w-full rounded-[var(--r-md)] border border-line-field bg-bg-soft p-2.5 text-xs text-ink"
            />
            <div className="mt-2 rounded-[var(--r-md)] border border-line bg-bg-soft p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-ink">核验结论：</span>
                <span
                  className={
                    hallucinationAudit.verdict === 'grounded'
                      ? 'rounded bg-ok-wash px-2 py-0.5 font-semibold text-ok-ink'
                      : 'rounded bg-danger-wash px-2 py-0.5 font-semibold text-danger'
                  }
                >
                  {hallucinationAudit.verdict === 'grounded' ? '全部数值有据可查' : '检测到未证实数值/幻觉风险'}
                </span>
                <span>置信度 {(hallucinationAudit.groundednessScore * 100).toFixed(0)}%</span>
              </div>
              {hallucinationAudit.unverifiedNumbers.length > 0 && (
                <div className="mt-1.5 text-danger">
                  未在原文证据中出现的数字：<strong>{hallucinationAudit.unverifiedNumbers.join(', ')}</strong>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
