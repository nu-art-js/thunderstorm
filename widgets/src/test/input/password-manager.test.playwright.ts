/*
 * Password managers stay off ordinary fields and stay on a credential field.
 */
import {expect, test} from '@playwright/test';
import {testPage, waitForReady} from '../_helpers/test-constants.js';

const ignored = async (locator: ReturnType<import('@playwright/test').Page['locator']>) => {
	await expect(locator).toHaveAttribute('data-1p-ignore', 'true');
	await expect(locator).toHaveAttribute('data-op-ignore', 'true');
	await expect(locator).toHaveAttribute('data-lpignore', 'true');
	await expect(locator).toHaveAttribute('data-bwignore', 'true');
	await expect(locator).toHaveAttribute('data-protonpass-ignore', 'true');
	await expect(locator).toHaveAttribute('data-form-type', 'other');
	await expect(locator).toHaveAttribute('autocomplete', 'off');
};

test.describe('Input – password managers', () => {
	test('a plain field tells password managers to skip it', async ({page}) => {
		await page.goto(testPage('input/entry--v3'));
		await waitForReady(page);
		await ignored(page.locator('#input-v3'));
	});

	test('the dropdown search field tells password managers to skip it', async ({page}) => {
		await page.goto(testPage('input/entry--v1'));
		await waitForReady(page);
		await ignored(page.locator('#input-v1'));
	});

	test('a password-change field stays fillable', async ({page}) => {
		await page.goto(testPage('input/entry--v3-credential'));
		await waitForReady(page);
		const input = page.locator('#input-v3-credential-field');
		await expect(input).toHaveAttribute('autocomplete', 'new-password');
		await expect(input).toHaveAttribute('data-form-type', 'change_password');
		await expect(input).not.toHaveAttribute('data-1p-ignore', 'true');
		await expect(input).not.toHaveAttribute('data-lpignore', 'true');
		await expect(input).not.toHaveAttribute('data-bwignore', 'true');
	});
});
