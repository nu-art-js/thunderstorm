/*
 * @nu-art/permissions-backend - Register and login assert only the setup-enabler groups
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {generateHex, type UniqueId} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {runProjectSetup, setProjectSetupRoots} from '@nu-art/action-processor-backend';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {ModuleBE_AccountDB} from '@nu-art/user-account-backend';
import {AccountType_User} from '@nu-art/user-account-shared';
import {
	AllDocumentAccessKeys,
	GroupId_ReadBucket,
	PermissionScope_Collection,
	PermissionScope_Developer,
	permissionScopeId,
	type DatabaseDef_AccessGroup,
	type DatabaseDef_UserPermissions,
} from '@nu-art/permissions-shared';
import {DefaultStormTestConfig_Permissions} from './utils/helpers.js';
import {ModuleBE_AccessGroupDB} from '../main/_entity/access-group/ModuleBE_AccessGroupDB.js';
import {ModuleBE_PermissionScopeDB} from '../main/_entity/permission-scope/ModuleBE_PermissionScopeDB.js';
import {ModuleBE_UserPermissionsDB} from '../main/_entity/user-permissions/ModuleBE_UserPermissionsDB.js';
import {
	GroupId_AppDefault,
	GroupId_BootstrapServiceAccount,
	GroupId_PermissionsAdmin,
	ModuleBE_Permissions,
	PermissionsInfraGroupIds,
	DispatchKey_PermissionsReadBucket,
	ServiceAccountId_Bootstrap,
} from '../main/modules/ModuleBE_Permissions.js';
import {developerRunActionsScopeId, permissionsAdminScopeEntries, setupEnablerScopeEntries} from '../main/developer-admin-scope.js';
import {MemKey_UserAccessIds, MemKey_UserScopePermissions} from '../main/consts.js';

const TEST_MONGO_DB = 'permissions-setup-enabler-identity-test';
const DEFAULT_MONGO_PORT = 27019;

/** The one account the config names. Every test drops the database first, so the address is free. */
const AdminEmail = 'admin@test.local';

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

function resolveMongoUrl(): string {
	const host = process.env.MONGODB_EMULATOR_HOST ?? `localhost:${DEFAULT_MONGO_PORT}`;
	process.env.MONGODB_EMULATOR_HOST ??= host;
	return `mongodb://${host}`;
}

const StormTest_SetupEnablerIdentity: StormTestInput = {
	modules: [
		ModuleBE_Firebase,
		...DefaultStormTestConfig_Permissions.modules,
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
			adminEmail: 'Admin@Test.local',
			serviceAccounts: {
				[ServiceAccountId_Bootstrap]: {scopes: ['permissions-ui:view', 'access-group:create', 'service-account:run'], enabled: true, systemOnly: true},
			},
		},
	},
};

const asBootstrap = <R>(action: () => Promise<R>) => ModuleBE_Permissions.runAsServiceAccount(ServiceAccountId_Bootstrap, action);

const personalId = (accountId: string) => stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(accountId);

const readGroup = (id: DatabaseDef_AccessGroup['id']) =>
	asBootstrap(() => ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(id));

const readUserPermissions = (accountId: UniqueId) =>
	asBootstrap(() => ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(accountId)));

const createAccount = (label: string) =>
	asBootstrap(() => ModuleBE_AccountDB.impl.create({email: `enabler-${label}-${generateHex(8)}@test.local`, type: AccountType_User}));

const createAdminAccount = () =>
	asBootstrap(() => ModuleBE_AccountDB.impl.create({email: AdminEmail, type: AccountType_User}));

const RunActions = `${PermissionScope_Developer.key}:run-actions`;
const CollectionUpgrade = `${PermissionScope_Collection.key}:upgrade`;
const UpgradeScopeId = permissionScopeId(PermissionScope_Collection.key, 'upgrade');

