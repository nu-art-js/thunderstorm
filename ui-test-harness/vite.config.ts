/*
 * @nu-art/ui-test-harness - Shared Vite config for Playwright test pages, and the IIFE build of this package.
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {createRequire} from 'node:module';
import {existsSync, readFileSync} from 'node:fs';
import {defineConfig, type Plugin} from 'vite';
import reactPlugin from '@vitejs/plugin-react';
import {nodePolyfills} from 'vite-plugin-node-polyfills';
import * as ts from 'typescript';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const harnessRoot = fileURLToPath(new URL('.', import.meta.url));
const requireFromHarness = createRequire(import.meta.url);

function repoRootFrom(start: string) {
	let dir = start;
	while (true) {
		if (existsSync(resolve(dir, 'pnpm-workspace.yaml')))
			return dir;
		const parent = dirname(dir);
		if (parent === dir)
			return start;
		dir = parent;
	}
}

function vitePluginTsDecorators(): Plugin {
	return {
		name: 'vite-plugin-ts-decorators',
		enforce: 'pre',
		transform(code, id) {
			if (!/\.tsx?$/.test(id))
				return null;
			const result = ts.transpileModule(code, {
				compilerOptions: {
					module: ts.ModuleKind.ESNext,
					target: ts.ScriptTarget.ES2022,
					moduleResolution: ts.ModuleResolutionKind.NodeNext,
					jsx: ts.JsxEmit.ReactJSX,
					isolatedModules: true,
					allowSyntheticDefaultImports: true,
					esModuleInterop: true,
				},
				fileName: id,
			});
			return {
				code: result.outputText,
				map: result.sourceMapText ?? undefined,
			};
		},
	};
}

function resolvesFromPackage(packageRoot: string, id: string): string | undefined {
	try {
		return createRequire(resolve(packageRoot, 'package.json')).resolve(id, {
			paths: [resolve(packageRoot, 'node_modules')],
		});
	} catch {
		return undefined;
	}
}

function loadSvgr(packageRoot: string): Plugin | undefined {
	for (const base of [packageRoot, harnessRoot]) {
		try {
			const plugin = createRequire(resolve(base, 'package.json'))('vite-plugin-svgr') as {default?: (options: unknown) => Plugin};
			const factory = plugin.default ?? (plugin as unknown as (options: unknown) => Plugin);
			return factory({
				include: '**/*.svg',
				svgrOptions: {
					exportType: 'named',
					namedExport: 'ReactComponent',
					icon: true,
				},
			});
		} catch {
			// The package under test does not render SVGs.
		}
	}
	return undefined;
}

export default defineConfig(({command}) => {
	if (command === 'build') {
		return {
			root: harnessRoot,
			plugins: [
				reactPlugin(),
				nodePolyfills({include: ['process', 'buffer', 'util']}),
			],
			resolve: {
				preserveSymlinks: true,
				conditions: ['import', 'module', 'browser', 'default'],
				dedupe: ['react', 'react-dom', 'scheduler'],
				alias: {
					scheduler: resolve(requireFromHarness.resolve('scheduler/package.json'), '..'),
				},
			},
			build: {
				lib: {
					entry: resolve(harnessRoot, 'src/main/iife.ts'),
					formats: ['iife'],
					name: 'UITestHarness',
					fileName: () => 'harness.iife.js',
				},
				outDir: resolve(harnessRoot, 'dist-iife'),
				emptyOutDir: true,
				minify: false,
				target: 'es2020',
				rollupOptions: {external: []},
			},
		};
	}

	const packageRoot = process.cwd();
	const repoRoot = repoRootFrom(packageRoot);
	const thunderstormRoot = resolve(harnessRoot, '..');
	const svgr = loadSvgr(packageRoot);
	const include = [
		'react',
		'react-dom',
		'react-dom/client',
		'react/jsx-runtime',
		'scheduler',
		'node-forge',
		'jose',
		'moment',
		'axios',
		'vite-plugin-node-polyfills/shims/buffer',
		'vite-plugin-node-polyfills/shims/global',
		'vite-plugin-node-polyfills/shims/process',
	].filter(id => resolvesFromPackage(packageRoot, id) || id.startsWith('vite-plugin-node-polyfills/'));
	const reactDomClient = resolvesFromPackage(packageRoot, 'react-dom/client');
	const reactDom = resolvesFromPackage(packageRoot, 'react-dom/package.json');
	const reactPackage = resolvesFromPackage(packageRoot, 'react/package.json');
	const scheduler = resolvesFromPackage(packageRoot, 'scheduler/package.json');
	const versionFile = resolve(repoRoot, 'version-app.json');
	const pointCloud = resolve(repoRoot, 'core/point-cloud/shared/src/main/index.ts');

	return {
		root: packageRoot,
		plugins: [
			vitePluginTsDecorators(),
			...(svgr ? [svgr] : []),
			nodePolyfills({include: ['crypto', 'buffer', 'process', 'stream', 'util']}),
		],
		define: existsSync(versionFile) ? {
			'globalThis.__BEAMZ_PORT_MCP_BRIDGE__': JSON.stringify(''),
			'globalThis.__BEAMZ_APP_VERSION__': JSON.stringify(JSON.parse(readFileSync(versionFile, 'utf8')).version),
		} : undefined,
		css: {
			preprocessorOptions: {
				scss: {
					loadPaths: [resolve(packageRoot, 'node_modules'), resolve(repoRoot, 'node_modules')],
				},
			},
		},
		resolve: {
			preserveSymlinks: false,
			conditions: ['import', 'module', 'browser', 'default'],
			dedupe: ['react', 'react-dom', 'scheduler'],
			alias: [
				{find: /^@nu-art\/api-types$/, replacement: resolve(thunderstormRoot, 'http/api-types/dist/index.js')},
				...(existsSync(pointCloud) ? [{find: '@app/point-cloud-shared', replacement: pointCloud}] : []),
				...(typeof reactDomClient === 'string' ? [{find: /^react-dom\/client$/, replacement: reactDomClient}] : []),
				...(typeof reactDom === 'string' ? [{find: /^react-dom$/, replacement: resolve(reactDom, '..')}] : []),
				...(typeof reactPackage === 'string' ? [{find: /^react$/, replacement: resolve(reactPackage, '..')}] : []),
				...(typeof scheduler === 'string' ? [{find: /^scheduler$/, replacement: resolve(scheduler, '..')}] : []),
			],
		},
		server: {
			strictPort: true,
			fs: {
				allow: [packageRoot, repoRoot],
				strict: false,
			},
		},
		optimizeDeps: {
			include,
			exclude: [
				'@nu-art/ts-common',
				'@nu-art/idb-shared',
				'@nu-art/idb-frontend',
				'@nu-art/logger',
			],
		},
	};
});
