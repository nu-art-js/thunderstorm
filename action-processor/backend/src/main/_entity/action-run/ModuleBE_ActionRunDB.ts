/*
 * @nu-art/action-processor-backend — ActionRun collection
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {actionRunIsLive, DBDef_ActionRun, type DB_ActionRun, type DatabaseDef_ActionRun} from '@nu-art/action-processor-shared';
import {bindActionRunPersistence} from '../../action-run-store.js';

export class ModuleBE_ActionRunDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_ActionRun> {

	constructor() {
		super(DBDef_ActionRun);
	}

	init() {
		super.init();
		bindActionRunPersistence({
			insert: async (item) => this.create.item(item),
			save: async (item) => this.set.item(item),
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
					await this.set.item(run);
				}
				return live;
			},
		});
	}
}

export const ModuleBE_ActionRunDB = new ModuleBE_ActionRunDB_Class();
