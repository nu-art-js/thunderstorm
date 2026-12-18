/*
 * @nu-art/action-processor-shared — ActionRun collection
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {Database} from '@nu-art/db-api-shared';
import {ActionRun_DbKey, type DatabaseDef_ActionRun} from './types.js';
import {ActionRun_generatedPropsValidator, ActionRun_modifiablePropsValidator} from './validators.js';

export const DBDef_ActionRun: Database<DatabaseDef_ActionRun> = {
	dbKey: ActionRun_DbKey,
	entityName: 'ActionRun',
	frontend: {name: 'action-runs', group: 'action-processor'},
	backend: {name: 'action-processor--action-runs'},
	versions: ['1.0.0'],
	modifiablePropsValidator: ActionRun_modifiablePropsValidator,
	generatedPropsValidator: ActionRun_generatedPropsValidator,
	indices: [{
		id: 'by-action',
		keys: ['actionKey', 'startedAt'],
		params: {unique: false, multiEntry: false},
	}],
};
