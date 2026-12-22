/*
 * Firebase is a simpler Typescript wrapper to all of firebase services.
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

import {Database, dbObjectToId, DB_Prototype, EntityNotFoundException, EntityOutdatedException, InvalidEntityVersionException} from '@nu-art/db-api-shared';
import {
	__stringify,
	_keys,
	BadImplementationException,
	compare,
	Const_UniqueKeys,
	currentTimeMillis,
	DB_Object,
	DB_Object_validator,
	deepClone,
	DefaultDBVersion,
	exists,
	filterDuplicates,
	filterInstances,
	InvalidResult,
	keepPartialObject,
	Logger,
	MUSTNeverHappenException,
	StaticLogger,
	tsValidateResult,
	TypedMap,
	UniqueId,
	ValidationException,
	ValidatorTypeResolver,
} from '@nu-art/ts-common';
import {Clause_Where, FirestoreQuery} from '@nu-art/firebase-shared';
import {composeDbObjectUniqueId, _EmptyQuery} from '@nu-art/firebase-shared';
import {addDeletedToTransaction, drainTransactionPreClose, getActiveTransaction, markTransactionWrite, MemKey_FirestoreTransaction, undoWhenTransactionFails, type TransactionWrapper} from './consts.js';
import {MongoInterface, type MqlCompiledQuery} from './MongoInterface.js';
import {assertOneTextIndex, compileMongoIndex} from './mongo-index.js';
import {assertUniqueId, CollectionHooks} from './collection-hooks.js';
import type {ClientSession, Collection as MongoDriverCollection, Db as MongoDriverDb, Document, UpdateFilter} from 'mongodb';
import {MemStorage} from '@nu-art/ts-common/mem-storage';
import {bsonBytes, splitByCommandBytes} from './mongo-command-size.js';
import {restoreSystemFields, type UpgradeInvalidRow, type UpgradeStoredRow, upgradeValidationView, type UpgradeWriteResult} from './upgrade-write.js';

/** Firestore Mongo and DocumentDB reject getMore inside a transaction. One find must fit one batch. */
const TxFindPageSize = 100;

/** One pipeline upsert. `_id` selects the row. `pipeline` is the patch Mongo applies. */
export type CollectionPatch = { _id: string, pipeline: Document[] };

export type CollectionPatchItem<Proto extends DB_Prototype> = { item: Proto['uiType'], pipeline: Document[] };

type SearchIndexSpec = {
	name: string;
	paths: readonly string[];
	sortField?: string;
	tokens?: readonly string[];
};

const searchIndexDefinition = (index: SearchIndexSpec) => ({
	mappings: {
		dynamic: false,
		fields: {
			...Object.fromEntries(index.paths.map(path => [path, {type: 'string'}])),
			...(index.sortField ? {[index.sortField]: {type: 'number'}} : {}),
			...Object.fromEntries((index.tokens ?? []).map(path => [path, {type: 'token'}])),
		},
	},
});

const searchIndexWaitMs = 30_000;
const searchRowWaitMs = 8_000;

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** A row with no status is the unit-test shape and counts as ready. */
const searchIndexReady = (row: {queryable?: boolean; status?: string} | undefined): boolean => {
	if (!row)
		return false;
	if (row.queryable === true || row.status === 'READY')
		return true;
	return row.queryable === undefined && row.status === undefined;
};

const errorText = (e: unknown): string => e instanceof Error ? e.message : String(e);

const missingCollection = (e: unknown): boolean => /does not exist/i.test(errorText(e));

const indexAlreadyExists = (e: unknown): boolean => /already exists/i.test(errorText(e));

const sameSearchFields = (
	stored: {mappings?: {dynamic?: boolean; fields?: Record<string, {type?: string}>}},
	wanted: {mappings: {dynamic: boolean; fields: Record<string, {type: string}>}},
): boolean => {
	if (stored.mappings?.dynamic !== false)
		return false;
	const left = stored.mappings.fields ?? {};
	const right = wanted.mappings.fields;
	const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
	for (const key of keys)
		if (left[key]?.type !== right[key]?.type)
			return false;
	return true;
};

/** The `__` keys every row's validator defines. The upgrade validates these and drops the rest. */
const UpgradeCoreSystemKeys = Object.keys(DB_Object_validator).filter(key => key.startsWith('__'));

const getDbDefValidator = <Proto extends DB_Prototype>(dbDef: Database<Proto>) => {
	if (typeof dbDef.modifiablePropsValidator === 'object' && typeof dbDef.generatedPropsValidator === 'object')
		return {...dbDef.generatedPropsValidator, ...dbDef.modifiablePropsValidator, ...DB_Object_validator};

	if (typeof dbDef.modifiablePropsValidator === 'function' && typeof dbDef.generatedPropsValidator === 'function')
		return [dbDef.modifiablePropsValidator, dbDef.generatedPropsValidator];

	if (typeof dbDef.modifiablePropsValidator === 'function')
		return [dbDef.modifiablePropsValidator, <T extends Proto['dbType']>(instance: T) => {
			const partialInstance = keepPartialObject(instance, _keys(dbDef.generatedPropsValidator));
			return tsValidateResult(partialInstance, dbDef.generatedPropsValidator);
		}];

	return [dbDef.generatedPropsValidator, <T extends Proto['dbType']>(instance: T) => {
		return tsValidateResult(keepPartialObject(instance, _keys(dbDef.modifiablePropsValidator)), dbDef.modifiablePropsValidator);
	}];
};

