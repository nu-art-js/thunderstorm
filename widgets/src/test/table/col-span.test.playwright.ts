/*
 * Table – a cell over several columns (v1).
 */
import {expect, test} from '@playwright/test';
import {testPage, waitForReady} from '../_helpers/test-constants.js';

test('Table leaves out the cells behind a cell with a colSpan', async ({page}) => {
	await page.goto(testPage('table/entry--col-span'));
	await waitForReady(page);
	await expect(page.locator('tbody tr').nth(0).locator('td')).toHaveCount(3);
	await expect(page.locator('tbody tr').nth(1).locator('td')).toHaveText(['Shares nothing', 'Not shared']);
	await expect(page.getByText('Not shared')).toHaveAttribute('colspan', '2');
});
