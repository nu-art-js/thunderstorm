/*
 * @nu-art/http-server - Express HTTP server and typed ServerApi
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import request from 'supertest';
import {ApiDef_Root} from '@nu-art/api-types';
import {ApiHandler} from '../../main/index.js';
import {ensureBeLoggedTerminal} from '../ensure-belogged.js';
import {createTestServer} from './test-server.js';
import {expect} from 'chai';

const pingApiDef = {method: 'get' as const, path: '/ping'};

describe('HttpServer GET / middleware', () => {
	before(() => ensureBeLoggedTerminal());

	it('GET / runs ApiDef middleware when the filter matches', async () => {
		const server = createTestServer();
		await server.init();
		server.addApiMiddleware(() => true, async () => {
			throw new Error('gated');
		});

		class RootApi {
			@ApiHandler(() => ApiDef_Root.liveliness, {httpServer: () => server})
			async liveliness(_params: unknown): Promise<{ ok: true; app: string; version: string }> {
				return {ok: true, app: 'thunderstorm', version: '1.0.0'};
			}
		}

		new RootApi();

		const res = await request(server.getExpress()).get('/');
		expect(res.status).to.equal(500);
	});

	it('GET / is ungated only when the filter excludes that ApiDef', async () => {
		const server = createTestServer();
		await server.init();
		server.addApiMiddleware((apiDef) => apiDef !== ApiDef_Root.liveliness, async () => {
			throw new Error('gated');
		});

		class RootApi {
			@ApiHandler(() => ApiDef_Root.liveliness, {httpServer: () => server})
			async liveliness(_params: unknown): Promise<{ ok: true; app: string; version: string }> {
				return {ok: true, app: 'thunderstorm', version: '1.0.0'};
			}
		}

		class PingApi {
			@ApiHandler(() => pingApiDef, {httpServer: () => server})
			async get(_params: unknown): Promise<{ ok: boolean }> {
				return {ok: true};
			}
		}

		new RootApi();
		new PingApi();

		const root = await request(server.getExpress())
			.get('/')
			.expect(200)
			.expect('Content-Type', /application\/json/);
		expect(root.body).to.deep.equal({ok: true, app: 'thunderstorm', version: '1.0.0'});

		const ping = await request(server.getExpress()).get('/ping');
		expect(ping.status).to.equal(500);
	});
});
