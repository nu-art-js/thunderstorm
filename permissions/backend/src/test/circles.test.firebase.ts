/*
 * @nu-art/permissions-backend - Circles and reader shares
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {generateHex, Module, type UniqueId} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {MemKey_AccountId, ModuleBE_AccountDB} from '@nu-art/user-account-backend';
import type {DatabaseDef_Account} from '@nu-art/user-account-shared';
import {
	AccessScope_Self,
	Circle_DbKey,
	circleGroupId,
	circleOwnerGroupId,
	type DatabaseDef_Circle,
	type DatabaseDef_UserPermissions,
	personalGroupIdOf,
} from '@nu-art/permissions-shared';
import {DefaultStormTestConfig_Permissions} from './utils/helpers.js';
import {MemKey_ServiceAccountId, MemKey_UserAccessIds, MemKey_UserScopePermissions} from '../main/consts.js';
import {ModuleBE_AccessGroupDB} from '../main/_entity/access-group/ModuleBE_AccessGroupDB.js';
import {ModuleBE_UserPermissionsDB} from '../main/_entity/user-permissions/ModuleBE_UserPermissionsDB.js';
import {ModuleBE_Permissions, ServiceAccountId_Bootstrap} from '../main/modules/ModuleBE_Permissions.js';
import {ModuleBE_Circles} from '../main/_entity/circle/ModuleBE_Circles.js';
import {ModuleBE_CircleDB} from '../main/_entity/circle/ModuleBE_CircleDB.js';
import {ModuleBE_CircleMemberDB} from '../main/_entity/circle/ModuleBE_CircleMemberDB.js';
import type {CircleMembershipEvent, OnCircleJoining, OnCircleLeaving} from '../main/_entity/circle/circle-events.js';
import type {OnReaderRemoving, ReaderRemovingEvent} from '../main/document-share-events.js';
import type {AccountAccessChange, OnAccountAccessChanged} from '../main/access-change-events.js';
import {callerAccessChangedAt, MemKey_UserAccessChangedAt} from '../main/consts.js';

const TEST_MONGO_DB = 'permissions-circles-test';
const DEFAULT_MONGO_PORT = 27019;
const TestServiceAccount = 'circles-test-sa';

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

function resolveMongoUrl(): string {
	const host = process.env.MONGODB_EMULATOR_HOST ?? `localhost:${DEFAULT_MONGO_PORT}`;
	process.env.MONGODB_EMULATOR_HOST ??= host;
	return `mongodb://${host}`;
}

type LeavingRecord = CircleMembershipEvent & { rowExisted: boolean };
type ReaderRecord = ReaderRemovingEvent & { stillReaders: boolean };

/** Records every circle and share event, with what the stored row looked like at that moment. */
class TestListener_Class
	extends Module
	implements OnCircleJoining, OnCircleLeaving, OnReaderRemoving, OnAccountAccessChanged {

	joining: CircleMembershipEvent[] = [];
	leaving: LeavingRecord[] = [];
	readerRemoving: ReaderRecord[] = [];
	accessChanges: AccountAccessChange[] = [];
	failJoining = false;

	async __onAccountAccessChanged(change: AccountAccessChange) {
		this.accessChanges.push(change);
	}

	async __onCircleJoining(event: CircleMembershipEvent) {
		if (this.failJoining)
			throw new Error('join refused by listener');

		this.joining.push(event);
	}

	async __onCircleLeaving(event: CircleMembershipEvent) {
		const rows = await ModuleBE_CircleMemberDB.query.unManipulatedQuery({where: {circleId: event.circleId, accountId: event.accountId}});
		this.leaving.push({...event, rowExisted: rows.length > 0});
	}

	async __onReaderRemoving(event: ReaderRemovingEvent) {
		const row = await ModuleBE_CircleDB.query.uniqueUnmanipulated(stringToUniqueId<DatabaseDef_Circle['dbKey']>(event.id)) as any;
		const readers: string[] = row?.__access?.readers ?? [];
		this.readerRemoving.push({...event, stillReaders: event.groupIds.every(id => readers.includes(id))});
	}

	reset() {
		this.joining = [];
		this.leaving = [];
		this.readerRemoving = [];
		this.accessChanges = [];
		this.failJoining = false;
	}
}

