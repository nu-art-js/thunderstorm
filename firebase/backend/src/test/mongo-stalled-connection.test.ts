/*
 * @nu-art/firebase-backend — a stalled Mongo fails fast and the session opens a new client
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {once} from 'node:events';
import {createServer, type Server, type Socket} from 'node:net';
import {BSON, type MongoClient} from 'mongodb';
import {FirebaseSession} from '../main/auth/firebase-session.js';
import {MongoMinPoolSizeDefault, mongoClientOptions, MongoTimeoutDefaults} from '../main/mongo/mongo-client-options.js';
import {handleUnhandledRejection, installTransientMongoRejectionGuard, isTransientMongoError, TransientMongoErrorNames} from '../main/mongo/mongo-transient-rejection.js';

const OP_REPLY = 1;
const OP_QUERY = 2004;
const OP_MSG = 2013;

/**
 * A Mongo server that completes the handshake and answers `endSessions`, then never replies to anything else.
 * That is a connection whose socket is open while the server behind it no longer answers.
 */
class StalledMongo {
	private readonly server: Server;
	private readonly sockets = new Set<Socket>();
	private nextRequestId = 1;
	port = 0;

	constructor() {
		this.server = createServer(socket => this.accept(socket));
	}

	async start() {
		await new Promise<void>(resolve => this.server.listen(0, '127.0.0.1', resolve));
		this.port = (this.server.address() as {port: number}).port;
	}

	/** Sockets the client holds open to this server: the monitor plus every pooled connection. */
	openSockets() {
		return this.sockets.size;
	}

	async stop() {
		for (const socket of this.sockets)
			socket.destroy();

		await new Promise<void>(resolve => this.server.close(() => resolve()));
	}

	private accept(socket: Socket) {
		this.sockets.add(socket);
		socket.on('close', () => this.sockets.delete(socket));
		socket.on('error', () => undefined);
		let buffer = Buffer.alloc(0);
		socket.on('data', (chunk: Buffer) => {
			buffer = Buffer.concat([buffer, chunk]);
			while (buffer.length >= 4 && buffer.length >= buffer.readInt32LE(0)) {
				const length = buffer.readInt32LE(0);
				this.answer(socket, buffer.subarray(0, length));
				buffer = buffer.subarray(length);
			}
		});
	}

	private answer(socket: Socket, message: Buffer) {
		const requestId = message.readInt32LE(4);
		const opCode = message.readInt32LE(12);
		if (opCode === OP_QUERY) {
			const nameEnd = message.indexOf(0, 20);
			const command = BSON.deserialize(message.subarray(nameEnd + 9));
			const reply = this.replyTo(command);
			if (reply)
				socket.write(this.opReply(requestId, reply));
			return;
		}

		if (opCode === OP_MSG) {
			// flagBits (4 bytes), then section kind 0 (1 byte) and its document
			const command = BSON.deserialize(message.subarray(21, 21 + message.readInt32LE(21)));
			const reply = this.replyTo(command);
			if (reply)
				socket.write(this.opMsg(requestId, reply));
		}
	}

	private replyTo(command: Record<string, unknown>): Record<string, unknown> | undefined {
		if ('hello' in command || 'ismaster' in command || 'isMaster' in command)
			return {
				ok: 1,
				helloOk: true,
				isWritablePrimary: true,
				ismaster: true,
				maxBsonObjectSize: 16 * 1024 * 1024,
				maxMessageSizeBytes: 48_000_000,
				maxWriteBatchSize: 100_000,
				localTime: new Date(),
				logicalSessionTimeoutMinutes: 30,
				connectionId: this.nextRequestId,
				minWireVersion: 0,
				maxWireVersion: 21,
			};

		if ('endSessions' in command)
			return {ok: 1};

		return undefined;
	}

	private header(length: number, responseTo: number, opCode: number) {
		const header = Buffer.alloc(16);
		header.writeInt32LE(length, 0);
		header.writeInt32LE(this.nextRequestId++, 4);
		header.writeInt32LE(responseTo, 8);
		header.writeInt32LE(opCode, 12);
		return header;
	}

