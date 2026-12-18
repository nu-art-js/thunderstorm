import {filterDuplicates, type UniqueId} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {hashToUniqueId, stringToUniqueId} from '@nu-art/db-api-shared';
import {MemKey_AccountId} from '@nu-art/user-account-backend';
import type {DatabaseDef_AccessGroup, DocumentAccessInner} from '@nu-art/permissions-shared';
import {AssignScopeGroupId} from '@nu-art/permissions-shared';
import {MemKey_ServiceAccountId} from './consts.js';

// Same id as GroupId_PermissionsAdmin. Kept local to avoid a cycle with ModuleBE_Permissions.
export const permissionsAdminGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/permissions-admin');
export const assignScopeGroupId = AssignScopeGroupId;

/** Readers and writers of an access group: the admin role, and the one scope that assigns groups. */
export const accessGroupAssignerIds = [permissionsAdminGroupId, assignScopeGroupId];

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
 * The group's own id stays on readers, so a member can read the row.
 * System create: readers [admin, assign-scope, group], writers [admin, assign-scope].
 * A person creates: those two groups and their personal group on readers, writers, deleters and owners.
 */
export function accessGroupCreateAccess(groupId: UniqueId, creatorGroupId?: UniqueId): DocumentAccessInner {
	if (!creatorGroupId)
		return {
			readers: [...accessGroupAssignerIds, groupId],
			writers: [...accessGroupAssignerIds],
			deleters: [],
			owners: [],
		};

	const holders = filterDuplicates([...accessGroupAssignerIds, creatorGroupId]);
	return {
		readers: filterDuplicates([...holders, groupId]),
		writers: [...holders],
		deleters: [...holders],
		owners: [...holders],
	};
}
