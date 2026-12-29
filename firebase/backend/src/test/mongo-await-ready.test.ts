/*
 * @nu-art/firebase-backend — awaitMongoReady waits for a primary ping
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {createServer, type Server, type Socket} from 'node:net';
import {FirebaseSession} from '../main/auth/firebase-session.js';

/**
 * A TCP listener that never speaks Mongo. getMongoClient can still return a client,
 * because createMongoClient does not connect. A ping cannot succeed.
 */
class SilentMongo {
	private readonly server: Server;
	private readonly sockets = new Set<Socket>();
	port = 0;

	constructor() {
		this.server = createServer(socket => {
			this.sockets.add(socket);
			socket.on('close', () => this.sockets.delete(socket));
			socket.on('error', () => undefined);
		});
	}

	async start() {
		await new Promise<void>(resolve => this.server.listen(0, '127.0.0.1', resolve));
		this.port = (this.server.address() as {port: number}).port;
	}

	async stop() {
		for (const socket of this.sockets)
			socket.destroy();

		await new Promise<void>(resolve => this.server.close(() => resolve()));
	}
}

class TestSession
	extends FirebaseSession<object> {

	constructor() {
		super({}, 'await-mongo-ready-test');
	}

	connect() {
	}
}

async function raced<T>(work: Promise<T>, waitMs: number): Promise<'done' | 'waiting'> {
	return Promise.race([
		work.then(() => 'done' as const, () => 'done' as const),
		new Promise<'waiting'>(resolve => setTimeout(() => resolve('waiting'), waitMs)),
	]);
}

describe('FirebaseSession.awaitMongoReady — more than getMongoClient', () => {
	const mongo = new SilentMongo();
	let session: TestSession;

	before(async () => {
		await mongo.start();
	});

	after(async () => {
		await mongo.stop();
	});

	afterEach(async () => {
		await session?.closeMongo();
	});

	function sessionOn(options: string) {
		FirebaseSession.setMongoUrlResolver(() => `mongodb://127.0.0.1:${mongo.port}/?directConnection=true&${options}`);
		session = new TestSession();
		return session;
	}

	it('getMongoClient returns before a ping succeeds', async () => {
		const current = sessionOn('serverSelectionTimeoutMS=400');
		const started = Date.now();
		const client = await current.getMongoClient();
		expect(client, 'getMongoClient creates the client without waiting for a primary').to.exist;
		expect(Date.now() - started).to.be.lessThan(200);
	});

	it('awaitMongoReady does not resolve until a ping succeeds, and throws when no primary appears', async function () {
		this.timeout(5000);
		const current = sessionOn('serverSelectionTimeoutMS=400');
		await current.getMongoClient();

		const ready = current.awaitMongoReady();
		expect(await raced(ready, 150), 'awaitMongoReady is more than getMongoClient').to.equal('waiting');

		try {
			await ready;
			expect.fail('awaitMongoReady continued without a primary');
		} catch (error: unknown) {
			expect(error).to.be.instanceOf(Error);
		}
	});
});
