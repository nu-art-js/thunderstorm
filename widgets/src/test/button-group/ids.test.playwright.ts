/*
 * ButtonGroup – DOM ids.
 */
import {expect, test} from '@playwright/test';
import {testPage, waitForReady} from '../_helpers/test-constants.js';

test.describe('ButtonGroup – ids', () => {
	test('a group with an id gives each button its own id, and without one the ids stay as they were', async ({page}) => {
		await page.goto(testPage('button-group/entry--ids'));
		await waitForReady(page);
		const first = page.getByTestId('first-group');
		await expect(first).toHaveAttribute('id', 'first');
		await expect(first.getByRole('button', {name: 'Left'})).toHaveAttribute('id', 'first-left');
		await expect(page.getByTestId('default-group').getByRole('button', {name: 'Left'})).toHaveAttribute('id', 'button-left');
	});
});
