import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useLibrary, useStudioUi, type WorkspacePaper } from '../lib/workspace-store';
import { useShelf } from '../lib/shelf';
import { restorePair } from '../lib/source-pair';
import { restoreAutomatic, pointTarget } from '../lib/inspect-paper';
import { paperLabel } from '../lib/paper-labels';
import { loadPaperPages, type PaperColdPages } from '../lib/pdf-idb';

function DraftSource({
  source,
  labels,
  manual = false,
}: {
  source: WorkspacePaper;
  labels: ReadonlyMap<string, string>;
  manual?: boolean;
}) {
  return (
    <details className="draft-source">
      <summary>
        <strong>{manual ? '手选对照' : '检测摘录'}</strong>
        <span>{paperLabel(labels, source.id, source.arxivId || source.title)}</span>
        <ChevronDown size={14} aria-hidden />
      </summary>
      <p>
        {source.arxivId && source.arxivId + ' · '}
        {source.title}
      </p>
    </details>
  );
}

// A restored library initially contains metadata only. Read just the selected
// reference's local pages without switching the active paper or conversation.
function useDraftPages(source?: WorkspacePaper) {
  const [result, setResult] = useState<{ source: WorkspacePaper; cold: PaperColdPages | null }>();
  useEffect(() => {
    if (!source || source.pages) return;
    let current = true;
    void loadPaperPages(source.id)
      .then((cold) => {
        if (current) setResult({ source, cold: cold?.id === source.id ? cold : null });
      })
      .catch(() => {
        if (current) setResult({ source, cold: null });
      });
    return () => {
      current = false;
    };
  }, [source]);
  if (!source || source.pages) return source;
  if (source !== result?.source) return undefined;
  return result.cold ? { ...source, ...result.cold } : null;
}

export function DraftEvidence({
  noteKey,
  labels,
}: {
  noteKey: string;
  labels: ReadonlyMap<string, string>;
}) {
  const { papers, archivedPapers, selectedPaperIds, restorePaper, selectPapers } = useLibrary();
  const { openCitationInReader } = useStudioUi();
  const shelf = useShelf();
  const digest = noteKey.match(/^(?:scholarweave:review:1|sw-pair):([a-f0-9]{64}):/)?.[1];
  const matches = (p: WorkspacePaper) =>
    !!digest && p.source !== 'demo' && p.hasBinary && p.sha256 === digest;
  const selected = papers.find((p) => matches(p) && selectedPaperIds.includes(p.id));
  const available = selected ?? papers.find(matches);
  const file = available ?? archivedPapers.find(matches);
  const source = useDraftPages(selected);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  const requested = useRef(false);
  const loading = !!selected && source === undefined;
  useLayoutEffect(() => {
    if (!requested.current || busy || loading) return;
    requested.current = false;
    const el = region.current;
    if (el && (document.activeElement === document.body || el.contains(document.activeElement)))
      (el.querySelector<HTMLElement>('summary,button') ?? el).focus();
  }, [busy, loading, selected, failed]);
  if (!digest) return null;
  async function reconnect() {
    if (!file || busy) return;
    requested.current = true;
    setFailed(false);
    setBusy(true);
    try {
      if (!available) await restorePaper(file.id);
      selectPapers([file.id], true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  function status() {
    if (loading || busy) return '正在读取本机原件…';
    if (selected)
      return source ? '原文定位未匹配，请重新核对。' : '无法读取本机分页，请重新导入同一份 PDF。';
    if (failed) return '恢复失败，请重试。草稿未改动。';
    if (!file) return '本机缺少原件，请导入同一份 PDF。';
    return available
      ? '原件未勾选。勾选后也将纳入问答范围。'
      : '原件在回收站。恢复并勾选后将纳入问答范围。';
  }
  const manual = noteKey.startsWith('sw-pair:');
  const rows = source && !manual ? restoreAutomatic(source, noteKey) : [];
  const anchors = manual && source?.pages ? restorePair(source.pages, digest, noteKey) : [];
  const linked = source && (manual ? anchors.length === 2 : rows.length > 0);
  return (
    <div className="draft-pair" ref={region} tabIndex={-1} aria-label="草稿引文来源" role="group">
      {linked ? (
        <>
          <DraftSource source={source} labels={labels} manual={manual} />
          {rows.map((row, i) => (
            <button
              data-reader-return="草稿"
              type="button"
              key={i}
              title={row.anchorLine}
              onClick={() => openCitationInReader(pointTarget(source.id, row))}
            >
              <small>
                {row.location} · 第 {row.page} 页 ↗
              </small>
              <b>{row.value + row.unit}</b>
            </button>
          ))}
          {anchors.map((r) => (
            <button
              key={r.page + ':' + r.line}
              data-reader-return="草稿"
              type="button"
              onClick={() =>
                openCitationInReader({
                  paperId: source.id,
                  page: r.page,
                  snippet: r.snippet,
                  anchorLine: r.anchorLine,
                })
              }
            >
              <small>
                {r.ocr ? 'OCR · ' : ''}第 {r.page} 页 ↗
              </small>
              <b>{r.snippet}</b>
            </button>
          ))}
        </>
      ) : (
        <div className="draft-reconnect">
          <strong title={digest}>
            #{(file && labels.get(file.id)) || digest.slice(0, 8)}
            {file && ' · ' + file.title}
          </strong>
          <span role="status">{status()}</span>
          {!selected && file && (
            <button type="button" disabled={busy} onClick={() => void reconnect()}>
              {available ? '重新勾选' : '恢复并勾选'}
            </button>
          )}
          {(!file || source === null) && (
            <button
              type="button"
              onClick={() => {
                shelf.open();
                if (shelf.inline) document.querySelector<HTMLElement>('.shelf-import')?.focus();
              }}
            >
              打开文献源
            </button>
          )}
        </div>
      )}
    </div>
  );
}
