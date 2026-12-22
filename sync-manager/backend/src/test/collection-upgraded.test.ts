/*
 * @nu-art/sync-manager-backend — a collection upgrade moves that collection's lastUpdated
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {ModuleBE_SyncManager} from '../main/ModuleBE_SyncManager.js';

type Patch = {path: string; value: Record<string, number>};

/** A second instance would register the same dispatch keys, so each case gives the module a fresh fake database. */
function syncManagerWith(state: Record<string, {lastUpdated: number}>) {
	const patches: Patch[] = [];
	const syncManager = ModuleBE_SyncManager;
	Object.assign(syncManager, {
		database: {
			ref: () => ({get: async () => state}),
			patch: async (path: string, value: Record<string, number>) => {
				patches.push({path, value});
			},
		},
		dbModules: Object.keys(state).map(dbKey => ({dbDef: {dbKey}})),
	});
	return {syncManager, patches};
}

describe('sync manager — collection upgraded', () => {
	it('moves the upgraded collection up to the newest written row', async () => {
		const {syncManager, patches} = syncManagerWith({tasks: {lastUpdated: 100}, tags: {lastUpdated: 100}});
		await syncManager.__onCollectionUpgraded('tasks', 300);
		expect(patches).to.have.length(1);
		expect(patches[0].path.endsWith('/tasks')).to.equal(true);
		expect(patches[0].value).to.deep.equal({lastUpdated: 300});
	});

	it('never moves lastUpdated down', async () => {
		const {syncManager, patches} = syncManagerWith({tasks: {lastUpdated: 500}});
		await syncManager.__onCollectionUpgraded('tasks', 300);
		expect(patches).to.deep.equal([]);
	});
});
