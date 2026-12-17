import { test, expect } from '@playwright/test';
import { fixture } from './pdf-fixture';

for (const [name, first, second, headline, explanation] of [
  [
    'Study design',
    'The target sample size was 900.',
    'The sample size was 864.',
    '实验条件待确认',
    '样本口径',
  ],
  [
    'Subgroups',
    'In women, Model Y accuracy was 90%.',
    'In men, Model Y accuracy was 84%.',
    '实验条件不同',
    '性别亚组',
  ],
] as const) {
  test(
    'preserve both source anchors without subtracting incompatible counts: ' + name,
    async ({ page }) => {
      const sent: string[] = [];
      page.on('request', (r) => {
        if (r.method() === 'POST') sent.push(r.url());
      });
      await page.goto('/');
      await page
        .locator('input[type=file]')
        .first()
        .setInputFiles(
          fixture(name, [
            ['Abstract', first],
            ['3. Results', second],
          ]),
        );
      const preview = page.locator('.scan-launch[data-demo=false]').first();
      await expect(
        preview.getByText(name === 'Subgroups' ? '实验条件不同' : '有记录待确认'),
      ).toBeVisible();
      await expect(preview).not.toContainText('≠');
      await preview.click();
      const panel = page.locator('.consistency').last();
      await expect(panel.locator('h3')).toHaveText(headline);
      await expect(panel).toHaveAttribute('data-diff', 'false');
      await expect(panel).toContainText(explanation);
      await expect(panel.locator('.cons-entry button')).toHaveCount(2);
      for (const [i, line] of [first, second].entries()) {
        const button = panel.locator('.cons-entry button').nth(i);
        await button.click();
        await expect(page.locator('[aria-current=location] mark').first()).toContainText(
          line.match(/\d+/)![0],
        );
        await page.getByRole('button', { name: '返回问答', exact: true }).click();
        await expect(button).toBeFocused();
      }
      expect(sent).toEqual([]);
    },
  );
}
