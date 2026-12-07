/*
 * @nu-art/db-api-backend - Collection upgrade runs only past a guard
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {collectionUpgradeFailures, ModuleBE_CollectionActions} from '../main/ModuleBE_CollectionActions.js';
import type {CollectionUpgradeReport} from '../main/ModuleBE_BaseDB.js';

const report = (dbKey: string, invalid = 0, changed = 0): CollectionUpgradeReport => ({
	dbKey,
	written: 1,
	invalid: Array.from({length: invalid}, (_, i) => ({_id: `bad-${i}`, error: 'invalid'})),
	changed: Array.from({length: changed}, (_, i) => `moving-${i}`),
});

async function expectRefused(action: Promise<unknown>, code: number, text: string) {
	try {
		await action;
	} catch (e: any) {
		expect(e.responseCode).to.equal(code);
		expect(String(e.message)).to.contain(text);
		return;
	}
	expect.fail('expected the upgrade to be refused');
}

// A second instance would register the same HTTP routes, so these cases share the module.
// The no-guard case must run first: the later cases register guards.
describe('collection upgrade guard', () => {
	const actions = ModuleBE_CollectionActions;

	it('refuses every upgrade while no guard is registered', async () => {
		await expectRefused(actions.upgradeCollections({dbKeys: [], force: false}), 403, 'no upgrade guard');
		await expectRefused(actions.upgradeAll({force: true}), 403, 'no upgrade guard');
	});

	it('runs the guard first and stops when it throws', async () => {
		let calls = 0;
		actions.setUpgradeGuard(() => {
			calls++;
			throw Object.assign(new Error('No access for scope: collection'), {responseCode: 403});
		});
		await expectRefused(actions.upgradeCollections({dbKeys: ['any'], force: false}), 403, 'collection');
		expect(calls).to.equal(1);
	});

	it('waits for an async guard', async () => {
		actions.setUpgradeGuard(async () => {
			await Promise.resolve();
			throw Object.assign(new Error('later'), {responseCode: 403});
		});
		await expectRefused(actions.upgradeAll({force: false}), 403, 'later');
	});
});

describe('collection upgrade failures', () => {
	it('is empty when every collection finished', () => {
		expect(collectionUpgradeFailures([report('a'), report('b')], [])).to.deep.equal([]);
	});

	it('names a collection that threw', () => {
		expect(collectionUpgradeFailures([report('a')], [{dbKey: 'b', error: 'boom'}]))
			.to.deep.equal([{dbKey: 'b', error: 'boom', invalid: 0, changed: 0}]);
	});

	it('names a collection that left invalid or changing rows, with their counts', () => {
		expect(collectionUpgradeFailures([report('a', 2), report('b', 0, 1), report('c')], []))
			.to.deep.equal([
				{dbKey: 'a', invalid: 2, changed: 0},
				{dbKey: 'b', invalid: 0, changed: 1},
			]);
	});
});