	private opReply(responseTo: number, document: Record<string, unknown>) {
		const body = Buffer.from(BSON.serialize(document));
		const fields = Buffer.alloc(20);
		fields.writeInt32LE(0, 0); // responseFlags
		fields.writeBigInt64LE(0n, 4); // cursorId
		fields.writeInt32LE(0, 12); // startingFrom
		fields.writeInt32LE(1, 16); // numberReturned
		return Buffer.concat([this.header(16 + 20 + body.length, responseTo, OP_REPLY), fields, body]);
	}

	private opMsg(responseTo: number, document: Record<string, unknown>) {
		const body = Buffer.from(BSON.serialize(document));
		const fields = Buffer.alloc(5);
		fields.writeInt32LE(0, 0); // flagBits
		fields.writeUInt8(0, 4); // section kind 0
		return Buffer.concat([this.header(16 + 5 + body.length, responseTo, OP_MSG), fields, body]);
	}
}

class TestSession
	extends FirebaseSession<object> {

	constructor() {
		super({}, 'stalled-mongo-test');
	}

	connect() {
	}
}

async function failureOf(action: Promise<unknown>): Promise<{error: Error; ms: number}> {
	const started = Date.now();
	try {
		await action;
	} catch (error) {
		return {error: error as Error, ms: Date.now() - started};
	}

	throw new Error('expected the database call to fail');
}

function findOne(client: MongoClient) {
	return client.db('stalled').collection('rows').findOne({});
}

