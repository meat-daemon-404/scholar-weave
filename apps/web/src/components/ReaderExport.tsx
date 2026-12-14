import { useRef } from 'react';
import { Download, X } from 'lucide-react';
import { translationExport } from '../lib/translation-export';
import type { ReaderParagraph } from '@scholarweave/research-engine';
import type { WorkspacePaper } from '../lib/workspace-store';

interface Props {
  paper: WorkspacePaper;
  paragraphs: ReaderParagraph[];
  translations: Record<number, string>;
  samples: (string | undefined)[];
}

export function ReaderExport({ paper, paragraphs, translations, samples }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const printFrame = useRef<HTMLIFrameElement>(null);
  const count = paragraphs.filter(({ index }) => translations[index] || samples[index]).length;

  function save(format: 'md' | 'html' | 'print') {
    const content = translationExport(
      format === 'md' ? 'md' : 'html',
      paper,
      paragraphs,
      translations,
      samples,
    );
    if (format === 'print') {
      const frame = printFrame.current;
      if (!frame) return;
      frame.onload = () => {
        frame.onload = null;
        frame.contentWindow?.print();
      };
      frame.srcdoc = content;
    } else {
      const mime = format === 'md' ? 'text/markdown' : 'text/html';
      const url = URL.createObjectURL(new Blob([content], { type: mime + ';charset=utf-8' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download =
        'ScholarWeave-' +
        paper.title.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60) +
        '-双语.' +
        format;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    dialog.current?.close();
  }

  return (
    <>
      <button
        type="button"
        className="reader-export"
        aria-haspopup="dialog"
        disabled={!count}
        title={count ? '导出已完成的双语段落' : '至少翻译一段后可导出'}
        onClick={() => dialog.current?.showModal()}
      >
        <Download size={15} aria-hidden />
        双语导出
      </button>
      <dialog ref={dialog} className="reader-download" aria-label="双语导出">
        <div>
          <h2>双语导出</h2>
          <button type="button" aria-label="关闭导出" onClick={() => dialog.current?.close()}>
            <X size={18} />
          </button>
        </div>
        <p>{paper.title}</p>
        <p>
          收录 {count} / {paragraphs.length} 段，未译 {paragraphs.length - count} 段。保留来源、
          {paper.source === 'demo' ? '节选号' : '页码'}和段号，不包含未完成的译文。
        </p>
        <div>
          <button type="button" onClick={() => save('md')}>
            Markdown
          </button>
          <button type="button" onClick={() => save('html')}>
            HTML
          </button>
          <button type="button" onClick={() => save('print')}>
            打印 / 存为 PDF
          </button>
        </div>
      </dialog>
      <iframe
        ref={printFrame}
        title="双语打印稿"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        sandbox="allow-same-origin allow-modals"
      />
    </>
  );
}
