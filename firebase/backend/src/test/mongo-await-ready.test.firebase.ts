/*
 * @nu-art/firebase-backend — awaitMongoReady resolves only after ping
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {FirebaseSession} from '../main/auth/firebase-session.js';

const DEFAULT_MONGO_PORT = 27019;

class TestSession
	extends FirebaseSession<object> {

	constructor() {
		super({}, 'await-mongo-ready-firebase-test');
	}

	connect() {
	}
}

describe('FirebaseSession.awaitMongoReady — live Mongo', () => {
	let session: TestSession;

	afterEach(async () => {
		await session?.closeMongo();
	});

	it('resolves only after a ping succeeds', async function () {
		this.timeout(15000);
		const host = process.env.MONGODB_EMULATOR_HOST ?? `localhost:${DEFAULT_MONGO_PORT}`;
		FirebaseSession.setMongoUrlResolver(() => `mongodb://${host}/?directConnection=true`);
		session = new TestSession();

		const client = await session.getMongoClient();
		expect(client, 'getMongoClient returns the client object').to.exist;

		await session.awaitMongoReady();
		const ping = await client.db('admin').command({ping: 1});
		expect(ping.ok, 'awaitMongoReady leaves a client that can ping').to.equal(1);
	});
});
