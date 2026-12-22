import {HttpCodes} from '@nu-art/api-types';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import type {DatabaseDef_Circle, DB_Circle} from '@nu-art/permissions-shared';
import {DBDef_Circle} from '@nu-art/permissions-shared';
import {circleWriteAllowed} from './circle-context.js';

export class ModuleBE_CircleDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_Circle> {

	constructor() {
		super(DBDef_Circle);
	}

	/**
	 * Circles are created only by create-circle. The owner may rename and manage invites with a normal write.
	 * The owner changes only through transfer.
	 */
	protected async preWriteProcessing(instance: DB_Circle, original?: DatabaseDef_Circle['dbType']): Promise<void> {
		if (!original) {
			if (!circleWriteAllowed('create'))
				throw HttpCodes._4XX.FORBIDDEN('A circle is created only through the create-circle API');

			return;
		}

		if (instance.ownerAccountId !== original.ownerAccountId && !circleWriteAllowed('transfer'))
			throw HttpCodes._4XX.FORBIDDEN('The circle owner changes only through transfer');
	}

	/** Only delete-circle removes a circles row, after its member rows and before its groups. */
	async canDeleteItems(dbItems: DatabaseDef_Circle['dbType'][]) {
		await super.canDeleteItems(dbItems);
		if (!circleWriteAllowed('delete'))
			throw HttpCodes._4XX.FORBIDDEN('A circle is deleted only through the delete-circle API');
	}
}

export const ModuleBE_CircleDB = new ModuleBE_CircleDB_Class();
