/*
 * One access group per scope value Permissions Admin holds.
 * Permissions Admin is a member of each, so an admin still reaches every scope.
 * A connection takes one group. Example: access-group:assign-scope, and not service-account:run.
 */

import {hashToUniqueId} from '@nu-art/db-api-shared';
import type {DatabaseDef_AccessGroup} from './_entity/access-group/types.js';
import {defineAccessGroup} from './group-definition.js';
import {
	PermissionScope_AccessGroup,
	PermissionScope_Collection,
	PermissionScope_Developer,
	PermissionScope_PermissionsUI,
	PermissionScope_ServiceAccount,
} from './permissions-scopes.js';

const adminScopes = [
	{scope: PermissionScope_PermissionsUI, value: 'view'},
	{scope: PermissionScope_AccessGroup, value: 'create'},
	{scope: PermissionScope_AccessGroup, value: 'assign-scope'},
	{scope: PermissionScope_ServiceAccount, value: 'run'},
	{scope: PermissionScope_Developer, value: 'run-actions'},
	{scope: PermissionScope_Collection, value: 'upgrade'},
] as const;

/** One group per scope value. Setup upserts these. Permissions Admin is a member of each. */
export const adminScopeAccessGroups = adminScopes.map(({scope, value}) => {
	const key = `${scope.key}:${value}`;
	return defineAccessGroup({
		key,
		label: key,
		memberKeys: ['permissions-admin'],
		scopes: [{scope, value}],
	});
});

export const AssignScopeGroupKey = `${PermissionScope_AccessGroup.key}:assign-scope`;

/** The group a caller holds to read and write access groups, and to grant membership. */
export const AssignScopeGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>(`group/${AssignScopeGroupKey}`);