describe('Setup-enabler identity on register and login', () => {
	beforeEach(() => ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB));

	it('creating, registering or logging in never makes an account an admin', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			const registered = await createAccount('first');
			const provisioned = await createAccount('provisioned');
			const configured = await createAdminAccount();
			await ModuleBE_Permissions.__onNewUserRegistered(registered);
			await ModuleBE_Permissions.__onUserLogin(registered);
			await ModuleBE_Permissions.ensureAccountPermissionIdentity(provisioned);
			await ModuleBE_Permissions.__onNewUserRegistered(configured);
			await ModuleBE_Permissions.ensureAccountPermissionIdentity(configured);

			const admin = await readGroup(GroupId_PermissionsAdmin);
			expect(admin?.members, 'only the bootstrap service account').to.deep.equal([GroupId_BootstrapServiceAccount]);
			expect(admin?.scopeEntries, 'the setup scopes only').to.have.members(setupEnablerScopeEntries());
			expect(await readGroup(personalId(registered._id)), 'a personal group exists').to.exist;
			expect((await readUserPermissions(registered._id))?.scopeEntries ?? []).to.not.include(RunActions);
			expect(await readGroup(GroupId_AppDefault), 'Default waits for setup').to.not.exist;
		});
	});

	it('the account named by adminEmail becomes admin when it logs in, once', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			const other = await createAccount('other');
			await ModuleBE_Permissions.__onUserLogin(other);
			const account = await createAdminAccount();
			await ModuleBE_Permissions.__onUserLogin(account);
			await ModuleBE_Permissions.__onUserLogin(account);

			const admin = await readGroup(GroupId_PermissionsAdmin);
			const permissions = await readUserPermissions(account._id);
			expect(admin?.members).to.have.members([GroupId_BootstrapServiceAccount, personalId(account._id)]);
			expect(permissions?.scopeEntries, 'the session can run setup').to.include.members([RunActions, 'service-account:run']);
			expect(permissions?.scopeEntries, 'the rest of the catalog is setup').to.not.include(CollectionUpgrade);
			expect((await readGroup(GroupId_ReadBucket))?.members, 'an admin login creates an empty read bucket').to.deep.equal([]);
		});
	});

	it('the first admin runs project setup with their own session, and setup adds everyone to Default', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			const user = await createAccount('user');
			await ModuleBE_Permissions.__onUserLogin(user);
			const account = await createAdminAccount();
			await ModuleBE_Permissions.__onUserLogin(account);
			const setupAs = async (accountId: UniqueId) => {
				const permissions = await readUserPermissions(accountId);
				await new MemStorage().init(async () => {
					MemKey_UserScopePermissions.set(permissions!.scopeEntries ?? []);
					MemKey_UserAccessIds.set(permissions!.accessIds);
					await runProjectSetup();
				});
			};

			setProjectSetupRoots(DispatchKey_PermissionsReadBucket);
			try {
				let refused: unknown;
				await setupAs(user._id).catch(e => refused = e);
				expect(String(refused), 'an ordinary user is refused').to.include('service-account:run');
				await setupAs(account._id);
			} finally {
				setProjectSetupRoots();
			}

			expect((await readGroup(GroupId_AppDefault))?.members).to.include.members([personalId(user._id), personalId(account._id)]);
			expect((await readGroup(GroupId_PermissionsAdmin))?.scopeEntries).to.include.members(permissionsAdminScopeEntries());
		});
	});

	it('a login writes neither the scope row nor the admin group again', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			const account = await createAccount('again');
			await ModuleBE_Permissions.__onUserLogin(account);
			const readRow = () => asBootstrap(() => ModuleBE_PermissionScopeDB.query.uniqueUnmanipulated(developerRunActionsScopeId()));
			const row = await readRow();
			const admin = await readGroup(GroupId_PermissionsAdmin);
			expect(row, 'the scope row exists').to.exist;
			await ModuleBE_Permissions.__onUserLogin(account);
			expect(await readRow()).to.deep.equal(row);
			expect(await readGroup(GroupId_PermissionsAdmin)).to.deep.equal(admin);
		});
	});

	it('a login works when the stored admin group and scope row have no access stamp', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			await ModuleBE_Permissions.__onUserLogin(await createAccount('before'));
			const db = mongo.db(TEST_MONGO_DB);
			for (const {name} of await db.listCollections().toArray())
				await db.collection(name).updateMany({_id: {$in: [GroupId_PermissionsAdmin, developerRunActionsScopeId()]}} as never, {$unset: {__access: 1}});

			expect((await readGroup(GroupId_PermissionsAdmin) as {__access?: unknown}).__access, 'the stamp is gone').to.equal(undefined);
			const account = await createAdminAccount();
			await ModuleBE_Permissions.__onUserLogin(account);
			expect((await readGroup(GroupId_PermissionsAdmin))?.members).to.include(personalId(account._id));
		});
	});

	it('setup creates the four permissions-infra groups with Permissions Admin as member', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			await ModuleBE_Permissions.setupPermissionsInfra();
			await ModuleBE_Permissions.setupPermissionsInfra();

			for (const accessKey of AllDocumentAccessKeys) {
				const infra = await readGroup(PermissionsInfraGroupIds[accessKey]);
				expect(infra, `permissions-infra:${accessKey} exists`).to.exist;
				expect(infra?.type, `permissions-infra:${accessKey} is an entity group`).to.equal('entity');
				expect(infra?.key, `permissions-infra:${accessKey} uses the permissions key`).to.equal('permissions');
				expect(infra?.label, `permissions-infra:${accessKey} is labeled`).to.equal(`Permissions Infra ${accessKey}`);
				expect(infra?.members, `Permissions Admin is a member of permissions-infra:${accessKey}`).to.deep.equal([GroupId_PermissionsAdmin]);
			}
		});
	});

	it('login after setup keeps the full Permissions Admin catalog', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			await ModuleBE_Permissions.setupPermissionsGroups();
			const account = await createAccount('after-setup');
			await ModuleBE_Permissions.__onUserLogin(account);

			const admin = await readGroup(GroupId_PermissionsAdmin);
			expect(admin?.scopeEntries, 'setup scopes stay after login').to.include.members(permissionsAdminScopeEntries());
			expect(admin?.scopeEntries, 'collection:upgrade stays after login').to.include(UpgradeScopeId);
		});
	});
});
