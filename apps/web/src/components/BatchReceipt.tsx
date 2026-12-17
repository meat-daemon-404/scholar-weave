import { useEffect, useRef } from 'react';
import { AlertCircle, Check, ChevronRight, Upload, X } from 'lucide-react';
import type { ImportRow } from '../lib/use-paper-imports';

function recoveryHint(row: ImportRow, pdfOnly: boolean) {
  if (row.result === '跳过') return pdfOnly ? '文献库仅支持 PDF' : '仅支持 PDF / CSV';
  if (!pdfOnly && /\.csv$/i.test(row.name))
    return row.detail === 'CSV 文件为空。' ? 'CSV 文件为空' : 'CSV 读取失败';
  if (/无法保存文献/.test(row.detail)) return 'PDF 保存失败';
  if (/password|密码/i.test(row.detail)) return 'PDF 需要密码';
  if (/PDF file.*(?:empty|zero bytes)|文件为空/i.test(row.detail)) return 'PDF 文件为空';
  if (/Invalid PDF structure|InvalidPDFException/i.test(row.detail)) return 'PDF 解析失败';
  return 'PDF 导入失败';
}

export function BatchReceipt({
  batch,
  busyMsg,
  dismiss,
  chooseFiles,
  pdfOnly = false,
}: {
  batch: ImportRow[];
  busyMsg: string;
  dismiss: () => void;
  chooseFiles: () => void;
  pdfOnly?: boolean;
}) {
  const single = batch.length === 1 ? batch[0] : undefined;
  const needsHint = single && (single.result === '失败' || single.result === '跳过');
  const summary = needsHint ? recoveryHint(single, pdfOnly) : busyMsg;
  const retryable = batch.some((row) => row.result === '失败' || row.result === '跳过');
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const attention = batch.some(
    (row) => row.warning || row.result === '失败' || row.result === '跳过',
  );
  useEffect(() => {
    // A successful PDF replaces the cover's file picker. Leave a draft alone
    // if the user has already moved on while the batch was being processed.
    const focus = document.activeElement;
    if (
      (focus === document.body ||
        (pdfOnly && focus?.matches('.ingest-drop input')) ||
        (!pdfOnly &&
          focus?.matches('.case-upload,.shelf-import,button[aria-label="上传 PDF 或 CSV"]'))) &&
      trigger.current?.getClientRects().length
    ) {
      const button = trigger.current;
      button.focus({ preventScroll: true });
      const composer = button.closest('.composer');
      // On the cover the editor itself scrolls with the page. Reveal the
      // question and actions with the receipt, not just the first 40 px.
      (composer ?? button).scrollIntoView({ block: 'nearest' });
    }
  }, [batch, pdfOnly]);
  return (
    <>
      <div className="import-notice import-receipt batch-receipt" data-attention={attention}>
        {attention ? <AlertCircle size={16} aria-hidden /> : <Check size={16} aria-hidden />}
        <span role="status">
          {summary}
          {needsHint && <span className="sr-only"> · {busyMsg}</span>}
        </span>
        <button
          type="button"
          aria-label="查看导入明细"
          aria-haspopup="dialog"
          ref={trigger}
          onClick={() => dialog.current?.showModal()}
        >
          明细
          <ChevronRight size={14} aria-hidden />
        </button>
        <button
          type="button"
          aria-label="关闭导入提示"
          onClick={(e) => {
            const owner = e.currentTarget.closest('.library, .composer, .ingest-import');
            dismiss();
            owner
              ?.querySelector<HTMLElement>(
                '.ingest-drop input,.shelf-import,button[aria-label="上传 PDF 或 CSV"]',
              )
              ?.focus();
          }}
        >
          <X size={16} />
        </button>
      </div>
      <dialog
        className="batch-results"
        aria-label="导入明细"
        ref={dialog}
        onCancel={(e) => e.stopPropagation()}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <section>
          <header>
            <h2>
              导入明细 <small>{batch.length} 个文件</small>
            </h2>
            <button type="button" aria-label="关闭明细" onClick={() => dialog.current?.close()}>
              <X size={18} />
            </button>
          </header>
          <p>{summary}</p>
          <ol tabIndex={0} aria-label="逐项导入结果">
            {batch.map(({ name, result, detail, warning }, i) => (
              <li key={i} data-attention={!!warning || result === '失败' || result === '跳过'}>
                <span>{result}</span>
                <div>
                  <strong>{name}</strong>
                  <p>
                    {result === '失败' &&
                    /Invalid PDF structure|InvalidPDFException|PDF file.*(?:empty|zero bytes)/i.test(
                      detail,
                    )
                      ? '无法解析 PDF，请检查文件是否完整。'
                      : null}
                    {detail}
                  </p>
                </div>
              </li>
            ))}
          </ol>
          {retryable && (
            <footer>
              <button
                type="button"
                className="import-retry"
                onClick={() => {
                  dialog.current?.close();
                  chooseFiles();
                }}
              >
                <Upload size={15} aria-hidden />
                重新选择文件
              </button>
            </footer>
          )}
        </section>
      </dialog>
    </>
  );
}
