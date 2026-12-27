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
	{scope: PermissionScope_PermissionsUI, value: 'view', label: 'Permissions viewers'},
	{scope: PermissionScope_AccessGroup, value: 'create', label: 'Access group creators'},
	{scope: PermissionScope_AccessGroup, value: 'assign-scope', label: 'Access group assigners'},
	{scope: PermissionScope_ServiceAccount, value: 'run', label: 'Service account runners'},
	{scope: PermissionScope_Developer, value: 'run-actions', label: 'Developer action runners'},
	{scope: PermissionScope_Collection, value: 'upgrade', label: 'Collection upgraders'},
] as const;

/**
 * One group per scope value. The key stays the scope string, because the group id is hashed from it.
 * The label is the name a person sees. Setup upserts these. Permissions Admin is a member of each.
 */
export const adminScopeAccessGroups = adminScopes.map(({scope, value, label}) => {
	const key = `${scope.key}:${value}`;
	return defineAccessGroup({
		key,
		label,
		memberKeys: ['permissions-admin'],
		scopes: [{scope, value}],
	});
});

export const AssignScopeGroupKey = `${PermissionScope_AccessGroup.key}:assign-scope`;

/** The group a caller holds to read and write access groups, and to grant membership. */
export const AssignScopeGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>(`group/${AssignScopeGroupKey}`);
