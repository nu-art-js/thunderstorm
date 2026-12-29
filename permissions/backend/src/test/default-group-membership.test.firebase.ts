/*
 * @nu-art/permissions-backend - Every user joins Default, and setup writes the agreed group scopes
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {generateHex, Module, type UniqueId} from '@nu-art/ts-common';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {ModuleBE_ActionProcessor, ModulePackBE_ActionRun} from '@nu-art/action-processor-backend';
import {ModuleBE_AccountDB} from '@nu-art/user-account-backend';
import {AccountType_Service, AccountType_User} from '@nu-art/user-account-shared';
import {
	PermissionScope_Developer,
	permissionScopeId,
	type DatabaseDef_AccessGroup,
	type DatabaseDef_UserPermissions,
} from '@nu-art/permissions-shared';
import {DefaultStormTestConfig_Permissions} from './utils/helpers.js';
import {ModuleBE_AccessGroupDB} from '../main/_entity/access-group/ModuleBE_AccessGroupDB.js';
import {ModuleBE_UserPermissionsDB} from '../main/_entity/user-permissions/ModuleBE_UserPermissionsDB.js';
import {
	ActionKey_PermissionsDefaultMembers,
	GroupId_AppDefault,
	GroupId_PermissionsAdmin,
	ModuleBE_Permissions,
	ServiceAccountId_Bootstrap,
	type CollectDefaultScopeValues,
} from '../main/modules/ModuleBE_Permissions.js';
import {permissionsAdminScopeEntries} from '../main/developer-admin-scope.js';

const TEST_MONGO_DB = 'permissions-default-group-membership-test';
const DEFAULT_MONGO_PORT = 27019;
const DefaultGrantScopeId = permissionScopeId(PermissionScope_Developer.key, 'view');

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

function resolveMongoUrl(): string {
	const host = process.env.MONGODB_EMULATOR_HOST ?? `localhost:${DEFAULT_MONGO_PORT}`;
	process.env.MONGODB_EMULATOR_HOST ??= host;
	return `mongodb://${host}`;
}

class ModuleBE_DefaultGrantForTest_Class extends Module implements CollectDefaultScopeValues {
	__collectDefaultScopeValues() {
		return [{scope: PermissionScope_Developer, value: 'view'}];
	}
}

const ModuleBE_DefaultGrantForTest = new ModuleBE_DefaultGrantForTest_Class();

const StormTest_DefaultGroupMembership: StormTestInput = {
	modules: [
		ModuleBE_Firebase,
		ModuleBE_ActionProcessor,
		...ModulePackBE_ActionRun,
		...DefaultStormTestConfig_Permissions.modules,
		ModuleBE_DefaultGrantForTest,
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

const createAccount = (type: typeof AccountType_User | typeof AccountType_Service, label: string) =>
	asBootstrap(() => ModuleBE_AccountDB.impl.create({email: `default-${label}-${generateHex(8)}@test.local`, type}));

describe('Default group membership', () => {
	beforeEach(() => ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB));

	it('registration and login join a user to Default, and leave a service account out', async () => {
		await stormTester(StormTest_DefaultGroupMembership, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();
			await ModuleBE_Permissions.setupPermissionsGroups();

			const account = await createAccount(AccountType_User, 'register');
			await ModuleBE_Permissions.__onNewUserRegistered(account);

			const returning = await createAccount(AccountType_User, 'login');
			await ModuleBE_Permissions.__onUserLogin(returning);
			await ModuleBE_Permissions.__onUserLogin(returning);
			const service = await createAccount(AccountType_Service, 'service');
			await ModuleBE_Permissions.ensureAccountPermissionIdentity(service);

			const members = (await readGroup(GroupId_AppDefault))?.members ?? [];
			expect(members, 'registration joins Default').to.include(personalId(account._id));
			expect(members.filter(id => id === personalId(returning._id)), 'login joins Default once').to.have.length(1);
			expect(members, 'a service account stays out').to.not.include(personalId(service._id));
		});
	});

	it('setup adds every existing user to Default and leaves service accounts out', async () => {
		await stormTester(StormTest_DefaultGroupMembership, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();
			await ModuleBE_Permissions.setupPermissionsGroups();

			const user = await createAccount(AccountType_User, 'setup-user');
			const service = await createAccount(AccountType_Service, 'setup-service');
			const before = await readGroup(GroupId_AppDefault);
			expect(before?.members, 'a user created after setup is not in Default yet').to.not.include(personalId(user._id));

			await ModuleBE_Permissions.setupPermissionsGroups();

			const defaultGroup = await readGroup(GroupId_AppDefault);
			expect(defaultGroup?.members, 'setup adds the existing user to Default').to.include(personalId(user._id));
			expect(defaultGroup?.members, 'setup leaves a service account out of Default').to.not.include(personalId(service._id));
		});
	});

	it('setup writes the agreed scopes onto Default and Permissions Admin', async () => {
		await stormTester(StormTest_DefaultGroupMembership, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();
			await ModuleBE_Permissions.setupPermissionsGroups();

			const defaultGroup = await readGroup(GroupId_AppDefault);
			const adminGroup = await readGroup(GroupId_PermissionsAdmin);
			expect(defaultGroup?.scopeEntries, 'setup writes CollectDefaultScopeValues onto Default').to.include(DefaultGrantScopeId);
			expect(adminGroup?.scopeEntries, 'setup writes the agreed Permissions Admin scopes').to.include.members(permissionsAdminScopeEntries());
		});
	});

	it('the refactoring action restores missing Default members and agreed scopes', async () => {
		await stormTester(StormTest_DefaultGroupMembership, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();
			await ModuleBE_Permissions.setupPermissionsGroups();

			const user = await createAccount(AccountType_User, 'repair');
			await ModuleBE_Permissions.setupPermissionsGroups();

			const defaultGroup = await readGroup(GroupId_AppDefault);
			const adminGroup = await readGroup(GroupId_PermissionsAdmin);
			expect(defaultGroup, 'Default exists before the repair').to.exist;
			expect(adminGroup, 'Permissions Admin exists before the repair').to.exist;

			await asBootstrap(async () => {
				await ModuleBE_AccessGroupDB.set.item({
					...defaultGroup!,
					members: defaultGroup!.members.filter(id => id !== personalId(user._id)),
					scopeEntries: [],
				});
				await ModuleBE_AccessGroupDB.set.item({
					...adminGroup!,
					scopeEntries: [],
				});
			});

			await ModuleBE_ActionProcessor.execute({key: ActionKey_PermissionsDefaultMembers});

			const repairedDefault = await readGroup(GroupId_AppDefault);
			const repairedAdmin = await readGroup(GroupId_PermissionsAdmin);
			const userPermissions = await readUserPermissions(user._id);
			expect(repairedDefault?.members, 'the action puts the user back in Default').to.include(personalId(user._id));
			expect(repairedDefault?.scopeEntries, 'the action writes the agreed Default scopes').to.include(DefaultGrantScopeId);
			expect(repairedAdmin?.scopeEntries, 'the action writes the agreed Permissions Admin scopes').to.include.members(permissionsAdminScopeEntries());
			expect(Object.values(userPermissions?.accessIds ?? {}).flat(), 'the repaired user holds Default').to.include(GroupId_AppDefault);

			await ModuleBE_ActionProcessor.execute({key: ActionKey_PermissionsDefaultMembers, again: true});
			const secondDefault = await readGroup(GroupId_AppDefault);
			expect(secondDefault?.members.filter(id => id === personalId(user._id)), 'a second run keeps one Default membership').to.have.length(1);
		});
	});
});
