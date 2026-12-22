/*
 * Database API Generator is a utility library for Thunderstorm.
 *
 * Given proper configurations it will dynamically generate APIs to your Firestore
 * collections, will assert uniqueness and restrict deletion... and more
 *
 * Copyright (C) 2020 Adam van der Kruk aka TacB0sS
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {_EmptyQuery, FirestoreQuery} from '@nu-art/firebase-shared';
import {DatabaseWrapperBE, getActiveTransaction, ModuleBE_Firebase, MongoCollection} from '@nu-art/firebase-backend';
import {
	__stringify,
	arrayToMap,
	asArray,
	asDispatchKey,
	currentTimeMillis,
	DB_Object,
	dispatch_onApplicationException,
	filterDuplicates,
	filterInstances,
	LogLevel,
	Module,
	OnDispatch,
	PreDB,
	ResolvableContent,
	resolveContent,
	TypedMap
} from '@nu-art/ts-common';
import {ModuleBE_BaseDB, type OnCollectionUpgraded, RuntimeBE_ModulesDB, type PostWriteProcessingDataShape} from '@nu-art/db-api-backend';
import {graph_ProjectSetup} from '@nu-art/action-processor-backend';
import {
	ApiDef_SyncManager,
	DeltaSyncModule,
	FullSyncModule,
	LastUpdated,
	NoNeedToSyncModule,
	SmartSync_DeltaSync,
	SmartSync_FullSync,
	isSyncApiDef,
	SmartSync_UpToDateSync,
	SyncDataFirebaseState,
	SyncManagerAPI_SmartSync,
	privateModuleStatePath,
	publicModuleStatePath,
	publicSyncDataPath as syncDataNodePath,
} from '@nu-art/sync-manager-shared';
import type {DatabaseDef_DeletedDoc, DB_DeletedDoc} from './deleted-doc/types.js';
import {DBDef_DeletedDoc} from './deleted-doc/db-def.js';
import {ApiHandler, HttpServer} from '@nu-art/http-server';
import {syncNotificationsSuppressed, syncWriteEffect} from './sync-notifications.js';
import {needsFullSync} from './full-sync.js';
import {emptyWrittenSync, MemKey_WrittenSync, recordWrittenSync} from './written-sync.js';

export interface OnSyncEnvCompleted {
	__onSyncEnvCompleted: (env: string, baseUrl: string, requiredHeaders: TypedMap<string>) => void | Promise<void>;
}

export interface OnModuleCleanupV2 {
	__onCleanupInvokedV2: () => Promise<void>;
}

export type SyncManagerBEConfig = {
	retainDeletedCount: number
}

/** One collection written outside the module. `deleted` holds the rows removed by that write. */
export type SyncCollectionRewrite = {
	collection: string;
	deleted: readonly {_id?: unknown; __created?: unknown; __updated?: unknown}[];
};

/**
 * # ModuleBE_SyncManager
 *
 * Manages all {@link ModuleBE_BaseDB} updates and deleted items to allow incremental sync with clients.
 *
 * ## Config:
 *
 * ```json
 * "ModuleBE_SyncManager" : {
 *   	retainDeletedCount: 100
 * }
 * ```
 */
export const DispatchKey_SyncBackfill = asDispatchKey('setup.sync-manager-backfill');

