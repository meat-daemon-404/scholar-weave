import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';

interface PlaceholderPageProps {
  title: string;
  milestone: string;
  description: string;
}

export function PlaceholderPage({ title, milestone, description }: PlaceholderPageProps) {
  useEffect(() => {
    document.title = `${title} | 织程`;
  }, [title]);

  return (
    <section className="zhicheng-card" aria-labelledby="placeholder-heading">
      <span className="inline-flex items-center rounded-[var(--r-pill)] bg-teal-wash px-3 py-1 text-xs font-semibold text-teal">
        计划于 {milestone} 交付
      </span>
      <h1 id="placeholder-heading" className="mt-3 mb-2 text-2xl font-bold text-ink">
        {title}
      </h1>
      <p className="mb-6 text-sm leading-relaxed text-ink-2">{description}</p>
      <Link
        to="/"
        className="inline-flex min-h-11 items-center rounded-[var(--r-pill)] bg-gold-fill-deep px-5 text-sm font-semibold text-white no-underline hover:opacity-95"
      >
        返回首页
      </Link>
    </section>
  );
}
