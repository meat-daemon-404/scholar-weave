import { Check, Plus, ListChecks } from 'lucide-react';
import { WRITING_SECTIONS, type WritingAuditResult } from '@scholarweave/research-engine';

export function WritingChecklist({
  audit,
  started,
  unfinished,
  onAppend,
  repair,
}: {
  repair?: React.ReactNode;
  audit: WritingAuditResult;
  started: boolean;
  unfinished: number;
  onAppend: (section: string) => void;
}) {
  return (
    <aside className="writing-checklist" aria-label="结构与引用自查">
      <h3>
        <ListChecks size={17} />
        结构与引用
      </h3>
      <div className="writing-grade">
        <strong>
          {started ? audit.matchedSections.length : '—'}
          <small> / {WRITING_SECTIONS.length} 节</small>
        </strong>
        <span>{started ? (unfinished ? unfinished + ' 处待补' : '逐项复核内容') : '等待正文'}</span>
      </div>
      <p>仅检查章节标题和文献匹配，内容需自行核实。</p>
      <h4>
        章节标题{' '}
        <span>
          {audit.matchedSections.length} / {WRITING_SECTIONS.length}
        </span>
      </h4>
      <ul>
        {WRITING_SECTIONS.map((section) => {
          const matched = audit.matchedSections.includes(section);
          const name = section.split(' / ')[0] ?? section;
          return (
            <li key={section} title={section} data-matched={matched}>
              {matched ? (
                <span>
                  <Check size={15} />
                  {name} <small>已识别</small>
                </span>
              ) : (
                <button
                  type="button"
                  aria-label={`在正文末尾添加标题 ${name}`}
                  onClick={() => onAppend(name)}
                >
                  <Plus size={15} />
                  {name}
                  <small>添加</small>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <h4>
        引用检查 <span>{audit.citationCount} 处引用</span>
      </h4>
      <p>{audit.validCitationCount} 条已匹配文献</p>
      {audit.unresolvedCitations.length > 0 && (
        <p className="writing-warning">
          未匹配文献库条目 · {audit.unresolvedCitations.map((n) => `[${n}]`).join('、')}
        </p>
      )}
      {audit.unresolvedCitations.length > 0 && repair}
    </aside>
  );
}
