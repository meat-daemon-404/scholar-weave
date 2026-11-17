import { expect, test } from '@playwright/test';

test('M0 smoke: health, register, home shell, logout, login, and no horizontal overflow', async ({
  page,
  request,
}) => {
  const healthRes = await request.get('/api/health');
  expect(healthRes.ok()).toBe(true);
  const healthJson = await healthRes.json();
  expect(healthJson.ok).toBe(true);
  expect(healthJson.rulesetEngine).toBe('kernel-v1.0.0');

  const uniqueUser = `opto_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const password = 'Password2025!';

  await page.goto('/login');
  await page.getByRole('button', { name: '注册新账号' }).click();
  await page.getByLabel(/^用户名/).fill(uniqueUser);
  await page.getByLabel(/^密码/).fill(password);
  await page.getByRole('button', { name: '创建账号并进入织程' }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: new RegExp(uniqueUser) })).toBeVisible();
  await expect(page.getByText('已完成 2/8 学期')).toBeVisible();

  // Check zero horizontal overflow at current viewport and at 320px narrow mobile width
  const overflowCurrent = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflowCurrent).toBe(false);

  const viewport = page.viewportSize();
  if (viewport && viewport.width < 500) {
    await page.setViewportSize({ width: 320, height: 640 });
    const overflow320 = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow320).toBe(false);
    await page.setViewportSize(viewport);
  }

  // Logout & login again
  const logoutBtn = page.getByRole('button', { name: /退出/ }).first();
  await logoutBtn.click();
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel(/^用户名/).fill(uniqueUser);
  await page.getByLabel(/^密码/).fill(password);
  await page.getByRole('button', { name: '登录织程' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: new RegExp(uniqueUser) })).toBeVisible();
});
