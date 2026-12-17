/*
 * @nu-art/ts-messaging-frontend - Playwright config for the reaction chip page
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {readdirSync} from 'node:fs';
import {defineConfig, devices} from '@playwright/test';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(__dirname, '../../..');
const pnpm = resolve(repoRoot, 'node_modules/.pnpm');
const sassDir = readdirSync(pnpm).find(entry => entry.startsWith('sass@'));
if (!sassDir)
	throw new Error('sass is not installed');

const sassPath = resolve(pnpm, sassDir, 'node_modules');
const vitePort = '5196';

export default defineConfig({
	testDir: './src/test',
	testMatch: '**/*.test.playwright.ts',
	fullyParallel: false,
	workers: 1,

	webServer: {
		command: `NODE_PATH="${sassPath}" npx vite --config ${resolve(__dirname, 'vite.config.ts')} --port ${vitePort} --host 127.0.0.1`,
		url: `http://127.0.0.1:${vitePort}/src/test/message-bubble/index.html`,
		reuseExistingServer: false,
		timeout: 60000,
		stdout: 'pipe',
		stderr: 'pipe',
	},

	use: {
		baseURL: `http://127.0.0.1:${vitePort}`,
		headless: true,
		viewport: {width: 1280, height: 720},
		screenshot: 'off',
		video: 'off',
		trace: 'off',
	},

	projects: [
		{name: 'chromium', use: {...devices['Desktop Chromium']}},
	],

	timeout: 30000,
});