const TestListener = new TestListener_Class();

const StormTest_Circles: StormTestInput = {
	modules: [
		ModuleBE_Firebase,
		...DefaultStormTestConfig_Permissions.modules,
		TestListener,
	],
	config: {
		...DefaultStormTestConfig_Permissions.config,
		ModuleBE_Firebase: {
			mongo: {
				mongoUrl: resolveMongoUrl(),
				params: {directConnection: 'true', replicaSet: 'rs0'},
			},
		},
		ModuleBE_Permissions: {
			serviceAccounts: {
				[ServiceAccountId_Bootstrap]: {scopes: ['permissions-ui:view', 'access-group:create', 'service-account:run'], enabled: true, systemOnly: true},
				[TestServiceAccount]: {scopes: [], enabled: true, systemOnly: false},
			},
		},
		ModuleBE_Circles: {inviteSigner: {secretKey: 'circles-test-invite', projectId: 'circles-test'}},
	},
};

// --- helpers ---

const asBootstrap = <R>(action: () => Promise<R>) => ModuleBE_Permissions.runAsServiceAccount(ServiceAccountId_Bootstrap, action);

/** A fresh request context for `accountId`, loaded the way the account and permissions middlewares load it. */
const asUser = async <R>(accountId: UniqueId, action: () => Promise<R>): Promise<R> => {
	const row = await ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(accountId));
	return new MemStorage().init(async () => {
		MemKey_AccountId.set(stringToUniqueId<DatabaseDef_Account['dbKey']>(accountId));
		MemKey_UserScopePermissions.set(row?.scopeEntries ?? []);
		MemKey_UserAccessIds.set(row?.accessIds ?? {[AccessScope_Self]: [personalGroupIdOf(accountId)]});
		return action();
	}, null);
};

const newAccount = async (label: string, type: 'user' | 'service' = 'user'): Promise<UniqueId> => asBootstrap(async () => {
	const account = await ModuleBE_AccountDB.impl.create({email: `circles-${label}-${generateHex(8)}@test.local`, type});
	await ModuleBE_Permissions.ensureAccountPermissionIdentity(account);
	await ModuleBE_Permissions.recomputePermissionsForUsers([account._id]);
	return account._id;
});

const expectRejected = async (action: () => Promise<unknown>, message?: string) => {
	let error: any;
	try {
		await action();
	} catch (e: any) {
		error = e;
	}
	expect(error, 'expected the call to fail').to.not.equal(undefined);
	if (message)
		expect(String(error?.message ?? error)).to.include(message);
};

const setup = async () => {
	TestListener.reset();
	(ModuleBE_Circles.getInviteJwtHandler() as any)['secret'].get = async () => ['circles-test-secret'];
	await asBootstrap(() => ModuleBE_Permissions.ensureDefinedGroups());
};

const circleOf = (circleId: UniqueId) => stringToUniqueId<DatabaseDef_Circle['dbKey']>(circleId);
const readCircle = (accountId: UniqueId, circleId: UniqueId) => asUser(accountId, () => ModuleBE_CircleDB.query.unique(circleOf(circleId)));
const groupOf = (groupId: UniqueId) => asBootstrap(() => ModuleBE_AccessGroupDB.query.unique(groupId as any));

const createCircle = (owner: UniqueId, label = 'circle', card?: Record<string, unknown>) => asUser(owner, () => ModuleBE_Circles.createCircle(owner, label, card));

const invite = (owner: UniqueId, circleId: UniqueId, ttlMs = 60_000, maxUses = 1) => asUser(owner, () => ModuleBE_Circles.createInvite(circleId, ttlMs, maxUses));

