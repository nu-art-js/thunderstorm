/*
 * @nu-art/ui-test-harness - Playwright config for every component and browser test page.
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {realpathSync} from 'node:fs';
import {defineConfig, devices} from '@playwright/test';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const harnessRoot = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const packageRoot = realpathSync(process.cwd());
const vitePort = process.env.VITE_PORT;
if (!vitePort)
	throw new Error('VITE_PORT is missing. Run via bai --test --test-type=playwright');

export default defineConfig({
	testDir: resolve(packageRoot, 'src/test'),
	testMatch: '**/*.test.playwright.ts',
	outputDir: resolve(packageRoot, 'test-results'),
	...(packageRoot === harnessRoot ? {globalSetup: resolve(harnessRoot, 'src/test/global-setup.ts')} : {}),
	use: {
		baseURL: `http://127.0.0.1:${vitePort}`,
		headless: true,
		viewport: {width: 1280, height: 720},
	},
	projects: [
		{name: 'chromium', use: {...devices['Desktop Chromium']}},
	],
	timeout: 30000,
});
