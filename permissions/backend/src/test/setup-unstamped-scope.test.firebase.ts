/*
 * @nu-art/permissions-backend - Setup stamps a stored permission row that has no access bag
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {ModuleBE_Firebase, MongoCollection} from '@nu-art/firebase-backend';
import {
	AssignScopeGroupId,
	getAllRegisteredScopes,
	permissionScopeId,
	type DatabaseDef_AccessGroup,
	type DatabaseDef_PermissionScope,
	type DocumentAccessInner,
} from '@nu-art/permissions-shared';
import {DefaultStormTestConfig_Permissions} from './utils/helpers.js';
import {ModuleBE_AccessGroupDB} from '../main/_entity/access-group/ModuleBE_AccessGroupDB.js';
import {ModuleBE_PermissionScopeDB} from '../main/_entity/permission-scope/ModuleBE_PermissionScopeDB.js';
import {GroupId_PermissionsAdmin, ModuleBE_Permissions} from '../main/modules/ModuleBE_Permissions.js';

const TEST_MONGO_DB = 'permissions-setup-unstamped-scope-test';
const DEFAULT_MONGO_PORT = 27019;

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

function resolveMongoUrl(): string {
	const host = process.env.MONGODB_EMULATOR_HOST ?? `localhost:${DEFAULT_MONGO_PORT}`;
	process.env.MONGODB_EMULATOR_HOST ??= host;
	return `mongodb://${host}`;
}

const StormTest_SetupUnstampedScope: StormTestInput = {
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
	},
};

type StampedScope = DatabaseDef_PermissionScope['dbType'] & {__access?: DocumentAccessInner};
type StampedGroup = DatabaseDef_AccessGroup['dbType'] & {__access?: DocumentAccessInner};

const mongoOf = (collection: unknown) => {
	if (!(collection instanceof MongoCollection))
		throw new Error('This test writes old rows straight to MongoDB');

	return collection.mongoCollection;
};

const readScope = (id: DatabaseDef_PermissionScope['id']) =>
	ModuleBE_PermissionScopeDB.query.uniqueUnmanipulated(id) as Promise<StampedScope | undefined>;

const readGroup = (id: DatabaseDef_AccessGroup['id']) =>
	ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(id) as Promise<StampedGroup | undefined>;

describe('setup.permissions-groups unstamped stored rows', () => {
	it('stamps an unstamped permission scope and access group, and leaves a stamped row as it was', async () => {
		await stormTester(StormTest_SetupUnstampedScope, async () => {
			await ModuleBE_Permissions.setupPermissionsGroups();

			const scopeIds = getAllRegisteredScopes().flatMap(scope => scope.values.map(value => permissionScopeId(scope.key, value)));
			expect(scopeIds.length, 'permissions registers at least two scope rows').to.be.greaterThan(1);
			const unstampedScopeId = scopeIds[0];
			const stampedScopeId = scopeIds[1];

			const scopeStampBefore = (await readScope(unstampedScopeId))?.__access;
			const siblingStampBefore = (await readScope(stampedScopeId))?.__access;
			const adminStampBefore = (await readGroup(GroupId_PermissionsAdmin))?.__access;
			expect(scopeStampBefore, 'setup stamps a new scope').to.exist;
			expect(adminStampBefore, 'setup stamps Permissions Admin').to.exist;
			expect(scopeStampBefore).to.deep.equal({
				readers: [GroupId_PermissionsAdmin, unstampedScopeId],
				writers: [GroupId_PermissionsAdmin],
				deleters: [],
				owners: [],
			});
			expect(adminStampBefore).to.deep.equal({
				readers: [GroupId_PermissionsAdmin, AssignScopeGroupId],
				writers: [GroupId_PermissionsAdmin, AssignScopeGroupId],
				deleters: [],
				owners: [],
			});

			await mongoOf(ModuleBE_PermissionScopeDB.collection).updateOne({_id: unstampedScopeId} as never, {$unset: {__access: 1}});
			await mongoOf(ModuleBE_AccessGroupDB.collection).updateOne({_id: GroupId_PermissionsAdmin} as never, {$unset: {__access: 1}});
			expect((await readScope(unstampedScopeId))?.__access, 'the stored scope has no stamp').to.equal(undefined);
			expect((await readGroup(GroupId_PermissionsAdmin))?.__access, 'the stored admin group has no stamp').to.equal(undefined);

			await ModuleBE_Permissions.setupPermissionsGroups();

			expect((await readScope(unstampedScopeId))?.__access).to.deep.equal(scopeStampBefore);
			expect((await readGroup(GroupId_PermissionsAdmin))?.__access).to.deep.equal(adminStampBefore);
			expect((await readScope(stampedScopeId))?.__access).to.deep.equal(siblingStampBefore);
		});
	});
});
