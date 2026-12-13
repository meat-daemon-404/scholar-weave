import { useState } from 'react';
import { ChevronLeft, ChevronRight, Check } from 'lucide-react';
import type { CsvDataset } from '@scholarweave/research-engine';

interface Props {
  dataset: CsvDataset;
  metric?: string;
  onMetric?: (name: string) => void;
}

const PAGE_SIZE = 25;

export function FigureDataTable({ dataset, metric, onMetric }: Props) {
  const [requested, setRequested] = useState(0);
  const { rows, headers, numericColumns } = dataset;
  const numeric = new Set(numericColumns);
  const last = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1);
  const page = Math.min(last, requested);
  const start = page * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, rows.length);
  if (!rows.length || !headers.length)
    return (
      <div id="viz-table" className="viz-table-note" role="status">
        还没有数据行，请编辑或导入 CSV。
      </div>
    );
  return (
    <div id="viz-table" className="viz-table">
      <div className="viz-table-note">
        <span>{onMetric && numeric.size ? '点击数值列名切换指标' : '制图数据'}</span>
        <span role="status">
          {start + 1}–{end} / {rows.length} 行
        </span>
        {last > 0 && (
          <>
            <button
              type="button"
              aria-label="上一页数据"
              disabled={!page}
              onClick={() => setRequested(page - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              aria-label="下一页数据"
              disabled={page === last}
              onClick={() => setRequested(page + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </>
        )}
      </div>
      <div key={page} tabIndex={0} role="region" aria-label="滚动查看制图数据">
        <table aria-label="制图数据">
          <thead>
            <tr>
              {headers.map((col) => (
                <th
                  key={col}
                  scope="col"
                  data-metric={metric === col}
                  data-number={numeric.has(col)}
                >
                  {onMetric && numeric.has(col) ? (
                    <button
                      type="button"
                      aria-pressed={metric === col}
                      aria-label={`以 ${col} 为指标`}
                      onClick={() => onMetric(col)}
                    >
                      {metric === col && <Check size={14} />}
                      {col}
                    </button>
                  ) : (
                    col
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(start, end).map((row, index) => (
              <tr key={start + index}>
                {headers.map((col) => (
                  <td key={col} data-metric={metric === col} data-number={numeric.has(col)}>
                    {row[col]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
