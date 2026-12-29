/*
 * @nu-art/db-api-backend — create Mongo indexes after the primary is ready
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {MongoCollection} from '@nu-art/firebase-backend';
import {RuntimeBE_ModulesDB} from './ModuleBE_BaseDB.js';

/**
 * Create every collection index, then every Atlas Search index.
 * Call only after `awaitMongoReady()`. A failure fails boot.
 */
export async function ensureBootIndices(): Promise<void> {
	await Promise.all(RuntimeBE_ModulesDB().map(async module => {
		if (!(module.collection instanceof MongoCollection))
			return;

		await module.collection.ensureIndices();
		const search = module.dbDef.atlasSearch;
		if (search && search.length > 0)
			await module.collection.ensureSearchIndices(search);
	}));
}
