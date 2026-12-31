/*
 * Tabs – keyboard and accessible roles (v1).
 */
import {expect, test} from '@playwright/test';
import {testPage, waitForReady} from '../_helpers/test-constants.js';

test.describe('Tabs – keyboard', () => {
	test.beforeEach(async ({page}) => {
		await page.goto(testPage('tabs/entry--keyboard'));
		await waitForReady(page);
	});

	test('says which tab is chosen, and names the row', async ({page}) => {
		await expect(page.getByRole('tablist', {name: 'Pages'})).toBeVisible();
		await expect(page.getByRole('tab', {name: 'Tab 1'})).toHaveAttribute('aria-selected', 'true');
		await expect(page.getByRole('tab', {name: 'Tab 3'})).toHaveAttribute('aria-selected', 'false');
		await expect(page.getByRole('tabpanel', {name: 'Tab 1'})).toHaveText('Content 1');
		await expect(page.getByTestId('first-tab')).toHaveClass(/own-class/);
	});

	test('arrows move the focus past a disabled tab, and Enter chooses', async ({page}) => {
		await page.keyboard.press('Tab');
		await expect(page.getByRole('tab', {name: 'Tab 1'})).toBeFocused();

		await page.keyboard.press('ArrowRight');
		await expect(page.getByRole('tab', {name: 'Tab 3'})).toBeFocused();
		await expect(page.getByRole('tabpanel')).toHaveText('Content 1');

		await page.keyboard.press('Enter');
		await expect(page.getByRole('tabpanel')).toHaveText('Content 3');

		await page.keyboard.press('Home');
		await page.keyboard.press(' ');
		await expect(page.getByRole('tabpanel')).toHaveText('Content 1');
	});
});
