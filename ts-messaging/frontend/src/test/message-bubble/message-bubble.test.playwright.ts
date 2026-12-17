/*
 * @nu-art/ts-messaging-frontend - Reaction chip
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {mkdirSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect, test} from '@playwright/test';

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../../../dist-test');

test('a reaction chip shows the count, marks the viewer, and accepts another emoji', async ({page}) => {
	mkdirSync(dist, {recursive: true});
	await page.goto('/src/test/message-bubble/index.html');
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);

	const sparkle = page.locator('.ts-messaging__bubble__reaction').filter({hasText: '✨'});
	await expect(page.locator('.ts-messaging__row')).toHaveClass(/theirs/);
	await expect(page.locator('.ts-messaging__bubble__sender')).toHaveText('Ada');
	await expect(page.getByText('React to this')).toBeVisible();
	await expect(sparkle).toContainText('1');
	await expect(sparkle).not.toHaveClass(/selected/);
	await expect(page.locator('.ts-messaging__bubble__reaction.add')).toContainText('👍');
	await page.screenshot({path: resolve(dist, '00-reaction-chip.png'), fullPage: true});

	await sparkle.click();
	await expect(sparkle).toContainText('2');
	await expect(sparkle).toHaveClass(/selected/);
	await page.screenshot({path: resolve(dist, '01-reaction-chip-selected.png'), fullPage: true});

	await page.locator('.ts-messaging__bubble__reaction.add').click();
	const added = page.getByRole('button', {name: '👍 1'});
	await expect(added).toHaveClass(/selected/);
	await page.screenshot({path: resolve(dist, '02-reaction-quick-add.png'), fullPage: true});

	await page.evaluate(() => {
		localStorage.setItem(
			'ts-messaging.recent-emojis.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
			JSON.stringify(['🔥', '👀', '✅', '🎉', '✨']),
		);
	});
	await page.locator('.ts-messaging__bubble').click({button: 'right'});
	const menu = page.getByRole('toolbar', {name: 'Message actions'});
	await expect(menu).toBeVisible();
	await expect(menu.getByRole('button', {name: 'Add emoji'})).toBeVisible();
	await expect(menu.getByRole('button', {name: 'Reply'})).toBeVisible();
	await expect(menu.getByRole('button', {name: 'Copy'})).toBeVisible();
	await expect(menu.getByRole('button', {name: '🔥'})).toBeVisible();
	await expect(page.locator('.ts-messaging__actions__side')).toBeHidden();
	await page.screenshot({path: resolve(dist, '03-message-actions.png'), fullPage: true});

	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await page.keyboard.down('Shift');
	await page.locator('.ts-messaging__bubble').hover();
	await page.keyboard.up('Shift');
	await expect(menu).toBeVisible();
});