export class MongoCollection<Proto extends DB_Prototype>
	extends Logger {

	private db?: MongoDriverDb;
	mongoCollection!: MongoDriverCollection<Proto['dbType']>;
	private readonly resolveDb: () => Promise<MongoDriverDb>;
	private pendingDb?: Promise<MongoDriverDb>;
	readonly dbDef: Database<Proto>;
	readonly uniqueKeys: Proto['uniqueKeys'];
	private readonly validator;
	readonly hooks?: CollectionHooks<Proto['dbType']>;

	constructor(resolveDb: () => Promise<MongoDriverDb>, _dbDef: Database<Proto>, hooks?: CollectionHooks<Proto['dbType']>) {
		super();
		this.resolveDb = resolveDb;
		if (!/[a-z-]{3,}/.test(_dbDef.backend.name))
			StaticLogger.logWarning('Please follow name pattern for collections /[a-z-]{3,}/');

		this.dbDef = _dbDef;
		this.uniqueKeys = (this.dbDef.uniqueKeys || Const_UniqueKeys) as Proto['uniqueKeys'];
		this.validator = getDbDefValidator(_dbDef);
		this.hooks = hooks;
		this.query = this.gateApi(this.query);
		this.create = this.gateApi(this.create);
		this.set = this.gateApi(this.set);
		this.update = this.gateApi(this.update);
		this.patch = this.gateApi(this.patch);
		this.delete = this.gateApi(this.delete);
		this.ensureIndices = this.gateFn(this.ensureIndices);
		this.ensureSearchIndices = this.gateFn(this.ensureSearchIndices);
		this.findSearchIds = this.gateFn(this.findSearchIds);
		this.runTransaction = this.gateFn(this.runTransaction);
		this.runTransactionInChunks = this.gateFn(this.runTransactionInChunks);
	}

	/** Returns the open driver. One in-flight connect is shared. A failed connect can be retried. */
	async getDb(): Promise<MongoDriverDb> {
		if (this.db)
			return this.db;

		if (!this.pendingDb) {
			this.pendingDb = this.resolveDb().then(db => {
				this.db = db;
				this.mongoCollection = db.collection<Proto['dbType']>(this.dbDef.backend.name);
				return db;
			}).catch(err => {
				this.pendingDb = undefined;
				throw err;
			});
		}

		return this.pendingDb;
	}

	/** Drops the cached driver so the next operation opens a new client. */
	release(): void {
		this.db = undefined;
		this.pendingDb = undefined;
	}

	private gateFn<Fn extends (...args: any[]) => Promise<any>>(fn: Fn): Fn {
		const gated = async (...args: Parameters<Fn>): Promise<Awaited<ReturnType<Fn>>> => {
			await this.getDb();
			return fn(...args);
		};
		// The wrapper is the same call shape; TS cannot see that through the generic.
		return gated as Fn;
	}

	private gateApi<T>(api: T): T {
		if (typeof api === 'function')
			return this.gateFn(api as (...args: any[]) => Promise<any>) as T;

		if (!api || typeof api !== 'object')
			return api;

		const gated: Record<string, unknown> = {};
		for (const key of Object.keys(api))
			gated[key] = this.gateApi((api as Record<string, unknown>)[key]);

		return gated as T;
	}

	private getSession(): ClientSession | undefined {
		const session = getActiveTransaction();
		if (!session)
			return undefined;

		const txState = (session as { transaction?: { state?: string } }).transaction?.state;
		if (txState === 'TRANSACTION_COMMITTED' || txState === 'TRANSACTION_ABORTED')
			this.logWarning(`SESSION-STALE [${this.dbDef.dbKey}] txState=${txState}`);

		return session;
	}

	private sessionOpts() {
		const session = this.getSession();
		return session ? {session} : {};
	}

	private assertUniqueId(item: Proto['uiType']): Proto['dbType']['_id'] {
		return assertUniqueId<Proto>(item as Proto['dbType'], this.uniqueKeys);
	}

	private async _findCompiled(compiled: MqlCompiledQuery<Proto['dbType']>): Promise<Proto['dbType'][]> {
		const session = this.getSession();
		const opts = session ? {session, batchSize: compiled.limit ?? TxFindPageSize} : {};
		let cursor = this.mongoCollection.find(compiled.filter, opts);

		if (compiled.sort)
			cursor = cursor.sort(compiled.sort);

		if (compiled.projection)
			cursor = cursor.project(compiled.projection);

		if (compiled.skip)
			cursor = cursor.skip(compiled.skip);

		if (compiled.limit)
			cursor = cursor.limit(compiled.limit);

		return await cursor.toArray() as Proto['dbType'][];
	}

	private async _customQuery(tsQuery: FirestoreQuery<Proto['dbType']>, canManipulateQuery: boolean): Promise<Proto['dbType'][]> {
		if (canManipulateQuery)
			tsQuery = this.hooks?.manipulateQuery?.(deepClone(tsQuery)) ?? tsQuery;

		const compiled = MongoInterface.buildQuery<Proto['dbType']>(tsQuery);
		this.logDebug(`_customQuery [${this.dbDef.dbKey}] filter=${__stringify(compiled.filter)} manipulated=${canManipulateQuery}`);

		if (!this.getSession()) {
			const results = await this._findCompiled(compiled);
			this.logDebug(`_customQuery [${this.dbDef.dbKey}] results=${results.length} ids=${results.map(r => r._id).join(',')}`);
			return results;
		}

		const results: Proto['dbType'][] = [];
		let skip = compiled.skip ?? 0;
		while (true) {
			const take = compiled.limit !== undefined ? Math.min(TxFindPageSize, compiled.limit - results.length) : TxFindPageSize;
			if (take <= 0)
				break;

			const page = await this._findCompiled({...compiled, skip, limit: take});
			results.push(...page);
			if (page.length < take)
				break;

			skip += take;
		}

		this.logDebug(`_customQuery [${this.dbDef.dbKey}] results=${results.length} ids=${results.map(r => r._id).join(',')}`);
		return results;
	}

	query = Object.freeze({
		unique: async (_id: Proto['uniqueParam']): Promise<Proto['dbType'] | undefined> => {
			const idStr = typeof _id !== 'string' ? this.assertUniqueId(_id) : _id;
			const results = await this._customQuery({where: {_id: idStr} as Clause_Where<Proto['dbType']>}, true);
			this.logDebug(`query.unique [${this.dbDef.dbKey}] _id=${idStr} found=${!!results.length}`);
			return results[0];
		},
		/**
		 * Read-by-id that bypasses the query interceptors (no __access enforcement).
		 * Sanctioned internal use only: original-loads for write/delete and self-loads
		 * that cannot pass through an access filter. Mirrors FirestoreCollection for type parity.
		 */
		uniqueUnmanipulated: async (_id: Proto['uniqueParam']): Promise<Proto['dbType'] | undefined> => {
			const idStr = typeof _id !== 'string' ? this.assertUniqueId(_id) : _id;
			const result = await this.mongoCollection.findOne({_id: idStr} as any, this.sessionOpts());
			return result as Proto['dbType'] | undefined;
		},
		uniqueAssert: async (_id: Proto['uniqueParam']): Promise<Proto['dbType']> => {
			const result = await this.query.unique(_id);
			if (!result)
				throw new EntityNotFoundException(`Could not find ${this.dbDef.entityName} with _id: ${__stringify(_id)}`);

			return result;
		},
		uniqueWhere: async (where: Clause_Where<Proto['dbType']>) => this.query.uniqueCustom({where}),
		uniqueCustom: async (query: FirestoreQuery<Proto['dbType']>) => {
			const results = await this.query.custom(query);
			if (results.length === 0)
				throw new EntityNotFoundException(`Could not find ${this.dbDef.entityName} with unique query: ${JSON.stringify(query)}`);

			if (results.length > 1)
				throw new BadImplementationException(`Too many results (${results.length}) in collection (${this.dbDef.dbKey}) for query: ${__stringify(query)}`);

			return results[0];
		},
		all: async (_ids: (Proto['uniqueParam'])[]): Promise<(Proto['dbType'] | undefined)[]> => {
			const idStrs = _ids.map(id => typeof id !== 'string' ? this.assertUniqueId(id) : id);
			if (!idStrs.length)
				return [];

			const results = await this._customQuery({where: {_id: {$in: idStrs}} as any}, false);
			const resultMap = new Map(results.map(r => [r._id, r]));
			return idStrs.map(id => resultMap.get(id));
		},
		custom: async (query: FirestoreQuery<Proto['dbType']>): Promise<Proto['dbType'][]> => {
			return this._customQuery(query, true);
		},
		where: async (where: Clause_Where<Proto['dbType']>): Promise<Proto['dbType'][]> => {
			return this.query.custom({where});
		},
		/**
		 * Bypasses query interceptors (including document __access enforcement).
		 * NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
		 * Prefer a service-account permission context with normal query APIs so access rules still apply.
		 */
		unManipulatedQuery: async (query: FirestoreQuery<Proto['dbType']>): Promise<Proto['dbType'][]> => {
			return this._customQuery(query, false);
		},
		join: async (pipeline: Document[]): Promise<Record<string, unknown>[]> => {
			this.logDebug(`query.join [${this.dbDef.dbKey}] stages=${pipeline.length}`);
			// Aggregate getMore is rejected inside a Firestore Mongo transaction. Snapshot isolation is not required for joins.
			const results = await this.mongoCollection.aggregate(pipeline).toArray();
			return results as Record<string, unknown>[];
		},
	});

	uniqueGetOrCreate = async (where: Clause_Where<Proto['dbType']>, toCreate: () => Promise<Proto['uiType']>) => {
		try {
			return await this.query.uniqueWhere(where);
		} catch (e: any) {
			return toCreate();
		}
	};

	private prepareForCreate = async (item: Proto['uiType'], upgrade = true): Promise<Proto['dbType']> => {
		const now = currentTimeMillis();
		item._id = this.assertUniqueId(item);
		item.__updated = item.__created = now;
		if (upgrade) {
			item._v = this.getVersion();
			await this.hooks?.upgradeInstances([item]);
		}

		await this.hooks?.preWriteProcessing?.(item, undefined);
		this.validateItem(item as Proto['dbType']);
		return item as Proto['dbType'];
	};

	private prepareForSet = async (updatedItem: Proto['dbType'], dbItem?: Proto['dbType'], upgrade = true): Promise<Proto['dbType']> => {
		if (!dbItem)
			return this.prepareForCreate(updatedItem);

		updatedItem._id = this.assertUniqueId(updatedItem);
		updatedItem.__created = dbItem.__created;

		this.dbDef.lockKeys?.forEach(lockedKey => {
			if (exists(dbItem[lockedKey]))
				updatedItem[lockedKey] = dbItem[lockedKey];
		});

		updatedItem.__updated = currentTimeMillis();

		if (this.needsUpgrade(updatedItem._v))
			await this.hooks?.upgradeInstances([updatedItem]);

		updatedItem._v = this.getVersion();
		await this.hooks?.preWriteProcessing?.(updatedItem, dbItem);
		this.validateItem(updatedItem);
		return updatedItem;
	};

	create = Object.freeze({
		item: async (preDBItem: Proto['uiType']): Promise<Proto['dbType']> => {
			const dbItem = await this.prepareForCreate(preDBItem);
			markTransactionWrite(dbItem);
			this.logDebug(`create.item [${this.dbDef.dbKey}] _id=${dbItem._id}`);
			const result = await this.mongoCollection.insertOne(dbItem as any, this.sessionOpts());
			this.logDebug(`create.item [${this.dbDef.dbKey}] acknowledged=${result.acknowledged} insertedId=${result.insertedId}`);
			await this.hooks?.postWriteProcessing?.({updated: dbItem}, 'create');
			return dbItem;
		},
		all: async (preDBItems: Proto['uiType'][]): Promise<Proto['dbType'][]> => {
			if (preDBItems.length === 1)
				return [await this.create.item(preDBItems[0])];

			const dbItems = await Promise.all(preDBItems.map(item => this.prepareForCreate(item)));
			this.assertNoDuplicatedIds(dbItems, 'create.all');
			markTransactionWrite(dbItems);
			await this.mongoCollection.insertMany(dbItems as any[], this.sessionOpts());
			await this.hooks?.postWriteProcessing?.({updated: dbItems}, 'create');
			return dbItems;
		},
	});

	set = Object.freeze({
		item: async (preDBItem: Proto['uiType']): Promise<Proto['dbType']> => {
			const session = this.getSession();
			if (!session)
				return this.runTransaction(() => this.set.item(preDBItem), 'set.item');

			preDBItem._id = this.assertUniqueId(preDBItem);
			// original-load must see the true record regardless of caller read-access:
			// write authorization is governed by the pre-write interceptor (writers/owners),
			// and a readers-filtered load would hide an existing doc and allow a create-branch overwrite.
			const currDBItem = await this.query.uniqueUnmanipulated(preDBItem._id as Proto['uniqueParam']);

			if ((currDBItem?.__updated || 0) > ((preDBItem as DB_Object).__updated || currentTimeMillis()))
				throw new EntityOutdatedException(`Item is outdated: ${this.dbDef.backend.name}/${currDBItem?._id}`);

			const dbItem = await this.prepareForSet(preDBItem as Proto['dbType'], currDBItem, false);
			markTransactionWrite(dbItem);
			await this.mongoCollection.replaceOne({_id: dbItem._id} as any, dbItem as any, {upsert: true, ...this.sessionOpts()});
			await this.hooks?.postWriteProcessing?.({before: currDBItem, updated: dbItem}, 'set');
			return dbItem;
		},
		all: async (items: (Proto['uiType'] | Proto['dbType'])[]): Promise<Proto['dbType'][]> => {
			if (this.getSession())
				return this._setAll(items);

			return this.runTransactionInChunks(items, (chunk) => this._setAll(chunk), item => bsonBytes({
				replaceOne: {filter: {_id: (item as {_id?: string})._id}, replacement: item, upsert: true},
			}));
		},
		multi: async (items: (Proto['uiType'] | Proto['dbType'])[]): Promise<Proto['dbType'][]> => {
			return this._setAll(items);
		},
	});

	/**
	 * The collection upgrade's own save. Only ModuleBE_BaseDB.upgradeCollection calls it, through ts-ignore.
	 * It writes the upgraded rows as they are. No pre-write logic, no access check, no post-write logic runs.
	 * Each row keeps the `__` fields it was read with, gets the latest `_v` and a new `__updated`, and must validate.
	 * A row replaces the stored one only while the stored `__updated` is still the one read.
	 * Example: a user saves row A between the read and this write. A is left alone and returned in `changed`.
	 */
	// @ts-ignore — invoked from ModuleBE_BaseDB.upgradeCollection only
	private upgradeInstances = async (items: Proto['dbType'][], storedRows: ReadonlyMap<string, UpgradeStoredRow>): Promise<UpgradeWriteResult<Proto['dbType']>> => {
		const now = currentTimeMillis();
		const version = this.getVersion();
		const invalid: UpgradeInvalidRow[] = [];
		const ready: {item: Proto['dbType'], readUpdated: number | null}[] = [];

		for (const item of items) {
			const stored = storedRows.get(item._id);
			if (!stored)
				throw new MUSTNeverHappenException(`Upgrade row ${item._id} of '${this.dbDef.dbKey}' was not read before the write`);

			restoreSystemFields(item as unknown as Record<string, unknown>, stored);
			item.__updated = now;
			item._v = version;
			try {
				this.validateItem(upgradeValidationView(item, UpgradeCoreSystemKeys));
			} catch (e: unknown) {
				invalid.push({_id: item._id, error: errorText(e)});
				continue;
			}

			ready.push({item, readUpdated: stored.__updated ?? null});
		}

		if (!ready.length)
			return {written: [], invalid, changed: []};

		this.assertNoDuplicatedIds(ready.map(({item}) => item), 'upgradeInstances');
		await this.bulkWriteWithinCommandLimit(ready.map(({item, readUpdated}) => ({
			replaceOne: {
				filter: {_id: item._id, __updated: readUpdated},
				replacement: item,
				upsert: false,
			},
		})));

		// A replace that matched nothing leaves the stored stamp. Those rows changed or were deleted after the read.
		const ids = ready.map(({item}) => item._id);
		const landed = await this.mongoCollection
			.find({_id: {$in: ids}, __updated: now} as any, {projection: {_id: 1}, ...this.sessionOpts()})
			.toArray();
		const landedIds = new Set(landed.map(row => row._id as string));
		return {
			written: ready.map(({item}) => item).filter(item => landedIds.has(item._id)),
			invalid,
			changed: ids.filter(id => !landedIds.has(id)),
		};
	};

	private _setAll = async (items: (Proto['uiType'] | Proto['dbType'])[]): Promise<Proto['dbType'][]> => {
		const ids = items.map(item => {
			(item as any)._id = this.assertUniqueId(item);
			return (item as any)._id as string;
		});
		const existingItems = filterInstances(await this.query.all(ids as Proto['uniqueParam'][]));
		const existingMap = new Map(existingItems.map(item => [item._id, item]));

		const preparedItems = await Promise.all(items.map(async (item) => {
			const existing = existingMap.get((item as any)._id);
			return !exists(existing)
				? await this.prepareForCreate(item)
				: await this.prepareForSet(item as Proto['dbType'], existing!);
		}));

		this.assertNoDuplicatedIds(preparedItems, 'set.all');

		const ops = preparedItems.map(item => ({
			replaceOne: {
				filter: {_id: item._id},
				replacement: item,
				upsert: true,
			}
		}));

		await this.bulkWriteWithinCommandLimit(ops);
		if (preparedItems.length)
			await this.hooks?.postWriteProcessing?.({before: existingItems, updated: preparedItems}, 'set');

		return preparedItems;
	};

	/**
	 * One bulkWrite of aggregation-pipeline updateOne upserts.
	 * Mongo inserts a missing row and patches an existing one. The caller does not read first.
	 */
	private _patchAll = async (updates: CollectionPatch[]): Promise<CollectionPatch[]> => {
		if (!updates.length)
			return [];

		const ops = updates.map(update => ({
			updateOne: {
				filter: {_id: update._id},
				update: update.pipeline,
				upsert: true,
			},
		}));
		await this.bulkWriteWithinCommandLimit(ops);
		await this.hooks?.postWriteProcessing?.({
			updated: updates.map(update => ({_id: update._id} as Proto['dbType'])),
		}, 'update');
		return updates;
	};

	/**
	 * Pipeline patch. Every call ends in {@link _patchAll}.
	 * unique and item are one row. all and allItems are many, in a transaction.
	 * multi skips the transaction.
	 */
	patch = Object.freeze({
		unique: async (id: Proto['uniqueParam'], pipeline: Document[]): Promise<CollectionPatch[]> => {
			const idStr = typeof id !== 'string' ? this.assertUniqueId(id) : id;
			return this.patch.all([{_id: idStr, pipeline}]);
		},
		item: async (item: Proto['uiType'], pipeline: Document[]): Promise<CollectionPatch[]> => {
			item._id = this.assertUniqueId(item);
			return this.patch.unique(item._id as Proto['uniqueParam'], pipeline);
		},
		all: async (updates: CollectionPatch[]): Promise<CollectionPatch[]> => {
			if (!updates.length)
				return [];

			if (!this.getSession())
				return this.runTransactionInChunks(updates, (chunk) => this._patchAll(chunk), update => bsonBytes({
					updateOne: {filter: {_id: update._id}, update: update.pipeline, upsert: true},
				}));

			return this._patchAll(updates);
		},
		allItems: async (items: CollectionPatchItem<Proto>[]): Promise<CollectionPatch[]> => {
			const updates = items.map(({item, pipeline}) => {
				item._id = this.assertUniqueId(item);
				return {_id: item._id as string, pipeline};
			});
			return this.patch.all(updates);
		},
		multi: {
			all: async (updates: CollectionPatch[]): Promise<CollectionPatch[]> => this._patchAll(updates),
			items: async (items: CollectionPatchItem<Proto>[]): Promise<CollectionPatch[]> => {
				const updates = items.map(({item, pipeline}) => {
					item._id = this.assertUniqueId(item);
					return {_id: item._id as string, pipeline};
				});
				return this.patch.multi.all(updates);
			},
		},
	});

	/** Access-asserted partial update — Mongo update operators only (e.g. `$inc`, `$set`). */
	update = Object.freeze({
		item: async (_id: Proto['uniqueParam'], operators: UpdateFilter<Proto['dbType']>): Promise<Proto['dbType']> => {
			const session = this.getSession();
			if (!session)
				return this.runTransaction(() => this.update.item(_id, operators), 'update.item');

			const idStr = typeof _id !== 'string' ? this.assertUniqueId(_id as Proto['uiType']) : _id;
			const currDBItem = await this.query.uniqueUnmanipulated(_id);
			if (!currDBItem)
				throw new EntityNotFoundException(`Could not find ${this.dbDef.entityName} with _id: ${__stringify(_id)}`);

			const uiItem = deepClone(currDBItem) as Proto['uiType'];
			await this.hooks?.preWriteProcessing?.(uiItem, currDBItem);

			const now = currentTimeMillis();
			const mergedOperators = {
				...operators,
				$set: {
					...(operators.$set as Record<string, unknown> | undefined),
					__updated: now,
					_v: this.getVersion(),
				},
			} as UpdateFilter<Proto['dbType']>;

			markTransactionWrite(mergedOperators);
			this.logDebug(`update.item [${this.dbDef.dbKey}] _id=${idStr}`);
			const updated = await this.mongoCollection.findOneAndUpdate(
				{_id: idStr} as any,
				mergedOperators,
				{returnDocument: 'after', ...this.sessionOpts()},
			) as Proto['dbType'] | null;

			if (!updated)
				throw new EntityNotFoundException(`Could not find ${this.dbDef.entityName} with _id: ${__stringify(_id)} after update`);

			this.validateItem(updated);
			await this.hooks?.postWriteProcessing?.({before: currDBItem, updated}, 'update');
			return updated;
		},
	});

	ensureIndices = async (): Promise<void> => {
		const indices = this.dbDef.indices ?? [];
		assertOneTextIndex(indices);
		for (const idx of indices) {
			const compiled = compileMongoIndex(idx);
			await this.mongoCollection.createIndex(compiled.spec, compiled.options);
		}
	};

	/**
	 * Create each Atlas Search index when the name is missing.
	 * Update it when the stored field list differs.
	 * Wait until the index is queryable.
	 * A server without mongot logs and returns. Search calls then fail.
	 */
	ensureSearchIndices = async (indices: readonly SearchIndexSpec[]): Promise<void> => {
		for (const index of indices)
			await this.ensureOneSearchIndex(index);
	};

	/** List fails on a collection that has no documents yet. Create it, then build the index. */
	private async ensureOneSearchIndex(index: SearchIndexSpec): Promise<void> {
		try {
			await this.writeSearchIndex(index);
		} catch (e: unknown) {
			if (!missingCollection(e))
				throw e;
			try {
				await (await this.getDb()).createCollection(this.dbDef.backend.name);
			} catch (createError: unknown) {
				if (!indexAlreadyExists(createError))
					throw createError;
			}
			await this.writeSearchIndex(index);
		}
	}

	private async writeSearchIndex(index: SearchIndexSpec): Promise<void> {
		let existing: {name?: string; queryable?: boolean; status?: string; definition?: unknown; latestDefinition?: unknown}[];
		try {
			existing = await this.mongoCollection.listSearchIndexes(index.name).toArray();
		} catch (e: unknown) {
			if (missingCollection(e))
				throw e;
			this.logWarning(`Search index list failed on ${this.dbDef.backend.name}. ${e}`);
			return;
		}

		const definition = searchIndexDefinition(index);
		const stored = existing[0];
		if (stored) {
			const storedDef = (stored.latestDefinition ?? stored.definition) as {mappings?: {dynamic?: boolean; fields?: Record<string, {type?: string}>}} | undefined;
			if (storedDef && !sameSearchFields(storedDef, definition)) {
				await this.mongoCollection.updateSearchIndex(index.name, definition);
				this.logInfo(`Updated search index ${index.name} on ${this.dbDef.backend.name}`);
			}
		} else {
			try {
				await this.mongoCollection.createSearchIndex({
					name: index.name,
					type: 'search',
					definition,
				});
				this.logInfo(`Created search index ${index.name} on ${this.dbDef.backend.name} (${index.paths.join(', ')})`);
			} catch (e: unknown) {
				if (!indexAlreadyExists(e))
					throw e;
			}
		}
		await this.waitUntilSearchReady(index.name);
	}

	/** The test runner calls this before $search so a startup miss still builds the index. */
	private async ensureNamedSearchIndex(name: string): Promise<void> {
		const spec = this.dbDef.atlasSearch?.find(index => index.name === name);
		if (!spec)
			return;
		await this.ensureSearchIndices([spec]);
	}

	/** Poll until the named search index can serve a query. A missing mongot returns. */
	private async waitUntilSearchReady(name: string): Promise<void> {
		const deadline = Date.now() + searchIndexWaitMs;
		while (Date.now() <= deadline) {
			try {
				const rows = await this.mongoCollection.listSearchIndexes(name).toArray();
				if (searchIndexReady(rows[0] as {queryable?: boolean; status?: string} | undefined))
					return;
			} catch (e: unknown) {
				this.logWarning(`Search index list failed on ${this.dbDef.backend.name}. ${e}`);
				return;
			}
			await delay(250);
		}
		throw new Error(`Search index ${name} on ${this.dbDef.backend.name} was not queryable`);
	}

	/**
	 * On the test Mongo, a new row is searchable only after mongot indexes it.
	 * Two identical non-empty reads mean the rows are in the index.
	 * An empty read waits until the deadline, then returns empty.
	 */
	private async readUntilIndexed<T>(read: () => Promise<T[]>, idOf: (row: T) => string): Promise<T[]> {
		if (!process.env.MONGODB_EMULATOR_HOST)
			return read();

		const deadline = Date.now() + searchRowWaitMs;
		let previous = '';
		let latest: T[] = [];
		while (true) {
			latest = await read();
			const key = latest.map(idOf).sort().join('\n');
			if (latest.length > 0 && key === previous)
				return latest;
			previous = key;
			if (Date.now() >= deadline)
				return latest;
			await delay(250);
		}
	}

	/**
	 * Newest matching ids, capped by `window.limit`.
	 * Sort field is the number on the search document. Throws when mongot or the index is not ready.
	 */
	findNewestIds = async (
		indexName: string,
		paths: readonly string[],
		words: readonly string[],
		sortField: string,
		window: {limit: number; searchAfter?: string; orgId?: string; from?: number; to?: number},
	): Promise<{id: string; updated: number; token?: string}[]> => {
		if (words.length === 0 || window.limit < 1)
			return [];

		const filter: Record<string, unknown>[] = [];
		if (window.orgId)
			filter.push({equals: {path: '_orgId', value: window.orgId}});
		if (window.from !== undefined || window.to !== undefined) {
			const range: {path: string; gte?: number; lt?: number} = {path: sortField};
			if (window.from !== undefined)
				range.gte = window.from;
			if (window.to !== undefined)
				range.lt = window.to;
			filter.push({range});
		}

		const text = {query: [...words], path: [...paths], matchCriteria: 'any' as const};
		const search: Record<string, unknown> = {
			index: indexName,
			sort: {[sortField]: -1},
			...(window.searchAfter ? {searchAfter: window.searchAfter} : {}),
			...(filter.length > 0
				? {compound: {must: [{text}], filter}}
				: {text}),
		};

		if (process.env.MONGODB_EMULATOR_HOST)
			await this.ensureNamedSearchIndex(indexName);

		return this.readUntilIndexed(async () => {
			const rows = await this.mongoCollection.aggregate<{_id: string; updated?: number; token?: string}>([
				{$search: search},
				{$limit: window.limit},
				{$project: {_id: 1, updated: `$${sortField}`, token: {$meta: 'searchSequenceToken'}}},
			]).toArray();

			return rows.map(row => ({
				id: String(row._id),
				updated: typeof row.updated === 'number' ? row.updated : 0,
				...(row.token ? {token: row.token} : {}),
			}));
		}, row => row.id);
	};

	/** Ids whose analyzed fields match any word. Throws when mongot or the index is not ready. */
	findSearchIds = async (indexName: string, paths: readonly string[], words: readonly string[]): Promise<string[]> => {
		if (words.length === 0)
			return [];

		if (process.env.MONGODB_EMULATOR_HOST)
			await this.ensureNamedSearchIndex(indexName);

		return this.readUntilIndexed(async () => {
			const rows = await this.mongoCollection.aggregate<{_id: string}>([
				{
					$search: {
						index: indexName,
						text: {
							query: [...words],
							path: [...paths],
							matchCriteria: 'any',
						},
					},
				},
				{$project: {_id: 1}},
			]).toArray();

			return rows.map(row => String(row._id));
		}, row => row);
	};

	private _deleteAll = async (ids: UniqueId[]): Promise<Proto['dbType'][]> => {
		const items = filterInstances(await this.query.all(ids as Proto['uniqueParam'][]));

		addDeletedToTransaction({
			dbKey: this.dbDef.dbKey,
			ids: items.map(dbObjectToId)
		});

		await this.hooks?.canDeleteItems(items);
		for (const chunk of splitByCommandBytes(ids, id => bsonBytes({_id: id}))) {
			const filter = {_id: {$in: chunk.items}};
			markTransactionWrite(filter);
			await this.mongoCollection.deleteMany(filter as any, this.sessionOpts());
		}
		await this.hooks?.postWriteProcessing?.({deleted: items}, 'delete');
		return items;
	};

	delete = Object.freeze({
		unique: async (id: Proto['uniqueParam']): Promise<Proto['dbType'] | undefined> => {
			const idStr = typeof id !== 'string' ? this.assertUniqueId(id) : id;
			const session = this.getSession();
			if (!session)
				return this.runTransaction(() => this.delete.unique(id), 'delete.unique');

			// delete authorization is governed by the pre-delete interceptor (deleters/owners),
			// so the original-load is read-access-independent.
			const dbItem = await this.query.uniqueUnmanipulated(id);
			if (!dbItem)
				return;

			addDeletedToTransaction({dbKey: this.dbDef.entityName, ids: [dbItem._id]});
			await this.hooks?.canDeleteItems([dbItem]);
			markTransactionWrite({_id: idStr});
			await this.mongoCollection.deleteOne({_id: idStr} as any, this.sessionOpts());
			await this.hooks?.postWriteProcessing?.({deleted: dbItem}, 'delete');
			return dbItem;
		},
		item: async (item: Proto['uiType']): Promise<Proto['dbType'] | undefined> => {
			item._id = this.assertUniqueId(item);
			return this.delete.unique(item._id as Proto['uniqueParam']);
		},
		all: async (ids: (Proto['uniqueParam'])[]): Promise<Proto['dbType'][]> => {
			const idStrs = ids.map(id => typeof id !== 'string' ? this.assertUniqueId(id) : id);
			if (!this.getSession())
				return this.runTransactionInChunks(idStrs, (chunk) => this._deleteAll(chunk), id => bsonBytes({_id: id}));

			return this._deleteAll(idStrs);
		},
		allItems: async (items: Proto['uiType'][]): Promise<Proto['dbType'][]> => {
			const ids = items.map(item => {
				(item as any)._id = this.assertUniqueId(item);
				return (item as any)._id as string;
			});
			if (!this.getSession())
				return this.runTransactionInChunks(ids, (chunk) => this._deleteAll(chunk), id => bsonBytes({_id: id}));

			return this._deleteAll(ids);
		},
		query: async (query: FirestoreQuery<Proto['dbType']>): Promise<Proto['dbType'][]> => {
			if (!exists(query) || compare(query, _EmptyQuery))
				throw new MUSTNeverHappenException('An empty query was passed to delete.query!');

			const items = await this.query.custom(query);
			const ids = filterInstances(items.map(dbObjectToId));
			if (!this.getSession()) {
				await this.runTransactionInChunks(ids, (chunk) => this._deleteAll(chunk), id => bsonBytes({_id: id}));
				return items;
			}

			return this._deleteAll(ids);
		},
		allDocs: async (_docs: any[]): Promise<Proto['dbType'][]> => {
			const ids = _docs.map((d: any) => d._id || d.ref?.id).filter(Boolean);
			if (!this.getSession())
				return this.runTransactionInChunks(ids, (chunk) => this._deleteAll(chunk), id => bsonBytes({_id: id}));

			return this._deleteAll(ids);
		},
		where: async (where: Clause_Where<Proto['dbType']>): Promise<Proto['dbType'][]> => {
			return this.delete.query({where});
		},
		// NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
		// Why: delete must see every matching row, including ones the caller cannot read, or leftovers survive.
		unManipulatedQuery: async (query: FirestoreQuery<Proto['dbType']>): Promise<Proto['dbType'][]> => {
			if (!exists(query) || compare(query, _EmptyQuery))
				throw new MUSTNeverHappenException('An empty query was passed to delete.unManipulatedQuery!');

			const items = await this._customQuery(query, false);
			const ids = filterInstances(items.map(dbObjectToId));
			if (!this.getSession()) {
				await this.runTransactionInChunks(ids, (chunk) => this._deleteAll(chunk), id => bsonBytes({_id: id}));
				return items;
			}

			return this._deleteAll(ids);
		},
		multi: {
			all: async (ids: UniqueId[]) => this._deleteAll(ids),
			items: async (items: Proto['uiType'][]) => {
				const _ids = items.map(item => {
					(item as any)._id = this.assertUniqueId(item);
					return (item as any)._id as string;
				});
				return this._deleteAll(_ids);
			},
			allDocs: async (_docs: any[]): Promise<Proto['dbType'][]> => {
				const ids = _docs.map((d: any) => d._id || d.ref?.id).filter(Boolean);
				return this._deleteAll(ids);
			},
			query: async (query: FirestoreQuery<Proto['dbType']>) => {
				const items = await this.query.custom(query);
				const ids = filterInstances(items.map(dbObjectToId));
				return this._deleteAll(ids);
			}
		},
		yes: {iam: {sure: {iwant: {todelete: {the: {collection: {
			delete: async () => {
				markTransactionWrite({});
				await this.mongoCollection.deleteMany({}, this.sessionOpts());
				await this.hooks?.postWriteProcessing?.({deleted: null}, 'delete');
			}
		}}}}}}}
	});

	runTransaction = async <ReturnType>(processor: () => Promise<ReturnType>, label?: string): Promise<ReturnType> => {
		const existingSession = this.getSession();
		if (existingSession)
			return processor();

		const tag = label ? `${this.dbDef.dbKey}:${label}` : this.dbDef.dbKey;
		const client = (await this.getDb()).client;
		const session = client.startSession();
		this.logDebug(`TX-START [${tag}]`);
		try {
			let result: ReturnType;
			const wrapper: TransactionWrapper & {writeCount: number} = {
				transaction: session,
				active: true,
				writeCount: 0,
				writeBytes: 0,
				beginTransaction: () => session.startTransaction(),
			};
			const parentStorage = MemStorage.getStore();
			await undoWhenTransactionFails(wrapper, this, async () => {
				try {
					await new MemStorage().init(async () => {
						MemKey_FirestoreTransaction.set(wrapper);
						result = await processor();
						await drainTransactionPreClose(wrapper);
					}, parentStorage);
				} catch (e) {
					wrapper.active = false;
					if (wrapper.writeCount > 0)
						await session.abortTransaction();

					throw e;
				}

				wrapper.active = false;
				if (wrapper.writeCount > 0) {
					await session.commitTransaction();
					this.logInfo(JSON.stringify({
						event: 'mongo/tx-commit',
						tag,
						bytes: wrapper.writeBytes,
						writes: wrapper.writeCount,
					}));
				}
			});

			this.logDebug(`TX-END [${tag}] writes=${wrapper.writeCount}`);
			return result!;
		} finally {
			await session.endSession();
		}
	};

	/** Send one bulkWrite per command. A command stays under 16 MB. */
	private async bulkWriteWithinCommandLimit(ops: readonly object[]): Promise<void> {
		for (const chunk of splitByCommandBytes(ops, bsonBytes)) {
			markTransactionWrite(chunk.items);
			await this.mongoCollection.bulkWrite(chunk.items as any[], this.sessionOpts());
		}
	}

	/**
	 * One session per command. The next session starts when the next item would pass the 16 MB command limit.
	 * Example: 2 small rows stay in one session. A row that does not fit starts a second session.
	 */
	runTransactionInChunks = async <T = any, R = any>(
		items: T[],
		processor: (chunk: T[]) => Promise<R[]>,
		sizeOf: (item: T) => number = item => bsonBytes(item),
	): Promise<R[]> => {
		const chunks = splitByCommandBytes(items, sizeOf);
		const results: R[] = [];
		let committedBytes = 0;

		for (let index = 0; index < chunks.length; index++) {
			const chunk = chunks[index];
			if (index > 0) {
				this.logInfo(JSON.stringify({
					event: 'mongo/tx-rotate',
					tag: this.dbDef.dbKey,
					bytes: committedBytes,
					chunk: index + 1,
					chunks: chunks.length,
					items: chunk.items.length,
				}));
			}

			const chunkResult = await this.runTransaction(() => processor(chunk.items), `chunk(${chunk.items.length})`);
			results.push(...chunkResult);
			committedBytes = chunk.bytes;
		}

		return results;
	};

	getVersion = () => {
		return this.dbDef.versions?.[0] || DefaultDBVersion;
	};

	needsUpgrade = (version?: string) => {
		const versions = this.dbDef.versions as string[] || [DefaultDBVersion];
		if (!version)
			return false;

		const index = versions.indexOf(version);
		if (index === -1)
			throw new InvalidEntityVersionException(`Provided item with version(${version}) which doesn't exist for collection '${this.dbDef.dbKey} (${__stringify(this.dbDef.versions)})' `);

		return index !== 0;
	};

	validateItem(dbItem: Proto['dbType']) {
		const results = tsValidateResult(dbItem, this.validator as ValidatorTypeResolver<Proto['dbType']>);
		if (results)
			this.onValidationError(dbItem, results as InvalidResult<Proto['dbType']>);
	}

	protected onValidationError(instance: Proto['dbType'], results: InvalidResult<Proto['dbType']>) {
		StaticLogger.logError(`error validating ${this.dbDef.entityName}:`, instance, 'With Error: ', results);
		throw new ValidationException(`error validating ${this.dbDef.entityName}`, instance, results);
	}

	private assertNoDuplicatedIds(items: Proto['dbType'][], originFunctionName: string) {
		if (filterDuplicates(items, dbObjectToId).length === items.length)
			return;

		const idCountMap: TypedMap<number> = items.reduce<TypedMap<number>>((countMap, item) => {
			countMap[item._id] = !exists(countMap[item._id]) ? 1 : 1 + countMap[item._id];
			return countMap;
		}, {});

		_keys(idCountMap).forEach(key => {
			if (idCountMap[key] === 1)
				delete idCountMap[key];
		});

		throw new BadImplementationException(`${originFunctionName} received the same _id twice: ${__stringify(idCountMap, true)}`);
	}

	composeDbObjectUniqueId = (item: Proto['uiType']) => {
		return composeDbObjectUniqueId(item, this.uniqueKeys);
	};
}
