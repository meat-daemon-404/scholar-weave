import { useEffect } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  WorkspaceProvider,
  useLibrary,
  useRuntime,
  useStudioUi,
} from '../src/lib/workspace-store';

function LibraryCounterProbe({ onRender }: { onRender: () => void }) {
  const { papers } = useLibrary();
  useEffect(() => {
    onRender();
  });
  return <div data-testid="lib-count">papers:{papers.length}</div>;
}

function StudioAndRuntimeMutator() {
  const { studioTab, setStudioTab } = useStudioUi();
  const { auditLogs, appendAuditLog } = useRuntime();
  return (
    <div>
      <span data-testid="studio-tab">{studioTab ?? 'none'}</span>
      <span data-testid="audit-count">{auditLogs.length}</span>
      <button type="button" onClick={() => setStudioTab('reader')}>
        open-reader
      </button>
      <button
        type="button"
        onClick={() =>
          appendAuditLog({
            id: `audit-${auditLogs.length + 1}`,
            timestamp: '2026-12-08T00:00:00Z',
            goal: 'test isolation',
            mode: 'deterministic',
            modelUsed: 'deterministic-grounded',
            systemPrompt: 'prompt',
            recalledAntibodies: [],
            plannedTools: [],
            toolTrace: [],
            groundednessScore: 1,
            unverifiedNumbersBlocked: [],
            latencyMs: 1,
          })
        }
      >
        append-audit
      </button>
    </div>
  );
}

describe('3-slice WorkspaceContext render isolation', () => {
  it('does not re-render useLibrary consumers when StudioUi or Runtime state changes', () => {
    const onLibraryRender = vi.fn();
    render(
      <WorkspaceProvider>
        <LibraryCounterProbe onRender={onLibraryRender} />
        <StudioAndRuntimeMutator />
      </WorkspaceProvider>,
    );

    const baselineRenders = onLibraryRender.mock.calls.length;
    expect(screen.getByTestId('studio-tab')).toHaveTextContent('none');

    fireEvent.click(screen.getByRole('button', { name: 'open-reader' }));
    expect(screen.getByTestId('studio-tab')).toHaveTextContent('reader');
    expect(onLibraryRender).toHaveBeenCalledTimes(baselineRenders);

    fireEvent.click(screen.getByRole('button', { name: 'append-audit' }));
    expect(screen.getByTestId('audit-count')).toHaveTextContent('1');
    expect(onLibraryRender).toHaveBeenCalledTimes(baselineRenders);
  });
});
