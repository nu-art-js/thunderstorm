/*
 * @nu-art/action-processor-frontend - Dev Tools screen
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {mkdirSync, rmSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect, test, type Page} from '@playwright/test';

const shotsRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../screenshots');

function scenarioDir(name: string): string {
	const dir = resolve(shotsRoot, name);
	rmSync(dir, {recursive: true, force: true});
	mkdirSync(dir, {recursive: true});
	return dir;
}

async function shot(page: Page, dir: string, name: string) {
	await page.screenshot({path: resolve(dir, name), fullPage: true});
}

async function pasteConfirmToken(page: Page, token: string) {
	const dialog = page.getByRole('dialog');
	await dialog.locator('.dev-tools__confirm-label').getByRole('button', {name: `Copy ${token}`}).click();
	await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(token);
	const confirmInput = dialog.getByLabel(`Type ${token} to confirm`);
	await confirmInput.focus();
	await page.keyboard.press('ControlOrMeta+V');
	await expect(confirmInput).toHaveValue(token);
}

test('dev tools lists registered actions, keeps the last selection, and follows the theme', async ({page, context}) => {
	const shots = scenarioDir('lists-and-theme');
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.setViewportSize({width: 1280, height: 900});
	await page.goto('/src/test/dev-tools/index.html');
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);
	const actions = page.getByRole('region', {name: 'Actions'});
	await expect(page.getByRole('heading', {name: 'Refactoring Actions'})).toBeVisible();
	await expect(page.getByText('Flows run on the server. Closing this tab does not stop a run.')).toBeVisible();
	await expect(page.getByRole('region', {name: 'Setup project'}).getByText('One-off')).toHaveCount(0);
	await expect(page.getByRole('region', {name: 'Setup project'}).getByText('1 step')).toBeVisible();
	await expect(page.getByRole('region', {name: 'Setup project'}).getByText('Not run on this environment')).toBeVisible();
	await expect(actions.getByRole('button', {name: /Setup project/})).toContainText('Not run here');
	await expect(actions.getByRole('button', {name: /Knowledge access restamp/})).toBeVisible();
	await expect(page.getByRole('region', {name: 'Setup project'}).getByRole('button', {name: 'Copy Setup project'})).toBeVisible();
	await expect(page.getByRole('region', {name: 'Setup project'}).getByRole('button', {name: 'Run all'})).toBeEnabled();
	await shot(page, shots, '00-dev-tools-light.png');

	await actions.getByRole('button', {name: /Knowledge access restamp/}).click();
	const restamp = page.getByRole('region', {name: 'Knowledge access restamp'});
	await expect(restamp.getByText('Not run on this environment')).toBeVisible();
	await expect(actions.getByRole('button', {name: /Knowledge access restamp/})).toHaveAttribute('aria-current', 'true');
	await shot(page, shots, '01-dev-tools-selected.png');

	await page.reload();
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);
	const actionsAfterRefresh = page.getByRole('region', {name: 'Actions'});
	await expect(page.getByRole('region', {name: 'Knowledge access restamp'}).getByText('Not run on this environment')).toBeVisible();
	await expect(actionsAfterRefresh.getByRole('button', {name: /Knowledge access restamp/})).toHaveAttribute('aria-current', 'true');
	await shot(page, shots, '02-dev-tools-selection-kept.png');

	await page.getByRole('region', {name: 'Knowledge access restamp'}).getByRole('button', {name: 'Run all'}).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByLabel('Type Knowledge access restamp to confirm')).toBeVisible();
	await expect(dialog.getByRole('button', {name: 'Run 1 step'})).toBeDisabled();
	await expect(dialog.locator('.dev-tools__confirm-label').getByRole('button', {name: 'Copy Knowledge access restamp'})).toBeVisible();
	await shot(page, shots, '03-confirm-copy-token.png');

	await pasteConfirmToken(page, 'Knowledge access restamp');
	await expect(dialog.getByRole('button', {name: 'Run 1 step'})).toBeEnabled();
	await shot(page, shots, '04-dev-tools-confirm-typed.png');

	await dialog.getByRole('button', {name: 'Run 1 step'}).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await shot(page, shots, '05-dev-tools-run-log.png');

	await page.evaluate(() => {
		document.documentElement.dataset.theme = 'dark';
	});
	await shot(page, shots, '06-dev-tools-dark.png');

	await page.getByRole('region', {name: 'Actions'}).getByRole('button', {name: /Knowledge forest 2026-11/}).click();
	const oneOff = page.getByRole('region', {name: 'Knowledge forest 2026-11'});
	await expect(oneOff.getByText('One-off')).toBeVisible();
	await expect(page.getByRole('region', {name: 'Actions'}).getByRole('button', {name: /Knowledge forest 2026-11/})).toContainText('One-off');
	const description = oneOff.locator('.dev-tools__step-desc');
	await expect(description).toContainText('organization-unit');
	const wrapped = await description.evaluate(el => {
		const style = getComputedStyle(el);
		const lineHeight = parseFloat(style.lineHeight);
		const lines = Number.isFinite(lineHeight) && lineHeight > 8
			? el.getBoundingClientRect().height / lineHeight
			: 0;
		return style.whiteSpace === 'normal' && lines > 1.4 && el.scrollWidth <= el.clientWidth + 1;
	});
	expect(wrapped).toBe(true);
	await shot(page, shots, '07-one-off-description-wraps.png');

	await page.goto('/src/test/dev-tools-empty/index.html');
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);
	await expect(page.getByRole('region', {name: 'Actions'}).getByText('No actions are registered.')).toBeVisible();
	await expect(page.getByText('The catalog is empty.')).toBeVisible();
	await shot(page, shots, '08-dev-tools-empty.png');
});

test('a running flow shows the doing step after refresh, and confirm lists destructive steps', async ({page, context}) => {
	const shots = scenarioDir('running-and-confirm');
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.setViewportSize({width: 1280, height: 900});
	await page.goto('/src/test/dev-tools-flow/index.html');
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);
	const prepare = page.getByRole('region', {name: 'Prepare a project'});
	await expect(prepare.getByText('In Progress')).toBeVisible();
	await expect(prepare.getByText('Set permissions', {exact: true})).toBeVisible();
	await expect(prepare.getByText('Running · step 2 of 3')).toBeVisible();
	const actions = page.getByRole('region', {name: 'Actions'});
	await expect(actions.getByRole('button', {name: /Prepare a project/})).toContainText('Running · step 2 of 3');
	await expect(actions.getByRole('button', {name: /Knowledge access restamp/})).toContainText('Not run here');
	await expect(actions.getByRole('button', {name: /Knowledge forest/})).toContainText('Failed at step 3');
	await expect(actions.getByRole('button', {name: /Repair access/})).toContainText('Done · Dec 17');
	await expect(actions.getByRole('button', {name: /MCP orphan service accounts/})).toContainText('Done · Dec 2');
	await shot(page, shots, '00-list-running-failed-last-run.png');

	await page.reload();
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);
	await expect(page.getByRole('region', {name: 'Prepare a project'}).getByText('In Progress')).toBeVisible();
	await shot(page, shots, '01-running-after-refresh.png');

	await expect(actions.getByRole('button', {name: /Create ACL group/})).toHaveCount(0);
	await actions.getByRole('button', {name: /Repair access/}).click();
	const repair = page.getByRole('region', {name: 'Repair access'});
	await expect(repair.getByRole('button', {name: 'Run all'})).toBeDisabled();
	await expect(repair.getByText('Running in Prepare a project')).toBeVisible();
	await shot(page, shots, '02-other-flow-run-disabled.png');

	await page.evaluate(() => {
		(window as unknown as {TestRuns: {runs: unknown[]}}).TestRuns.runs = [];
	});
	await actions.getByRole('button', {name: /Knowledge forest/}).click();
	const forest = page.getByRole('region', {name: 'Knowledge forest'});
	await expect(forest.getByRole('button', {name: 'Run all'})).toBeEnabled({timeout: 4000});
	await forest.getByRole('button', {name: 'Run all'}).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText('Show maintenance banner')).toBeVisible();
	await expect(dialog.getByText('Copy serving database')).toBeVisible();
	await expect(dialog.getByText('Drop organization tables')).toBeVisible();
	await expect(dialog.getByText('Permissions group member cleanup')).toBeVisible();
	await expect(dialog.getByText('Write new database name')).toBeVisible();
	await expect(dialog.getByText('Removes data')).toHaveCount(2);
	await expect(dialog.getByText('One-off: after it finishes, this flow is marked done for this environment.')).toBeVisible();
	await expect(dialog.getByLabel('Type Knowledge forest 2026-11 to confirm')).toBeVisible();
	await expect(dialog.locator('.dev-tools__confirm-label').getByRole('button', {name: 'Copy Knowledge forest 2026-11'})).toBeVisible();
	const typed = dialog.getByLabel('Type Knowledge forest 2026-11 to confirm');
	await expect(typed).toBeFocused();
	await expect(typed).toHaveValue('');
	await expect(dialog.getByRole('button', {name: 'Run 5 steps'})).toBeDisabled();
	await shot(page, shots, '03-confirm-copy-command-group.png');

	await pasteConfirmToken(page, 'Knowledge forest 2026-11');
	await expect(dialog.getByRole('button', {name: 'Run 5 steps'})).toBeEnabled();
	await shot(page, shots, '04-confirm-lists-destructive-steps.png');

	await page.evaluate(() => {
		document.documentElement.dataset.theme = 'dark';
	});
	await shot(page, shots, '05-confirm-dark.png');

	await page.reload();
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);
	await page.evaluate(() => {
		document.documentElement.dataset.theme = 'dark';
	});
	const darkList = page.getByRole('region', {name: 'Actions'});
	await darkList.getByRole('button', {name: /Prepare a project/}).click();
	await expect(page.getByRole('region', {name: 'Prepare a project'}).getByText('Running · step 2 of 3')).toBeVisible();
	await expect(darkList.getByRole('button', {name: /Knowledge forest/})).toContainText('Failed at step 3');
	await shot(page, shots, '06-list-dark.png');
});

test('the tab that starts a flow shows the doing step while the request is still open', async ({page}) => {
	const shots = scenarioDir('request-open');
	await page.setViewportSize({width: 1280, height: 900});
	await page.goto('/src/test/dev-tools-flow/index.html');
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);
	await page.evaluate(() => {
		const harness = window as unknown as {TestRuns: {runs: unknown[]}; TestHoldExecute?: boolean};
		harness.TestRuns.runs = [];
		harness.TestHoldExecute = true;
	});
	const actions = page.getByRole('region', {name: 'Actions'});
	await actions.getByRole('button', {name: /Seed a project/}).click();
	const seed = page.getByRole('region', {name: 'Seed a project'});
	await expect(seed.getByRole('button', {name: 'Run all'})).toBeEnabled({timeout: 4000});
	await seed.getByRole('button', {name: 'Run all'}).click();
	await expect(seed.getByRole('button', {name: 'Run all'})).toBeDisabled();
	await expect(seed.getByText('In Progress')).toHaveCount(0);
	await shot(page, shots, '00-run-disabled-while-request-open.png');
	await page.evaluate(() => {
		(window as unknown as {TestPublishRun?: () => void}).TestPublishRun?.();
	});
	await expect(seed.getByText('In Progress')).toBeVisible();
	await expect(seed.getByText('Running · step 1 of 1')).toBeVisible();
	await expect(seed.getByRole('button', {name: 'Run all'})).toBeDisabled();
	await shot(page, shots, '01-flow-progress-while-request-open.png');
	await page.evaluate(() => {
		(window as unknown as {TestRelease?: () => void}).TestRelease?.();
	});
});

test('running one step that already ran waits for another run to be enabled', async ({page}) => {
	const shots = scenarioDir('finished-step');
	await page.setViewportSize({width: 1280, height: 900});
	await page.goto('/src/test/dev-tools-flow/index.html');
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);
	await page.evaluate(() => {
		(window as unknown as {TestRuns: {runs: unknown[]}}).TestRuns.runs = [];
	});
	await page.getByRole('region', {name: 'Actions'}).getByRole('button', {name: /Name a project/}).click();
	const named = page.getByRole('region', {name: 'Name a project'});
	await expect(named.getByRole('button', {name: 'Enable another run'})).toBeVisible({timeout: 4000});
	await expect(named.getByRole('button', {name: 'Already run'})).toBeDisabled();
	await named.getByRole('button', {name: 'Enable another run'}).click();
	await expect(named.getByRole('button', {name: 'Run only Name the project'})).toBeEnabled();
	await shot(page, shots, '00-finished-step-sends-again.png');
	await named.getByRole('button', {name: 'Run only Name the project'}).click();
	await page.waitForFunction(() => {
		const sent = (window as unknown as {TestLastExecute?: {key?: string; again?: boolean}}).TestLastExecute;
		return sent?.key === 'name-the-project' && sent.again === true;
	});
});

test('stop, retry, the filters, and a stopped row are on the screen', async ({page, context}) => {
	const shots = scenarioDir('stop-retry-filters');
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.setViewportSize({width: 1280, height: 900});
	await page.goto('/src/test/dev-tools-flow/index.html');
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);

	const actions = page.getByRole('region', {name: 'Actions'});
	await actions.getByRole('button', {name: 'Removes data'}).click();
	await expect(actions.getByRole('button', {name: /Prepare a project/})).toHaveCount(0);
	await expect(actions.getByRole('button', {name: /Repair access/})).toHaveCount(0);
	await expect(actions.getByRole('button', {name: /Knowledge forest/})).toBeVisible();
	await expect(actions.getByRole('button', {name: /Knowledge access restamp/})).toBeVisible();
	await shot(page, shots, '00-filter-removes-data.png');

	await actions.getByRole('button', {name: 'Removes data'}).click();
	await actions.getByRole('button', {name: 'Hide finished'}).click();
	await expect(actions.getByRole('button', {name: /MCP orphan service accounts/})).toHaveCount(0);
	await expect(actions.getByRole('button', {name: /Prepare a project/})).toBeVisible();
	await expect(actions.getByRole('button', {name: /Knowledge forest/})).toBeVisible();
	await shot(page, shots, '01-filter-hide-finished.png');
	await actions.getByRole('button', {name: 'Hide finished'}).click();

	await page.evaluate(() => {
		const now = Date.now();
		const harness = window as unknown as {TestRuns: {runs: {actionKey: string; status: string; finishedAt?: number; __updated: number}[]}};
		harness.TestRuns.runs = harness.TestRuns.runs.map(run => run.actionKey === 'prepare-a-project'
			? {...run, status: 'stopped', finishedAt: now, __updated: now}
			: run);
	});
	const stopped = page.getByRole('region', {name: 'Prepare a project'});
	await expect(stopped.getByText('Stopped after step 2')).toBeVisible({timeout: 4000});
	await expect(actions.getByRole('button', {name: /Prepare a project/})).toContainText('Stopped');
	await expect(stopped.getByRole('button', {name: /Retry/})).toHaveCount(0);
	await expect(stopped.getByRole('button', {name: 'Stop after this step'})).toHaveCount(0);
	await expect(stopped.getByRole('button', {name: 'Run all'})).toBeEnabled();
	await shot(page, shots, '02-stopped-run-offers-run-all.png');

	await page.reload();
	await page.waitForFunction(() => (window as unknown as {TestReady?: boolean}).TestReady === true);
	const prepare = page.getByRole('region', {name: 'Prepare a project'});
	await expect(prepare.getByRole('button', {name: 'Stop after this step'})).toBeVisible({timeout: 4000});
	await prepare.getByRole('button', {name: 'Stop after this step'}).click();
	await expect(prepare.getByText('Stopping after step 2')).toBeVisible();
	await expect(actions.getByRole('button', {name: /Prepare a project/})).toContainText('Stopping · step 2 of 3');
	await expect(prepare.getByRole('button', {name: 'Stop after this step'})).toHaveCount(0);
	await page.waitForFunction(() => (window as unknown as {TestStopped?: string}).TestStopped === 'prepare-a-project');
	await shot(page, shots, '03-stop-after-this-step.png');

	await page.evaluate(() => {
		const harness = window as unknown as {TestRuns: {runs: {actionKey: string}[]}};
		harness.TestRuns.runs = harness.TestRuns.runs.filter(run => run.actionKey === 'knowledge-forest');
	});
	await actions.getByRole('button', {name: /Knowledge forest/}).click();
	const forest = page.getByRole('region', {name: 'Knowledge forest'});
	await expect(forest.getByRole('button', {name: 'Retry step 3'})).toBeEnabled({timeout: 4000});
	await expect(forest.getByRole('button', {name: 'Run all from start'})).toBeVisible();
	await forest.getByRole('button', {name: 'Retry step 3'}).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText('Drop organization tables')).toBeVisible();
	await expect(dialog.getByLabel('Type Knowledge forest 2026-11 to confirm')).toBeVisible();
	await expect(dialog.locator('.dev-tools__confirm-label').getByRole('button', {name: 'Copy Knowledge forest 2026-11'})).toBeVisible();
	await expect(dialog.getByRole('button', {name: 'Run 3 steps'})).toBeDisabled();
	await shot(page, shots, '04-retry-confirm-copy-command-group.png');
	await pasteConfirmToken(page, 'Knowledge forest 2026-11');
	await expect(dialog.getByRole('button', {name: 'Run 3 steps'})).toBeEnabled();
	await shot(page, shots, '05-retry-failed-step.png');
	await dialog.getByRole('button', {name: 'Run 3 steps'}).click();
	await page.waitForFunction(() => {
		const sent = (window as unknown as {TestLastExecute?: {key?: string; retry?: boolean}}).TestLastExecute;
		return sent?.key === 'knowledge-forest' && sent.retry === true;
	});
});