const join = async (owner: UniqueId, circleId: UniqueId, member: UniqueId, card?: Record<string, unknown>) => {
	const {token} = await invite(owner, circleId);
	return asUser(member, () => ModuleBE_Circles.acceptInvite(member, token, card));
};

const memberRow = (circleId: UniqueId, accountId: UniqueId) => asBootstrap(async () => (await ModuleBE_CircleMemberDB.query.where({circleId, accountId}))[0]);

// --- tests ---

describe('Circles', () => {
	it('create circle: owner row, circle group and owner group exist; the owner reads the circle', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const owner = await newAccount('owner');
			const circleId = await createCircle(owner, 'Family', {name: 'Owner'});

			const ownerRow = await memberRow(circleId, owner);
			expect(ownerRow?.card).to.deep.equal({name: 'Owner'});
			expect((await groupOf(circleGroupId(circleId)))?.members).to.deep.equal([personalGroupIdOf(owner)]);
			expect((await groupOf(circleOwnerGroupId(circleId)))?.members).to.deep.equal([personalGroupIdOf(owner)]);
			expect((await readCircle(owner, circleId))?.label).to.equal('Family');
		});
	});

	it('invite, preview, accept: membership and reads; single use; expired, revoked, service accounts and generic creates are refused', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const owner = await newAccount('owner');
			const member = await newAccount('member');
			const late = await newAccount('late');
			const circleId = await createCircle(owner, 'Friends', {name: 'Owner'});

			const {token, inviteId} = await invite(owner, circleId);
			const preview = await asUser(member, () => ModuleBE_Circles.invitePreview(token));
			expect(preview).to.deep.equal({circleId, label: 'Friends', memberCount: 1, ownerCards: [{name: 'Owner'}]});
			expect(await readCircle(member, circleId)).to.equal(undefined);

			await asUser(member, () => ModuleBE_Circles.acceptInvite(member, token, {name: 'Member'}));
			expect(TestListener.joining).to.deep.equal([{circleId, accountId: member}]);
			const row = await memberRow(circleId, member);
			expect(row?.inviteId).to.equal(inviteId);
			expect((await groupOf(circleGroupId(circleId)))?.members).to.include(personalGroupIdOf(member));
			expect((await readCircle(member, circleId))?.label).to.equal('Friends');
			const visibleRows = await asUser(member, () => ModuleBE_CircleMemberDB.query.where({circleId}));
			expect(visibleRows.map(visible => visible.accountId).sort()).to.deep.equal([owner, member].sort());

			// maxUses = 1
			await expectRejected(() => asUser(late, () => ModuleBE_Circles.acceptInvite(late, token)), 'no uses left');

			// expired
			const expired = await invite(owner, circleId, 1);
			await new Promise(resolve => setTimeout(resolve, 20));
			await expectRejected(() => asUser(late, () => ModuleBE_Circles.acceptInvite(late, expired.token)));

			// revoked
			const revoked = await invite(owner, circleId);
			await asUser(owner, () => ModuleBE_Circles.revokeInvite(circleId, revoked.inviteId));
			await expectRejected(() => asUser(late, () => ModuleBE_Circles.acceptInvite(late, revoked.token)), 'revoked');

			// a failing joining listener aborts
			const refused = await invite(owner, circleId);
			TestListener.failJoining = true;
			await expectRejected(() => asUser(late, () => ModuleBE_Circles.acceptInvite(late, refused.token)), 'join refused');
			TestListener.failJoining = false;
			expect(await memberRow(circleId, late)).to.equal(undefined);

			// service accounts cannot accept
			const forService = await invite(owner, circleId);
			await expectRejected(() => ModuleBE_Permissions.runAsServiceAccount(TestServiceAccount, () => ModuleBE_Circles.acceptInvite(late, forService.token)), 'service account');
			const serviceAccount = await newAccount('service', 'service');
			await expectRejected(() => asUser(serviceAccount, () => ModuleBE_Circles.acceptInvite(serviceAccount, forService.token)), 'human');

			// a tampered token fails
			await expectRejected(() => asUser(late, () => ModuleBE_Circles.acceptInvite(late, `${forService.token}x`)), 'Invalid');

			// the generic CRUD create path is refused for member rows and circles
			await expectRejected(() => asUser(late, () => ModuleBE_CircleMemberDB.create.item({circleId, accountId: late, joinedAt: Date.now()})), 'accepting an invite');
			await expectRejected(() => asUser(late, () => ModuleBE_CircleDB.create.item({label: 'x', invites: []})), 'create-circle');
		});
	});

	it('card edits: own card ok; a fixed field or another member\'s card refused', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const owner = await newAccount('owner');
			const member = await newAccount('member');
			const other = await newAccount('other');
			const circleId = await createCircle(owner);
			await join(owner, circleId, member, {name: 'M'});
			await join(owner, circleId, other, {name: 'O'});

			const own = (await memberRow(circleId, member))!;
			await asUser(member, () => ModuleBE_CircleMemberDB.set.item({...own, card: {name: 'M2'}}));
			expect((await memberRow(circleId, member))?.card).to.deep.equal({name: 'M2'});

			const ownNow = (await memberRow(circleId, member))!;
			await expectRejected(() => asUser(member, () => ModuleBE_CircleMemberDB.set.item({...ownNow, joinedAt: 1})), 'cannot change');

			const others = (await memberRow(circleId, other))!;
			await expectRejected(() => asUser(member, () => ModuleBE_CircleMemberDB.set.item({...others, card: {name: 'hacked'}})));
			expect((await memberRow(circleId, other))?.card).to.deep.equal({name: 'O'});
		});
	});

	it('leave, removal, and handing the circle over', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const owner = await newAccount('owner');
			const leaver = await newAccount('leaver');
			const removed = await newAccount('removed');
			const heir = await newAccount('heir');
			const circleId = await createCircle(owner);
			await join(owner, circleId, leaver);
			await join(owner, circleId, removed);
			await join(owner, circleId, heir);

			// leave: own row, event first
			const leaverRow = (await memberRow(circleId, leaver))!;
			await asUser(leaver, () => ModuleBE_CircleMemberDB.delete.unique(leaverRow._id));
			expect(TestListener.leaving).to.deep.equal([{circleId, accountId: leaver, rowExisted: true}]);
			expect(await memberRow(circleId, leaver)).to.equal(undefined);
			expect((await groupOf(circleGroupId(circleId)))?.members).to.not.include(personalGroupIdOf(leaver));
			expect(await readCircle(leaver, circleId)).to.equal(undefined);

			// a member cannot remove another member
			const removedRow = (await memberRow(circleId, removed))!;
			await expectRejected(() => asUser(heir, () => ModuleBE_CircleMemberDB.delete.unique(removedRow._id)));

			// removal by the owner
			await asUser(owner, () => ModuleBE_CircleMemberDB.delete.unique(removedRow._id));
			expect(TestListener.leaving[1]).to.deep.equal({circleId, accountId: removed, rowExisted: true});
			expect(await readCircle(removed, circleId)).to.equal(undefined);

			// the last owner cannot leave
			const ownerRow = (await memberRow(circleId, owner))!;
			await expectRejected(() => asUser(owner, () => ModuleBE_CircleMemberDB.delete.unique(ownerRow._id)), 'needs an owner');

			// hand over: a second owner, then the first leaves
			await expectRejected(() => asUser(heir, () => ModuleBE_Circles.addOwner(circleId, heir)), 'owner');
			await expectRejected(() => asUser(owner, () => ModuleBE_Circles.addOwner(circleId, leaver)), 'must be a member');
			await asUser(owner, () => ModuleBE_Circles.addOwner(circleId, heir));
			await asUser(owner, () => ModuleBE_CircleMemberDB.delete.unique(ownerRow._id));
			expect(await asUser(heir, () => ModuleBE_Circles.listOwners(circleId))).to.deep.equal([heir]);
			expect(await readCircle(owner, circleId)).to.equal(undefined);
			await asUser(heir, () => ModuleBE_Circles.createInvite(circleId, 60_000));
			await expectRejected(() => asUser(owner, () => ModuleBE_Circles.createInvite(circleId, 60_000)), 'owner');
		});
	});

	it('two owners: either invites and removes, one stops being an owner, and the last cannot', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const ada = await newAccount('ada');
			const bob = await newAccount('bob');
			const guest = await newAccount('guest');
			const outsider = await newAccount('outsider');
			const circleId = await createCircle(ada, 'Two', {name: 'Ada'});
			await join(ada, circleId, bob, {name: 'Bob'});
			await asUser(ada, () => ModuleBE_Circles.addOwner(circleId, bob));

			expect((await asUser(ada, () => ModuleBE_Circles.listOwners(circleId))).sort()).to.deep.equal([ada, bob].sort());
			await expectRejected(() => asUser(outsider, () => ModuleBE_Circles.listOwners(circleId)), 'not found');

			await join(bob, circleId, guest);
			expect(await asUser(guest, () => ModuleBE_Circles.listOwners(circleId))).to.have.members([ada, bob]);
			await expectRejected(() => asUser(guest, () => ModuleBE_Circles.removeOwner(circleId, ada)), 'owner');
			const guestRow = (await memberRow(circleId, guest))!;
			await asUser(bob, () => ModuleBE_CircleMemberDB.delete.unique(guestRow._id));

			await asUser(bob, () => ModuleBE_Circles.removeOwner(circleId, ada));
			expect((await readCircle(ada, circleId))?.label, 'a former owner stays a member').to.equal('Two');
			await expectRejected(() => asUser(ada, () => ModuleBE_Circles.createInvite(circleId, 60_000)), 'owner');
			await expectRejected(() => asUser(bob, () => ModuleBE_Circles.removeOwner(circleId, bob)), 'needs an owner');
			expect((await groupOf(circleOwnerGroupId(circleId)))?.members).to.deep.equal([bob]);
		});
	});

	it('two owners who leave at the same moment never leave the circle without an owner', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const ada = await newAccount('ada');
			const bob = await newAccount('bob');
			const stays = await newAccount('stays');
			for (let round = 0; round < 5; round++) {
				const circleId = await createCircle(ada, `Race ${round}`);
				await join(ada, circleId, bob);
				await join(ada, circleId, stays);
				await asUser(ada, () => ModuleBE_Circles.addOwner(circleId, bob));
				const rows = [(await memberRow(circleId, ada))!, (await memberRow(circleId, bob))!];
				const results = await Promise.allSettled(rows.map(row => asUser(row.accountId, () => ModuleBE_CircleMemberDB.delete.unique(row._id))));
				expect(results.filter(result => result.status === 'fulfilled')).to.have.length(1);

				const left = (await asUser(stays, () => ModuleBE_Circles.listOwners(circleId)));
				expect(left).to.have.length(1);
				expect(await memberRow(circleId, left[0]), 'the owner is still a member').to.not.equal(undefined);

			}

			const circleId = await createCircle(ada, 'Race remove');
			await join(ada, circleId, bob);
			await asUser(ada, () => ModuleBE_Circles.addOwner(circleId, bob));
			const removals = await Promise.allSettled([
				asUser(ada, () => ModuleBE_Circles.removeOwner(circleId, bob)),
				asUser(bob, () => ModuleBE_Circles.removeOwner(circleId, ada)),
			]);
			expect(removals.filter(result => result.status === 'fulfilled')).to.have.length(1);
			expect((await groupOf(circleOwnerGroupId(circleId)))?.members).to.have.length(1);
		});
	});

	it('the person creates the groups themselves, and keeps no personal hold on them', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const owner = await newAccount('owner');
			const seen: (string | undefined)[] = [];
			ModuleBE_AccessGroupDB.registerPreWriteInterceptor(async (item, original) => {
				if (!original && item.type === 'circle')
					seen.push(MemKey_ServiceAccountId.peak());
			});
			const circleId = await createCircle(owner);
			expect(seen).to.deep.equal([undefined, undefined]);
			for (const groupId of [circleGroupId(circleId), circleOwnerGroupId(circleId)]) {
				const {__access} = (await ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(groupId)) as any;
				expect([...__access.readers, ...__access.writers, ...__access.deleters, ...__access.owners]).to.not.include(personalGroupIdOf(owner));
			}
		});
	});

	it('a circle stored with a single owner keeps that owner and loses the old fields on its next save', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const owner = await newAccount('owner');
			const member = await newAccount('member');
			const circleId = await createCircle(owner, 'Old');
			await join(owner, circleId, member);
			await ModuleBE_CircleDB.asMongoCollection().mongoCollection.updateOne({_id: circleId} as any, {$set: {_v: '1.0.0', ownerAccountId: owner}} as any);
			await ModuleBE_CircleMemberDB.asMongoCollection().mongoCollection.updateMany({circleId} as any, {$set: {_v: '1.0.0', role: 'member'}} as any);

			await asUser(owner, () => ModuleBE_Circles.createInvite(circleId, 60_000));
			await asUser(owner, () => ModuleBE_Circles.addOwner(circleId, member));
			expect(await ModuleBE_CircleDB.query.uniqueUnmanipulated(circleOf(circleId))).to.not.have.property('ownerAccountId');
			expect(await memberRow(circleId, member)).to.not.have.property('role');
			expect(await asUser(member, () => ModuleBE_Circles.listOwners(circleId))).to.have.members([owner, member]);
		});
	});

	it('delete circle: an event per member, rows and groups gone', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const owner = await newAccount('owner');
			const first = await newAccount('first');
			const second = await newAccount('second');
			const keepId = await createCircle(owner, 'keep');
			const circleId = await createCircle(owner, 'doomed');
			await join(owner, circleId, first);
			await join(owner, circleId, second);

			await expectRejected(() => asUser(first, () => ModuleBE_Circles.deleteCircle(circleId)), 'owner');
			await expectRejected(() => asUser(owner, () => ModuleBE_CircleDB.delete.unique(circleOf(circleId))), 'delete-circle');

			// The groups name nobody who may delete them, so neither a member nor the owner can take them away on their own.
			for (const person of [first, owner])
				await expectRejected(() => asUser(person, () => ModuleBE_AccessGroupDB.delete.unique(circleGroupId(circleId))), 'access');

			await asUser(owner, () => ModuleBE_Circles.deleteCircle(circleId));
			expect(TestListener.leaving.map(event => event.accountId).sort()).to.deep.equal([owner, first, second].sort());
			expect(TestListener.leaving.every(event => event.circleId === circleId && event.rowExisted)).to.equal(true);
			expect(await ModuleBE_CircleMemberDB.query.unManipulatedQuery({where: {circleId}})).to.deep.equal([]);
			expect(await ModuleBE_CircleDB.query.uniqueUnmanipulated(circleOf(circleId))).to.not.exist;
			expect(await groupOf(circleGroupId(circleId))).to.not.exist;
			expect(await groupOf(circleOwnerGroupId(circleId))).to.not.exist;
			expect((await readCircle(owner, keepId))?.label).to.equal('keep');
		});
	});
});

