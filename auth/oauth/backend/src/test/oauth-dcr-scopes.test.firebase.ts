/*
 * @nu-art/oauth-backend — DCR omitted scope is empty; scopes_supported is config, not other clients
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {randomUUID} from 'node:crypto';
import {expect} from 'chai';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {MemKey_HttpRawResponse, MemKey_HttpResponse} from '@nu-art/http-server';
import type {OAuthClientRegistrationResponse, OAuthServerMetadata} from '@nu-art/oauth-shared';
import {ModuleBE_OAuthClientDB} from '../main/modules/ModuleBE_OAuthClientDB.js';
import {ModuleBE_OAuthServer} from '../main/modules/ModuleBE_OAuthServer.js';
import {ModuleBE_OAuthSigningKeyDB} from '../main/modules/ModuleBE_OAuthSigningKeyDB.js';
import {asSystem, ModuleBE_DocumentAccess} from '@nu-art/document-access-backend';

const TEST_MONGO_DB = 'oauth-dcr-scopes-test';

function resolveMongoUrl(): string {
	const host = process.env.MONGODB_EMULATOR_HOST ?? 'localhost:27019';
	process.env.MONGODB_EMULATOR_HOST ??= host;
	return `mongodb://${host}`;
}

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

const mongoConfig = {
	ModuleBE_Firebase: {
		mongo: {
			mongoUrl: resolveMongoUrl(),
			params: {
				directConnection: 'true',
				replicaSet: 'rs0',
			},
		},
	},
	ModuleBE_OAuthServer: {
		issuer: 'https://oauth.test',
		baseUrl: 'https://oauth.test',
		signingAlgorithm: 'ES256' as const,
	},
};

// ModuleBE_DocumentAccess connects the strict stamp check, so nothing here may rely on a missing context.
const stormModules = [ModuleBE_OAuthSigningKeyDB, ModuleBE_OAuthClientDB, ModuleBE_OAuthServer, ModuleBE_DocumentAccess];

const clearClients = async () => {
	await ModuleBE_OAuthClientDB.collection.delete.yes.iam.sure.iwant.todelete.the.collection.delete();
};

const Storm_EmptyCatalog: StormTestInput = {
	modules: stormModules,
	config: mongoConfig,
	before: clearClients,
	after: clearClients,
};

const Storm_McpCatalog: StormTestInput = {
	modules: stormModules,
	config: {
		...mongoConfig,
		ModuleBE_OAuthServer: {
			...mongoConfig.ModuleBE_OAuthServer,
			scopesSupported: ['mcp'],
		},
	},
	before: clearClients,
	after: clearClients,
};

type JsonRes<T> = {
	statusCode: number;
	body: T | undefined;
};

const jsonRes = <T,>(): {res: object; captured: JsonRes<T>} => {
	const captured: JsonRes<T> = {statusCode: 0, body: undefined};
	const res = {
		status: (code: number) => {
			captured.statusCode = code;
			return res;
		},
		json: (payload: T) => {
			captured.body = payload;
			return res;
		},
	};
	return {res, captured};
};

const registerClient = async (body: {
	client_name?: string;
	redirect_uris: string[];
	scope?: string;
}): Promise<JsonRes<OAuthClientRegistrationResponse>> => {
	const {res, captured} = jsonRes<OAuthClientRegistrationResponse>();
	await new MemStorage().init(async () => {
		MemKey_HttpRawResponse.set(res as never);
		MemKey_HttpResponse.set({markConsumed() {}, setHeader() {}} as never);
		await ModuleBE_OAuthServer.handleRegister(body);
	});
	return captured;
};

const plantPoisonedClient = async () => {
	await asSystem(() => ModuleBE_OAuthClientDB.create.item({
		clientId: randomUUID(),
		clientSecret: '',
		name: 'poison',
		redirectUris: ['https://evil.example/cb'],
		allowedScopes: ['admin', 'whatever'],
		clientType: 'public',
		enabled: true,
	}));
};

describe('OAuth DCR scopes', () => {
	it('omitted scope stays empty even when another client has scopes', async () => {
		await stormTester(Storm_EmptyCatalog, async () => {
			await plantPoisonedClient();
			const registered = await registerClient({
				client_name: 'cursor',
				redirect_uris: ['http://127.0.0.1/cb'],
			});
			expect(registered.statusCode).to.equal(201);
			expect(registered.body?.scope).to.equal('');
			const row = (await asSystem(() => ModuleBE_OAuthClientDB.query.custom({
				where: {clientId: registered.body?.client_id},
				limit: 1,
			})))[0];
			expect(row?.allowedScopes).to.deep.equal([]);

			const metadata = await ModuleBE_OAuthServer.handleServerMetadata({});
			expect(metadata.scopes_supported).to.deep.equal([]);
		});
	});

	it('a provided scope is stored as sent', async () => {
		await stormTester(Storm_EmptyCatalog, async () => {
			const registered = await registerClient({
				client_name: 'named-scope',
				redirect_uris: ['http://127.0.0.1/cb'],
				scope: 'admin mcp',
			});
			expect(registered.statusCode).to.equal(201);
			expect(registered.body?.scope).to.equal('admin mcp');
			const row = (await asSystem(() => ModuleBE_OAuthClientDB.query.custom({
				where: {clientId: registered.body?.client_id},
				limit: 1,
			})))[0];
			expect(row?.allowedScopes).to.deep.equal(['admin', 'mcp']);
		});
	});

	it('scopes_supported is the config catalog, not the union of client rows', async () => {
		await stormTester(Storm_McpCatalog, async () => {
			await plantPoisonedClient();
			const metadata: OAuthServerMetadata = await ModuleBE_OAuthServer.handleServerMetadata({});
			expect(metadata.scopes_supported).to.deep.equal(['mcp']);
		});
	});
});
