import {filterDuplicates, type UniqueId} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {hashToUniqueId, stringToUniqueId} from '@nu-art/db-api-shared';
import {MemKey_AccountId} from '@nu-art/user-account-backend';
import type {DatabaseDef_AccessGroup, DocumentAccessInner} from '@nu-art/permissions-shared';
import {MemKey_ServiceAccountId} from './consts.js';

// Same id as GroupId_PermissionsAdmin. Kept local to avoid a cycle with ModuleBE_Permissions.
const permissionsAdminGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/permissions-admin');

/**
 * The personal group of the account that is creating, or undefined for a system create.
 * A system create runs under a service account elevation. Nested contexts still see the outer account id, so the elevation is checked first.
 * Example: a person's request gives their personal group. runAsSystemContext inside that request gives undefined.
 */
export function creatorPersonalGroupId(): UniqueId | undefined {
	if (!MemStorage.getStore())
		return undefined;

	if (MemKey_ServiceAccountId.peak() !== undefined)
		return undefined;

	const accountId = MemKey_AccountId.peak();
	if (!accountId)
		return undefined;

	return stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(accountId);
}

/**
 * The __access a new access group gets.
 * The group's own id stays on readers, so a member can read the row. creators stays empty.
 * System create: readers [admin, group], writers [admin].
 * A person creates: admin and their personal group on readers, writers, deleters and owners.
 */
export function accessGroupCreateAccess(groupId: UniqueId, creatorGroupId?: UniqueId): DocumentAccessInner {
	if (!creatorGroupId)
		return {
			readers: [permissionsAdminGroupId, groupId],
			writers: [permissionsAdminGroupId],
			creators: [],
			deleters: [],
			owners: [],
		};

	const holders = filterDuplicates([permissionsAdminGroupId, creatorGroupId]);
	return {
		readers: filterDuplicates([...holders, groupId]),
		writers: [...holders],
		creators: [],
		deleters: [...holders],
		owners: [...holders],
	};
}
