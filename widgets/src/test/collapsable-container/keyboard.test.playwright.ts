/*
 * CollapsableContainer – keyboard (v2).
 */
import {expect, test} from '@playwright/test';
import {testPage, waitForReady} from '../_helpers/test-constants.js';

test('CollapsableContainer v2 opens by keyboard, and a closed one keeps the focus out', async ({page}) => {
	await page.goto(testPage('collapsable-container/entry--v2'));
	await waitForReady(page);
	const header = page.getByRole('button', {name: 'Header v2'});
	await expect(header).toHaveAttribute('aria-expanded', 'false');

	await page.keyboard.press('Tab');
	await expect(header).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(page.getByText('Inside')).not.toBeFocused();

	await header.focus();
	await page.keyboard.press('Enter');
	await expect(header).toHaveAttribute('aria-expanded', 'true');
	await page.keyboard.press('Tab');
	await expect(page.getByRole('button', {name: 'Inside'})).toBeFocused();
});
