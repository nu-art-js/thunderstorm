/*
 * @nu-art/action-processor-backend — ActionRun collection
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {DBDef_ActionRun, type DB_ActionRun, type DatabaseDef_ActionRun} from '@nu-art/action-processor-shared';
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
				const running = await this.query.where({status: 'running'});
				if (running[0])
					return running[0];

				const stopping = await this.query.where({status: 'stopping'});
				return stopping[0];
			},
		});
	}
}

export const ModuleBE_ActionRunDB = new ModuleBE_ActionRunDB_Class();
