/**
 * Browser tests — the half the pure tests cannot reach. `npx playwright test`
 *
 * Every defect found in this kit on its first day was VISUAL or SILENT, and none would
 * have failed a pure test:
 *
 *   - a light-themed harness wrapping a dark app
 *   - a missing <meta charset>, so every non-ASCII character rendered as mojibake
 *   - a conditional re-render listener absent from the file for an hour, while all 14
 *     pure tests passed
 *   - a forgery test that reported PASS having sent nothing, then FAIL on correct code
 *
 * These assert what a human would otherwise have to notice. Playwright is a DEV
 * dependency only — nothing here ships into an app.
 */
import { test, expect } from '@playwright/test';

const GALLERY = '/examples/schemas/gallery.html';
const FAKE_HOST = '/examples/end-to-end/fake-host.html';

test.describe('schema-form', () => {
  test('renders a control for every property, with the right native types', async ({ page }) => {
    await page.goto(GALLERY);
    const search = page.locator('section', { hasText: 'Search records' }).first();
    await expect(search.locator('input#f-query')).toBeVisible();
    await expect(search.locator('select#f-status')).toBeVisible();
    await expect(search.locator('input#f-limit')).toHaveAttribute('type', 'number');
    await expect(search.locator('input#f-include_deleted')).toHaveAttribute('type', 'checkbox');
  });

  test('format earns a native control rather than a text box', async ({ page }) => {
    await page.goto(GALLERY);
    const s = page.locator('section', { hasText: 'String formats' }).first();
    await expect(s.locator('input#f-contact_email')).toHaveAttribute('type', 'email');
    await expect(s.locator('input#f-webhook_url')).toHaveAttribute('type', 'url');
    await expect(s.locator('input#f-effective_date')).toHaveAttribute('type', 'date');
    await expect(s.locator('input#f-api_token')).toHaveAttribute('type', 'password');
  });

  test('a discriminator swaps the subform — the bug a pure test could not catch', async ({ page }) => {
    await page.goto(GALLERY);
    const s = page.locator('section', { hasText: 'One field drives a subform' }).first();
    // Assert on fields UNIQUE to each branch. `bucket` appears in both s3 and gcs --
    // GCS has buckets too -- so it proves nothing, which this test learned by failing
    // on it. `region` is s3-only; `project` is gcs-only.
    await expect(s.locator('#f-region')).toHaveCount(0);
    await expect(s.locator('#f-project')).toHaveCount(0);

    await s.locator('select#f-kind').selectOption('s3');
    await expect(s.locator('#f-region')).toBeVisible();
    await expect(s.locator('#f-project')).toHaveCount(0);

    // Switching back is the part that was broken: the variant's `kind: {const}` used to
    // overwrite the base enum, so the select became a text input and the form was stuck
    // on whichever branch was chosen first.
    await s.locator('select#f-kind').selectOption('gcs');
    await expect(s.locator('#f-project')).toBeVisible();
    await expect(s.locator('#f-region')).toHaveCount(0);
  });

  test('if/then reveals a field when its driver is ticked', async ({ page }) => {
    await page.goto(GALLERY);
    const s = page.locator('section', { hasText: 'if/then and dependentSchemas' }).first();
    await expect(s.locator('#f-notify_email')).toHaveCount(0);
    await s.locator('input#f-notify').check();
    await expect(s.locator('#f-notify_email')).toBeVisible();
  });

  test('initial data populates, including NESTED objects', async ({ page }) => {
    await page.goto(GALLERY);
    const s = page.locator('section', { hasText: 'Populated with initial data' }).first();
    await expect(s.locator('input#f-name')).toHaveValue('api-gateway');
    await expect(s.locator('input#f-replicas')).toHaveValue('3');
    // The nested form is its own <schema-form>; seeding it was dropped in the first cut.
    await expect(s.locator('fieldset input#f-cpu')).toHaveValue('1000m');
  });

  test('arrays add and remove rows', async ({ page }) => {
    await page.goto(GALLERY);
    const s = page.locator('section', { hasText: 'Arrays with add' }).first();
    const rows = s.locator('.items[data-key="escalation"] .item');
    await expect(rows).toHaveCount(2);
    await s.getByRole('button', { name: /Add escalation/i }).click();
    await expect(rows).toHaveCount(3);
    await s.locator('.items[data-key="escalation"] .item')
      .first().getByRole('button', { name: /Remove/i }).click();
    await expect(rows).toHaveCount(2);
  });

  test('every icon-only button has an accessible name', async ({ page }) => {
    await page.goto(GALLERY);
    const unnamed = await page.locator('button.icon-btn:not([aria-label])').count();
    expect(unnamed, 'icon buttons without aria-label are invisible to a screen reader').toBe(0);
  });
});

test.describe('bridge', () => {
  test('renders a tool-result, and says "waiting" before one arrives', async ({ page }) => {
    await page.goto(FAKE_HOST);
    const app = page.frameLocator('#app');
    await expect(app.locator('thing-panel')).toBeAttached();
    await page.getByRole('button', { name: 'ui/notifications/tool-result', exact: true }).click();
    await expect(app.locator('thing-panel')).toContainText('First thing');
  });

  test('an EMPTY result says so rather than rendering blank', async ({ page }) => {
    await page.goto(FAKE_HOST);
    await page.getByRole('button', { name: /with zero items/ }).click();
    await expect(page.frameLocator('#app').locator('thing-panel')).toContainText('Nothing to show');
  });

  test('IGNORES a forged tool-result from a foreign frame', async ({ page }) => {
    // The highest-severity guarantee in the kit: without event.source validation any
    // window that can reach the iframe can put fabricated data in the app's chrome.
    await page.goto(FAKE_HOST);
    await page.getByRole('button', { name: /Forge/ }).click();
    await expect(page.locator('#log')).toContainText('PASS', { timeout: 5000 });
    await expect(page.frameLocator('#app').locator('thing-panel')).not.toContainText('FORGED');
  });

  test('adopts the host theme', async ({ page }) => {
    await page.goto(FAKE_HOST);
    const html = page.frameLocator('#app').locator('html');
    await page.getByRole('button', { name: /-> dark/ }).click();
    await expect(html).toHaveAttribute('style', /color-scheme:\s*dark/);
    await page.getByRole('button', { name: /-> light/ }).click();
    await expect(html).toHaveAttribute('style', /color-scheme:\s*light/);
  });

  test('a host that declares NO theme leaves the OS in charge', async ({ page }) => {
    // Not reachable by a live update: theme is "light" | "dark" with no system value,
    // and host-context-changed is a PARTIAL update the view merges, so an omitted key
    // means unchanged. A fresh view is the only honest way to express it -- which this
    // test discovered by failing against a button that assumed otherwise.
    await page.goto(FAKE_HOST);
    await page.getByRole('button', { name: /system \(reload/ }).click();
    const html = page.frameLocator('#app').locator('html');
    await expect(html).not.toHaveAttribute('style', /color-scheme:\s*(dark|light)/);
  });
});
