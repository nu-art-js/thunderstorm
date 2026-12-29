/*
 * @nu-art/oauth-backend - Init binds the session user resolver from module config
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {ModuleBE_OAuthServer} from '../main/modules/ModuleBE_OAuthServer.js';
import {ModuleBE_OAuthSigningKeyDB} from '../main/modules/ModuleBE_OAuthSigningKeyDB.js';

const DEFAULT_MONGO_PORT = 27019;

const resolveMongoUrl = () => {
	const host = process.env.MONGODB_EMULATOR_HOST ?? `localhost:${DEFAULT_MONGO_PORT}`;
	process.env.MONGODB_EMULATOR_HOST ??= host;
	return `mongodb://${host}`;
};

const stormTest = (bindSessionUserResolver: boolean): StormTestInput => ({
	modules: [ModuleBE_OAuthSigningKeyDB, ModuleBE_OAuthServer],
	config: {
		ModuleBE_Firebase: {
			mongo: {
				mongoUrl: resolveMongoUrl(),
				params: {directConnection: 'true', replicaSet: 'rs0'},
			},
		},
		ModuleBE_OAuthServer: {
			issuer: 'https://oauth.test',
			baseUrl: 'https://oauth.test',
			signingAlgorithm: 'ES256',
			bindSessionUserResolver,
		},
	},
});

const boundResolver = () =>
	(ModuleBE_OAuthServer as unknown as {userResolver?: unknown}).userResolver;

describe('OAuth session user resolver', () => {
	it('binds the session resolver at init when bindSessionUserResolver is on', async () => {
		await stormTester(stormTest(true), async () => {
			expect(boundResolver(), 'init binds the session user resolver').to.exist;
		});
	});

	it('leaves the resolver unset at init when bindSessionUserResolver is off', async () => {
		await stormTester(stormTest(false), async () => {
			expect(boundResolver(), 'init leaves the resolver unset').to.equal(undefined);
		});
	});
});
