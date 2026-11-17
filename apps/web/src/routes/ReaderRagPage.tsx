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
  const [question, setQuestion] = useState('Transformer achieves how many BLEU on WMT 2014?');
  const [customClaim, setCustomClaim] = useState('Our model achieves 99.7 BLEU using 512 TPUs.');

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

  const ragResult = useMemo(() => answerQuestionFromCorpus(allChunks, question), [allChunks, question]);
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
    <div className="flex flex-col gap-4">
      <h1 className="m-0 text-xl font-bold text-ink">双语精读与问答</h1>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="zhicheng-card flex flex-col gap-3">
          <div className="text-sm font-bold text-ink">双语对照与 [n] 跳转</div>
          <div
            className="overflow-x-auto rounded-xl border border-line bg-bg-soft p-2.5 text-center"
            dangerouslySetInnerHTML={{ __html: formulaHtml }}
          />
          {bilingual.map((b) => (
            <div key={b.index} className="rounded-xl border border-line bg-bg-soft p-3 text-xs leading-relaxed">
              <p className="m-0 font-medium text-ink">{b.en}</p>
              <p className="mt-1 mb-0 text-ink-2">{b.zh}</p>
              {b.refNums.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {b.refNums.map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setSelectedRefNum(num)}
                      className={
                        selectedRefNum === num
                          ? 'rounded-full bg-teal px-2.5 py-0.5 text-[11px] font-semibold text-white'
                          : 'rounded-full border border-line bg-card px-2.5 py-0.5 text-[11px] text-teal'
                      }
                    >
                      [{num}]
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}

          <div className="border-t border-line pt-2.5">
            <div className="mb-2 text-xs font-bold text-ink">参考文献（点击反查正文）</div>
            <div className="flex flex-col gap-1.5">
              {refIndex.references.map((ref) => {
                const occs = refIndex.byRefNum[ref.num] ?? [];
                const active = selectedRefNum === ref.num;
                return (
                  <button
                    key={ref.num}
                    type="button"
                    onClick={() => setSelectedRefNum(ref.num)}
                    className={
                      active
                        ? 'rounded-xl border border-teal bg-teal-wash/40 p-2.5 text-left text-xs'
                        : 'rounded-xl border border-line bg-bg-soft p-2.5 text-left text-xs'
                    }
                  >
                    <div className="font-medium text-ink">[{ref.num}] {ref.raw}</div>
                    {active && occs.map((o) => (
                      <div key={o.id} className="mt-1 text-teal">
                        P.{o.page} · {o.sentence}
                      </div>
                    ))}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="zhicheng-card flex flex-col gap-3">
          <div className="text-sm font-bold text-ink">原文溯源问答</div>
          <input
            aria-label="向文献库提问"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
          />
          <div className="rounded-xl border border-line bg-bg-soft p-3 text-xs leading-relaxed">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-semibold text-ink">检索结果</span>
              <span className={ragResult.refusedDueToInsufficientEvidence ? 'text-warn' : 'text-ok-ink'}>
                {ragResult.refusedDueToInsufficientEvidence
                  ? '证据不足已拒答'
                  : `可信度 ${(ragResult.audit.groundednessScore * 100).toFixed(0)}%`}
              </span>
            </div>
            <pre className="m-0 whitespace-pre-wrap font-sans text-ink-2">{ragResult.answer}</pre>
          </div>

          <div className="border-t border-line pt-2.5">
            <div className="mb-1.5 text-xs font-bold text-ink">数值幻觉核验</div>
            <textarea
              rows={2}
              value={customClaim}
              onChange={(e) => setCustomClaim(e.target.value)}
              className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 text-xs text-ink"
            />
            <div className="mt-2 text-xs">
              <span className={hallucinationAudit.verdict === 'grounded' ? 'font-semibold text-ok-ink' : 'font-semibold text-danger'}>
                {hallucinationAudit.verdict === 'grounded' ? '全部数字可在原文核实' : `拦截未证实数字：${hallucinationAudit.unverifiedNumbers.join(', ')}`}
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
