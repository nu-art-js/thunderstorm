/*
 * @nu-art/permissions-backend - A group's creator changes members, not scope entries
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {ApiException, type UniqueId} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage';
import {hashToUniqueId, stringToUniqueId} from '@nu-art/db-api-shared';
import {MemKey_AccountId} from '@nu-art/user-account-backend';
import type {DatabaseDef_AccessGroup, DocumentAccessInner} from '@nu-art/permissions-shared';
import {AccessGroup_DbKey, AccessScope_Self, definePermissionScope, PermissionScope_AccessGroup} from '@nu-art/permissions-shared';
import {MemKey_ServiceAccountId, MemKey_UserAccessIds} from '../main/consts.js';
import {wireDocumentAccess} from '../main/document-access-enforcement.js';
import {accessGroupCreateAccess, creatorPersonalGroupId} from '../main/access-group-stamp.js';
import {type AccessGroupGateRow, type AccessGroupGateScope, assertAccessGroupWriteAllowed, callerHoldsScope, ensureNativeMintCreatorMember, isNativeOwnerScopeMint} from '../main/access-group-update-gate.js';

const adminGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/permissions-admin');
const assignScopeGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/access-group:assign-scope');
const GateTestScope = definePermissionScope('access-group-gate-test', ['read', 'write'] as const);

const scopeRows: Record<string, AccessGroupGateScope> = {
	'scope-read': {_id: 'scope-read' as UniqueId, key: GateTestScope.key, value: 'read'},
	'scope-write': {_id: 'scope-write' as UniqueId, key: GateTestScope.key, value: 'write'},
	'w-prompts-creator': {_id: 'w-prompts-creator' as UniqueId, key: 'W/prompts', value: 'creator'},
	'w1-prompts-creator': {_id: 'w1-prompts-creator' as UniqueId, key: 'W1/prompts', value: 'creator'},
};
const loadScopes = async (ids: UniqueId[]) => ids.map(id => scopeRows[id]);

type PreWrite = (item: Record<string, unknown>, original?: Record<string, unknown>) => Promise<void> | void;

/** The document-access write check alone, as ModuleBE_AccessGroupDB runs it before its own gate. */
const documentWriteCheck = (): PreWrite => {
	const preWrites: PreWrite[] = [];
	const db = {
		dbDef: {dbKey: AccessGroup_DbKey},
		collection: {validateItem() {}},
		registerPreWriteInterceptor(fn: PreWrite) { preWrites.push(fn); },
		registerQueryInterceptor() {},
		registerPreDeleteInterceptor() {},
	};
	wireDocumentAccess(db as never, () => undefined, () => undefined);
	return preWrites.at(-1)!;
};

const expectForbidden = async (action: () => Promise<unknown>, text: string) => {
	try {
		await action();
		expect.fail('expected ApiException 403');
	} catch (e) {
		expect(e).to.be.instanceOf(ApiException);
		expect((e as ApiException).responseCode).to.equal(403);
		expect((e as ApiException).message).to.include(text);
	}
};