describe('Mongo client — a stalled server', () => {
	const mongo = new StalledMongo();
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

	it('sets timeouts so no call can wait forever, and keeps a timeout the URL already sets', () => {
		expect(mongoClientOptions('mongodb://h/db')).to.include(MongoTimeoutDefaults);
		for (const timeout of Object.values(MongoTimeoutDefaults))
			expect(timeout).to.be.greaterThan(0);

		const fromUrl = mongoClientOptions('mongodb://h/db?socketTimeoutMS=5000&waitqueuetimeoutms=7');
		expect(fromUrl.socketTimeoutMS).to.equal(undefined);
		expect(fromUrl.waitQueueTimeoutMS).to.equal(undefined);
		expect(fromUrl.serverSelectionTimeoutMS).to.equal(MongoTimeoutDefaults.serverSelectionTimeoutMS);
	});

	it('keeps minPoolSize connections open, unless the URL sizes the pool itself', () => {
		expect(mongoClientOptions('mongodb://h/db').minPoolSize).to.equal(MongoMinPoolSizeDefault);
		expect(mongoClientOptions('mongodb://h/db?maxPoolSize=1').minPoolSize).to.equal(undefined);
		expect(mongoClientOptions('mongodb://h/db?minpoolsize=2').minPoolSize).to.equal(undefined);
	});

	it('takes timeouts and minPoolSize from the config over the defaults, and the URL over the config', () => {
		const fromConfig = mongoClientOptions('mongodb://h/db', {serverSelectionTimeoutMS: 45_000, minPoolSize: 3});
		expect(fromConfig.serverSelectionTimeoutMS).to.equal(45_000);
		expect(fromConfig.minPoolSize).to.equal(3);
		expect(fromConfig.waitQueueTimeoutMS).to.equal(MongoTimeoutDefaults.waitQueueTimeoutMS);

		const urlWins = mongoClientOptions('mongodb://h/db?serverSelectionTimeoutMS=5000&maxPoolSize=2', {serverSelectionTimeoutMS: 45_000, minPoolSize: 3});
		expect(urlWins.serverSelectionTimeoutMS).to.equal(undefined, 'the driver reads it from the URL');
		expect(urlWins.minPoolSize).to.equal(undefined, 'the URL sizes the pool');
	});

	it('refuses a config field it does not know, and a value that is not a whole number of at least 0', () => {
		expect(() => mongoClientOptions('mongodb://h/db', {minPoolSise: 3} as never)).to.throw('Invalid mongo.client config — minPoolSise: unknown setting');
		expect(() => mongoClientOptions('mongodb://h/db', {socketTimeoutMS: '60000'} as never))
			.to.throw('Invalid mongo.client config — socketTimeoutMS: must be a whole number of at least 0, got "60000"');
		expect(() => mongoClientOptions('mongodb://h/db', {minPoolSize: -1})).to.throw('minPoolSize: must be a whole number of at least 0, got -1');
	});

	it('does not connect when the client is created, and fills the pool to minPoolSize on the first call', async () => {
		const client = await sessionOn('socketTimeoutMS=500').getMongoClient();
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(mongo.openSockets()).to.equal(0, 'no client.connect(): its checkout under waitQueueTimeoutMS closes the topology on a cold start');

		const firstCall = findOne(client).catch((error: Error) => error);
		const deadline = Date.now() + 3_000;
		while (mongo.openSockets() <= MongoMinPoolSizeDefault && Date.now() < deadline)
			await new Promise(resolve => setTimeout(resolve, 20));

		expect(mongo.openSockets()).to.be.greaterThan(MongoMinPoolSizeDefault, 'the monitor plus minPoolSize pooled connections');
		await firstCall;
	});

	it('fails a call whose reply never comes within socketTimeoutMS', async () => {
		const client = await sessionOn('socketTimeoutMS=500').getMongoClient();

		const {error, ms} = await failureOf(findOne(client));

		expect(error.name).to.equal('MongoNetworkTimeoutError');
		expect(ms).to.be.lessThan(3_000);
	});

	it('fails a call that waits for a busy pool within waitQueueTimeoutMS, and keeps the client', async () => {
		const busy = sessionOn('maxPoolSize=1&waitQueueTimeoutMS=300&socketTimeoutMS=1500');
		const first = await busy.getMongoClient();
		const checkedOut = once(first, 'connectionCheckedOut');
		const holdsTheOnlyConnection = findOne(first).catch((error: Error) => error);
		await checkedOut;

		const {error, ms} = await failureOf(findOne(first));
		expect(error.name).to.equal('MongoWaitQueueTimeoutError');
		expect(ms).to.be.lessThan(3_000);

		await new Promise(resolve => setImmediate(resolve));
		expect(await busy.getMongoClient()).to.equal(first, 'a checkout timeout does not replace the client');
		const held = await holdsTheOnlyConnection;
		expect(held).to.be.instanceOf(Error);
		expect((held as Error).name).to.equal('MongoNetworkTimeoutError', 'the call on the stalled connection ends at socketTimeoutMS');
	});
});

describe('Mongo — an unhandled transient rejection', () => {
	const named = (name: string) => Object.assign(new Error(name), {name});

	it('treats a Mongo timeout as transient and anything else as not', () => {
		for (const name of TransientMongoErrorNames)
			expect(isTransientMongoError(named(name)), name).to.equal(true);

		expect(isTransientMongoError(named('MongoServerError'))).to.equal(false);
		expect(isTransientMongoError(new TypeError('x'))).to.equal(false);
		expect(isTransientMongoError('MongoWaitQueueTimeoutError')).to.equal(false);
	});

	it('logs an unhandled Mongo timeout, and throws any other reason', () => {
		const logged: string[] = [];
		handleUnhandledRejection(named('MongoWaitQueueTimeoutError'), message => logged.push(message));
		expect(logged).to.have.length(1);
		expect(logged[0]).to.include('MongoWaitQueueTimeoutError');

		const other = new TypeError('broken');
		expect(() => handleUnhandledRejection(other, message => logged.push(message))).to.throw(other);
		expect(logged).to.have.length(1);
	});

	it('installs the guard once, when the first client is created', () => {
		const before = process.listenerCount('unhandledRejection');
		installTransientMongoRejectionGuard(() => undefined);
		installTransientMongoRejectionGuard(() => undefined);
		expect(process.listenerCount('unhandledRejection')).to.equal(before, 'the earlier tests created a client, which installed it');
	});
});
