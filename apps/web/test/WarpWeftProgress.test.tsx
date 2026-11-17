import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WarpWeftProgress } from '../src/components/WarpWeftProgress';

describe('WarpWeftProgress', () => {
  it('renders 8 bars with heights increasing by 6px starting from 64px and correct states', () => {
    const { container } = render(
      <WarpWeftProgress completedTerms={2} currentTerm={3} totalTerms={8} />,
    );

    expect(screen.getByText('已完成 2/8 学期')).toBeInTheDocument();

    const termNodes = container.querySelectorAll('[data-term]');
    expect(termNodes).toHaveLength(8);

    termNodes.forEach((node, index) => {
      const term = index + 1;
      const bar = node.querySelector('div');
      expect(bar).not.toBeNull();
      expect(bar?.style.height).toBe(`${64 + index * 6}px`);
      expect(bar?.style.width).toBe('18px');

      if (term <= 2) {
        expect(node.getAttribute('data-state')).toBe('completed');
        expect(node.querySelector(`[data-testid="warp-knot-${term}"]`)).not.toBeNull();
      } else if (term === 3) {
        expect(node.getAttribute('data-state')).toBe('current');
        expect(bar?.style.boxShadow).toContain('var(--gold-wash)');
      } else {
        expect(node.getAttribute('data-state')).toBe('upcoming');
        expect(bar?.style.opacity).toBe('0.45');
      }
    });
  });

  it('clamps out-of-range completedTerms safely', () => {
    render(<WarpWeftProgress completedTerms={10} totalTerms={8} />);
    expect(screen.getByText('已完成 8/8 学期')).toBeInTheDocument();
  });
});
