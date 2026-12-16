import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, ArrowUpRight, Download, GitCompare, X } from 'lucide-react';
import { scanConsistency, type MeasurementGroup } from '@scholarweave/research-engine';
import sampleUrl from '../../../../examples/J12.pdf?url';
import './case-comparison.css';

// These are the three hand-checked v1 cells from docs/finals-replay.md.
// v7 is the result of scanning the same excerpt as the front-page case.
const v1 = [
  { kind: 'abstract', label: '摘要', page: 1, value: '41.0' },
  { kind: 'table', label: '表 2', page: 8, value: '41.0' },
  { kind: 'body', label: '正文 §6.1', page: 8, value: '41.0' },
];

function PdfValue({
  version,
  row,
  children,
}: {
  version: 1 | 7;
  row: (typeof v1)[number];
  children: string;
}) {
  return (
    <a
      href={'https://arxiv.org/pdf/1706.03762v' + version + '#page=' + row.page}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={
        '打开 v' +
        version +
        ' 原件第 ' +
        row.page +
        ' 页，' +
        row.label +
        ' ' +
        children +
        ' BLEU（新标签页）'
      }
    >
      {children}
    </a>
  );
}

function VersionSheet({ group }: { group: MeasurementGroup }) {
  const rows = v1.flatMap((left) => {
    const right = group.records.find(
      (record) => record.kind === left.kind && record.page === left.page,
    );
    return right ? [{ ...left, result: right.value }] : [];
  });
  const changed = rows.filter((row) => row.value !== row.result);
  const retained = rows.filter((row) => row.value === row.result);
  const samePattern =
    changed.length === 2 &&
    retained[0]?.kind === 'body' &&
    changed[0]?.result === changed[1]?.result;
  return (
    <>
      <div className="compare-kicker">WMT 2014 · 英译法 · BLEU</div>
      <h2>{samePattern ? '两处改了，正文没变。' : '两个版本，逐处核对。'}</h2>
      <table className="version-sheet">
        <thead>
          <tr>
            <th scope="col">原文位置</th>
            <th scope="col">v1</th>
            <th scope="col" aria-label="对比" /> <th scope="col">v7</th>
            <th scope="col">变化</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.kind} data-changed={row.value !== row.result}>
              <th scope="row">
                {row.label}
                <small>第 {row.page} 页</small>
              </th>
              <td>
                <PdfValue row={row} version={1}>
                  {row.value}
                </PdfValue>
              </td>
              <td>
                <ArrowRight size={17} aria-hidden />
              </td>
              <td>
                <b>
                  <PdfValue row={row} version={7}>
                    {row.result}
                  </PdfValue>
                </b>
              </td>
              <td>{row.value === row.result ? '未变' : '已更新'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {samePattern && (
          <>
            摘要和表 2 都改成了 {changed[0]?.result}，正文仍是 {retained[0]?.result}。
          </>
        )}
        摘要没有注明模型型号。引用前要核对实验设置，不能按多数票选一个数。
      </p>
      <footer>
        <span>节选对照 · 非全文检测</span>
        <span>
          点数字打开原件对应页 <ArrowUpRight size={14} aria-hidden />
        </span>
      </footer>
    </>
  );
}

function ResolutionSheet({ result }: { result: MeasurementGroup }) {
  const sizes = result.records.map((r) => Number.parseInt(r.conditions?.分辨率 ?? '', 10));
  const largest = Math.max(...sizes);
  return (
    <>
      <div className="compare-kicker">J12.pdf · 合成样本 · 本地检测</div>
      <h2>数字不同，就是矛盾吗？</h2>
      <div className="resolution-pair">
        {result.records.map((record, index) => (
          <div key={record.page}>
            <span>第 {record.page} 页</span>
            <div className="resolution-scale" aria-hidden>
              <i
                style={{
                  width: ((sizes[index] ?? 0) / largest) * 100 + '%',
                }}
              />
            </div>
            <strong>{record.conditions?.分辨率}</strong>
            <b>
              {record.value}
              {record.unit}
            </b>
          </div>
        ))}
      </div>
      <p>
        <strong>实验条件不同。</strong>
        两次测试的图片分辨率不同。仅凭这两个准确率，不能说模型变好了，也不能判定论文前后矛盾。
      </p>
      <details>
        <summary>核对两页原句</summary>
        {result.records.map((record) => (
          <blockquote key={record.page} lang="en">
            {record.excerpt || record.anchorLine}
          </blockquote>
        ))}
      </details>
    </>
  );
}

export function CaseComparison({ group }: { group: MeasurementGroup }) {
  const modal = useRef<HTMLDialogElement>(null);
  const [negative, setNegative] = useState(false);
  const [trial, setTrial] = useState<MeasurementGroup | 'loading' | 'error'>();
  async function trySample() {
    setNegative(true);
    if (trial && trial !== 'error') return;
    setTrial('loading');
    try {
      // Never import the fixture into the user's library or send it to a model.
      const [{ parsePdfInWorker }, response] = await Promise.all([
        import('../lib/research-worker-client'),
        fetch(sampleUrl),
      ]);
      if (!response.ok) throw new Error('J12 unavailable');
      const { pages } = await parsePdfInWorker(await response.arrayBuffer(), {
        label: 'J12.pdf',
        maxPages: 2,
        enableOcr: false,
        retainStorageBuffer: false,
      });
      const report = scanConsistency(pages);
      const match = report.groups.find(
        (g) =>
          g.status === 'conditions' &&
          g.records.length === 2 &&
          g.records.every((r) => Number.parseInt(r.conditions?.分辨率 ?? '', 10) > 0) &&
          g.records[0]?.conditions?.分辨率 !== g.records[1]?.conditions?.分辨率,
      );
      setTrial(report.scanned === 2 && match ? match : 'error');
    } catch {
      setTrial('error');
    }
  }
  return (
    <>
      <button
        type="button"
        className="case-explore"
        aria-haspopup="dialog"
        onClick={() => {
          setNegative(false);
          modal.current?.showModal();
        }}
      >
        <GitCompare size={15} aria-hidden />
        版本对照
        <ArrowRight size={14} aria-hidden />
      </button>
      {createPortal(
        <dialog
          ref={modal}
          className="case-lab"
          aria-label="证据对照室"
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          onClick={(e) => {
            if (e.target === e.currentTarget) modal.current?.close();
          }}
        >
          <div className="compare-body">
            <header>
              <div role="group" aria-label="选择对照案例">
                <button type="button" aria-pressed={!negative} onClick={() => setNegative(false)}>
                  版本对照
                </button>
                <button type="button" aria-pressed={negative} onClick={trySample}>
                  分辨率反例
                </button>
              </div>
              <button type="button" aria-label="关闭对照" onClick={() => modal.current?.close()}>
                <X size={19} />
              </button>
            </header>
            {!negative ? (
              <VersionSheet group={group} />
            ) : (
              <>
                <div aria-live="polite">
                  {trial === 'error' ? (
                    <p>
                      没有读到两页可对照的分辨率。
                      <button type="button" onClick={trySample}>
                        重新检测
                      </button>
                    </p>
                  ) : !trial || trial === 'loading' ? (
                    <p className="trial-loading" role="status">
                      正在本地读取两页 PDF…
                    </p>
                  ) : (
                    <ResolutionSheet result={trial} />
                  )}
                </div>
                <footer>
                  <span>不加入文库 · 不调用模型</span>
                  <a href={sampleUrl} download="J12.pdf">
                    <Download size={15} aria-hidden />
                    下载 J12.pdf
                  </a>
                </footer>
              </>
            )}
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
