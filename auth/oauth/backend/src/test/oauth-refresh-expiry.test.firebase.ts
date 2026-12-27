/*
 * @nu-art/oauth-backend — a rotated refresh token keeps the expiry it already had
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {createHash, randomUUID} from 'node:crypto';
import {expect} from 'chai';
import {Day, generateHex, JwtTools, TEST_JwtTools} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {TimeProxy} from '@nu-art/ts-common/utils/time-proxy';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {MemKey_HttpRawResponse, MemKey_HttpResponse} from '@nu-art/http-server';
import {OAuthTokenKind_SessionJwt} from '@nu-art/oauth-shared';
import {ModuleBE_AccountDB, ModuleBE_SessionDB} from '@nu-art/user-account-backend';
import {asSystem, ModuleBE_DocumentAccess} from '@nu-art/document-access-backend';
import {ModuleBE_OAuthServer} from '../main/modules/ModuleBE_OAuthServer.js';
import {ModuleBE_OAuthSigningKeyDB} from '../main/modules/ModuleBE_OAuthSigningKeyDB.js';
import {ModuleBE_OAuthTokenDB} from '../main/modules/ModuleBE_OAuthTokenDB.js';

const TEST_MONGO_DB = 'oauth-refresh-expiry-test';

function resolveMongoUrl(): string {
	const host = process.env.MONGODB_EMULATOR_HOST ?? 'localhost:27019';
	process.env.MONGODB_EMULATOR_HOST ??= host;
	return `mongodb://${host}`;
}

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

const Storm_RefreshExpiry: StormTestInput = {
	modules: [
		ModuleBE_OAuthSigningKeyDB,
		ModuleBE_OAuthTokenDB,
		ModuleBE_OAuthServer,
		// Connects the strict stamp check, so nothing here may rely on a missing context.
		ModuleBE_DocumentAccess,
	],
	config: {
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
			signingAlgorithm: 'ES256',
			refreshTokenTtlMs: 30 * Day,
		},
	},
	before: async () => {
		await ModuleBE_OAuthTokenDB.collection.delete.yes.iam.sure.iwant.todelete.the.collection.delete();
	},
	after: async () => {
		await ModuleBE_OAuthTokenDB.collection.delete.yes.iam.sure.iwant.todelete.the.collection.delete();
	},
};

describe('OAuth refresh token rotation', () => {
	it('keeps the original expiry on the replacement token', async () => {
		await stormTester(Storm_RefreshExpiry, async () => {
			const refreshToken = randomUUID();
			const clientId = randomUUID();
			const expiresAt = Date.now() + 10 * Day;
			const tokenHash = createHash('sha256').update(refreshToken).digest('hex');

			await asSystem(() => ModuleBE_OAuthTokenDB.create.item({
				tokenHash,
				clientId,
				userId: randomUUID(),
				scopes: ['mcp'],
				expiresAt,
				issuedAt: Date.now(),
				revoked: false,
				tokenType: 'refresh',
			}));

			let body: {refresh_token?: string; error?: string} | undefined;
			const res = {
				status: () => res,
				json: (payload: {refresh_token?: string; error?: string}) => {
					body = payload;
					return res;
				},
				send: () => res,
			};

			await new MemStorage().init(async () => {
				MemKey_HttpRawResponse.set(res as never);
				MemKey_HttpResponse.set({markConsumed() {}, setHeader() {}} as never);
				await ModuleBE_OAuthServer.handleToken({
					grant_type: 'refresh_token',
					refresh_token: refreshToken,
					client_id: clientId,
				});
			});

			expect(body?.error, 'refresh grant').to.equal(undefined);
			const nextHash = createHash('sha256').update(body?.refresh_token ?? '').digest('hex');
			const next = (await asSystem(() => ModuleBE_OAuthTokenDB.query.custom({where: {tokenHash: nextHash}, limit: 1})))[0];
			expect(next?.expiresAt, 'replacement expiry').to.equal(expiresAt);

			const previous = (await asSystem(() => ModuleBE_OAuthTokenDB.query.custom({where: {tokenHash}, limit: 1})))[0];
			expect(previous?.revoked, 'spent token').to.equal(true);
		});
	});
});

let restoreSecret: typeof ModuleBE_SessionDB['jwtHandler']['secret']['get'] | undefined;

const Storm_JobLoginRefresh: StormTestInput = {
	modules: [
		ModuleBE_AccountDB,
		ModuleBE_SessionDB,
		ModuleBE_OAuthSigningKeyDB,
		ModuleBE_OAuthTokenDB,
		ModuleBE_OAuthServer,
		// Connects the strict stamp check, so nothing here may rely on a missing context.
		ModuleBE_DocumentAccess,
	],
	config: {
		...Storm_RefreshExpiry.config,
		ModuleBE_SessionDB: {
			sessionTTLms: Day,
			rotationFactor: 0.5,
			jwtSigner: {secretKey: 'secret'},
		},
	},
	before: async () => {
		restoreSecret = ModuleBE_SessionDB['jwtHandler']['secret'].get;
		ModuleBE_SessionDB['jwtHandler']['secret'].get = async () => ['secret'];
		TimeProxy.reset();
		TEST_JwtTools.beforeAll();
		await ModuleBE_OAuthTokenDB.collection.delete.yes.iam.sure.iwant.todelete.the.collection.delete();
		await ModuleBE_SessionDB.collection.delete.yes.iam.sure.iwant.todelete.the.collection.delete();
		await ModuleBE_AccountDB.collection.delete.yes.iam.sure.iwant.todelete.the.collection.delete();
	},
	after: async () => {
		TEST_JwtTools.afterAll();
		TimeProxy.reset();
		if (restoreSecret)
			ModuleBE_SessionDB['jwtHandler']['secret'].get = restoreSecret;
		await ModuleBE_OAuthTokenDB.collection.delete.yes.iam.sure.iwant.todelete.the.collection.delete();
		await ModuleBE_SessionDB.collection.delete.yes.iam.sure.iwant.todelete.the.collection.delete();
		await ModuleBE_AccountDB.collection.delete.yes.iam.sure.iwant.todelete.the.collection.delete();
	},
};

describe('OAuth job-account login refresh', () => {
	it('re-signs the job login and keeps the original expiry', async () => {
		await stormTester(Storm_JobLoginRefresh, async () => {
			const account = await ModuleBE_AccountDB.impl.create({email: 'job@oauth.test', type: 'service'});
			const created = await new MemStorage().init(async () =>
				ModuleBE_SessionDB._session.create({
					initialClaims: {
						accountId: account._id,
						deviceId: generateHex(32),
						label: 'job',
					},
				}));

			const refreshToken = randomUUID();
			const clientId = randomUUID();
			const expiresAt = Date.now() + 10 * Day;
			const tokenHash = createHash('sha256').update(refreshToken).digest('hex');
			await asSystem(() => ModuleBE_OAuthTokenDB.create.item({
				tokenHash,
				clientId,
				userId: account._id,
				scopes: ['mcp'],
				expiresAt,
				issuedAt: Date.now(),
				revoked: false,
				tokenType: 'refresh',
				sessionId: created._id,
				tokenKind: OAuthTokenKind_SessionJwt,
			}));

			let body: {refresh_token?: string; access_token?: string; error?: string} | undefined;
			const res = {
				status: () => res,
				json: (payload: {refresh_token?: string; access_token?: string; error?: string}) => {
					body = payload;
					return res;
				},
				send: () => res,
			};

			await new MemStorage().init(async () => {
				MemKey_HttpRawResponse.set(res as never);
				MemKey_HttpResponse.set({markConsumed() {}, setHeader() {}} as never);
				await ModuleBE_OAuthServer.handleToken({
					grant_type: 'refresh_token',
					refresh_token: refreshToken,
					client_id: clientId,
				});
			});

			expect(body?.error, 'refresh grant').to.equal(undefined);
			const claims = await JwtTools.decode<{account: {type: string}}>(body?.access_token ?? '');
			expect(claims.account.type, 'job account').to.equal('service');

			const nextHash = createHash('sha256').update(body?.refresh_token ?? '').digest('hex');
			const next = (await asSystem(() => ModuleBE_OAuthTokenDB.query.custom({where: {tokenHash: nextHash}, limit: 1})))[0];
			expect(next?.expiresAt, 'replacement expiry').to.equal(expiresAt);
			expect(next?.tokenKind, 'replacement kind').to.equal(OAuthTokenKind_SessionJwt);

			const previous = (await asSystem(() => ModuleBE_OAuthTokenDB.query.custom({where: {tokenHash}, limit: 1})))[0];
			expect(previous?.revoked, 'spent token').to.equal(true);
		});
	});

	it('gives the access token of the binder, and refreshes twice in one second', async () => {
		await stormTester(Storm_JobLoginRefresh, async () => {
			const resource = 'https://product.test/mcp/product';
			const minted: string[] = [];
			ModuleBE_OAuthServer.registerContextBinder(asked => asked === resource, {
				loadConsentContext: async () => ({kind: 'product'}),
				resolveConsentRedirect: () => 'https://oauth.test/consent',
				mintSession: async () => '',
				mintAccessToken: async (sessionId, asked) => {
					minted.push((await ModuleBE_SessionDB._session.query.byId(sessionId)).accountId);
					return `token for ${asked}`;
				},
			});

			const account = await ModuleBE_AccountDB.impl.create({email: 'chat@oauth.test', type: 'service'});
			const session = await new MemStorage().init(async () =>
				ModuleBE_SessionDB._session.create({initialClaims: {accountId: account._id, deviceId: generateHex(32), label: 'chat'}}));
			const clientId = randomUUID();
			let refreshToken = randomUUID() as string;
			await asSystem(() => ModuleBE_OAuthTokenDB.create.item({
				tokenHash: createHash('sha256').update(refreshToken).digest('hex'),
				clientId,
				userId: account._id,
				scopes: ['mcp'],
				resource,
				expiresAt: Date.now() + Day,
				issuedAt: Date.now(),
				revoked: false,
				tokenType: 'refresh',
				sessionId: session._id,
				tokenKind: OAuthTokenKind_SessionJwt,
			}));

			for (let round = 0; round < 2; round++) {
				let body: {refresh_token?: string; access_token?: string; error?: string} | undefined;
				const res = {
					status: () => res,
					json: (payload: typeof body) => {
						body = payload;
						return res;
					},
					send: () => res,
				};
				await new MemStorage().init(async () => {
					MemKey_HttpRawResponse.set(res as never);
					MemKey_HttpResponse.set({markConsumed() {}, setHeader() {}} as never);
					await ModuleBE_OAuthServer.handleToken({grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId});
				});
				expect(body?.error, `refresh ${round}`).to.equal(undefined);
				expect(body?.access_token).to.equal(`token for ${resource}`);
				refreshToken = body!.refresh_token!;
			}
			expect(minted).to.deep.equal([account._id, account._id]);
		});
	});
});