export class ModuleBE_SyncManager_Class
	extends Module<SyncManagerBEConfig>
	implements OnModuleCleanupV2, OnSyncEnvCompleted, OnCollectionUpgraded {

	public collection!: MongoCollection<DatabaseDef_DeletedDoc>;

	private database!: DatabaseWrapperBE;
	private dbModules!: ModuleBE_BaseDB<any>[];
	/** Private node. Holds deletedCount. Example: /state/ModuleBE_SyncManager/deletedCount */
	private resolvableFirebaseBasePath: ResolvableContent<string> = privateModuleStatePath(this.getName());

	/** Public sync stamps. Example: /public/state/ModuleBE_SyncManager/syncData */
	private publicSyncDataPath(): string {
		return syncDataNodePath(this.getName());
	}
	private deletedDocsCollectionReady = false;

	constructor() {
		super();
		this.setMinLevel(LogLevel.Debug);
		this.setDefaultConfig({retainDeletedCount: 1000});
	}

	/** A collection upgrade writes without post-write logic. Clients pull its rows by the moved lastUpdated. */
	async __onCollectionUpgraded(dbKey: string, lastUpdated: number) {
		await this.bumpLastUpdated(lastUpdated, [dbKey]);
	}

	async __onSyncEnvCompleted(env: string, baseUrl: string, requiredHeaders: TypedMap<string>) {
		await this.database.delete(resolveContent(this.resolvableFirebaseBasePath));
		await this.database.delete(publicModuleStatePath(this.getName()));
	}

	init() {
		this.collection = ModuleBE_BaseDB.resolveCollection(DBDef_DeletedDoc as any);
		this.dbModules = RuntimeBE_ModulesDB();
		this.database = ModuleBE_Firebase.createAdminSession().getDatabase();

		for (const dbModule of this.dbModules) {
			const dbKey = dbModule.dbDef.dbKey;
			const uniqueKeys = [...(dbModule.dbDef.uniqueKeys ?? ['_id'])];
			dbModule.registerPostWriteInterceptor(async (data) => {
				if (!syncNotificationsSuppressed())
					recordWrittenSync(dbKey, data);
				await this.onPostWrite(dbKey, data, uniqueKeys);
			});
		}

		HttpServer.getDefault().addApiMiddleware(
			apiDef => isSyncApiDef(apiDef),
			async () => {
				MemKey_WrittenSync.set(emptyWrittenSync());
			},
		);
	}

	/** Setup action: stamps lastUpdated for synced modules that have none. */
	@OnDispatch(graph_ProjectSetup, {key: DispatchKey_SyncBackfill})
	async backfillStaleSyncTimestamps() {
		const syncDataRef = this.database.ref<SyncDataFirebaseState>(`${this.publicSyncDataPath()}`);
		const rtdbSyncData = await syncDataRef.get({});

		const staleModules = this.dbModules.filter(dbModule => {
			const syncData = rtdbSyncData[dbModule.dbDef.dbKey];
			return !syncData || !syncData.lastUpdated;
		});

		if (staleModules.length === 0)
			return;

		this.logWarning(`Backfilling stale sync timestamps for: [${staleModules.map(m => m.dbDef.dbKey).join(', ')}]`);

		const query: FirestoreQuery<DB_Object> = {limit: 1, orderBy: [{key: '__updated', order: 'desc'}]};
		await Promise.all(staleModules.map(async module => {
			try {
				// NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
				// Why: sync timestamp is the newest row in the collection. A filtered peek would pick a visible row and lie about freshness.
				const newest = (await module.query.unManipulatedQuery(query))[0] as DB_Object | undefined;
				if (newest?.__updated) {
					rtdbSyncData[module.dbDef.dbKey] = {lastUpdated: newest.__updated};
					this.logInfo(`  ${module.dbDef.dbKey}: backfilled to ${newest.__updated}`);
				}
			} catch (e: any) {
				dispatch_onApplicationException.dispatchModule(e, this);
				this.logError(`Failed to backfill ${module.dbDef.dbKey}`, e);
			}
		}));

		await syncDataRef.set(rtdbSyncData);
	}

	@ApiHandler(ApiDef_SyncManager.smartSync)
	async calculateSmartSync(body: SyncManagerAPI_SmartSync['request']): Promise<SyncManagerAPI_SmartSync['response']> {
		const frontendCollectionNames = body.modules.map(item => item.dbKey);
		this.logVerbose(`Modules wanted: ${__stringify(frontendCollectionNames)}`);

		const permissibleModules: ModuleBE_BaseDB<any>[] = await this.filterModules(this.dbModules.filter(dbModule => frontendCollectionNames.includes(dbModule.dbDef.dbKey)));
		const modulesAllowed = filterInstances(permissibleModules.map(_module => _module.dbDef.dbKey));
		this.logVerbose(`Modules found: ${__stringify(modulesAllowed)}`);
		this.logVerbose(`Modules not found: ${frontendCollectionNames.filter(collectionName => modulesAllowed.includes(collectionName))}`);

		const dbNameToModuleMap = arrayToMap(permissibleModules, (item: ModuleBE_BaseDB<any>) => item.dbDef.dbKey);
		const syncDataResponse: (NoNeedToSyncModule | DeltaSyncModule | FullSyncModule)[] = [];
		const upToDateSyncData = await this.getOrCreateSyncData();
		const callerAccessChangedAt = await this.callerAccessChangedAtResolver();

		await Promise.all(body.modules.map(async syncRequest => {
			const moduleToCheck = dbNameToModuleMap[syncRequest.dbKey] as ModuleBE_BaseDB<any>;
			if (!moduleToCheck)
				return this.logError(`Calculating collections to sync, failing to find dbKey: ${syncRequest.dbKey}`);

			const remoteSyncData = upToDateSyncData[syncRequest.dbKey] ?? {lastUpdated: 0, oldestDeleted: 0};
			if (needsFullSync(syncRequest.lastUpdated, remoteSyncData, callerAccessChangedAt?.(syncRequest.dbKey))) {
				syncDataResponse.push({
					dbKey: syncRequest.dbKey,
					sync: SmartSync_FullSync,
					lastUpdated: remoteSyncData.lastUpdated,
				});
				return;
			}

			if (syncRequest.lastUpdated === remoteSyncData.lastUpdated) {
				syncDataResponse.push({
					dbKey: syncRequest.dbKey,
					sync: SmartSync_UpToDateSync,
					lastUpdated: remoteSyncData.lastUpdated
				});
				return;
			}

			if (syncRequest.lastUpdated !== remoteSyncData.lastUpdated) {
				let toUpdate = [];
				try {
					toUpdate = await moduleToCheck.query.where({__updated: {$gte: syncRequest.lastUpdated}});
				} catch (e: any) {
					this.logWarningBold(`Module assumed to be normal DB module: ${moduleToCheck.getName()}, collection:${moduleToCheck.dbDef.dbKey}`);
					throw e;
				}
				const itemsToReturn = {
					toUpdate: toUpdate,
					toDelete: await this.queryDeleted(syncRequest.dbKey, {where: {__updated: {$gte: syncRequest.lastUpdated}}})
				};

				syncDataResponse.push({
					dbKey: syncRequest.dbKey,
					sync: SmartSync_DeltaSync,
					lastUpdated: remoteSyncData.lastUpdated,
					items: itemsToReturn
				});
			}
		}));

		return {
			modules: syncDataResponse
		};
	}

	public getOrCreateSyncData = async () => {
		this.logVerbose('Current node path', `${this.publicSyncDataPath()}`);
		const syncDataRef = this.database.ref<SyncDataFirebaseState>(`${this.publicSyncDataPath()}`);
		const rtdbSyncData = await syncDataRef.get({});

		const dbModuleDbKeys: string[] = filterInstances(this.dbModules.map(module => module.dbDef.dbKey));
		this.logVerbose(`BE DB Modules: ${__stringify(dbModuleDbKeys)}`);

		const missingModules = this.dbModules.filter(dbModule => {
			const dbBE_SyncData = rtdbSyncData[dbModule.dbDef.dbKey];
			if (!dbBE_SyncData)
				return true;

			return false;
		});

		if (missingModules.length) {
			this.logWarning(`Syncing missing modules: `, missingModules.map(module => module.dbDef.dbKey).sort());
			const query: FirestoreQuery<DB_Object> = {limit: 1, orderBy: [{key: '__updated', order: 'desc'}]};
			const newestItems = (await Promise.all(missingModules.map(async missingModule => {
				try {
					// NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
					// Why: same as backfill — newest row in the collection, not the newest row this caller can read.
					return (await missingModule.query.unManipulatedQuery(query))[0] as DB_Object;
				} catch (e: any) {
					dispatch_onApplicationException.dispatchModule(e, this);
					this.logError(e);
				}
			})));

			newestItems.forEach((item, index) => rtdbSyncData[missingModules[index].dbDef.dbKey] = {lastUpdated: item?.__updated || 0});
			await syncDataRef.set(rtdbSyncData);
		}

		return rtdbSyncData;
	};

	private prepareItemToDelete = (collectionName: string, item: DB_Object, uniqueKeys: string[] = ['_id']): PreDB<DB_DeletedDoc> => {
		const {_id, __updated, __created, _v} = item;
		const deletedItem: PreDB<DB_DeletedDoc> = {
			__docId: _id,
			__updated,
			__created,
			_v,
			__collectionName: collectionName
		};
		uniqueKeys.forEach(key => {
			if (key === '_id')
				return;

			// @ts-ignore
			deletedItem[key] = item[key] || '';
		});
		return deletedItem;
	};

	private async onPostWrite(
		collectionName: string,
		data: PostWriteProcessingDataShape<DB_Object>,
		uniqueKeys: string[],
	): Promise<void> {
		const effect = syncWriteEffect({
			suppressed: syncNotificationsSuppressed(),
			hasUpdated: hasWrittenRows(data.updated),
			hasDeleted: data.deleted !== null && hasWrittenRows(data.deleted),
			wiped: data.deleted === null,
		});

		if (effect.stampUpdated && data.updated) {
			const latestUpdated = asArray(data.updated).reduce((acc, item) => Math.max(acc, item.__updated ?? 0), 0);
			if (latestUpdated > 0)
				await this.setLastUpdated(collectionName, latestUpdated);
		}

		if (data.deleted === null) {
			if (effect.stampWiped)
				await this.setOldestDeleted(collectionName, currentTimeMillis());
			return;
		}

		if (effect.recordDeleted && data.deleted) {
			const items = asArray(data.deleted);
			await this.afterTransaction(async () => {
				await this.onItemsDeleted(collectionName, items, uniqueKeys);
				if (effect.stampDeleted)
					await this.setLastUpdated(collectionName, currentTimeMillis());
			});
		}
	}

	private afterTransaction(fn: () => Promise<void>): void | Promise<void> {
		const transaction = getActiveTransaction() as {postTransaction?: (action: () => Promise<void>) => void} | undefined;
		if (transaction?.postTransaction) {
			transaction.postTransaction(fn);
			return;
		}
		return fn();
	}

	private async ensureDeletedDocsCollection(): Promise<void> {
		if (this.deletedDocsCollectionReady)
			return;
		if (this.collection instanceof MongoCollection) {
			const name = DBDef_DeletedDoc.backend.name;
			const db = await this.collection.getDb();
			const exists = await db.listCollections({name}).hasNext();
			if (!exists) {
				try {
					await db.createCollection(name);
				} catch (e: any) {
					if (e?.code !== 48 && e?.codeName !== 'NamespaceExists')
						throw e;
				}
			}
		}
		this.deletedDocsCollectionReady = true;
	}

	async onItemsDeleted(collectionName: string, items: DB_Object[], uniqueKeys: string[] = ['_id']) {
		await this.ensureDeletedDocsCollection();
		const toInsert = items.map(item => this.prepareItemToDelete(collectionName, item, uniqueKeys));
		const now = currentTimeMillis();
		toInsert.forEach(item => item.__updated = now);
		await this.collection.create.all(toInsert);
		const deletedCountRef = this.database.ref<number>(`${resolveContent(this.resolvableFirebaseBasePath)}/deletedCount`);
		let deletedCount = await deletedCountRef.get(0);
		deletedCount += items.length;
		await deletedCountRef.set(deletedCount);
	}

	/**
	 * Mark each rewritten collection so the next smart sync is a full sync.
	 * `oldestDeleted` and `lastUpdated` share one time, so a client that completes that sync does not full-sync again.
	 * Example: `permissions--access-groups` drops groups the browser still holds after a raw delete.
	 */
	async recalculateSyncState(changes: readonly SyncCollectionRewrite[]): Promise<void> {
		if (!this.database || !this.dbModules || changes.length === 0)
			return;

		const seen = new Set<string>();
		const now = currentTimeMillis();
		for (const change of changes) {
			const dbModule = this.dbModules.find(module => module.collection?.dbDef.backend.name === change.collection);
			if (!dbModule || seen.has(dbModule.dbDef.dbKey))
				continue;

			seen.add(dbModule.dbDef.dbKey);
			await this.database.patch<LastUpdated>(`${this.publicSyncDataPath()}/${dbModule.dbDef.dbKey}`, {
				lastUpdated: now,
				oldestDeleted: now,
			});
		}
	}

	async queryDeleted(collectionName: string, query: FirestoreQuery<DB_Object>): Promise<DB_DeletedDoc[]> {
		const finalQuery = {
			...query,
			where: {...query.where, __collectionName: collectionName}
		} as FirestoreQuery<DB_DeletedDoc>;

		const deletedItems = await this.collection.query.custom(finalQuery);
		deletedItems.forEach(_item => _item._id = (_item.__docId || _item._id) as typeof _item._id);
		return deletedItems;
	}

	__onCleanupInvokedV2 = async () => {
		if (!this.config.retainDeletedCount)
			return this.logWarning('Will not run cleanup of deleted values:\n  No "retainDeletedCount" was specified in config..');

		const deletedCountRef = this.database.ref<number>(`${resolveContent(this.resolvableFirebaseBasePath)}/deletedCount`);
		let deletedCount = await deletedCountRef.get();
		if (deletedCount === undefined) {
			deletedCount = (await this.collection.query.custom(_EmptyQuery)).length;
			await deletedCountRef.set(deletedCount);
		}

		const toDeleteCount = deletedCount - this.config.retainDeletedCount;
		if (toDeleteCount <= 0)
			return;

		this.logDebug('Docs to delete', deletedCount);
		this.logDebug('Docs to retain', this.config.retainDeletedCount);

		const deleted = await this.collection.delete.query({
			limit: toDeleteCount,
			orderBy: [{key: '__updated', order: 'asc'}]
		});
		let newDeletedCount = deletedCount - deleted.length;
		if (deleted.length !== toDeleteCount) {
			this.logError(`Expected to delete ${toDeleteCount} but actually deleted ${deleted.length}`);
			newDeletedCount = (await this.collection.query.custom(_EmptyQuery)).length;
		}

		await deletedCountRef.set(newDeletedCount);
		const map = deleted.map(item => item.__collectionName);
		const keys = filterDuplicates(map);

		await Promise.all(keys.map(key => {
			const newestDeletedItem = deleted.find(deletedItem => deletedItem.__collectionName === key)!;
			this.logDebug(`setting oldest deleted timestamp ${key} = ${newestDeletedItem.__updated}`);
			return this.setOldestDeleted(key, newestDeletedItem.__updated);
		}));
	};

	public getFullSyncData = async () => {
		const syncDataRef = this.database.ref<SyncDataFirebaseState>(`${this.publicSyncDataPath()}`);
		return (await syncDataRef.get({}));
	};

	async setLastUpdated(collectionName: string, lastUpdated: number) {
		return this.database.patch<LastUpdated>(`${this.publicSyncDataPath()}/${collectionName}`, {lastUpdated});
	}

	async setOldestDeleted(collectionName: string, oldestDeleted: number) {
		return this.database.patch<LastUpdated>(`${this.publicSyncDataPath()}/${collectionName}`, {oldestDeleted});
	}

	setModuleFilter = (filter: (modules: ModuleBE_BaseDB<any>[]) => Promise<ModuleBE_BaseDB<any>[]>) => {
		const previousFilter = this.filterModules;
		this.filterModules = async modules => filter(await previousFilter(modules));
	};

	/**
	 * Set function that allows to set a custom resolver for the rtdb node path
	 * @param resolvablePath The resolver for the node path
	 */
	setResolvablePath = (resolvablePath: ResolvableContent<string>) => {
		this.resolvableFirebaseBasePath = resolvablePath;
	};

	private filterModules = async (modules: ModuleBE_BaseDB<any>[]) => {
		return modules;
	};

	/**
	 * The app tells, per caller, when their access to a collection last changed. A browser whose stamp is older gets a full sync.
	 * Pair it with `bumpLastUpdated` at the same time, so the full sync returns a stamp past the change and does not repeat.
	 * Example: Harel left Nu-Art at 1000 and his browser holds 900, so his next sync of every collection is full.
	 */
	setCallerAccessChangedAtResolver = (resolver: CallerAccessChangedAtResolver) => {
		this.callerAccessChangedAtResolver = resolver;
	};

	private callerAccessChangedAtResolver: CallerAccessChangedAtResolver = async () => undefined;

	/**
	 * Moves each collection's `lastUpdated` up to `at`, never down. No `dbKeys`: every synced collection.
	 * Every browser syncs; one whose caller's access changed gets a full sync, the rest a delta.
	 */
	async bumpLastUpdated(at: number, dbKeys?: readonly string[]): Promise<void> {
		if (!this.database)
			return;

		const syncData = await this.getOrCreateSyncData();
		const keys = dbKeys ?? this.dbModules.map(module => module.dbDef.dbKey);
		await Promise.all(keys
			.filter(key => (syncData[key]?.lastUpdated ?? 0) < at)
			.map(key => this.setLastUpdated(key, at)));
	}
}

/** Resolved once per smart sync for the caller. Returns, per collection, when the caller's access to it last changed. */
export type CallerAccessChangedAtResolver = () => Promise<((dbKey: string) => number | undefined) | undefined>;

const hasWrittenRows = (rows: DB_Object | DB_Object[] | null | undefined): boolean =>
	!!rows && !(Array.isArray(rows) && rows.length === 0);

export const ModuleBE_SyncManager = new ModuleBE_SyncManager_Class();
