import {expect} from 'chai';
import {AccessKey_ReadBucket, AccessScope_Self, attachReadBucket, GroupId_ReadBucket} from '@nu-art/permissions-shared';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {MemKey_SessionData} from '@nu-art/user-account-backend';
import {projectSetupReaches as graphReaches, setProjectSetupRoots} from '@nu-art/action-processor-backend';
import {ModuleBE_AccessGroupDB} from '../main/_entity/access-group/ModuleBE_AccessGroupDB.js';
import {ModuleBE_PermissionScopeDB} from '../main/_entity/permission-scope/ModuleBE_PermissionScopeDB.js';
import {ModuleBE_UserPermissionsDB} from '../main/_entity/user-permissions/ModuleBE_UserPermissionsDB.js';
import {ModuleBE_PermissionsAssert} from '../main/modules/ModuleBE_PermissionsAssert.js';
import {MemKey_UserAccessIds} from '../main/consts.js';
import {GroupId_AppDefault, GroupId_BootstrapServiceAccount, GroupId_PermissionsAdmin, ModuleBE_Permissions, DispatchKey_PermissionsGroups, DispatchKey_PermissionsInfra, DispatchKey_PermissionsReadBucket, ServiceAccountId_Bootstrap} from '../main/index.js';

type Resolver = (item: { _id: string }) => { __access: Record<string, string[]> };

