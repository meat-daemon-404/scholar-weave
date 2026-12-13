import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SEED_RESEARCH_ANTIBODIES } from '@scholarweave/research-engine';
import { StudioAuditPanel } from '../src/components/StudioAuditPanel';
import { WorkspaceProvider, type PromptAuditRecord } from '../src/lib/workspace-store';

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const open = () =>
  render(
    <WorkspaceProvider>
      <StudioAuditPanel />
    </WorkspaceProvider>,
  );

beforeEach(() => {
  vi.stubGlobal('fetch', async () => Response.json({ defaultLlmConfigured: false }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function openAudit(clipboard?: Pick<Clipboard, 'writeText'>) {
  const audits: PromptAuditRecord[] = ['A', 'B'].map((id) => ({
    id,
    goal: '问题 ' + id,
    timestamp: '2026-01-01',
    mode: 'deterministic',
    modelUsed: 'local',
    systemPrompt: '记录\n' + id,
    recalledAntibodies: [],
    plannedTools: [],
    toolTrace: [],
    groundednessScore: 1,
    unverifiedNumbersBlocked: [],
    latencyMs: 1,
  }));
  localStorage.setItem('sw_prompt_audits_v2', JSON.stringify(audits));
  vi.stubGlobal('navigator', { clipboard });
  open();
}

it.each([
  ['missing', undefined],
  ['denied', { writeText: () => Promise.reject(new DOMException('denied')) }],
  [
    'throwing',
    {
      writeText: () => {
        throw new Error('unavailable');
      },
    },
  ],
] as const)('offers manual selection and retry for a %s clipboard', async (_, clipboard) => {
  openAudit(clipboard);
  fireEvent.click(button('复制'));
  expect(await screen.findByText(/复制失败/)).toBeVisible();
  expect(screen.queryByText(/已复制/)).not.toBeInTheDocument();
  fireEvent.click(button('全选文本'));
  expect(window.getSelection()?.toString()).toBe('记录\nA');

  vi.stubGlobal('navigator', { clipboard: { writeText: async () => {} } });
  fireEvent.click(button('重试复制'));
  expect(await screen.findByText('已复制 ✓')).toBeVisible();
  expect(screen.queryByText(/复制失败/)).not.toBeInTheDocument();
});

it('only acknowledges a resolved write, and clears feedback relative to completion', async () => {
  vi.useFakeTimers();
  const write = Promise.withResolvers<void>();
  const writeText = vi.fn(() => write.promise);
  openAudit({ writeText });
  fireEvent.click(button('复制'));
  act(() => {
    vi.advanceTimersByTime(3000);
  });
  expect(button('复制中…')).toBeDisabled();
  fireEvent.click(button('复制中…'));
  expect(writeText).toHaveBeenCalledExactlyOnceWith('记录\nA');
  await act(async () => write.resolve());
  expect(button('已复制 ✓')).toBeEnabled();
  act(() => {
    vi.advanceTimersByTime(2000);
  });
  expect(button('复制')).toBeEnabled();
});

it('does not show the result of an earlier write on a different audit', async () => {
  const write = Promise.withResolvers<void>();
  openAudit({ writeText: () => write.promise });
  fireEvent.click(button('复制'));
  fireEvent.click(button('问题 B'));
  await act(async () => write.reject(new Error('denied')));
  expect(button('复制')).toBeEnabled();
  expect(screen.queryByText(/复制失败/)).not.toBeInTheDocument();
});

it('seeds once, preserves deletions including the last rule, and still allows explicit reset', () => {
  const openLibrary = () => {
    const view = open();
    fireEvent.click(button(/^免疫库/));
    return view;
  };
  const rules = () => screen.queryAllByRole('button', { name: '删除' });
  const n = SEED_RESEARCH_ANTIBODIES.length;
  const first = openLibrary();
  expect(rules()).toHaveLength(n);
  fireEvent.click(rules()[0]!);
  first.unmount();
  const next = openLibrary();
  expect(rules()).toHaveLength(n - 1);
  for (const remove of rules()) fireEvent.click(remove);
  expect(rules()).toHaveLength(0);
  next.unmount();
  openLibrary();
  expect(rules()).toHaveLength(0);
  fireEvent.click(button('恢复默认'));
  expect(rules()).toHaveLength(n);
});
