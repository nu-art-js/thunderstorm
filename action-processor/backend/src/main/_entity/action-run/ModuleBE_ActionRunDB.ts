/*
 * @nu-art/action-processor-backend — ActionRun collection
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {MongoCollection} from '@nu-art/firebase-backend';
import {BadImplementationException} from '@nu-art/ts-common';
import {actionRunIsLive, DBDef_ActionRun, type DB_ActionRun, type DatabaseDef_ActionRun} from '@nu-art/action-processor-shared';
import {bindActionRunPersistence, type ActionRunPatch} from '../../action-run-store.js';
import {assertActionRunServerWrite, withActionRunServerWrite} from '../../action-run-server-write.js';
import {asCallerOrSystem} from '@nu-art/document-access-backend';

/** The `$set` / `$unset` write. A stop matches only while `onlyWhenStatus` still holds. */
export async function writeActionRunPatch(collection: MongoCollection<DatabaseDef_ActionRun>, id: string, patch: ActionRunPatch): Promise<DB_ActionRun> {
	const unset = patch.unset ?? [];
	const operators = {
		...(patch.set ? {$set: patch.set} : {}),
		...(unset.length > 0 ? {$unset: Object.fromEntries(unset.map(key => [key, '' as const]))} : {}),
	};
	if (!patch.onlyWhenStatus)
		return withActionRunServerWrite(() => collection.update.item(id as DB_ActionRun['_id'], operators));

	return withActionRunServerWrite(async () => {
		assertActionRunServerWrite();
		const current = await collection.query.uniqueUnmanipulated(id as DB_ActionRun['_id']);
		if (!current)
			throw new BadImplementationException(`Action run ${id} disappeared`);

		await collection.hooks?.preWriteProcessing?.(current, current);
		const updated = await collection.mongoCollection.findOneAndUpdate(
			{_id: id, status: patch.onlyWhenStatus} as object,
			{
				...operators,
				$set: {...(patch.set ?? {}), __updated: Date.now(), _v: current._v},
			},
			{returnDocument: 'after'},
		);
		if (updated)
			return updated as DB_ActionRun;

		const latest = await collection.query.unique(id as DB_ActionRun['_id']);
		if (!latest)
			throw new BadImplementationException(`Action run ${id} disappeared`);

		return latest;
	});
}

/** A running or stopping row older than the lock window becomes stopped. Returns the live row, when one remains. */
export async function settleOpenActionRuns(collection: MongoCollection<DatabaseDef_ActionRun>, now = Date.now()): Promise<DB_ActionRun | undefined> {
	const open = [
		...await collection.query.where({status: 'running'}),
		...await collection.query.where({status: 'stopping'}),
	];
	let live: DB_ActionRun | undefined;
	for (const run of open) {
		if (actionRunIsLive(run, now)) {
			live ??= run;
			continue;
		}

		await writeActionRunPatch(collection, run._id, {set: {status: 'stopped', finishedAt: run.finishedAt ?? now}});
	}
	return live;
}

export class ModuleBE_ActionRunDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_ActionRun> {

	constructor() {
		super(DBDef_ActionRun);
	}

	init() {
		super.init();
		bindActionRunPersistence({
			insert: async (item) => asCallerOrSystem(() => withActionRunServerWrite(() => this.create.item(item))),
			patch: async (id, patch) => asCallerOrSystem(() => writeActionRunPatch(this.collection, id, patch)),
			get: async (id) => asCallerOrSystem(() => this.query.unique(id as DB_ActionRun['_id'])),
			latest: async (actionKey) => {
				const rows = await asCallerOrSystem(() => this.query.where({actionKey}));
				return rows.sort((a, b) => b.startedAt - a.startedAt)[0];
			},
			active: () => asCallerOrSystem(() => settleOpenActionRuns(this.collection)),
		});
	}

	protected async preWriteProcessing() {
		assertActionRunServerWrite();
	}

	async canDeleteItems(_dbItems: DatabaseDef_ActionRun['dbType'][]) {
		assertActionRunServerWrite();
	}
}

export const ModuleBE_ActionRunDB = new ModuleBE_ActionRunDB_Class();