describe('Read bucket', () => {
	const resolve = (ModuleBE_Permissions as unknown as { permissionsAccessResolver: Resolver }).permissionsAccessResolver;

	it('only the bootstrap system service account writes it', () => {
		const access = resolve({_id: GroupId_ReadBucket}).__access;
		expect(access.writers).to.deep.equal([GroupId_BootstrapServiceAccount]);
		expect(access.owners).to.deep.equal([]);
		expect(access.deleters).to.deep.equal([]);
	});

	it('permissions admins can still write ordinary groups', () => {
		expect(resolve({_id: 'some-group'}).__access.writers).to.deep.equal([GroupId_PermissionsAdmin]);
	});

	it('permissions admins can read the bootstrap service account group, and only that group can write it', () => {
		const access = resolve({_id: GroupId_BootstrapServiceAccount}).__access;
		expect(access.readers).to.deep.equal([GroupId_PermissionsAdmin, GroupId_BootstrapServiceAccount]);
		expect(access.writers).to.deep.equal([GroupId_BootstrapServiceAccount]);
		expect(access.owners).to.deep.equal([]);
		expect(access.deleters).to.deep.equal([]);
	});

	it('an existing bootstrap group gains a permissions-admin reader', async () => {
		const groups = ModuleBE_AccessGroupDB as any;
		const original = {query: groups.query, set: groups.set};
		const written: {__access: {readers: string[]}}[] = [];
		groups.query = {
			uniqueUnmanipulated: async () => ({
				_id: GroupId_BootstrapServiceAccount,
				__access: {
					readers: [GroupId_BootstrapServiceAccount],
					writers: [GroupId_BootstrapServiceAccount],
					deleters: [],
					owners: [],
				},
			}),
		};
		groups.set = {item: async (item: {__access: {readers: string[]}}) => written.push(item)};
		try {
			await new MemStorage().init(() => (ModuleBE_Permissions as any).ensureBootstrapSAAccessGroup());
		} finally {
			groups.query = original.query;
			groups.set = original.set;
		}
		expect(written).to.have.length(1);
		expect(written[0]!.__access.readers).to.deep.equal([
			GroupId_BootstrapServiceAccount,
			GroupId_PermissionsAdmin,
		]);
	});

	it('a bootstrap group that permissions admins can already read is left as stored', async () => {
		const groups = ModuleBE_AccessGroupDB as any;
		const original = {query: groups.query, set: groups.set};
		const written: unknown[] = [];
		groups.query = {
			uniqueUnmanipulated: async () => ({
				_id: GroupId_BootstrapServiceAccount,
				__access: {readers: [GroupId_PermissionsAdmin, GroupId_BootstrapServiceAccount]},
			}),
		};
		groups.set = {item: async (item: unknown) => written.push(item)};
		try {
			await new MemStorage().init(() => (ModuleBE_Permissions as any).ensureBootstrapSAAccessGroup());
		} finally {
			groups.query = original.query;
			groups.set = original.set;
		}
		expect(written).to.deep.equal([]);
	});

	type StoredGroup = {_id: string; members: string[]; scopeEntries?: string[]};

	type Harness = {
		ranAs: string[];
		group: StoredGroup;
		defaultGroup: StoredGroup;
		groups: Map<string, StoredGroup>;
	};

	/** Stubs the SA context and the group DB for one test, restoring them after. */
	const withStubs = async (test: (harness: Harness) => Promise<void>, opts: {missingReadBucket?: boolean} = {}) => {
		const mod = ModuleBE_Permissions as any;
		const groups = ModuleBE_AccessGroupDB as any;
		const scopes = ModuleBE_PermissionScopeDB as any;
		const perms = ModuleBE_UserPermissionsDB as any;
		const original = {
			run: mod.runAsServiceAccount,
			refresh: mod.scheduleAccountPermissionsRefresh,
			additional: mod.resolveAdditionalGroupMemberships,
			query: groups.query,
			set: groups.set,
			create: groups.create,
			scopeSet: scopes.set,
			scopeQuery: scopes.query,
			permSet: perms.set,
			permQuery: perms.query,
		};
		const harness: Harness = {
			ranAs: [],
			group: {_id: GroupId_ReadBucket, members: []},
			defaultGroup: {_id: GroupId_AppDefault, members: []},
			groups: new Map(),
		};
		const lookup = async (id: string) => {
			if (id === GroupId_ReadBucket)
				return opts.missingReadBucket ? undefined : harness.group;
			if (id === GroupId_AppDefault)
				return harness.groups.get(id) ?? harness.defaultGroup;
			return harness.groups.get(id);
		};
		mod.runAsServiceAccount = async (id: string, action: () => Promise<unknown>) => {
			harness.ranAs.push(id);
			return new MemStorage().init(action);
		};
		mod.scheduleAccountPermissionsRefresh = async () => {};
		mod.resolveAdditionalGroupMemberships = async () => {};
		groups.query = {
			unique: lookup,
			uniqueUnmanipulated: lookup,
			uniqueAssert: lookup,
			where: async () => [harness.group, harness.defaultGroup, ...harness.groups.values()],
			all: async (ids: string[]) => ids.map(id => harness.groups.get(id)).filter(Boolean),
		};
		groups.create = {item: async (item: StoredGroup) => {
			harness.groups.set(item._id, {...item, members: item.members ?? []});
			return item;
		}};
		groups.set = {
			item: async (item: StoredGroup) => {
				harness.groups.set(item._id, item);
				return item;
			},
			all: async (items: StoredGroup[]) => {
				items.forEach(item => harness.groups.set(item._id, item));
				return items;
			},
		};
		scopes.set = {all: async (items: unknown[]) => items};
		scopes.query = {all: async () => [], uniqueUnmanipulated: async () => undefined};
		perms.query = {all: async () => []};
		perms.set = {all: async (items: unknown[]) => items};
		try {
			await test(harness);
		} finally {
			mod.runAsServiceAccount = original.run;
			mod.scheduleAccountPermissionsRefresh = original.refresh;
			mod.resolveAdditionalGroupMemberships = original.additional;
			groups.query = original.query;
			groups.set = original.set;
			groups.create = original.create;
			scopes.set = original.scopeSet;
			scopes.query = original.scopeQuery;
			perms.set = original.permSet;
			perms.query = original.permQuery;
			setProjectSetupRoots();
		}
	};

	it('the read-bucket action depends on the permission groups action', () => {
		setProjectSetupRoots(DispatchKey_PermissionsReadBucket);
		try {
			expect(graphReaches(DispatchKey_PermissionsGroups)).to.equal(true);
			expect(graphReaches(DispatchKey_PermissionsInfra)).to.equal(true);
		} finally {
			setProjectSetupRoots();
		}
	});

	it('the permission groups action depends on the permissions-infra action', () => {
		setProjectSetupRoots(DispatchKey_PermissionsGroups);
		try {
			expect(graphReaches(DispatchKey_PermissionsInfra)).to.equal(true);
		} finally {
			setProjectSetupRoots();
		}
	});

	it('registration joins Default once and leaves the read bucket empty', () => withStubs(async harness => {
		setProjectSetupRoots(DispatchKey_PermissionsReadBucket);
		await ModuleBE_Permissions.__onNewUserRegistered({_id: 'account-1', type: 'user'} as never);
		await ModuleBE_Permissions.__onNewUserRegistered({_id: 'account-1', type: 'user'} as never);
		expect(harness.ranAs.every(id => id === ServiceAccountId_Bootstrap)).to.equal(true);
		expect(harness.groups.get(GroupId_AppDefault)?.members).to.deep.equal([stringToUniqueId('account-1')]);
		expect(harness.group.members).to.deep.equal([]);
		expect(harness.groups.has(stringToUniqueId('account-1'))).to.equal(true);
		expect(harness.groups.has(GroupId_BootstrapServiceAccount)).to.equal(true);
		expect(harness.groups.has(GroupId_PermissionsAdmin)).to.equal(true);
	}));

	it('registration still leaves the read bucket empty when the roots do not reach it', () => withStubs(async harness => {
		setProjectSetupRoots(DispatchKey_PermissionsGroups);
		await ModuleBE_Permissions.__onNewUserRegistered({_id: 'account-1', type: 'user'} as never);
		expect(harness.groups.get(GroupId_AppDefault)?.members).to.deep.equal([stringToUniqueId('account-1')]);
		expect(harness.group.members).to.deep.equal([]);
	}));

	it('an admin login creates a missing read bucket with no members', () => withStubs(async harness => {
		harness.groups.set(GroupId_PermissionsAdmin, {_id: GroupId_PermissionsAdmin, members: [stringToUniqueId('account-1')]});
		await ModuleBE_Permissions.__onUserLogin({_id: 'account-1', type: 'user'} as never);
		const created = harness.groups.get(GroupId_ReadBucket);
		expect(created, 'the read bucket is created').to.exist;
		expect(created?.members).to.deep.equal([]);
		expect(harness.groups.get(GroupId_AppDefault)?.members).to.deep.equal([stringToUniqueId('account-1')]);
	}, {missingReadBucket: true}));

	it('attachReadBucket puts the group on the caller without duplicating it', () => {
		const once = attachReadBucket({[AccessScope_Self]: ['me']});
		expect(once[AccessKey_ReadBucket]).to.deep.equal([GroupId_ReadBucket]);
		expect(attachReadBucket(once)).to.equal(once);
	});

	it('LoadPermissionsMiddleware puts the read bucket on the request', async () => {
		const perms = ModuleBE_UserPermissionsDB as any;
		const original = perms.query;
		perms.query = {
			uniqueUnmanipulated: async () => ({accessIds: {[AccessScope_Self]: [stringToUniqueId('account-1')]}}),
		};
		try {
			await new MemStorage().init(async () => {
				MemKey_SessionData.set({account: {_id: 'account-1'}});
				await ModuleBE_PermissionsAssert.LoadPermissionsMiddleware();
				expect(Object.values(MemKey_UserAccessIds.get()).flat()).to.include(GroupId_ReadBucket);
			});
		} finally {
			perms.query = original;
		}
	});
});