describe('Account deletion', () => {
	it('removes the personal group and the permissions row', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const accountId = await newAccount('leaver');
			const permissionsId = stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(accountId);
			expect(await ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(permissionsId)).to.exist;

			await ModuleBE_Permissions.__onAccountDeleted({_id: accountId} as DatabaseDef_Account['dbType']);
			expect(await groupOf(personalGroupIdOf(accountId))).to.not.exist;
			expect(await ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(permissionsId)).to.not.exist;
		});
	});
});

describe('Reader shares', () => {
	it('share with a circle, unshare, leave the circle; non-writers, other service accounts and the system context are refused', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const owner = await newAccount('owner');
			const member = await newAccount('member');
			const circleA = await createCircle(owner, 'A');
			const rowId = await createCircle(owner, 'shared-row');
			await join(owner, circleA, member);
			expect(await readCircle(member, rowId)).to.equal(undefined);

			// share with circle A: its member reads the row
			await asUser(owner, () => ModuleBE_Permissions.shareReader(Circle_DbKey, rowId, circleGroupId(circleA)));
			expect((await readCircle(member, rowId))?.label).to.equal('shared-row');

			// unshare: event before the pull, then no read
			await asUser(owner, () => ModuleBE_Permissions.unshareReader(Circle_DbKey, rowId, circleGroupId(circleA)));
			expect(TestListener.readerRemoving).to.deep.equal([{dbKey: Circle_DbKey, id: rowId, groupIds: [circleGroupId(circleA)], stillReaders: true}]);
			expect(await readCircle(member, rowId)).to.equal(undefined);

			// a member drops a shared row by leaving the circle; the row's readers stay as the owner set them
			await asUser(owner, () => ModuleBE_Permissions.shareReader(Circle_DbKey, rowId, circleGroupId(circleA)));
			expect((await readCircle(member, rowId))?.label).to.equal('shared-row');
			const readersBefore: string[] = ((await ModuleBE_CircleDB.query.uniqueUnmanipulated(circleOf(rowId))) as any).__access.readers;
			const memberRowA = (await memberRow(circleA, member))!;
			await asUser(member, () => ModuleBE_CircleMemberDB.delete.unique(memberRowA._id));
			expect(await readCircle(member, rowId)).to.equal(undefined);
			const readersAfter: string[] = ((await ModuleBE_CircleDB.query.uniqueUnmanipulated(circleOf(rowId))) as any).__access.readers;
			expect(readersAfter).to.deep.equal(readersBefore);

			// a reader that does not write the row cannot share it
			await join(owner, circleA, member);
			expect((await readCircle(member, rowId))?.label).to.equal('shared-row');
			await expectRejected(() => asUser(member, () => ModuleBE_Permissions.shareReader(Circle_DbKey, rowId, personalGroupIdOf(member))), 'Write access required');

			// the app's approver can refuse a target
			ModuleBE_Permissions.setShareTargetApprover(request => request.groupId !== personalGroupIdOf(member));
			try {
				await expectRejected(() => asUser(owner, () => ModuleBE_Permissions.shareReader(Circle_DbKey, rowId, personalGroupIdOf(member))), 'refused');
			} finally {
				ModuleBE_Permissions.setShareTargetApprover(() => true);
			}

			// another service account: no share through either API
			await expectRejected(() => ModuleBE_Permissions.runAsServiceAccount(TestServiceAccount, () => ModuleBE_Permissions.shareReader(Circle_DbKey, rowId, personalGroupIdOf(member))));
			await expectRejected(() => ModuleBE_Permissions.runAsServiceAccount(TestServiceAccount, () => ModuleBE_Permissions.share(Circle_DbKey, rowId, {readers: [personalGroupIdOf(member)]})));

			// never in the system context
			await expectRejected(() => asBootstrap(() => ModuleBE_Permissions.shareReader(Circle_DbKey, rowId, personalGroupIdOf(member))), 'system context');
		});
	});
});

