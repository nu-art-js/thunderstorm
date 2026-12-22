/*
 * @nu-art/build-and-install - Dependency stubs for a cached image layer
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';
import {imageDepsStubJson, readImageManifests} from '../../../main/units/implementations/firebase/image-deps-manifest.js';

describe('image dependency stubs', () => {
	it('keeps name and dependencies only, sorted, with no version stamp', () => {
		const stub = JSON.parse(imageDepsStubJson({
			name: 'app',
			version: '0.1.309',
			main: 'index.js',
			dependencies: {zod: '^3', '@nu-art/lib': 'file:.dependencies/@nu-art/lib', express: '^4'},
		} as never));
		expect(stub).to.deep.equal({name: 'app', dependencies: {'@nu-art/lib': 'file:.dependencies/@nu-art/lib', express: '^4', zod: '^3'}});
		expect(Object.keys(stub.dependencies)).to.deep.equal(['@nu-art/lib', 'express', 'zod']);
	});

	it('gives the same bytes when only the version or the key order changes', () => {
		const first = imageDepsStubJson({name: 'a', version: '1', dependencies: {b: '1', c: '2'}} as never);
		const second = imageDepsStubJson({name: 'a', version: '2', dependencies: {c: '2', b: '1'}} as never);
		expect(first).to.equal(second);
	});

	it('reads the root, scoped, and unscoped internal packages with paths relative to dist', () => {
		const dist = mkdtempSync(join(tmpdir(), 'image-deps-'));
		try {
			const write = (path: string, dependencies: Record<string, string>) => {
				mkdirSync(join(dist, path), {recursive: true});
				writeFileSync(join(dist, path, 'package.json'), JSON.stringify({dependencies}));
			};
			write('.', {'@nu-art/lib': 'file:.dependencies/@nu-art/lib'});
			write('.dependencies/@nu-art/lib', {scoped: '2'});
			write('.dependencies/plain', {unscoped: '3'});

			expect(readImageManifests(dist).map(file => file.path)).to.deep.equal([
				'package.json',
				'.dependencies/@nu-art/lib/package.json',
				'.dependencies/plain/package.json',
			]);
		} finally {
			rmSync(dist, {recursive: true, force: true});
		}
	});
});
