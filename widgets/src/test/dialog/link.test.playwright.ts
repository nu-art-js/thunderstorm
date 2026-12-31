import {expect, test} from '@playwright/test';
import {testPage, waitForReady} from '../_helpers/test-constants.js';

test.describe('Dialog – link in the content', () => {
	test.beforeEach(async ({page}) => {
		await page.context().route('**/opened.html', route => route.fulfill({contentType: 'text/html', body: 'Opened'}));
		await page.goto(testPage('dialog/entry--link'));
		await waitForReady(page);
		await page.getByTestId('dialog-open-trigger').click();
	});

	test('a click opens the link and keeps the dialog', async ({page}) => {
		const [opened] = await Promise.all([
			page.waitForEvent('popup', {timeout: 5_000}),
			page.getByTestId('dialog-link').click(),
		]);
		await expect(opened).toHaveURL(/opened\.html$/);
		await expect(page.locator('#link-dialog')).toBeVisible();
	});

	test('a right click keeps the menu of the browser and the dialog', async ({page}) => {
		const cancelled = page.evaluate(() => new Promise<boolean>(resolve =>
			window.addEventListener('contextmenu', event => setTimeout(() => resolve(event.defaultPrevented)), {capture: true})));
		await page.getByTestId('dialog-link').click({button: 'right'});
		expect(await cancelled).toBe(false);
		await expect(page.locator('#link-dialog')).toBeVisible();
	});

	test('a click on the background still closes the dialog', async ({page}) => {
		await expect(page.locator('#link-dialog')).toBeVisible();
		await page.mouse.click(5, 5);
		await expect(page.locator('#link-dialog')).toHaveCount(0);
	});
});
