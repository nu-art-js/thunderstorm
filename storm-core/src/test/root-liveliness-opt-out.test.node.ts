/*
 * @nu-art/storm-core - Storm backend bootstrap
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ApiDef_Root, type RootLiveliness} from '@nu-art/api-types';
import {_ServerQueryApi, HttpServer} from '@nu-art/http-server';
import {expect} from 'chai';

import {Storm} from '../main/Storm.js';

describe('Storm root liveliness opt-out', () => {
	it('does not register GET / when rootLiveliness is false', () => {
		const storm = new Storm({
			envKey: 'local',
			pathToDefaultConfig: '_config/default',
			pathToEnvOverrideConfig: '_config/local',
			rootLiveliness: false,
		});
		expect(storm.registersRootLiveliness()).to.equal(false);
		HttpServer.getDefault().addRoute(new _ServerQueryApi(ApiDef_Root.liveliness, async (): Promise<RootLiveliness> => ({ok: true, app: 'x', version: '1'})));
	});
});
