import type {DB_Prototype} from '@nu-art/db-api-shared';
import {hashToUniqueId} from '@nu-art/db-api-shared';
import type {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import type {DatabaseDef_AccessGroup, DocumentAccessInner} from '@nu-art/permissions-shared';
import {AccessGroup_DbKey} from '@nu-art/permissions-shared';
import {
	type AccessContextResolver,
	deriveEntityGroupId as _deriveEntityGroupId,
	type DocumentAccessHooks,
	registerDocumentAccessHooks,
	wireDocumentAccess as _wireDocumentAccess,
} from '@nu-art/document-access-backend';
import {filterDuplicates, UniqueId} from '@nu-art/ts-common';
import {DBDef_Session} from '@nu-art/user-account-shared';
import {accessGroupAssignerIds, permissionsAdminGroupId} from './access-group-stamp.js';
import {MemKey_SessionExtraReaders} from './consts.js';

// Stamping and the check moved to @nu-art/document-access-backend. These names stay here for the apps that import them.
export {
	type AccessContextResolver,
	asCallerOrSystem,
	asSystem,
	copyAccessFields,
	deriveEntityAccessFields,
	isSystemAccess,
	MemKey_DocumentAccessBypass,
	withDocumentAccessBypass,
} from '@nu-art/document-access-backend';

export function deriveEntityGroupId(entityId: UniqueId, accessKey: keyof DocumentAccessInner): DatabaseDef_AccessGroup['id'] {
	return _deriveEntityGroupId(entityId, accessKey) as DatabaseDef_AccessGroup['id'];
}

function withAdminReader(access: DocumentAccessInner): DocumentAccessInner {
	return {
		...access,
		readers: filterDuplicates([...(access.readers ?? []), permissionsAdminGroupId]),
	};
}

// The read bucket and the bootstrap service account keep bootstrap as their only writer.
const readBucketGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/read-bucket');
const bootstrapServiceAccountGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('bootstrap-admin');

/**
 * Permissions Admin and the assign-scope group can load an ordinary access group and change its members.
 * Example: readers [creator] become [creator, admin, assign-scope]. Writers gain the same two groups.
 */
function withAdminAssigner(access: DocumentAccessInner): DocumentAccessInner {
	return {
		...access,
		readers: filterDuplicates([...(access.readers ?? []), ...accessGroupAssignerIds]),
		writers: filterDuplicates([...(access.writers ?? []), ...accessGroupAssignerIds]),
	};
}

function stampAccessGroupAssigner(dbKey: string, itemId: string | undefined, access: DocumentAccessInner): DocumentAccessInner {
	if (dbKey !== AccessGroup_DbKey)
		return access;

	if (itemId === readBucketGroupId || itemId === bootstrapServiceAccountGroupId)
		return access;

	return withAdminAssigner(access);
}

/** What the permissions module adds to stamping. An app without this module gets none of it. */
const permissionsAccessHooks: DocumentAccessHooks = {
	defaultStamp: (_dbKey, _item, selfIds) => {
		const callerId = selfIds[0];
		return {
			readers: [callerId],
			writers: [callerId],
			deleters: [callerId],
			owners: [callerId],
		};
	},
	extendStamp: (dbKey, item, access, isNew) =>
		stampAccessGroupAssigner(dbKey, item._id, isNew ? withAdminReader(access) : access),
	// The people named for this login must be stamped on it, or the owner's list cannot read the sign-in and calls it expired.
	stampAgain: dbKey => dbKey === DBDef_Session.dbKey && MemKey_SessionExtraReaders.get([]).length > 0,
};

export const registerPermissionsAccessHooks = (): void => registerDocumentAccessHooks(permissionsAccessHooks);

/** Connects one collection, with what the permissions module adds. */
export function wireDocumentAccess<Database extends DB_Prototype>(
	dbModule: ModuleBE_BaseDB<Database>,
	resolverProvider: () => AccessContextResolver<Database> | undefined,
	scopeKeysProvider: () => string[] | undefined
): void {
	registerPermissionsAccessHooks();
	_wireDocumentAccess(dbModule, resolverProvider, scopeKeysProvider);
}
