import { useRef, useState } from 'react';
import { FileWarning } from 'lucide-react';
import { restorePdfBinary } from '../lib/pdf-idb';
import type { WorkspacePaper } from '../lib/workspace-store';

export function PdfRecovery({
  paper,
  problem,
  retry,
}: {
  paper: WorkspacePaper;
  problem: 'missing' | 'open' | 'page';
  retry: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const canRestore = problem !== 'page' && !!paper.sha256 && !!globalThis.crypto?.subtle;
  const heading = { missing: '未读到本地原件', open: '原件无法打开', page: '原页显示失败' }[
    problem
  ];

  async function restore(file: File) {
    setBusy(true);
    setMessage('');
    try {
      const result = await restorePdfBinary(paper, file);
      if (result === 'restored') retry();
      else
        setMessage(
          result === 'mismatch'
            ? '文件与原件不一致，请选最初的 PDF。'
            : '文献已变更，未写入。请刷新文库。',
        );
    } catch {
      setMessage('未能保存原件，请检查文件和浏览器存储空间。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pdf-recovery">
      <div role="status">
        <strong>
          <FileWarning size={16} aria-hidden />
          {heading}
        </strong>
        <span>
          {busy
            ? '正在本地比对文件…'
            : message ||
              (canRestore
                ? '仅在本机比对，须与原 PDF 完全一致。'
                : problem === 'page'
                  ? '可重试或翻至其他页。'
                  : '可重试或重新导入 PDF。')}
        </span>
      </div>
      <div className="pdf-recovery-actions">
        {canRestore && (
          <>
            <input
              hidden
              ref={input}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file && !busy) void restore(file);
              }}
            />
            <button
              type="button"
              aria-disabled={busy}
              onClick={() => {
                if (!busy) input.current?.click();
              }}
            >
              补回原件
            </button>
          </>
        )}
        <button type="button" disabled={busy} onClick={retry}>
          重试
        </button>
      </div>
    </div>
  );
}
