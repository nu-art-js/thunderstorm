import {type UniqueId} from '@nu-art/ts-common';
import {hashToUniqueId} from '@nu-art/db-api-shared';
import {HttpCodes} from '@nu-art/api-types';
import type {DatabaseDef_AccessGroup} from '@nu-art/permissions-shared';
import {getPermissionScopeValues, PermissionScope_AccessGroup} from '@nu-art/permissions-shared';

// Same id as GroupId_PermissionsAdmin. Kept local to avoid a cycle with ModuleBE_Permissions.
const permissionsAdminGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/permissions-admin');

export type AccessGroupGateRow = {
	key?: string;
	type?: string;
	scopeEntries?: readonly UniqueId[];
};

export type AccessGroupGateCaller = {
	/** `key:value` entries, as MemKey_UserScopePermissions holds them. */
	scopeEntries: readonly string[];
	/** Every access id the caller holds, flattened. */
	accessIds: readonly UniqueId[];
};

export type AccessGroupGateScope = {
	_id: UniqueId;
	key: string;
	value: string;
};

/**
 * True when `entries` hold `key:value`, or a higher value of a registered scope.
 * Example: entries ['tasks:write'] hold 'tasks:read' when read comes before write. An unregistered scope needs the exact entry.
 */
export function callerHoldsScope(entries: readonly string[], key: string, value: string): boolean {
	const values = getPermissionScopeValues(key);
	if (!values)
		return entries.includes(`${key}:${value}`);

	const requiredIdx = values.indexOf(value);
	if (requiredIdx === -1)
		return false;

	return values.slice(requiredIdx).some(held => entries.includes(`${key}:${held}`));
}

function scopeSet(row: AccessGroupGateRow | undefined): Set<UniqueId> {
	return new Set(row?.scopeEntries ?? []);
}

/**
 * Who may change what on an access group.
 * key or type: only a caller holding the permissions-admin group.
 * scopeEntries: only a caller with access-group:assign-scope who already holds every scope being added.
 * label and members: no check here. Document access already requires writers or owners.
 * Example: a group owner without assign-scope adds a member and passes. The same owner adds a scope entry and gets FORBIDDEN.
 */
export async function assertAccessGroupWriteAllowed(
	before: AccessGroupGateRow | undefined,
	after: AccessGroupGateRow,
	caller: AccessGroupGateCaller,
	loadScopes: (scopeIds: UniqueId[]) => Promise<(AccessGroupGateScope | undefined)[]>,
): Promise<void> {
	if (before && (before.key !== after.key || before.type !== after.type) && !caller.accessIds.includes(permissionsAdminGroupId))
		throw HttpCodes._4XX.FORBIDDEN('Only Permissions Admin can change an access group key or type');

	const was = scopeSet(before);
	const now = scopeSet(after);
	const added = [...now].filter(id => !was.has(id));
	const removed = [...was].filter(id => !now.has(id));
	if (!added.length && !removed.length)
		return;

	if (!callerHoldsScope(caller.scopeEntries, PermissionScope_AccessGroup.key, 'assign-scope'))
		throw HttpCodes._4XX.FORBIDDEN(`Changing scope entries needs ${PermissionScope_AccessGroup.key}:assign-scope`);

	if (!added.length)
		return;

	const scopes = await loadScopes(added);
	for (let i = 0; i < added.length; i++) {
		const scope = scopes[i];
		if (!scope || !callerHoldsScope(caller.scopeEntries, scope.key, scope.value))
			throw HttpCodes._4XX.FORBIDDEN(`The caller does not hold scope ${scope ? `${scope.key}:${scope.value}` : added[i]}`);
	}
}
