import { test, expect } from '@playwright/test';
import { fixture } from './pdf-fixture';

for (const [claim, split, differs] of [
  ['test', 'Test', true],
  ['validation', 'Test', false],
  ['test', '', false],
] as const) {
  test(
    'sparse PDF: ' + claim + ' claim vs ' + (split || 'unattributed') + ' cell',
    async ({ page }) => {
      const sent: string[] = [];
      await page.route('**/api/research/agent/**', (r) => {
        sent.push(r.request().url());
        return r.abort();
      });
      await page.goto('/');
      const pdf = fixture('Classifying orchard samples', [
        ['Abstract', 'Model R ' + claim + ' accuracy was 92%.'],
        [
          'Table 4: Model results',
          ...(split
            ? [
                [
                  { x: 175, text: 'Validation' },
                  { x: 312, text: split },
                ],
              ]
            : []),
          [
            { x: 44, text: 'Model' },
            { x: 166, text: 'Accuracy (%)' },
            { x: 286, text: 'Accuracy (%)' },
          ],
          [
            { x: 44, text: 'Model R' },
            { x: 314, text: '88' },
          ],
        ],
      ]);
      await page.locator('input[type=file]').first().setInputFiles(pdf);
      await page.locator('.scan-launch[data-demo=false]').first().click();
      const panel = page.locator('.consistency').last();
      await expect(panel).toHaveAttribute('data-diff', String(differs));
      if (!differs)
        await expect(panel.locator('h3')).toHaveText(split ? '实验条件不同' : '指标列归属待确认');
      await expect(panel.locator('.cons-entry button')).toHaveCount(2);
      if (!split) {
        await expect(panel).toContainText('确认表头分组后再勾选');
        await expect(panel).toContainText('不直接计算差值');
      }
      const reading = panel.locator('.cons-entry button').nth(1);
      await expect(reading).toContainText(split ? 'Test / Accuracy (%)' : '表头第 3 列');
      await reading.click();
      await expect(page.locator('[aria-current=location] mark').first()).toContainText('88');
      await page.getByRole('button', { name: '返回问答', exact: true }).click();
      await expect(reading).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect(sent).toEqual([]);
    },
  );
}
