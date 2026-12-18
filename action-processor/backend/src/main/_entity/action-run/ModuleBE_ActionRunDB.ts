/*
 * @nu-art/action-processor-backend — ActionRun collection
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {actionRunIsLive, DBDef_ActionRun, type DB_ActionRun, type DatabaseDef_ActionRun} from '@nu-art/action-processor-shared';
import {bindActionRunPersistence, type ActionRunPatch} from '../../action-run-store.js';
import {assertActionRunServerWrite, withActionRunServerWrite} from '../../action-run-server-write.js';

export class ModuleBE_ActionRunDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_ActionRun> {

	constructor() {
		super(DBDef_ActionRun);
	}

	init() {
		super.init();
		bindActionRunPersistence({
			insert: async (item) => withActionRunServerWrite(() => this.create.item(item)),
			save: async (item) => withActionRunServerWrite(() => this.set.item(item)),
			patch: async (id, patch) => this.patchRun(id, patch),
			get: async (id) => this.query.unique(id as DB_ActionRun['_id']),
			latest: async (actionKey) => {
				const rows = await this.query.where({actionKey});
				return rows.sort((a, b) => b.startedAt - a.startedAt)[0];
			},
			active: async () => {
				const open = [
					...await this.query.where({status: 'running'}),
					...await this.query.where({status: 'stopping'}),
				];
				const now = Date.now();
				let live: DB_ActionRun | undefined;
				for (const run of open) {
					if (actionRunIsLive(run, now)) {
						live ??= run;
						continue;
					}

					run.status = 'stopped';
					run.finishedAt = run.finishedAt ?? now;
					await this.patchRun(run._id, {set: {status: 'stopped', finishedAt: run.finishedAt}});
				}
				return live;
			},
		});
	}

	protected async preWriteProcessing() {
		assertActionRunServerWrite();
	}

	async canDeleteItems(_dbItems: DatabaseDef_ActionRun['dbType'][]) {
		assertActionRunServerWrite();
	}

	private patchRun(id: string, patch: ActionRunPatch): Promise<DB_ActionRun> {
		const unset = patch.unset ?? [];
		return withActionRunServerWrite(() => this.collection.update.item(id as DB_ActionRun['_id'], {
			...(patch.set ? {$set: patch.set} : {}),
			...(unset.length > 0 ? {$unset: Object.fromEntries(unset.map(key => [key, '']))} : {}),
		}));
	}
}

export const ModuleBE_ActionRunDB = new ModuleBE_ActionRunDB_Class();
