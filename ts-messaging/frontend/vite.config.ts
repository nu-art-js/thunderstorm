/*
 * @nu-art/ts-messaging-frontend - Vite config for the reaction chip page
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {createRequire} from 'node:module';
import {readdirSync} from 'node:fs';
import {defineConfig} from 'vite';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(__dirname, '../../..');
const pnpm = resolve(repoRoot, 'node_modules/.pnpm');
const reactRoot = resolve(pnpm, 'react-dom@18.3.1_react@18.3.1/node_modules');

const packageDir = (prefix: string) => {
	const name = readdirSync(pnpm).find(entry => entry.startsWith(prefix));
	if (!name)
		throw new Error(`${prefix} is not installed`);

	return resolve(pnpm, name, 'node_modules');
};

const require = createRequire(resolve(packageDir('vite-plugin-node-polyfills@'), 'vite-plugin-node-polyfills/package.json'));
const {nodePolyfills} = require('vite-plugin-node-polyfills') as {nodePolyfills: (options: {include: string[]}) => unknown};
const svgr = require(resolve(packageDir('vite-plugin-svgr@'), 'vite-plugin-svgr')) as {default: (options: unknown) => unknown};

export default defineConfig({
	root: __dirname,
	plugins: [
		svgr.default({
			include: '**/*.svg',
			svgrOptions: {
				exportType: 'named',
				namedExport: 'ReactComponent',
				icon: true,
			},
		}),
		nodePolyfills({
			include: ['crypto', 'buffer', 'process', 'stream', 'util'],
		}),
	],
	resolve: {
		preserveSymlinks: false,
		dedupe: ['react', 'react-dom', 'scheduler'],
		alias: {
			react: resolve(reactRoot, 'react'),
			'react-dom/client': resolve(reactRoot, 'react-dom/client'),
			'react-dom': resolve(reactRoot, 'react-dom'),
			scheduler: resolve(reactRoot, 'scheduler'),
		},
	},
	server: {
		port: 5196,
		strictPort: true,
		fs: {
			allow: [repoRoot],
			strict: false,
		},
	},
	optimizeDeps: {
		include: [
			'react',
			'react-dom',
			'react/jsx-runtime',
			'react/jsx-dev-runtime',
			'scheduler',
			'crypto',
			'vite-plugin-node-polyfills/shims/buffer',
			'vite-plugin-node-polyfills/shims/global',
			'vite-plugin-node-polyfills/shims/process',
		],
	},
});
