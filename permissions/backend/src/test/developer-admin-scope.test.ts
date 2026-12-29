/*
 * @nu-art/permissions-backend - Pure unit tests for the developer admin scope
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {hashToUniqueId} from '@nu-art/db-api-shared';
import {MemStorage} from '@nu-art/ts-common/mem-storage';
import {adminScopeAccessGroups, AssignScopeGroupId, definePermissionScope, getRegisteredGroupDefinitions, PermissionScope_Collection, PermissionScope_Developer, permissionScopeId} from '@nu-art/permissions-shared';
import {ModuleBE_PermissionsAssert} from '../main/modules/ModuleBE_PermissionsAssert.js';
import {MemKey_UserScopePermissions} from '../main/consts.js';
import {
	developerAdminGroupIds,
	developerRunActionsScopeId,
	groupsMissingDeveloperRunActions,
	missingPermissionsAdminScopeValues,
	permissionsAdminScopeEntries,
	permissionsAdminScopeValues,
	retainDeclaredGroupMembers,
	scopeEntriesForDefinedGroup,
	setupEnablerScopeEntries,
	shouldStampDeveloperAdminGroups,
} from '../main/developer-admin-scope.js';

const Scope_Messaging = definePermissionScope('developer-admin-scope-messaging', ['read', 'admin'] as const);
const runId = developerRunActionsScopeId();

describe('developer admin scope', () => {
	it('orders view below run-actions', () => {
		expect(PermissionScope_Developer.values).to.deep.equal(['view', 'run-actions']);
		expect(PermissionScope_Developer.values.indexOf('view')).to.be.lessThan(PermissionScope_Developer.values.indexOf('run-actions'));
	});

	it('grants view to a caller that holds run-actions', async () => {
		await new MemStorage().init(async () => {
			MemKey_UserScopePermissions.set(['developer:run-actions']);
			ModuleBE_PermissionsAssert.assertScopePermission(PermissionScope_Developer, 'view');
			ModuleBE_PermissionsAssert.assertScopePermission(PermissionScope_Developer, 'run-actions');
		});
	});

	it('rejects run-actions when the caller holds only view', async () => {
		await new MemStorage().init(async () => {
			MemKey_UserScopePermissions.set(['developer:view']);
			ModuleBE_PermissionsAssert.assertScopePermission(PermissionScope_Developer, 'view');
			try {
				ModuleBE_PermissionsAssert.assertScopePermission(PermissionScope_Developer, 'run-actions');
				expect.fail('expected 403');
			} catch (e: any) {
				expect(e.responseCode).to.equal(403);
			}
		});
	});

	it('puts run-actions on Permissions Admin and not the view value', () => {
		const entries = permissionsAdminScopeEntries();
		expect(entries).to.include(runId);
		expect(entries).to.not.include(permissionScopeId(PermissionScope_Developer.key, 'view'));
		expect(entries).to.include(permissionScopeId('permissions-ui', 'view'));
		expect(entries).to.include(permissionScopeId('access-group', 'create'));
		expect(entries).to.include(permissionScopeId('access-group', 'assign-scope'));
		expect(entries).to.include(permissionScopeId('service-account', 'run'));
	});

	it('login and register assert only what running setup needs, not the rest of the admin catalog', () => {
		expect(setupEnablerScopeEntries()).to.deep.equal([runId, permissionScopeId('service-account', 'run')]);
		expect(setupEnablerScopeEntries()).to.not.include(permissionScopeId(PermissionScope_Collection.key, 'upgrade'));
		expect(permissionsAdminScopeEntries().length).to.be.greaterThan(setupEnablerScopeEntries().length);
	});

	it('registers one group per Permissions Admin scope, with Permissions Admin as a member', () => {
		const keys = adminScopeAccessGroups.map(group => group.key);
		expect(keys).to.deep.equal([
			'permissions-ui:view',
			'access-group:create',
			'access-group:assign-scope',
			'service-account:run',
			'developer:run-actions',
			'collection:upgrade',
		]);
		const labels = adminScopeAccessGroups.map(group => group.label);
		expect(labels).to.deep.equal([
			'Permissions viewers',
			'Access group creators',
			'Access group assigners',
			'Service account runners',
			'Developer action runners',
			'Collection upgraders',
		]);
		for (const group of adminScopeAccessGroups) {
			expect(group.label).to.not.equal(group.key);
			expect(group.memberKeys).to.deep.equal(['permissions-admin']);
			expect(group.scopes).to.have.length(1);
			expect(getRegisteredGroupDefinitions().some(registered => registered.key === group.key)).to.equal(true);
		}
		expect(AssignScopeGroupId).to.equal(hashToUniqueId('group/access-group:assign-scope'));
	});

	it('puts collection:upgrade on Permissions Admin', () => {
		expect(permissionsAdminScopeEntries()).to.include(permissionScopeId(PermissionScope_Collection.key, 'upgrade'));
		expect(PermissionScope_Collection.values).to.deep.equal(['upgrade']);
	});

	it('lists the Permissions Admin scope values a stored group lacks', () => {
		const upgradeId = permissionScopeId(PermissionScope_Collection.key, 'upgrade');
		const withoutUpgrade = permissionsAdminScopeEntries().filter(id => id !== upgradeId);
		expect(missingPermissionsAdminScopeValues({scopeEntries: withoutUpgrade})).to.deep.equal([{key: 'collection', value: 'upgrade'}]);
		expect(missingPermissionsAdminScopeValues({scopeEntries: permissionsAdminScopeEntries()})).to.deep.equal([]);
		expect(missingPermissionsAdminScopeValues({})).to.deep.equal(permissionsAdminScopeValues());
		expect(missingPermissionsAdminScopeValues(undefined)).to.deep.equal([]);
	});

	describe('collection upgrade guard', () => {
		const expectForbidden = (scopes: string[], text: string) => new MemStorage().init(async () => {
			MemKey_UserScopePermissions.set(scopes);
			try {
				ModuleBE_PermissionsAssert.assertCollectionUpgrade();
			} catch (e: any) {
				expect(e.responseCode).to.equal(403);
				expect(String(e.message)).to.contain(text);
				return;
			}
			expect.fail('expected 403');
		});

		it('passes with collection:upgrade and service-account:run', async () => {
			await new MemStorage().init(async () => {
				MemKey_UserScopePermissions.set(['collection:upgrade', 'service-account:run']);
				ModuleBE_PermissionsAssert.assertCollectionUpgrade();
			});
		});

		it('refuses a caller with neither scope', () => expectForbidden([], 'collection'));

		it('refuses a caller with collection:upgrade only', () => expectForbidden(['collection:upgrade'], 'service-account'));

		it('refuses a caller with service-account:run only', () => expectForbidden(['service-account:run'], 'collection'));

		it('refuses a developer and permissions admin without collection:upgrade', () =>
			expectForbidden(['developer:run-actions', 'permissions-ui:view', 'access-group:assign-scope', 'service-account:run'], 'collection'));

		it('refuses a request with no loaded permissions', async () => {
			await new MemStorage().init(async () => {
				expect(() => ModuleBE_PermissionsAssert.assertCollectionUpgrade()).to.throw();
			});
		});
	});

	it('selects admin groups by definition key, including a group stored under a short key', () => {
		const ids = developerAdminGroupIds([
			{key: 'messaging-admin'},
			{key: 'messaging-read'},
			{key: 'permissions-admin'},
		]);
		expect(ids).to.include(hashToUniqueId('group/permissions-admin'));
		expect(ids).to.include(hashToUniqueId('group/org-apex-admin'));
		expect(ids).to.include(hashToUniqueId('group/messaging-admin'));
		expect(ids).to.not.include(hashToUniqueId('group/messaging-read'));
		expect(ids.filter(id => id === hashToUniqueId('group/permissions-admin'))).to.have.length(1);
	});

	it('adds run-actions to an admin group definition and leaves a reader group unchanged', () => {
		const adminEntries = scopeEntriesForDefinedGroup({
			key: 'messaging-admin',
			scopes: [{scope: Scope_Messaging, value: 'admin'}],
		});
		const readerEntries = scopeEntriesForDefinedGroup({
			key: 'messaging-read',
			scopes: [{scope: Scope_Messaging, value: 'read'}],
		});
		expect(adminEntries).to.include(permissionScopeId(Scope_Messaging.key, 'admin'));
		expect(adminEntries).to.include(runId);
		expect(readerEntries).to.deep.equal([permissionScopeId(Scope_Messaging.key, 'read')]);
	});

	it('does not stamp when Permissions Admin is missing or already holds run-actions', () => {
		expect(shouldStampDeveloperAdminGroups(undefined, runId)).to.equal(false);
		expect(shouldStampDeveloperAdminGroups({scopeEntries: [runId]}, runId)).to.equal(false);
		expect(shouldStampDeveloperAdminGroups({scopeEntries: []}, runId)).to.equal(true);
		expect(shouldStampDeveloperAdminGroups({}, runId)).to.equal(true);
	});

	it('patches an admin group that is stored under a short key and skips one that already has the scope', () => {
		const messagingAdminId = hashToUniqueId('group/messaging-admin');
		const readerId = hashToUniqueId('group/messaging-read');
		const adminIds = new Set(developerAdminGroupIds([{key: 'messaging-admin'}]));
		const dirty = groupsMissingDeveloperRunActions([
			{_id: messagingAdminId, key: 'messaging', scopeEntries: []},
			{_id: hashToUniqueId('group/permissions-admin'), key: 'permissions-admin', scopeEntries: [runId]},
			{_id: readerId, key: 'messaging-read', scopeEntries: []},
		], adminIds, runId);
		expect(dirty.map(group => group._id)).to.deep.equal([messagingAdminId]);
	});

	it('drops a defined group that is no longer declared and keeps a user', () => {
		const adminId = hashToUniqueId('group/messaging-admin');
		const writeId = hashToUniqueId('group/messaging-write');
		const deleteId = hashToUniqueId('group/messaging-delete');
		const userId = hashToUniqueId('account-user');
		const defined = new Set([adminId, writeId, deleteId]);

		expect(retainDeclaredGroupMembers([], [adminId, userId], defined)).to.deep.equal([userId]);
		expect(retainDeclaredGroupMembers([adminId], [adminId, userId], defined)).to.deep.equal([adminId, userId]);
		expect(retainDeclaredGroupMembers([adminId], [writeId], defined)).to.deep.equal([adminId]);
	});
});
