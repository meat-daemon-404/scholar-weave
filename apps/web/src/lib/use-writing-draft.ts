import { useEffect, useRef, useState } from 'react';

type Figure = { key: string; svg: string; demo?: boolean };
type Draft = { draft: string; figures: Figure[]; notes: Record<string, string> };
const key = 'scholarweave:writing:v1';
const empty: Draft = { draft: '', figures: [], notes: {} };
function restore() {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { ...empty, raw };
    const doc: Draft = JSON.parse(raw);
    if (
      typeof doc.draft === 'string' &&
      Array.isArray(doc.figures) &&
      doc.figures.every(
        (f) =>
          typeof f?.key === 'string' &&
          /^sw-figure-\d+\.svg$/.test(f.key) &&
          typeof f.svg === 'string',
      ) &&
      doc.notes &&
      typeof doc.notes === 'object' &&
      Object.values(doc.notes).every((n) => typeof n === 'string')
    )
      return { ...doc, raw };
  } catch {
    /* Retain any unreadable stored backup. */
  }
  return { ...empty, raw: undefined };
}

export function useWritingDraft() {
  const [initial] = useState(restore);
  const raw = useRef(initial.raw);
  const [draft, setDraft] = useState(initial.draft);
  const [figures, setFigures] = useState(initial.figures);
  const [notes, setNotes] = useState(initial.notes);
  const [message, setMessage] = useState(
    initial.raw === undefined
      ? '无法读取本机草稿，请单独下载。'
      : initial.draft
        ? '已恢复本机草稿'
        : '仅在此浏览器自动保存',
  );
  const last = useRef<Draft>(initial);
  const reportSave = (status: string) => queueMicrotask(() => setMessage(status));
  useEffect(() => {
    if (
      last.current.draft === draft &&
      last.current.figures === figures &&
      last.current.notes === notes
    )
      return;
    last.current = { draft, figures, notes };
    try {
      if (raw.current === undefined) throw new Error();
      // Do not overwrite a draft changed by another browser tab.
      if (localStorage.getItem(key) !== raw.current) {
        reportSave('另一标签页已更改草稿。当前内容未保存，请先下载。');
        return;
      }
      const snapshot = draft ? JSON.stringify({ draft, figures, notes }) : null;
      if (snapshot) localStorage.setItem(key, snapshot);
      else localStorage.removeItem(key);
      raw.current = snapshot;
      reportSave(snapshot ? '已保存到本机' : '本机草稿已清空');
    } catch {
      reportSave('无法保存到本机，请下载草稿。');
    }
  }, [draft, figures, notes]);
  return { draft, setDraft, figures, setFigures, notes, setNotes, message };
}
