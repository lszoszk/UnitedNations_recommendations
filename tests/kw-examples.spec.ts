import { test, expect } from '@playwright/test';

/**
 * The keyword hint ("Plain words match all… examples ▾") used to show only while
 * the rail keyword box had focus, and Safari, which does not focus a link on
 * click, hid it under the click. Since the UI audit of 2026-12 the hint sits in
 * the "?" popover of the top-bar search field; the examples must still open and
 * close with real mouse events (the webkit project), not el.click().
 */
test('the keyword examples open and close with the mouse', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('uhri-ga-consent', 'denied'); } catch (_) {} });
  await page.route(/\/api\/data\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }));
  await page.goto('/dashboard.html#view=search');
  await page.locator('#msHelp').click();
  await expect(page.locator('#msHelpPop')).toBeVisible();

  const more = page.locator('#kwHintMore');
  await expect(more).toBeVisible();
  await more.click();
  await expect(page.locator('#kwExamples')).toBeVisible();
  await expect(more).toHaveText(/hide examples/);

  // Focus leaves the box (here: a click on the open examples). The way to close
  // them must not disappear with it.
  await page.locator('#kwExamples').click({ position: { x: 5, y: 5 } });
  await expect(more).toBeVisible();
  await more.click();
  await expect(page.locator('#kwExamples')).toBeHidden();
  await expect(more).toHaveText(/examples ▾/);
});
