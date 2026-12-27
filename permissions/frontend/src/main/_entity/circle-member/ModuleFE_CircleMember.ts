import {buildConfigFromDBDef, ModuleFE_BaseApi} from '@nu-art/db-api-frontend';
import {ApiCallerEventType, CrudApiDef} from '@nu-art/db-api-shared';
import {ThunderDispatcher} from '@nu-art/thunder-core';
import {DatabaseDef_CircleMember, DBDef_CircleMember, upgradeCircleMember_V1_0_0} from '@nu-art/permissions-shared';

export interface OnCircleMemberUpdated {
	__onCircleMemberUpdated: (...params: ApiCallerEventType<DatabaseDef_CircleMember['dbType']>) => void;
}

export const dispatch_onCircleMemberChanged = new ThunderDispatcher<OnCircleMemberUpdated, '__onCircleMemberUpdated'>('__onCircleMemberUpdated');

export class ModuleFE_CircleMember_Class
	extends ModuleFE_BaseApi<DatabaseDef_CircleMember> {

	constructor() {
		super({
			config: buildConfigFromDBDef<DatabaseDef_CircleMember>(DBDef_CircleMember),
			crudApiDef: CrudApiDef<DatabaseDef_CircleMember>(DBDef_CircleMember.dbKey),
			dispatcher: (...args) => dispatch_onCircleMemberChanged.dispatchAll(...args),
		});
		this.registerVersionUpgradeProcessor('1.0.0', upgradeCircleMember_V1_0_0);
	}
}

export const ModuleFE_CircleMember = new ModuleFE_CircleMember_Class();
