import {HttpCodes} from '@nu-art/api-types';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import type {DatabaseDef_Circle, DB_Circle} from '@nu-art/permissions-shared';
import {DBDef_Circle, upgradeCircle_V1_0_0} from '@nu-art/permissions-shared';
import {circleWriteAllowed} from './circle-context.js';

export class ModuleBE_CircleDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_Circle> {

	constructor() {
		super(DBDef_Circle);
		this.registerVersionUpgradeProcessor('1.0.0', upgradeCircle_V1_0_0);
	}

	/**
	 * Circles are created only by create-circle. An owner may rename and manage invites with a normal write.
	 */
	protected async preWriteProcessing(_instance: DB_Circle, original?: DatabaseDef_Circle['dbType']): Promise<void> {
		if (!original && !circleWriteAllowed('create'))
			throw HttpCodes._4XX.FORBIDDEN('A circle is created only through the create-circle API');
	}

	/** Only delete-circle removes a circles row, after its member rows and before its groups. */
	async canDeleteItems(dbItems: DatabaseDef_Circle['dbType'][]) {
		await super.canDeleteItems(dbItems);
		if (!circleWriteAllowed('delete'))
			throw HttpCodes._4XX.FORBIDDEN('A circle is deleted only through the delete-circle API');
	}
}

export const ModuleBE_CircleDB = new ModuleBE_CircleDB_Class();
