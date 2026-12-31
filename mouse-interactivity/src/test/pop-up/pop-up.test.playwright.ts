/*
 * PopUp – closing it, and where the keyboard focus goes.
 */
import {expect, test} from '@playwright/test';

test.describe('PopUp', () => {
	test.beforeEach(async ({page}) => {
		await page.goto('/src/test/pop-up/index.html');
		await page.waitForFunction(() => window.TestReady === true);
	});

	test('closes on Escape, and only the pop-up gets that key', async ({page}) => {
		await page.getByRole('button', {name: 'Open', exact: true}).click();
		await expect(page.getByText('First item')).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(page.getByText('First item')).toHaveCount(0);
		expect(await page.evaluate(() => window.EscapesSeenByThePage)).toBe(0);

		await page.keyboard.press('Escape');
		expect(await page.evaluate(() => window.EscapesSeenByThePage)).toBe(1);
	});

	test('closes on a click elsewhere', async ({page}) => {
		await page.getByRole('button', {name: 'Open', exact: true}).click();
		await page.mouse.click(900, 600);
		await expect(page.getByText('First item')).toHaveCount(0);
	});

	test('a link in it works, and the click leaves the pop-up open', async ({page}) => {
		await page.getByRole('button', {name: 'Open', exact: true}).click();
		await page.getByRole('link', {name: 'A link'}).click();
		await expect(page).toHaveURL(/#visited$/);
		await expect(page.getByText('First item')).toBeVisible();
	});

	test('the element with the content takes a role, a name, a test id and a class', async ({page}) => {
		await page.getByRole('button', {name: 'Open and focus'}).click();
		const dialog = page.getByRole('dialog', {name: 'Items'});
		await expect(dialog).toBeFocused();
		await expect(dialog).toHaveClass('ts-popup__content own-class');
		await expect(page.getByTestId('items')).toHaveCount(1);
	});

	test('focusContent moves the focus in, and back when it closes', async ({page}) => {
		await page.getByRole('button', {name: 'Open and focus'}).click();
		await page.keyboard.press('Tab');
		await expect(page.getByRole('button', {name: 'First item'})).toBeFocused();

		await page.keyboard.press('Escape');
		await expect(page.getByRole('button', {name: 'Open and focus'})).toBeFocused();
	});
});
