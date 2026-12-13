export const settings = [
  { id: 'size', title: '字号', options: ['小', '适中', '大'] },
  { id: 'leading', title: '行距', options: ['紧凑', '常规', '宽松'] },
  { id: 'tone', title: '纸色', options: ['默认', '暖纸', '青灰'] },
] as const;
type Setting = (typeof settings)[number]['id'];
export type ReadingStyle = Record<Setting, number>;
export const key = 'sw_reading_style_v1';
export const defaults: ReadingStyle = { size: 1, leading: 1, tone: 0 };

export function readStyle(): ReadingStyle {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    if (settings.every(({ id }) => [0, 1, 2].includes(saved?.[id])))
      return { size: saved.size, leading: saved.leading, tone: saved.tone };
  } catch {
    /* Use the page defaults when browser storage is unavailable. */
  }
  return defaults;
}