describe('Access change stamps', () => {
	const stampsOf = (accountId: UniqueId) => ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(accountId));
	const updatedOf = async (rowId: UniqueId) => ((await ModuleBE_CircleDB.query.uniqueUnmanipulated(circleOf(rowId))) as any).__updated as number;

	it('sharing and unsharing a row stamps its collection for the circle; leaving the circle stamps the leaver\'s access', async () => {
		await stormTester(StormTest_Circles, async () => {
			await setup();
			const owner = await newAccount('owner');
			const member = await newAccount('member');
			const outsider = await newAccount('outsider');
			const circleA = await createCircle(owner, 'A');
			const rowId = await createCircle(owner, 'shared-row');
			await join(owner, circleA, member);

			// share: the circle's people get the collection stamp, the outsider does not; the row's __updated moves
			const updatedBeforeShare = await updatedOf(rowId);
			TestListener.reset();
			await asUser(owner, () => ModuleBE_Permissions.shareReader(Circle_DbKey, rowId, circleGroupId(circleA)));
			const sharedAt = (await stampsOf(member))?.collectionAccessChangedAt?.[Circle_DbKey];
			expect(sharedAt, 'member stamp after the share').to.be.a('number');
			expect((await stampsOf(owner))?.collectionAccessChangedAt?.[Circle_DbKey], 'owner stamp after the share').to.equal(sharedAt);
			expect((await stampsOf(outsider))?.collectionAccessChangedAt?.[Circle_DbKey], 'outsider stamp after the share').to.equal(undefined);
			expect(await updatedOf(rowId), 'row __updated after the share').to.be.greaterThan(updatedBeforeShare);
			expect(TestListener.accessChanges.map(change => ({...change, accountIds: [...change.accountIds].sort()})))
				.to.deep.equal([{accountIds: [owner, member].sort(), dbKeys: [Circle_DbKey], at: sharedAt}]);

			// unshare: the stamp moves again for the same people
			await asUser(owner, () => ModuleBE_Permissions.unshareReader(Circle_DbKey, rowId, circleGroupId(circleA)));
			expect((await stampsOf(member))?.collectionAccessChangedAt?.[Circle_DbKey], 'member stamp after the unshare').to.be.at.least(sharedAt!);
			expect(TestListener.accessChanges[1]?.dbKeys, 'unshare event').to.deep.equal([Circle_DbKey]);

			// leaving the circle: the leaver's access ids change, so their stamp moves; the owner's ids and stamp stay
			const ownerBefore = (await stampsOf(owner))?.accessChangedAt;
			const memberBefore = (await stampsOf(member))?.accessChangedAt;
			expect(memberBefore, 'member stamp after joining').to.be.a('number');
			TestListener.reset();
			const memberRowA = (await memberRow(circleA, member))!;
			await asUser(member, () => ModuleBE_CircleMemberDB.delete.unique(memberRowA._id));
			const memberAfter = await stampsOf(member);
			expect(memberAfter?.accessChangedAt, 'member stamp after leaving').to.be.greaterThan(memberBefore!);
			expect(memberAfter?.collectionAccessChangedAt?.[Circle_DbKey], 'collection stamp kept by the recompute').to.be.a('number');
			expect((await stampsOf(owner))?.accessChangedAt, 'owner stamp after the member left').to.equal(ownerBefore);
			expect(TestListener.accessChanges.flatMap(change => change.accountIds), 'leave event').to.deep.equal([member]);
			expect(TestListener.accessChanges[0]?.dbKeys, 'leave event names no collection').to.equal(undefined);
		});
	});

	it('a request reads the later of its caller\'s two stamps for a collection', async () => {
		await new MemStorage().init(async () => {
			expect(callerAccessChangedAt('mcp-clients'), 'no stamps loaded').to.equal(undefined);
			MemKey_UserAccessChangedAt.set({all: 900, collections: {'mcp-clients': 1000}});
			expect(callerAccessChangedAt('mcp-clients')).to.equal(1000);
			expect(callerAccessChangedAt('tasks')).to.equal(900);
			MemKey_UserAccessChangedAt.set({});
			expect(callerAccessChangedAt('tasks')).to.equal(undefined);
		}, null);
	});
});
