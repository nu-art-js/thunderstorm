/*
 * @nu-art/permissions-backend - Register and login assert only the setup-enabler groups
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {generateHex, type UniqueId} from '@nu-art/ts-common';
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
	RtdbKey_PromotePermissionsAdmin,
	ServiceAccountId_Bootstrap,
} from '../main/modules/ModuleBE_Permissions.js';
import {developerRunActionsScopeId, permissionsAdminScopeEntries} from '../main/developer-admin-scope.js';

const TEST_MONGO_DB = 'permissions-setup-enabler-identity-test';
const DEFAULT_MONGO_PORT = 27019;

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

const RunActions = `${PermissionScope_Developer.key}:run-actions`;
const CollectionUpgrade = `${PermissionScope_Collection.key}:upgrade`;
const UpgradeScopeId = permissionScopeId(PermissionScope_Collection.key, 'upgrade');

describe('Setup-enabler identity on register and login', () => {
	beforeEach(() => ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB));

	it('the first human, with no setup, holds run-actions and not collection:upgrade', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			const account = await createAccount('first');
			await ModuleBE_Permissions.__onNewUserRegistered(account);

			const personal = await readGroup(personalId(account._id));
			const bootstrap = await readGroup(GroupId_BootstrapServiceAccount);
			const admin = await readGroup(GroupId_PermissionsAdmin);
			const runRow = await asBootstrap(() => ModuleBE_PermissionScopeDB.query.uniqueUnmanipulated(developerRunActionsScopeId()));
			const userPermissions = await readUserPermissions(account._id);
			const defaultGroup = await readGroup(GroupId_AppDefault);
			const readBucket = await readGroup(GroupId_ReadBucket);

			expect(personal, 'this account has a personal group').to.exist;
			expect(bootstrap, 'Bootstrap Admin (SA) exists').to.exist;
			expect(bootstrap?.label, 'the bootstrap group is labeled Bootstrap Admin (SA)').to.equal('Bootstrap Admin (SA)');
			expect(admin, 'Permissions Admin exists').to.exist;
			expect(admin?.scopeEntries, 'Permissions Admin holds developer:run-actions').to.include(developerRunActionsScopeId());
			expect(admin?.scopeEntries, 'login does not stamp collection:upgrade').to.not.include(UpgradeScopeId);
			expect(admin?.members, 'the first human joins Permissions Admin').to.include(personalId(account._id));
			expect(runRow, 'the developer:run-actions scope row exists').to.exist;
			expect(userPermissions?.scopeEntries, 'the session holds run-actions').to.include(RunActions);
			expect(userPermissions?.scopeEntries, 'the session does not hold collection:upgrade').to.not.include(CollectionUpgrade);
			expect(Object.values(userPermissions?.accessIds ?? {}).flat(), 'the session reaches Permissions Admin').to.include(GroupId_PermissionsAdmin);
			expect(Object.values(userPermissions?.accessIds ?? {}).flat(), 'the stored row does not hold the read bucket').to.not.include(GroupId_ReadBucket);
			expect(defaultGroup, 'Default is not created on register').to.not.exist;
			expect(readBucket, 'the first admin creates the read bucket').to.exist;
			expect(readBucket?.members ?? [], 'nobody is a read-bucket member').to.deep.equal([]);
			for (const accessKey of AllDocumentAccessKeys) {
				const infra = await readGroup(PermissionsInfraGroupIds[accessKey]);
				expect(infra, `login does not create permissions-infra:${accessKey}`).to.not.exist;
			}
		});
	});

	it('a second human is not joined to Permissions Admin', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			const first = await createAccount('admin');
			const second = await createAccount('later');
			await ModuleBE_Permissions.__onNewUserRegistered(first);
			await ModuleBE_Permissions.__onUserLogin(second);

			const admin = await readGroup(GroupId_PermissionsAdmin);
			const readBucket = await readGroup(GroupId_ReadBucket);
			const secondPermissions = await readUserPermissions(second._id);
			expect(admin?.members, 'the first human stays the only non-bootstrap admin').to.include(personalId(first._id));
			expect(admin?.members, 'the second human is not promoted').to.not.include(personalId(second._id));
			expect(secondPermissions?.scopeEntries ?? [], 'the second session does not hold run-actions').to.not.include(RunActions);
			expect(readBucket, 'the read bucket from the first admin stays').to.exist;
			expect(readBucket?.members ?? [], 'nobody is a read-bucket member').to.deep.equal([]);
		});
	});

	it('a later human joins Permissions Admin when the promote-admin RTDB flag is set', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			const first = await createAccount('admin');
			const second = await createAccount('recovery');
			const third = await createAccount('after-flag');
			await ModuleBE_Permissions.__onNewUserRegistered(first);

			const flag = ModuleBE_Firebase.createModuleStateFirebaseRef<boolean>(ModuleBE_Permissions, RtdbKey_PromotePermissionsAdmin);
			await flag.set(true);
			await ModuleBE_Permissions.__onUserLogin(second);
			expect(await flag.get(), 'the flag is consumed after that login').to.not.equal(true);

			await ModuleBE_Permissions.__onUserLogin(third);

			const admin = await readGroup(GroupId_PermissionsAdmin);
			const readBucket = await readGroup(GroupId_ReadBucket);
			const secondPermissions = await readUserPermissions(second._id);
			const thirdPermissions = await readUserPermissions(third._id);
			expect(admin?.members, 'the recovery login joins Permissions Admin').to.include(personalId(second._id));
			expect(secondPermissions?.scopeEntries, 'the recovery session holds run-actions').to.include(RunActions);
			expect(admin?.members, 'a later login after the flag is consumed is not promoted').to.not.include(personalId(third._id));
			expect(thirdPermissions?.scopeEntries ?? [], 'the later session does not hold run-actions').to.not.include(RunActions);
			expect(readBucket?.members ?? [], 'nobody is a read-bucket member').to.deep.equal([]);
		});
	});

	it('a second login does not duplicate the first human on Permissions Admin', async () => {
		await stormTester(StormTest_SetupEnablerIdentity, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			const account = await createAccount('again');
			await ModuleBE_Permissions.__onNewUserRegistered(account);
			await ModuleBE_Permissions.__onUserLogin(account);

			const admin = await readGroup(GroupId_PermissionsAdmin);
			expect(admin?.members.filter(id => id === personalId(account._id)), 'one membership').to.have.length(1);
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
