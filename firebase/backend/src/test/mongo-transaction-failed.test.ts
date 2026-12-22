/*
 * @nu-art/firebase-backend - work outside Mongo is undone when its transaction does not commit
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {MemStorage} from '@nu-art/ts-common/mem-storage';
import {expect} from 'chai';
import type {MongoClient} from 'mongodb';
import {getActiveTransaction, markTransactionWrite, onTransactionFailed} from '../main/mongo/consts.js';
import {MongoCollection} from '../main/mongo/MongoCollection.js';
import {MongoWrapperBE} from '../main/mongo/MongoWrapperBE.js';

type Runner = {runTransaction: <T>(processor: () => Promise<T>) => Promise<T>};

const testDef = {
	dbKey: 'transaction-failed-test',
	uniqueKeys: ['_id'],
	versions: ['1.0.0'],
	backend: {name: 'transaction-failed-test'},
	modifiablePropsValidator: {},
	generatedPropsValidator: {},
} as unknown as ConstructorParameters<typeof MongoCollection>[1];

/** The database and each collection open transactions on their own. */
const runners: Record<string, (client: MongoClient) => Runner> = {
	MongoWrapperBE: client => new MongoWrapperBE(client, 'transaction-failed-test'),
	MongoCollection: client => new MongoCollection(async () => client.db(), testDef),
};

/** A wrapper on a client that only logs the session calls. */
const setupOf = (runner: (client: MongoClient) => Runner) => (commitError?: Error) => {
	const log: string[] = [];
	const session = {
		startTransaction: () => log.push('start'),
		commitTransaction: async () => {
			log.push('commit');
			if (commitError)
				throw commitError;
		},
		abortTransaction: async () => log.push('abort'),
		endSession: async () => log.push('end'),
	};
	const client = {startSession: () => session} as unknown as MongoClient;
	(client as {db: unknown}).db = () => ({client, collection: () => ({})});
	const undo = (name: string) => onTransactionFailed(async () => log.push(`${name} open=${!!getActiveTransaction()}`));
	return {log, undo, wrapper: runner(client)};
};

const messageOf = (promise: Promise<unknown>): Promise<string> =>
	promise.then(() => 'done', (error: Error) => error.message);

/** A transaction is kept in the storage of the request, so each test runs as one request. */
const itInRequest = (title: string, test: () => Promise<void>) => it(title, () => new MemStorage().init(test));

for (const name of Object.keys(runners)) describe(`onTransactionFailed in ${name}`, () => {
	const setup = setupOf(runners[name]);

	itInRequest('does not run when the transaction commits', async () => {
		const {log, undo, wrapper} = setup();
		await wrapper.runTransaction(async () => {
			undo('first');
			markTransactionWrite();
		});
		expect(log).to.deep.equal(['start', 'commit', 'end']);
	});

	itInRequest('runs the last action first, after the rollback, also when a nested transaction registered it', async () => {
		const {log, undo, wrapper} = setup();
		const failed = wrapper.runTransaction(async () => {
			undo('first');
			await wrapper.runTransaction(async () => undo('second'));
			markTransactionWrite();
			throw new Error('row refused');
		});
		expect(await messageOf(failed)).to.equal('row refused');
		expect(log).to.deep.equal(['start', 'abort', 'second open=false', 'first open=false', 'end']);
	});

	itInRequest('runs when nothing was written yet, and when the commit fails', async () => {
		const unwritten = setup();
		expect(await messageOf(unwritten.wrapper.runTransaction(async () => {
			unwritten.undo('first');
			throw new Error('refused early');
		}))).to.equal('refused early');
		expect(unwritten.log).to.deep.equal(['first open=false', 'end']);

		const uncommitted = setup(new Error('commit failed'));
		expect(await messageOf(uncommitted.wrapper.runTransaction(async () => {
			uncommitted.undo('first');
			markTransactionWrite();
		}))).to.equal('commit failed');
		expect(uncommitted.log).to.deep.equal(['start', 'commit', 'first open=false', 'end']);
	});

	itInRequest('runs the other actions and keeps the error when one action fails', async () => {
		const {log, undo, wrapper} = setup();
		expect(await messageOf(wrapper.runTransaction(async () => {
			undo('first');
			onTransactionFailed(async () => {
				throw new Error('undo failed');
			});
			throw new Error('row refused');
		}))).to.equal('row refused');
		expect(log).to.deep.equal(['first open=false', 'end']);
	});
});

describe('onTransactionFailed', () => {
	itInRequest('is refused when no transaction is open', async () => {
		expect(() => onTransactionFailed(async () => undefined)).to.throw('needs an open transaction');
	});
});
