/*
 * @nu-art/permissions-backend - A member change recomputes only the accounts under that member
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
import {type DatabaseDef_AccessGroup, type DatabaseDef_PermissionScope, type DatabaseDef_UserPermissions, type DB_AccessGroup} from '@nu-art/permissions-shared';
import {DefaultStormTestConfig_Permissions} from './utils/helpers.js';
import {ModuleBE_AccessGroupDB} from '../main/_entity/access-group/ModuleBE_AccessGroupDB.js';
import {ModuleBE_UserPermissionsDB} from '../main/_entity/user-permissions/ModuleBE_UserPermissionsDB.js';
import {ModuleBE_Permissions, ServiceAccountId_Bootstrap} from '../main/modules/ModuleBE_Permissions.js';

const TEST_MONGO_DB = 'permissions-rematerialize-member-scope-test';
/** Matches bai-config.json files.tests.firebase.mongoPort when BAI has not injected MONGODB_EMULATOR_HOST. */
const DEFAULT_MONGO_PORT = 27019;

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

function resolveMongoUrl(): string {
	const host = process.env.MONGODB_EMULATOR_HOST ?? `localhost:${DEFAULT_MONGO_PORT}`;
	process.env.MONGODB_EMULATOR_HOST ??= host;
	return `mongodb://${host}`;
}

const StormTest_RematerializeMemberScope: StormTestInput = {
	modules: [
		ModuleBE_Firebase,
		...DefaultStormTestConfig_Permissions.modules,
	],
	config: {
		...DefaultStormTestConfig_Permissions.config,
		ModuleBE_Firebase: {
			mongo: {
				mongoUrl: resolveMongoUrl(),
				params: {
					directConnection: 'true',
					replicaSet: 'rs0',
				},
			},
		},
	},
};

const newAccount = async (label: string): Promise<UniqueId> => {
	const account = await ModuleBE_AccountDB.impl.create({
		email: `member-scope-${label}-${generateHex(8)}@test.local`,
		type: 'user',
	});
	await ModuleBE_Permissions.ensureAccountPermissionIdentity(account);
	return account._id;
};

const personalGroupOf = (accountId: UniqueId) => stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(accountId);

const accessIdsOf = async (accountId: UniqueId): Promise<string[]> => {
	const row = await ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(accountId));
	return Object.values(row?.accessIds ?? {}).flat();
};

/** Runs `body` and returns the account ids whose UserPermissions were written. */
const recomputedDuring = async (body: () => Promise<void>): Promise<string[]> => {
	const originalSetAll = ModuleBE_UserPermissionsDB.set.all.bind(ModuleBE_UserPermissionsDB.set);
	const written: string[] = [];
	(ModuleBE_UserPermissionsDB.set as {all: typeof originalSetAll}).all = (async (items) => {
		written.push(...items.map(item => String(item._id)));
		return originalSetAll(items);
	}) as typeof originalSetAll;
	try {
		await body();
	} finally {
		(ModuleBE_UserPermissionsDB.set as {all: typeof originalSetAll}).all = originalSetAll;
	}
	return written;
};

const newGroup = (key: string, members: UniqueId[]) => ModuleBE_AccessGroupDB.create.item({
	_id: stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(generateHex(32)),
	type: 'custom',
	key,
	label: key,
	members,
	scopeEntries: [],
});

describe('Permissions rematerialize member scope', () => {
	it('adding a member recomputes that account and not the members already in the group', async () => {
		await stormTester(StormTest_RematerializeMemberScope, async () => {
			await ModuleBE_Permissions.runAsServiceAccount(ServiceAccountId_Bootstrap, async () => {
				await ModuleBE_Permissions.ensureDefinedGroups();
				const existing = await newAccount('existing');
				const joining = await newAccount('joining');
				const group: DB_AccessGroup = await newGroup(`member-scope-add-${generateHex(4)}`, [personalGroupOf(existing)]);
				expect(await accessIdsOf(existing)).to.include(group._id);

				const written = await recomputedDuring(() => ModuleBE_AccessGroupDB.runTransaction(async () => {
					await ModuleBE_AccessGroupDB.set.item({...group, members: [...group.members, personalGroupOf(joining)]});
				}));

				expect(written).to.deep.equal([joining]);
				expect(await accessIdsOf(joining)).to.include(group._id);
				expect(await accessIdsOf(existing)).to.include(group._id);
			});
		});
	});

	it('removing a member recomputes that account only, and nested accounts under it', async () => {
		await stormTester(StormTest_RematerializeMemberScope, async () => {
			await ModuleBE_Permissions.runAsServiceAccount(ServiceAccountId_Bootstrap, async () => {
				await ModuleBE_Permissions.ensureDefinedGroups();
				const staying = await newAccount('staying');
				const nested = await newAccount('nested');
				const team = await newGroup(`member-scope-team-${generateHex(4)}`, [personalGroupOf(nested)]);
				const group = await newGroup(`member-scope-remove-${generateHex(4)}`, [personalGroupOf(staying), team._id]);
				expect(await accessIdsOf(nested)).to.include(group._id);

				const written = await recomputedDuring(() => ModuleBE_AccessGroupDB.runTransaction(async () => {
					await ModuleBE_AccessGroupDB.set.item({...group, members: [personalGroupOf(staying)]});
				}));

				expect(written).to.deep.equal([nested]);
				expect(await accessIdsOf(nested)).to.not.include(group._id);
				expect(await accessIdsOf(staying)).to.include(group._id);
			});
		});
	});

	it('a scope change still recomputes every account under the group', async () => {
		await stormTester(StormTest_RematerializeMemberScope, async () => {
			await ModuleBE_Permissions.runAsServiceAccount(ServiceAccountId_Bootstrap, async () => {
				await ModuleBE_Permissions.ensureDefinedGroups();
				const first = await newAccount('first');
				const second = await newAccount('second');
				const group = await newGroup(`member-scope-scopes-${generateHex(4)}`, [personalGroupOf(first), personalGroupOf(second)]);
				const scopeId = stringToUniqueId<DatabaseDef_PermissionScope['dbKey']>(generateHex(32));

				const written = await recomputedDuring(() => ModuleBE_AccessGroupDB.runTransaction(async () => {
					await ModuleBE_AccessGroupDB.set.item({...group, scopeEntries: [scopeId]});
				}));

				expect([...written].sort()).to.deep.equal([first, second].sort());
			});
		});
	});
});
