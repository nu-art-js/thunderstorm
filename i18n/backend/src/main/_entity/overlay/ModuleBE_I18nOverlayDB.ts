import {hashToUniqueId} from '@nu-art/db-api-shared';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {canCreateForLocaleId, DatabaseDef_I18nOverlay, DBDef_I18nOverlay, I18nOverlay_DbKey, PermissionScope_I18nOverlay} from '@nu-art/i18n-shared';
import {HttpCodes} from '@nu-art/api-types';
import {MemKey_UserAccessIds, ModuleBE_PermissionsAssert} from '@nu-art/permissions-backend';
import {isSystemAccess} from '@nu-art/document-access-backend';

export class ModuleBE_I18nOverlayDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_I18nOverlay> {

	constructor() {
		super(DBDef_I18nOverlay);
	}

	protected async preWriteProcessing(dbInstance: DatabaseDef_I18nOverlay['uiType'], originalDbInstance: DatabaseDef_I18nOverlay['dbType']) {
		if (!dbInstance._id)
			dbInstance._id = hashToUniqueId<typeof I18nOverlay_DbKey>(`${dbInstance.key}:${dbInstance.localeId}`);

		// A system write is not a caller create.
		if (isSystemAccess())
			return;

		// A caller needs the overlay scope. Updates and deletes are also checked
		// by document access (writers/deleters). Creation is not (the resolver stamps __access without
		// checking creators), so membership of the locale's writers group is asserted here.
		ModuleBE_PermissionsAssert.assertScopePermission(PermissionScope_I18nOverlay, 'create');

		const accessIds = Object.values(MemKey_UserAccessIds.get()).flat();
		if (!originalDbInstance && !canCreateForLocaleId(accessIds, dbInstance.localeId))
			throw HttpCodes._4XX.FORBIDDEN('No translator access to this locale', `Caller is not in the writers group of locale '${dbInstance.localeId}'`);
	}
}

export const ModuleBE_I18nOverlayDB = new ModuleBE_I18nOverlayDB_Class();
