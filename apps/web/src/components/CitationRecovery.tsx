import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLibrary, type WorkspacePaper } from '../lib/workspace-store';
import { usePaperLabels } from '../lib/paper-labels';
import type { ChatCitation } from '../lib/use-chat-citations';

export function CitationRecovery({
  pending,
  paper,
  restorePaper,
  cancel,
  read,
}: {
  pending: ChatCitation;
  paper?: WorkspacePaper;
  restorePaper: (id: string) => Promise<void>;
  cancel: () => void;
  read: () => void;
}) {
  const target = pending;
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const { papers } = useLibrary();
  const labels = usePaperLabels(
    useMemo(() => (paper?.archived ? [paper, ...papers] : papers), [paper, papers]),
  );
  const hash = (paper && labels.get(target.paperId)) ?? target.digest?.slice(0, 8);
  const title = paper ? (target.original ? '原件在回收站' : '文献在回收站') : '无法定位这条证据';
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  useLayoutEffect(() => {
    if (!paper || paper.archived || !dialog.current?.open) return;
    dialog.current.close();
    read();
  }, [paper, read]);
  async function restore() {
    if (state === 'busy') return;
    setState('busy');
    try {
      await restorePaper(target.paperId);
    } catch {
      setState('failed');
    }
  }
  return (
    <dialog
      ref={dialog}
      className="citation-recovery"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        e.currentTarget.close();
        cancel();
      }}
    >
      <h2>{title}</h2>
      <div>
        <b>
          {target.evidenceId && 'E' + target.evidenceId + ' · '}
          {target.original ? '第 ' + target.page + ' 页' : '节选 ' + target.page}
          {hash && ' · #' + hash}
        </b>
        <strong>{paper?.title ?? target.label ?? target.paperId}</strong>
      </div>
      <p role="status">
        {state === 'busy' && paper
          ? '正在恢复文献。返回问答后不会自动打开精读。'
          : state === 'failed'
            ? '恢复失败，请重试。原摘录仍可阅读。'
            : paper
              ? '恢复后将打开引用位置，当前问答范围不变。'
              : target.origin === 'demo'
                ? '导入论文后，示例已移出文献库。仍可阅读原摘录。'
                : '文献已移除或版本已变化。仍可阅读原摘录。'}
      </p>
      <footer>
        <button
          type="button"
          onClick={() => {
            dialog.current?.close();
            cancel();
          }}
        >
          返回问答
        </button>
        {paper && (
          <button type="button" disabled={state === 'busy'} onClick={() => void restore()}>
            {state === 'busy' ? '正在恢复…' : '恢复并定位'}
          </button>
        )}
      </footer>
    </dialog>
  );
}
