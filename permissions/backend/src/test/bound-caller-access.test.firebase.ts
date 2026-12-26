/*
 * @nu-art/permissions-backend - A bound keeps only ids the bounding account holds, plus the caller's own ids
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {generateHex, type UniqueId} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {MemKey_AccountId, ModuleBE_AccountDB} from '@nu-art/user-account-backend';
import {AccountType_User, type DatabaseDef_Account} from '@nu-art/user-account-shared';
import {
	AccessScope_Self,
	personalGroupIdOf,
	type DatabaseDef_AccessGroup,
	type DatabaseDef_UserPermissions,
} from '@nu-art/permissions-shared';
import {DefaultStormTestConfig_Permissions} from './utils/helpers.js';
import {MemKey_UserAccessIds, MemKey_UserScopePermissions} from '../main/consts.js';
import {ModuleBE_AccessGroupDB} from '../main/_entity/access-group/ModuleBE_AccessGroupDB.js';
import {ModuleBE_UserPermissionsDB} from '../main/_entity/user-permissions/ModuleBE_UserPermissionsDB.js';
import {ModuleBE_Permissions, ServiceAccountId_Bootstrap} from '../main/modules/ModuleBE_Permissions.js';

const TEST_MONGO_DB = 'permissions-bound-caller-access-test';
const DEFAULT_MONGO_PORT = 27019;

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

function resolveMongoUrl(): string {
	const host = process.env.MONGODB_EMULATOR_HOST ?? `localhost:${DEFAULT_MONGO_PORT}`;
	process.env.MONGODB_EMULATOR_HOST ??= host;
	return `mongodb://${host}`;
}

const StormTest_BoundCallerAccess: StormTestInput = {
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

const newAccount = async (label: string): Promise<UniqueId> => asBootstrap(async () => {
	const account = await ModuleBE_AccountDB.impl.create({email: `bound-${label}-${generateHex(8)}@test.local`, type: AccountType_User});
	await ModuleBE_Permissions.ensureAccountPermissionIdentity(account);
	await ModuleBE_Permissions.recomputePermissionsForUsers([account._id]);
	return account._id;
});

const accessIdsOf = async (accountId: UniqueId): Promise<string[]> => {
	await ModuleBE_Permissions.recomputePermissionsForUsers([accountId]);
	const row = await ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(accountId));
	return Object.values(row?.accessIds ?? {}).flat();
};

const asCaller = async <R>(accountId: UniqueId, action: () => Promise<R>): Promise<R> => {
	const row = await ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(accountId));
	return MemStorage.detached(async () => {
		MemKey_AccountId.set(stringToUniqueId<DatabaseDef_Account['dbKey']>(accountId));
		MemKey_UserScopePermissions.set(row?.scopeEntries ?? []);
		MemKey_UserAccessIds.set(row?.accessIds ?? {[AccessScope_Self]: [personalGroupIdOf(accountId)]});
		return action();
	});
};

describe('boundCallerAccessBy', () => {
	beforeEach(() => ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB));

	it('keeps ids the bounding account holds and the caller\'s own ids, and drops every other id the caller holds', async () => {
		await stormTester(StormTest_BoundCallerAccess, async () => {
			const mongo = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			await mongo.db(TEST_MONGO_DB).dropDatabase();

			const owner = await newAccount('owner');
			const job = await newAccount('job');
			const shared = await ModuleBE_Permissions.runAsSystemContext([], async () => (await ModuleBE_AccessGroupDB.create.item({
				type: 'custom',
				key: `shared-${generateHex(4)}`,
				label: 'Shared',
				members: [personalGroupIdOf(owner), personalGroupIdOf(job)] as DatabaseDef_AccessGroup['id'][],
				scopeEntries: [],
			}))._id);
			const jobOnly = await ModuleBE_Permissions.runAsSystemContext([], async () => (await ModuleBE_AccessGroupDB.create.item({
				type: 'custom',
				key: `job-only-${generateHex(4)}`,
				label: 'Job only',
				members: [personalGroupIdOf(job)] as DatabaseDef_AccessGroup['id'][],
				scopeEntries: [],
			}))._id);

			expect(await accessIdsOf(owner), 'owner holds the shared group').to.include(shared);
			expect(await accessIdsOf(job), 'job holds both groups').to.include.members([shared, jobOnly]);

			const bound = await asCaller(job, async () => {
				await ModuleBE_Permissions.boundCallerAccessBy(owner);
				return Object.values(MemKey_UserAccessIds.get()).flat() as string[];
			});

			expect(bound, 'bound keeps the shared group').to.include(shared);
			expect(bound, 'bound keeps the job personal id').to.include(personalGroupIdOf(job));
			expect(bound, 'bound drops the group the owner does not hold').to.not.include(jobOnly);
		});
	});
});
