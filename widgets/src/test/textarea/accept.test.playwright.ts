/*
 * TextArea – Command+Enter accept (v2).
 */
import {expect, test} from '@playwright/test';
import {testPage, waitForReady} from '../_helpers/test-constants.js';

test.describe('TextArea – accept – v2', () => {
	test.beforeEach(async ({page}) => {
		await page.goto(testPage('textarea/entry--v2'));
		await waitForReady(page);
	});

	test('Command+Enter accepts a controlled value that already matches', async ({page}) => {
		const textarea = page.locator('#textarea-v2');
		await textarea.fill('send me');
		await expect(textarea).toHaveValue('send me');
		await textarea.press('Meta+Enter');
		await expect(page.locator('[data-testid="textarea-v2-accepted"]')).toHaveText('send me');
	});
});
