/*
 * @nu-art/build-and-install - Dependency stubs for a cached image layer
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {existsSync, readdirSync, readFileSync} from 'fs';
import {resolve} from 'path';

export type ImagePackageManifest = {
	name?: string;
	dependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
};

/** One package.json under the build output. Example: `{path: '.dependencies/@nu-art/ts-common/package.json', manifest}`. */
export type ImageManifestFile = {
	path: string;
	manifest: ImagePackageManifest;
};

/**
 * Root manifest first, then each package under `.dependencies`, at `<name>` or `@scope/<name>`.
 * Paths are relative to `distDir`.
 * Example: `package.json`, then `.dependencies/@nu-art/ts-common/package.json`.
 */
export function readImageManifests(distDir: string): ImageManifestFile[] {
	const read = (path: string): ImageManifestFile | undefined => {
		const full = resolve(distDir, path);
		return existsSync(full) ? {path, manifest: JSON.parse(readFileSync(full, 'utf-8')) as ImagePackageManifest} : undefined;
	};

	const files: ImageManifestFile[] = [];
	const root = read('package.json');
	if (root)
		files.push(root);

	const vendored = resolve(distDir, '.dependencies');
	if (!existsSync(vendored))
		return files;

	const directories = (path: string) => readdirSync(path, {withFileTypes: true})
		.filter(entry => entry.isDirectory())
		.map(entry => entry.name)
		.sort();
	for (const name of directories(vendored)) {
		const paths = name.startsWith('@')
			? directories(resolve(vendored, name)).map(child => `.dependencies/${name}/${child}/package.json`)
			: [`.dependencies/${name}/package.json`];
		for (const path of paths) {
			const file = read(path);
			if (file)
				files.push(file);
		}
	}
	return files;
}

const sortedEntries = (record: Record<string, string> | undefined): Record<string, string> | undefined =>
	record && Object.keys(record).length > 0
		? Object.fromEntries(Object.entries(record).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))
		: undefined;

/**
 * The stub the cached layer installs from: name and dependencies only.
 * No version or build stamp, so the same dependencies give the same bytes and the layer is reused.
 * Example: `{name: 'a', version: '0.1.309', main: 'index.js', dependencies: {b: '1'}}` gives `{name: 'a', dependencies: {b: '1'}}`.
 */
export function imageDepsStubJson(manifest: ImagePackageManifest): string {
	const stub: ImagePackageManifest = {
		...(manifest.name ? {name: manifest.name} : {}),
		...(sortedEntries(manifest.dependencies) ? {dependencies: sortedEntries(manifest.dependencies)} : {}),
		...(sortedEntries(manifest.optionalDependencies) ? {optionalDependencies: sortedEntries(manifest.optionalDependencies)} : {}),
	};
	return `${JSON.stringify(stub, null, 2)}\n`;
}
