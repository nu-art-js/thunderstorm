/*
 * @nu-art/db-api-backend - A write that meets another transaction is tried again
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {MemKey_FirestoreTransaction} from '@nu-art/firebase-backend';
import {Second} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {expect} from 'chai';
import {retryOnConflict} from '../main/retry-on-write-conflict.js';

const conflict = () => Object.assign(new Error('Write conflict'), {code: 112});

/** Answers `write`, which meets a conflict until `ms` have passed, and how often it ran. */
const blockedFor = (ms: number) => {
	const freeAt = Date.now() + ms;
	const calls = {count: 0};
	return {
		calls,
		write: async () => {
			calls.count++;
			if (Date.now() < freeAt)
				throw new Error('wrapped', {cause: conflict()});

			return 'written';
		},
	};
};

const inRequest = <T>(action: () => Promise<T>) => new MemStorage().init(action);

const errorOf = (action: Promise<unknown>) => action.then(() => undefined, error => error as Error);

describe('retryOnConflict', () => {
	it('waits for a slow transaction to end', async () => {
		const {write, calls} = blockedFor(Second);
		expect(await inRequest(() => retryOnConflict(write))).to.equal('written');
		expect(calls.count).to.be.greaterThan(1);
	});

	it('gives up with the conflict after the given time', async () => {
		const {write, calls} = blockedFor(10 * Second);
		expect((await errorOf(inRequest(() => retryOnConflict(write, 200))))?.message).to.equal('wrapped');
		expect(calls.count).to.be.greaterThan(1);
	});

	it('does not repeat any other error', async () => {
		let count = 0;
		const error = await errorOf(inRequest(() => retryOnConflict(async () => {
			count++;
			throw new Error('duplicate key');
		})));
		expect(error?.message).to.equal('duplicate key');
		expect(count).to.equal(1);
	});

	it('runs once inside a transaction, which the conflict has already ended', async () => {
		const {write, calls} = blockedFor(10 * Second);
		await inRequest(async () => {
			MemKey_FirestoreTransaction.set({transaction: {}, active: true} as never);
			expect((await errorOf(retryOnConflict(write)))?.message).to.equal('wrapped');
		});
		expect(calls.count).to.equal(1);
	});
});
