/*
 * @nu-art/storm-core - Storm backend bootstrap
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {mkdirSync, mkdtempSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';
import {ApiDef_Root, type RootLiveliness} from '@nu-art/api-types';
import {_ServerQueryApi, HttpServer} from '@nu-art/http-server';
import {expect} from 'chai';

import {Storm} from '../main/Storm.js';
import {FileName_VersionApp, readAppVersion} from '../main/ModuleBE_RootLiveliness.js';

const stormConfig = {
	envKey: 'local',
	pathToDefaultConfig: '_config/default',
	pathToEnvOverrideConfig: '_config/local',
};

describe('Storm root liveliness', () => {
	it('registers GET / by default', () => {
		const storm = new Storm(stormConfig);
		expect(storm.registersRootLiveliness()).to.equal(true);
		expect(() => HttpServer.getDefault().addRoute(new _ServerQueryApi(ApiDef_Root.liveliness, async (): Promise<RootLiveliness> => ({ok: true, app: 'x', version: '1'}))))
			.to.throw(/Duplicate API route/);
	});

	it('reads version-app.json from the process root', () => {
		const root = mkdtempSync(join(tmpdir(), 'storm-liveliness-'));
		writeFileSync(join(root, FileName_VersionApp), JSON.stringify({version: '1.2.3'}));
		expect(readAppVersion(root)).to.equal('1.2.3');
	});

	it('reads version-app.json from src/main when the process root has none', () => {
		const root = mkdtempSync(join(tmpdir(), 'storm-liveliness-src-'));
		mkdirSync(join(root, 'src/main'), {recursive: true});
		writeFileSync(join(root, 'src/main', FileName_VersionApp), JSON.stringify({version: '0.1.377'}));
		expect(readAppVersion(root)).to.equal('0.1.377');
	});

	it('throws when version-app.json is missing', () => {
		const root = mkdtempSync(join(tmpdir(), 'storm-liveliness-missing-'));
		expect(() => readAppVersion(root)).to.throw(`Missing ${FileName_VersionApp}`);
	});
});
