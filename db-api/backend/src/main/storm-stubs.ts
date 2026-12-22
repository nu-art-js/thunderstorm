/*
 * @nu-art/db-api-backend - Minimal stubs for ModuleBE_BaseDB (no thunderstorm dependency)
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {Const_UniqueKeys, Day, Hour} from '@nu-art/ts-common';
import {Dispatcher} from '@nu-art/ts-common';
import type {BaseDBDefBE, DBApiBEConfigShape} from './backend-types.js';
import type {DBEntityDependencies} from '@nu-art/db-api-shared';

export type {DBApiBEConfigShape as DBApiBEConfig};

export const getModuleBEConfig = (dbDef: BaseDBDefBE): DBApiBEConfigShape => {
	return {
		versions: dbDef.versions,
		lockKeys: dbDef.lockKeys,
		uniqueKeys: dbDef.uniqueKeys ?? Const_UniqueKeys as readonly string[],
		itemName: dbDef.entityName,
		TTL: dbDef.TTL ?? Hour * 2,
		lastUpdatedTTL: dbDef.lastUpdatedTTL ?? Day,
	};
};

export {DBEntityDependencyErrorType, type DBEntityDependencies, type DBEntityDependencyError, type DBEntityDependencyResult} from '@nu-art/db-api-shared';

export interface EntityDependencyCollection {
	__collectEntityDependencies: (type: string, itemIds: string[]) => Promise<DBEntityDependencies | undefined>;
}

export const dispatch_CollectEntityDependencies = new Dispatcher<EntityDependencyCollection, '__collectEntityDependencies'>('__collectEntityDependencies');

/**
 * A collection upgrade wrote rows without post-write logic. `lastUpdated` is the newest `__updated` it wrote.
 * Example: the sync manager moves the collection's lastUpdated up, so clients pull the upgraded rows.
 */
export interface OnCollectionUpgraded {
	__onCollectionUpgraded: (dbKey: string, lastUpdated: number) => Promise<void>;
}

export const dispatch_OnCollectionUpgraded = new Dispatcher<OnCollectionUpgraded, '__onCollectionUpgraded'>('__onCollectionUpgraded');
