import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { WarpWeftProgress } from '../components/WarpWeftProgress';
import { api } from '../lib/api';
import { useAuthSession } from '../lib/auth';

export function HomePage() {
  const { data: user } = useAuthSession();
  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: () => api.getHealth(),
  });

  useEffect(() => {
    document.title = '首页 | 织程';
  }, []);

  return (
    <div className="flex flex-col gap-5 lg:gap-6">
      {/* 目标卡 */}
      <section className="zhicheng-card" aria-labelledby="goal-card-heading">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center rounded-[var(--r-pill)] bg-gold-wash px-3 py-1 text-xs font-semibold text-gold-ink">
              M0 骨架预览 · 鉴权已就绪
            </span>
            <h1 id="goal-card-heading" className="mt-3 mb-1 text-2xl font-bold text-ink">
              你好，{user?.username ?? '同学'}
            </h1>
            <p className="m-0 text-sm text-ink-2">
              还没有绑定培养方案与修读记录，先导入培养方案即可开启四年学程织构。
            </p>
          </div>
          <Link
            to="/ingest"
            className="inline-flex min-h-12 items-center justify-center rounded-[var(--r-pill)] bg-gold-fill-deep px-5 text-sm font-semibold text-white no-underline transition-opacity hover:opacity-95"
          >
            去导入培养方案
          </Link>
        </div>
      </section>

      {/* 经纬进度组件（SPEC §10.3） */}
      <section className="zhicheng-card" aria-labelledby="warp-weft-heading">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 id="warp-weft-heading" className="m-0 text-lg font-bold text-ink">
            经纬学期进度
          </h2>
          <span className="text-xs text-ink-3">默认预览示例（M2 绑定个人档案）</span>
        </div>
        <WarpWeftProgress completedTerms={2} currentTerm={3} totalTerms={8} />
      </section>

      {/* 风险卡 & 目标绩点卡空状态 */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:gap-6">
        <section className="zhicheng-card" aria-labelledby="risk-card-heading">
          <h2 id="risk-card-heading" className="m-0 text-lg font-bold text-ink">
            关键路径风险
          </h2>
          <p className="mt-2 mb-4 text-sm text-ink-2">
            等待 M1/M3 学业内核接入与培养方案导入后，自动标注缓冲为 0 的延毕关键链课程。
          </p>
          <Link
            to="/plan"
            className="inline-flex min-h-11 items-center rounded-[var(--r-sm)] bg-teal-wash px-3.5 text-sm font-semibold text-teal no-underline hover:opacity-90"
          >
            查看规划工作台
          </Link>
        </section>

        <section className="zhicheng-card" aria-labelledby="gpa-card-heading">
          <h2 id="gpa-card-heading" className="m-0 text-lg font-bold text-ink">
            目标绩点倒推
          </h2>
          <p className="mt-2 mb-4 text-sm text-ink-2">
            导入成绩单并设定目标绩点后，将按学分加权算出剩余所需均绩与高杠杆课程。
          </p>
          <Link
            to="/plan"
            className="inline-flex min-h-11 items-center rounded-[var(--r-sm)] bg-teal-wash px-3.5 text-sm font-semibold text-teal no-underline hover:opacity-90"
          >
            前往学分核对
          </Link>
        </section>
      </div>

      {/* 最新提醒 & 服务状态 */}
      <section className="zhicheng-card" aria-labelledby="feed-status-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="feed-status-heading" className="m-0 text-lg font-bold text-ink">
              最新提醒与引擎状态
            </h2>
            <p className="mt-1 mb-0 text-sm text-ink-2">
              暂无待处理提醒（M5 将接入 Cron 与关键事件提醒）。
            </p>
          </div>
          <div className="rounded-[var(--r-sm)] bg-bg-soft px-3.5 py-2 text-xs text-ink-2 tabular-nums">
            {healthQuery.isLoading ? (
              <span>连接检查中…</span>
            ) : healthQuery.data ? (
              <span>
                服务正常 · {healthQuery.data.rulesetEngine} · {healthQuery.data.commit}
              </span>
            ) : (
              <span className="text-danger">健康检查暂不可用</span>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
