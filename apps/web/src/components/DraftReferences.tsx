import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { splitWritingReferences } from '@scholarweave/research-engine';
import './draft-references.css';

type Entry = ReturnType<typeof splitWritingReferences>['entries'][number];

export function DraftReferences({
  entries,
  unresolved,
  bindings,
  locate,
}: {
  entries: Entry[];
  unresolved: number[];
  bindings: ReadonlyMap<number, ReadonlySet<string>>;
  locate: (offset: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [visible, setVisible] = useState(false);
  if (!entries.length) return null;
  return (
    <>
      <button
        type="button"
        className="draft-index"
        aria-label="查看参考文献"
        aria-haspopup="dialog"
        onClick={() => {
          setVisible(true);
          dialog.current?.showModal();
        }}
      >
        参考文献 {entries.length}
      </button>
      {createPortal(
        <dialog
          className="draft-references"
          aria-label="草稿参考文献"
          ref={dialog}
          onClose={() => setVisible(false)}
        >
          <header>
            <h2>参考文献 · {entries.length}</h2>
            <button type="button" aria-label="关闭参考文献" onClick={() => dialog.current?.close()}>
              <span aria-hidden="true">×</span>
            </button>
          </header>
          <p>点击条目定位到草稿。文件指纹用于区分原件，不代表论述已核验。</p>
          <ol>
            {visible &&
              entries.map(({ number, text, offset }) => {
                const tag = text.match(/ · PDF SHA-256: ([a-f0-9]{64})\)$/i);
                const digest = tag?.[1]?.toLowerCase();
                const expected = bindings.get(number);
                const conflict =
                  expected && (expected.size > 1 || (digest && !expected.has(digest)));
                return (
                  <li key={offset}>
                    <button
                      type="button"
                      aria-label={'定位参考文献 [' + number + ']'}
                      onClick={() => {
                        dialog.current?.close();
                        locate(offset);
                      }}
                    >
                      <b>[{number}]</b>
                      <span>{tag ? text.slice(0, tag.index) + ')' : text}</span>
                      <span aria-hidden="true">↗</span>
                    </button>
                    {digest && (
                      <details>
                        <summary>
                          PDF 指纹 · <bdi>#{digest.slice(0, 8)}</bdi>
                        </summary>
                        <code>{digest}</code>
                      </details>
                    )}
                    {unresolved.includes(number) && (
                      <p role="note">
                        {conflict ? '引文与参考条目的原件不一致' : '未匹配，请在引用检查中核对'}
                      </p>
                    )}
                  </li>
                );
              })}
          </ol>
        </dialog>,
        document.body,
      )}
    </>
  );
}
