/*
 * @nu-art/permissions-backend — StormTest boot waits for Mongo ready, then indexes
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {ModuleBE_Firebase, MongoCollection} from '@nu-art/firebase-backend';
import {ModuleBE_ActionProcessor, ModuleBE_ActionRunDB, ModulePackBE_ActionRun} from '@nu-art/action-processor-backend';
import {DefaultStormTestConfig_Permissions} from './utils/helpers.js';

const TEST_MONGO_DB = 'permissions-boot-mongo-then-indices-test';
const DEFAULT_MONGO_PORT = 27019;

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

function resolveMongoUrl(): string {
	const host = process.env.MONGODB_EMULATOR_HOST ?? `localhost:${DEFAULT_MONGO_PORT}`;
	process.env.MONGODB_EMULATOR_HOST ??= host;
	return `mongodb://${host}`;
}

const StormTest_BootMongoThenIndices: StormTestInput = {
	modules: [
		ModuleBE_Firebase,
		ModuleBE_ActionProcessor,
		...ModulePackBE_ActionRun,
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

describe('Storm boot Mongo then indices', () => {
	it('StormTest.init leaves a live primary and the action-run index', async () => {
		await stormTester(StormTest_BootMongoThenIndices, async () => {
			const client = await ModuleBE_Firebase.createAdminSession().getMongoClient();
			const ping = await client.db('admin').command({ping: 1});
			expect(ping.ok, 'boot ping left a live primary').to.equal(1);

			if (!(ModuleBE_ActionRunDB.collection instanceof MongoCollection))
				throw new Error('action-run collection is Mongo');

			const indexes = await ModuleBE_ActionRunDB.collection.mongoCollection.indexes();
			expect(indexes.some(index => index.name === 'by-action'), 'boot created the action-run by-action index').to.equal(true);
		});
	});
});
