/*
 * @nu-art/action-processor-frontend — ActionRun collection
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ModuleFE_BaseApi, buildConfigFromDBDef} from '@nu-art/db-api-frontend';
import {ApiCallerEventType, CrudApiDef} from '@nu-art/db-api-shared';
import {ThunderDispatcher} from '@nu-art/thunder-core';
import {DBDef_ActionRun, type DatabaseDef_ActionRun} from '@nu-art/action-processor-shared';

export interface OnActionRunUpdated {
	__onActionRunUpdated: (...params: ApiCallerEventType<DatabaseDef_ActionRun['dbType']>) => void;
}

export const dispatch_onActionRunChanged = new ThunderDispatcher<OnActionRunUpdated, '__onActionRunUpdated'>('__onActionRunUpdated');

export class ModuleFE_ActionRun_Class
	extends ModuleFE_BaseApi<DatabaseDef_ActionRun> {

	constructor() {
		super({
			config: buildConfigFromDBDef<DatabaseDef_ActionRun>(DBDef_ActionRun),
			crudApiDef: CrudApiDef<DatabaseDef_ActionRun>(DBDef_ActionRun.dbKey),
			dispatcher: (...args) => dispatch_onActionRunChanged.dispatchAll(...args),
		});
	}
}

export const ModuleFE_ActionRun = new ModuleFE_ActionRun_Class();
