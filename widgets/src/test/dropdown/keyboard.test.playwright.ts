import {expect, test} from '@playwright/test';
import {testPage, waitForReady} from '../_helpers/test-constants.js';

test.describe('DropDown – keyboard', () => {
	test.beforeEach(async ({page}) => {
		await page.goto(testPage('dropdown/entry--keyboard'));
		await waitForReady(page);
	});

	test('opens at the selected item, moves with the arrows, and Enter chooses', async ({page}) => {
		const plain = page.getByTestId('plain');
		await plain.focus();
		await page.keyboard.press('ArrowDown');
		await expect(plain.locator('.ts-tree__selected-node')).toHaveText('Banana');
		await page.keyboard.press('ArrowDown');
		await expect(plain.locator('.ts-tree__selected-node')).toHaveText('Cherry');
		await page.keyboard.press('Enter');
		await expect(plain).toHaveText('Cherry');
		await expect(plain).toHaveAttribute('aria-expanded', 'false');
		await expect(plain).toBeFocused();
	});

	test('Escape keeps the choice, and Tab closes the list and moves on', async ({page}) => {
		const plain = page.getByTestId('plain');
		await plain.focus();
		await page.keyboard.press('Space');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Escape');
		await expect(plain).toHaveText('Banana');
		await expect(plain).toBeFocused();

		await page.keyboard.press('Enter');
		await expect(plain).toHaveAttribute('aria-expanded', 'true');
		await page.keyboard.press('Tab');
		await expect(plain).toHaveAttribute('aria-expanded', 'false');
		await expect(page.getByTestId('filtered')).toBeFocused();
	});

	test('with a filter, Enter chooses the first match, the focus stays, and the next list is whole', async ({page}) => {
		const filtered = page.getByTestId('filtered');
		await filtered.focus();
		await page.keyboard.press('Enter');
		await page.keyboard.type('che');
		await expect(filtered.locator('.ts-tree__node')).toHaveText(['Cherry']);
		await page.keyboard.press('Enter');
		await expect(filtered).toHaveText('Cherry');
		await expect(filtered).toBeFocused();

		await page.keyboard.press('Enter');
		await expect(filtered.locator('.ts-tree__node')).toHaveCount(3);
		await page.keyboard.press('Escape');
		await expect(filtered).toBeFocused();
	});

	test('a disabled one is not in the tab order and does not open', async ({page}) => {
		await page.getByTestId('filtered').focus();
		await page.keyboard.press('Tab');
		await expect(page.getByRole('button', {name: 'After'})).toBeFocused();
		await page.getByTestId('disabled').click({force: true});
		await expect(page.getByTestId('disabled')).toHaveAttribute('aria-expanded', 'false');
	});
});
