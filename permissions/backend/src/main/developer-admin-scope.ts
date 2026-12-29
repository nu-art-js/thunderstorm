import {filterDuplicates, type UniqueId} from '@nu-art/ts-common';
import {hashToUniqueId} from '@nu-art/db-api-shared';
import type {DatabaseDef_AccessGroup, PermissionScope} from '@nu-art/permissions-shared';
import {PermissionScope_Collection, PermissionScope_Developer, PermissionScope_ServiceAccount, permissionScopeId} from '@nu-art/permissions-shared';

type GroupId = DatabaseDef_AccessGroup['dbKey'];

export type DeveloperAdminGroupDef = {
	readonly key: string;
	readonly scopes: readonly {scope: PermissionScope; value: string}[];
};

export function developerRunActionsScopeId() {
	return permissionScopeId(PermissionScope_Developer.key, 'run-actions');
}

/**
 * The scope values register/login assert on Permissions Admin so an admin session can execute setup.
 * Setup elevates to the bootstrap service account, and that needs service-account:run.
 * Not the full Permissions Admin catalog — that is project setup.
 */
export function setupEnablerScopeValues(): {key: string; value: string}[] {
	return [
		{key: PermissionScope_Developer.key, value: 'run-actions'},
		{key: PermissionScope_ServiceAccount.key, value: 'run'},
	];
}

export function setupEnablerScopeEntries() {
	return setupEnablerScopeValues().map(({key, value}) => permissionScopeId(key, value));
}

/** The scope values Permissions Admin holds. */
export function permissionsAdminScopeValues(): {key: string; value: string}[] {
	return [
		{key: 'permissions-ui', value: 'view'},
		{key: 'access-group', value: 'create'},
		{key: 'access-group', value: 'assign-scope'},
		{key: PermissionScope_ServiceAccount.key, value: 'run'},
		{key: PermissionScope_Developer.key, value: 'run-actions'},
		{key: PermissionScope_Collection.key, value: 'upgrade'},
	];
}

export function permissionsAdminScopeEntries() {
	return permissionsAdminScopeValues().map(({key, value}) => permissionScopeId(key, value));
}

/**
 * The Permissions Admin scope values the stored group lacks. None when the group does not exist yet.
 * Example: a group stored before collection:upgrade existed lacks only that value.
 */
export function missingPermissionsAdminScopeValues(admin: {scopeEntries?: readonly UniqueId[]} | undefined) {
	if (!admin)
		return [];

	const held = new Set(admin.scopeEntries ?? []);
	return permissionsAdminScopeValues().filter(({key, value}) => !held.has(permissionScopeId(key, value)));
}

/** Permissions Admin must already exist and must not already hold run-actions. */
export function shouldStampDeveloperAdminGroups(
	admin: {scopeEntries?: readonly UniqueId[]} | undefined,
	runId: UniqueId,
): boolean {
	if (!admin)
		return false;

	return !admin.scopeEntries?.includes(runId);
}

/**
 * Ids come from the definition key (`group/<key>`), not the stored key.
 * A messaging admin group stores key `messaging` and is still included.
 */
export function developerAdminGroupIds(definitions: readonly {key: string}[]): UniqueId[] {
	return filterDuplicates([
		hashToUniqueId<GroupId>('group/permissions-admin'),
		hashToUniqueId<GroupId>('group/org-apex-admin'),
		...definitions
			.filter(def => def.key.endsWith('-admin'))
			.map(def => hashToUniqueId<GroupId>(`group/${def.key}`)),
	]);
}

/**
 * Keep declared group-to-group links and any member that is not a defined group.
 * A defined group that left memberKeys is dropped on the next ensure. A user stays.
 */
export function retainDeclaredGroupMembers(
	declaredMemberIds: readonly UniqueId[],
	existingMemberIds: readonly UniqueId[] | undefined,
	definedGroupIds: ReadonlySet<UniqueId>,
): UniqueId[] {
	const kept = (existingMemberIds ?? []).filter(id => !definedGroupIds.has(id));
	return filterDuplicates([...declaredMemberIds, ...kept]);
}

export function scopeEntriesForDefinedGroup(def: DeveloperAdminGroupDef) {
	const scopeEntries = def.scopes.map(({scope, value}) => permissionScopeId(scope.key, value));
	if (def.key.endsWith('-admin'))
		scopeEntries.push(developerRunActionsScopeId());

	return filterDuplicates(scopeEntries);
}

export function groupsMissingDeveloperRunActions<T extends { _id: UniqueId; scopeEntries?: readonly UniqueId[] }>(
	groups: readonly T[],
	adminGroupIds: ReadonlySet<UniqueId>,
	runId: UniqueId,
): T[] {
	return groups.filter(group => adminGroupIds.has(group._id) && !group.scopeEntries?.includes(runId));
}
