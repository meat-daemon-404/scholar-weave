interface WarpWeftProgressProps {
  completedTerms: number;
  currentTerm?: number;
  totalTerms?: number;
}

/**
 * 经纬进度组件（SPEC §10.3）：
 * 8 根竖条横向排列（间距 6px），宽 18px、圆角 9px，高度从 64px 起每根递增 6px；
 * 未开始 --gold-soft 透明度 0.45；已完成 --gold 且顶端 4px 金色圆点「织扣」；
 * 当前学期 --gold + 0 0 0 3px var(--gold-wash) 外环。
 */
export function WarpWeftProgress({
  completedTerms,
  currentTerm,
  totalTerms = 8,
}: WarpWeftProgressProps) {
  const safeTotal = Math.max(1, totalTerms);
  const clampedCompleted = Math.max(0, Math.min(completedTerms, safeTotal));
  const bars = Array.from({ length: safeTotal }, (_, index) => {
    const term = index + 1;
    const heightPx = 64 + index * 6;
    const isCompleted = term <= clampedCompleted;
    const isCurrent = currentTerm === term && !isCompleted;

    return {
      term,
      heightPx,
      isCompleted,
      isCurrent,
    };
  });

  return (
    <div
      className="flex flex-wrap items-end justify-between gap-4"
      role="group"
      aria-label={`学期经纬进度：已完成 ${clampedCompleted}/${safeTotal} 学期`}
    >
      <div className="flex items-end" style={{ gap: '6px' }} aria-hidden="true">
        {bars.map((bar) => {
          const backgroundColor =
            bar.isCompleted || bar.isCurrent ? 'var(--gold)' : 'var(--gold-soft)';
          const opacity = bar.isCompleted || bar.isCurrent ? 1 : 0.45;
          const boxShadow = bar.isCurrent ? '0 0 0 3px var(--gold-wash)' : 'none';

          return (
            <div
              key={bar.term}
              data-term={bar.term}
              data-state={
                bar.isCompleted ? 'completed' : bar.isCurrent ? 'current' : 'upcoming'
              }
              className="flex flex-col items-center justify-end"
              style={{ width: '18px' }}
            >
              {bar.isCompleted ? (
                <span
                  data-testid={`warp-knot-${bar.term}`}
                  style={{
                    width: '4px',
                    height: '4px',
                    borderRadius: '999px',
                    backgroundColor: 'var(--gold)',
                    marginBottom: '4px',
                    display: 'block',
                  }}
                />
              ) : (
                <span style={{ height: '8px', display: 'block' }} />
              )}
              <div
                style={{
                  width: '18px',
                  height: `${bar.heightPx}px`,
                  borderRadius: '9px',
                  backgroundColor,
                  opacity,
                  boxShadow,
                  transition: 'background-color 180ms ease, opacity 180ms ease',
                }}
              />
            </div>
          );
        })}
      </div>

      <p className="tabular-nums text-base font-semibold text-ink">
        已完成 {clampedCompleted}/{safeTotal} 学期
      </p>
    </div>
  );
}