describe('access group owner gate', () => {
	const creatorAccountId = 'creator-account';
	const creatorGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(creatorAccountId);
	const groupId = 'team-group' as UniqueId;
	// A non-admin creator: access-group:create only, and a scope they hold themselves.
	const creator = {scopeEntries: ['access-group:create', `${GateTestScope.key}:write`], accessIds: [creatorGroupId]};

	it('stamps the creating person on readers, writers, deleters and owners, and keeps creators empty', async () => {
		await new MemStorage().init(async () => {
			MemKey_AccountId.set(creatorAccountId as never);
			const access = accessGroupCreateAccess(groupId, creatorPersonalGroupId());
			expect(access.readers).to.have.members([adminGroupId, assignScopeGroupId, creatorGroupId, groupId]);
			expect(access.writers).to.have.members([adminGroupId, assignScopeGroupId, creatorGroupId]);
			expect(access.deleters).to.have.members([adminGroupId, assignScopeGroupId, creatorGroupId]);
			expect(access.owners).to.have.members([adminGroupId, assignScopeGroupId, creatorGroupId]);
		});
	});

	it('keeps the permissions-admin stamp for a system create inside a person\'s request', async () => {
		await new MemStorage().init(async () => {
			MemKey_AccountId.set(creatorAccountId as never);
			await new MemStorage().init(async () => {
				MemKey_ServiceAccountId.set('bootstrap-admin');
				expect(accessGroupCreateAccess(groupId, creatorPersonalGroupId())).to.deep.equal({
					readers: [adminGroupId, assignScopeGroupId, groupId],
					writers: [adminGroupId, assignScopeGroupId],
					deleters: [],
					owners: [],
				});
			});
		});
	});

	it('lets a non-admin creator change members', async () => {
		const preWrite = documentWriteCheck();
		await new MemStorage().init(async () => {
			MemKey_AccountId.set(creatorAccountId as never);
			MemKey_UserAccessIds.set({[AccessScope_Self]: [creatorGroupId]});
			const original = {_id: groupId, key: 'team', type: 'custom', label: 'Team', members: [], scopeEntries: [] as UniqueId[], __access: accessGroupCreateAccess(groupId, creatorPersonalGroupId())};
			const next: AccessGroupGateRow & {_id: UniqueId; label: string; members: UniqueId[]; __access?: DocumentAccessInner} = {...original, label: 'Team A', members: ['someone' as UniqueId]};

			await preWrite(next, original);
			await assertAccessGroupWriteAllowed(original, next, creator, loadScopes);
			expect(next.__access?.owners).to.include(creatorGroupId);
		});
	});

	it('refuses the same creator adding a scope entry without access-group:assign-scope', async () => {
		const original = {key: 'team', type: 'custom', scopeEntries: [] as UniqueId[]};
		await expectForbidden(
			() => assertAccessGroupWriteAllowed(original, {...original, scopeEntries: ['scope-read' as UniqueId]}, creator, loadScopes),
			'access-group:assign-scope');
	});

	it('refuses removing a scope entry without access-group:assign-scope', async () => {
		const original = {key: 'team', type: 'custom', scopeEntries: ['scope-read' as UniqueId]};
		await expectForbidden(
			() => assertAccessGroupWriteAllowed(original, {...original, scopeEntries: []}, creator, loadScopes),
			'access-group:assign-scope');
	});

	it('refuses assign-scope adding a scope the caller does not hold', async () => {
		const assigner = {scopeEntries: ['access-group:assign-scope', `${GateTestScope.key}:read`], accessIds: [creatorGroupId]};
		const original = {key: 'team', type: 'custom', scopeEntries: [] as UniqueId[]};
		await expectForbidden(
			() => assertAccessGroupWriteAllowed(original, {...original, scopeEntries: ['scope-write' as UniqueId]}, assigner, loadScopes),
			`${GateTestScope.key}:write`);
	});

	it('lets assign-scope add a scope the caller already holds', async () => {
		const assigner = {scopeEntries: ['access-group:assign-scope', `${GateTestScope.key}:write`], accessIds: [creatorGroupId]};
		const original = {key: 'team', type: 'custom', scopeEntries: [] as UniqueId[]};
		await assertAccessGroupWriteAllowed(original, {...original, scopeEntries: ['scope-read' as UniqueId, 'scope-write' as UniqueId]}, assigner, loadScopes);
	});

	it('refuses a key or type change unless the caller holds the permissions-admin group', async () => {
		const original = {key: 'team', type: 'custom', scopeEntries: [] as UniqueId[]};
		await expectForbidden(() => assertAccessGroupWriteAllowed(original, {...original, key: 'other'}, creator, loadScopes), 'key or type');
		await expectForbidden(() => assertAccessGroupWriteAllowed(original, {...original, type: 'entity'}, creator, loadScopes), 'key or type');

		const admin = {scopeEntries: [], accessIds: [creatorGroupId, adminGroupId]};
		await assertAccessGroupWriteAllowed(original, {...original, key: 'other'}, admin, loadScopes);
	});

	it('treats access-group:assign-scope as holding access-group:create', () => {
		expect(PermissionScope_AccessGroup.values).to.deep.equal(['create', 'assign-scope']);
		expect(callerHoldsScope(['access-group:assign-scope'], PermissionScope_AccessGroup.key, 'create')).to.equal(true);
		expect(callerHoldsScope(['access-group:create'], PermissionScope_AccessGroup.key, 'assign-scope')).to.equal(false);
	});

	it('lets a person create writers with an unregistered owner scope they do not hold', async () => {
		const created = {key: 'W/prompts:writers', type: 'custom', scopeEntries: ['w-prompts-creator' as UniqueId]};
		expect(isNativeOwnerScopeMint(undefined, created, [scopeRows['w-prompts-creator']])).to.equal(true);
		await assertAccessGroupWriteAllowed(undefined, created, creator, loadScopes);
	});

	it('refuses a registered stem-matched scope on create without assign-scope', async () => {
		const created = {key: `${GateTestScope.key}:writers`, type: 'custom', scopeEntries: ['scope-write' as UniqueId]};
		expect(isNativeOwnerScopeMint(undefined, created, [scopeRows['scope-write']])).to.equal(false);
		await expectForbidden(
			() => assertAccessGroupWriteAllowed(undefined, created, creator, loadScopes),
			'access-group:assign-scope');
	});

	it('refuses adding an unregistered owner scope on update without assign-scope', async () => {
		const original = {key: 'W/prompts:writers', type: 'custom', scopeEntries: [] as UniqueId[]};
		await expectForbidden(
			() => assertAccessGroupWriteAllowed(original, {...original, scopeEntries: ['w-prompts-creator' as UniqueId]}, creator, loadScopes),
			'access-group:assign-scope');
	});

	it('refuses an unregistered scope whose stem is not this group', async () => {
		const created = {key: 'W2/prompts:writers', type: 'custom', scopeEntries: ['w1-prompts-creator' as UniqueId]};
		expect(isNativeOwnerScopeMint(undefined, created, [scopeRows['w1-prompts-creator']])).to.equal(false);
		await expectForbidden(
			() => assertAccessGroupWriteAllowed(undefined, created, creator, loadScopes),
			'access-group:assign-scope');
	});

	it('puts the creating person in members on native mint when they were omitted', () => {
		const instance = {key: 'W/prompts:writers', type: 'custom', scopeEntries: ['w-prompts-creator' as UniqueId], members: [] as UniqueId[]};
		ensureNativeMintCreatorMember(undefined, instance, [scopeRows['w-prompts-creator']], creatorGroupId);
		expect(instance.members).to.deep.equal([creatorGroupId]);
		ensureNativeMintCreatorMember(undefined, instance, [scopeRows['w-prompts-creator']], creatorGroupId);
		expect(instance.members).to.deep.equal([creatorGroupId]);
	});

	it('does not add a member on native mint for a system create', () => {
		const instance = {key: 'W/prompts:writers', type: 'custom', scopeEntries: ['w-prompts-creator' as UniqueId], members: [] as UniqueId[]};
		ensureNativeMintCreatorMember(undefined, instance, [scopeRows['w-prompts-creator']], undefined);
		expect(instance.members).to.deep.equal([]);
	});
});
