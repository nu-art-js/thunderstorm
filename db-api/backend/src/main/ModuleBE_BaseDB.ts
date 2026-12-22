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

import {FirestoreQuery} from '@nu-art/firebase-shared';
import {
	_keys,
	ApiException,
	BadImplementationException,
	batchActionParallel,
	dbObjectToId,
	filterDuplicates,
	filterInstances,
	filterKeys,
	merge,
	Module, RuntimeModules, TS_Object,
	UniqueId
} from '@nu-art/ts-common';
import {ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {trackBackground} from './background-work.js';
import {
	CollectionActionType,
	getActiveTransaction,
	MemKey_DeletedDocs,
	MongoCollection,
	MongoInterface,
	type UpgradeInvalidRow,
	upgradeStoredRow,
	type UpgradeWriteResult
} from '@nu-art/firebase-backend';
import {
	DBApiBEConfig,
	DBEntityDependencies,
	DBEntityDependencyError,
	dispatch_CollectEntityDependencies,
	dispatch_OnCollectionUpgraded,
	EntityDependencyCollection,
	getModuleBEConfig
} from './storm-stubs.js';
import {CrudClause_Where, Database as Database, DB_Prototype} from '@nu-art/db-api-shared';
import {BaseDBDefBE, PostWriteInterceptor, PostWriteProcessingDataShape, PreDeleteInterceptor, PreWriteInterceptor, QueryInterceptor} from './backend-types.js';
import type {CrudJoinQuerySpec, CrudJoinRow} from './join-query-types.js';

export type BaseDBApiConfig = {
	projectId?: string;
	chunksSize?: number;
};

export type DBApiConfig = BaseDBApiConfig & DBApiBEConfig;


const CONST_DefaultWriteChunkSize = 200;

/** How many times the upgrade reads and writes a row that another write keeps changing. */
export const UpgradeWriteAttempts = 3;

/** What one collection upgrade did. Rows in `invalid` and `changed` stay on their old version. */
export type CollectionUpgradeReport = {
	dbKey: string;
	written: number;
	invalid: UpgradeInvalidRow[];
	changed: string[];
};

/**
 * Values a dependency field holds.
 * A path walks objects and every element of an array, so `attachments.assetId` reads each attachment.
 * Example: `{attachments: [{assetId: 'a'}]}` at `attachments.assetId` is `['a']`.
 */
export const dependencyFieldValues = (node: unknown, field: string): unknown[] => {
	const walk = (current: unknown, parts: string[]): unknown[] => {
		if (current == null)
			return [];

		if (Array.isArray(current))
			return current.flatMap(item => walk(item, parts));

		if (!parts.length)
			return [current];

		if (typeof current !== 'object')
			return [];

		const [head, ...rest] = parts;
		return walk((current as Record<string, unknown>)[head], rest);
	};

	return walk(node, field.split('.'));
};

/**
 * An abstract base class used for implementing CRUD operations on a specific collection.
 *
 * Typed by ModuleTypesBE (symmetric to FE ModuleTypes); no Proto in the base.
 */
export abstract class ModuleBE_BaseDB<DatabaseProto extends DB_Prototype, Config extends TS_Object = any>
	extends Module<Config & DBApiConfig>
	implements EntityDependencyCollection {

	private static mongoDbName: string = 'default';

	static setMongoDbName(dbName: string) {
		ModuleBE_BaseDB.mongoDbName = dbName;
	}

	static resolveCollection<Proto extends DB_Prototype>(dbDef: Database<Proto>): MongoCollection<Proto> {
		const session = ModuleBE_Firebase.createAdminSession();
		return session.getMongo(ModuleBE_BaseDB.mongoDbName).getCollection(dbDef as any);
	}

	// @ts-ignore
	private readonly ModuleBE_BaseDBV2 = true;

	public collection!: MongoCollection<DatabaseProto>;
	public readonly dbDef: BaseDBDefBE;
	public query!: Omit<MongoCollection<DatabaseProto>['query'], 'join'> & {
		join: (spec: CrudJoinQuerySpec<DatabaseProto['dbType']>) => Promise<CrudJoinRow[]>;
	};
	public create!: MongoCollection<DatabaseProto>['create'];
	public set!: MongoCollection<DatabaseProto>['set'];
	public delete!: MongoCollection<DatabaseProto>['delete'];
	/** Pipeline patch. Present when the collection is a MongoCollection instance. */
	public patch?: MongoCollection<DatabaseProto>['patch'];
	public runTransaction!: MongoCollection<DatabaseProto>['runTransaction'];

	private readonly preWriteInterceptors: PreWriteInterceptor<DatabaseProto>[] = [];
	private readonly postWriteInterceptors: PostWriteInterceptor<DatabaseProto>[] = [];
	private readonly queryInterceptors: QueryInterceptor<DatabaseProto>[] = [];
	private readonly preDeleteInterceptors: PreDeleteInterceptor<DatabaseProto>[] = [];

	protected constructor(dbDef: BaseDBDefBE, appConfig?: BaseDBApiConfig) {
		super();
		this.addToClassStack(ModuleBE_BaseDB);

		const config = getModuleBEConfig(dbDef);

		const preConfig = {chunksSize: CONST_DefaultWriteChunkSize, ...config, ...appConfig};
		// @ts-ignore
		this.setDefaultConfig(preConfig);
		this.dbDef = dbDef;
		this.canDeleteItems.bind(this);
		this._preWriteProcessing.bind(this);
		this._postWriteProcessing.bind(this);
		this.upgradeInstances.bind(this);
		this.manipulateQuery.bind(this);
		this.collectDependencies.bind(this);
	}

	registerPreWriteInterceptor(fn: PreWriteInterceptor<DatabaseProto>): void {
		this.preWriteInterceptors.push(fn);
	}

	registerQueryInterceptor(fn: QueryInterceptor<DatabaseProto>): void {
		this.queryInterceptors.push(fn);
	}

	registerPostWriteInterceptor(fn: PostWriteInterceptor<DatabaseProto>): void {
		this.postWriteInterceptors.push(fn);
	}

	registerPreDeleteInterceptor(fn: PreDeleteInterceptor<DatabaseProto>): void {
		this.preDeleteInterceptors.push(fn);
	}

	__collectEntityDependencies = async (type: string, itemIds: string[]): Promise<DBEntityDependencies | undefined> => {
		const dependencyDefs = this.dbDef.dependencies ?? {};
		const dependencyDefKeys = _keys(dependencyDefs).filter((key): key is string => dependencyDefs[key].dbKey === type);
		if (!dependencyDefKeys.length)
			return;

		const conflictItemQueries = dependencyDefKeys.reduce((acc, dependencyDefKey) => {
			const dependencyDef = dependencyDefs[dependencyDefKey];
			let whereClause: (ids: UniqueId[]) => CrudClause_Where<DatabaseProto['dbType']>;
			switch (dependencyDef.fieldType) {
				case 'string':
					whereClause = ids => ({[dependencyDefKey]: {$in: ids}} as CrudClause_Where<DatabaseProto['dbType']>);
					break;
				case 'string[]':
					whereClause = ids => ({[dependencyDefKey]: {$aca: ids}} as CrudClause_Where<DatabaseProto['dbType']>);
					break;
				default:
					throw new BadImplementationException(`Dependency fieldType is not 'string'/'string[]'. Cannot check for EntityDependency for collection '${this.dbDef.dbKey}'.`);
			}

			// NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
			// Why: delete-safety — "is anything still pointing at these ids?" must see references the caller cannot read.
			acc.push(batchActionParallel(itemIds, 10, async ids => this.query.unManipulatedQuery({where: whereClause(ids)})));
			return acc;
		}, [] as Promise<DatabaseProto['dbType'][]>[]);

		if (!conflictItemQueries.length)
			return;

		let conflictingItems = filterInstances((await Promise.all(conflictItemQueries)).flat());
		conflictingItems = filterDuplicates<DatabaseProto['dbType']>(conflictingItems, dbObjectToId);
		const activeTransaction = getActiveTransaction();
		const ignoredInThisTransaction = activeTransaction ? MemKey_DeletedDocs.get([]).find(item => item.transaction === activeTransaction) : undefined;
		if (ignoredInThisTransaction) {
			const ignoredForThisCollection: Set<UniqueId> | undefined = ignoredInThisTransaction.deleted[this.dbDef.dbKey];
			conflictingItems = conflictingItems.filter(object => !ignoredForThisCollection?.has(object._id));
		}
		return {
			dbKey: type,
			dependencyMap: this.mapConflicts(conflictingItems, itemIds, dependencyDefKeys),
		};
	};

	private mapConflicts = (conflictItems: DatabaseProto['dbType'][], itemIds: UniqueId[], conflictFields: string[]): DBEntityDependencies['dependencyMap'] => {
		return itemIds.reduce((acc, itemId) => {
			const conflictingItems = conflictItems.filter(item => {
				for (const field of conflictFields) {
					if (dependencyFieldValues(item, field).includes(itemId))
						return true;
				}
				return false;
			});

			if (conflictingItems.length)
				acc[itemId] = {[this.dbDef.dbKey]: conflictingItems.map(dbObjectToId)};

			return acc;
		}, {} as DBEntityDependencies['dependencyMap']);
	};

	public asMongoCollection(): MongoCollection<DatabaseProto> {
		if (!(this.collection instanceof MongoCollection))
			throw new BadImplementationException(`${this.getName()} requires MongoCollection`);

		return this.collection;
	}

	/**
	 * Executed during the initialization of the module.
	 * The collection reference is set in this method.
	 */
	init() {
		this.resolveCollection();

		this.runTransaction = this.collection.runTransaction;
		type Callable = {
			[K: string]: ((p: any) => Promise<any> | any) | Callable
		}

		const wrapInTryCatch = <T extends Callable>(input: T, path?: string): T => _keys(input).reduce((acc: any, key: keyof T) => {
			const value = input[key];
			const newPath = path ? `${path}.${String(key)}` : String(key);

			if (typeof value === 'function') {
				acc[key] = (async (...args: any[]) => {
					try {
						return await (value as Function)(...args);
					} catch (e: any) {
						(this as any).logError(`Error while calling "${newPath}"`);
						throw e;
					}
				});
				return acc;
			}

			if (typeof value === 'object' && value !== null) {
				acc[key] = wrapInTryCatch(value, newPath);
				return acc;
			}

			acc[key] = value;

			return acc;
		}, {} as T);

		const wrappedQuery = wrapInTryCatch(this.collection.query, 'query');
		this.query = {
			...wrappedQuery,
			join: (spec) => this.executeJoinQuery(spec),
		};
		this.create = wrapInTryCatch(this.collection.create, 'create');
		this.set = wrapInTryCatch(this.collection.set, 'set');
		this.delete = wrapInTryCatch(this.collection.delete, 'delete');
		if (this.collection instanceof MongoCollection && this.collection.patch)
			this.patch = wrapInTryCatch(this.collection.patch as unknown as Callable, 'patch') as unknown as MongoCollection<DatabaseProto>['patch'];

		if (this.collection instanceof MongoCollection) {
			trackBackground(this.collection.ensureIndices().catch((e: unknown) => this.logError(`ensureIndices failed: ${e}`)));
			const search = this.dbDef.atlasSearch;
			if (search && search.length > 0)
				trackBackground(this.collection.ensureSearchIndices(search).catch((e: unknown) => this.logWarning(`ensureSearchIndices failed: ${e}`)));
		}
	}

	protected resolveCollection() {
		const hooks = {
			canDeleteItems: this.canDeleteItems.bind(this),
			preWriteProcessing: this._preWriteProcessing.bind(this),
			postWriteProcessing: this._postWriteProcessing.bind(this) as any,
			upgradeInstances: this.upgradeInstances.bind(this),
			manipulateQuery: this._manipulateQuery.bind(this) as any
		};

		const session = ModuleBE_Firebase.createAdminSession(this.config?.projectId);
		this.collection = session.getMongo(ModuleBE_BaseDB.mongoDbName).getCollection(this.dbDef as any, hooks);
	}

	private _preWriteProcessing = async (dbItem: DatabaseProto['uiType'], originalDbInstance: DatabaseProto['dbType']) => {
		// Mongo / spreads often leave optional fields as null — validators expect absent/undefined.
		filterKeys(dbItem as TS_Object);

		for (const interceptor of this.preWriteInterceptors)
			await interceptor(dbItem, originalDbInstance);

		await this.preWriteProcessing(dbItem, originalDbInstance);
	};

	/**
	 * Override this method to customize the processing that should be done before create, set or update.
	 *
	 * @param dbInstance - The DB entry for which the uniqueness is being asserted.
	 * @param originalDbInstance - The DB instance fetched from Mongo.
	 */
	protected async preWriteProcessing(dbInstance: DatabaseProto['uiType'], originalDbInstance: DatabaseProto['dbType']) {
	}

	private _postWriteProcessing = async (data: PostWriteProcessingDataShape<DatabaseProto['dbType']>, actionType: CollectionActionType) => {
		await this.postWriteProcessing(data, actionType);

		for (const interceptor of this.postWriteInterceptors)
			await interceptor(data, actionType);
	};

	/**
	 * Override this method to customize processing that should be done after create, set, update or delete.
	 */
	protected async postWriteProcessing(data: PostWriteProcessingDataShape<DatabaseProto['dbType']>, actionType: CollectionActionType) {
	}

	private _manipulateQuery = (query: FirestoreQuery<DatabaseProto['dbType']>): FirestoreQuery<DatabaseProto['dbType']> => {
		let result = query;
		for (const interceptor of this.queryInterceptors)
			result = interceptor(result);

		return this.manipulateQuery(result);
	};

	manipulateQuery(query: FirestoreQuery<any>): FirestoreQuery<any> {
		return query;
	}

	compileQueryWhere(where?: CrudClause_Where<DatabaseProto['dbType']>): CrudClause_Where<DatabaseProto['dbType']> | undefined {
		if (!where)
			return undefined;

		return this._manipulateQuery({where}).where;
	}

	private executeJoinQuery = async (spec: CrudJoinQuerySpec<DatabaseProto['dbType']>): Promise<CrudJoinRow[]> => {
		if (!(this.collection instanceof MongoCollection))
			throw new BadImplementationException('query.join requires mongo backend');

		const localWhere = MongoInterface.compileWhereClause(
			this.compileQueryWhere(spec.where) as Record<string, unknown> | undefined,
		);

		const hops = spec.joins.map(hop => {
			const foreignCollection = hop.module.collection;
			if (!(foreignCollection instanceof MongoCollection))
				throw new BadImplementationException(
					`query.join foreign module ${hop.module.dbDef.dbKey} requires mongo backend`,
				);

			return {
				from: foreignCollection.dbDef.backend.name,
				localField: hop.localField,
				foreignField: hop.foreignField,
				as: hop.as,
				where: hop.module.compileQueryWhere(hop.where),
			};
		});

		const whereAfter = MongoInterface.compileWhereClause(spec.whereAfter as Record<string, unknown> | undefined);
		const pipeline = MongoInterface.buildJoinPipeline(
			localWhere,
			hops,
			whereAfter,
			spec.orderBy,
			spec.limit,
		);

		return this.collection.query.join(pipeline) as Promise<CrudJoinRow[]>;
	};

	preUpsertProcessing!: never;

	/**
	 * Override this method to provide actions or assertions to be executed before the deletion happens.
	 * @param dbItems - The DB entry that is going to be deleted.
	 */
	async canDeleteItems(dbItems: DatabaseProto['dbType'][]) {
		for (const interceptor of this.preDeleteInterceptors)
			await interceptor(dbItems);

		const dependencies = await this.collectDependencies(dbItems);
		if (dependencies)
			throw new ApiException<DBEntityDependencyError>(422, 'entity has dependencies').setErrorBody({
				type: 'entity-has-dependencies',
				data: dependencies
			});
	}

	async collectDependencies(dbInstances: DatabaseProto['dbType'][]): Promise<DBEntityDependencies | undefined> {
		const dependencyResponses = await dispatch_CollectEntityDependencies.dispatchModuleAsync(this.dbDef.dbKey, dbInstances.map(dbObjectToId));
		const filtered = filterInstances(dependencyResponses);
		if (!filtered.length)
			return undefined;

		const merged = filtered.reduce<DBEntityDependencies>((acc, dependency) => merge(acc, dependency), {dbKey: this.dbDef.dbKey, dependencyMap: {}});
		return _keys(merged.dependencyMap).length ? merged : undefined;
	}

	private versionUpgrades: Record<string, (items: DatabaseProto['dbType'][]) => Promise<void>> = {};

	/**
	 * Upgrades the entity from the given version to the next one (to the same version if the given version is the latest)
	 * @param version - The version we start from
	 * @param processor
	 */
	registerVersionUpgradeProcessor(version: string, processor: (items: DatabaseProto['dbType'][]) => Promise<void>) {
		this.versionUpgrades[version] = processor;
	}

	/**
	 * Check if the collection has at least one item without the latest version. Version[0] is the latest version.
	 */
	public isCollectionUpToDate = async () => {
		// NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
		// Why: version check must see stale rows the caller cannot read, or upgrade never runs.
		return (await this.query.unManipulatedQuery({
			limit: 1,
			where: {_v: {$neq: this.dbDef.versions[0]}}
		})).length === 0;
	};

	/**
	 * Upgrade every row of the collection and write it raw.
	 * The upgrade steps only edit the rows they get. The raw write keeps each row's `__` fields and skips the module's write logic.
	 * A row another write changed after the read is read again and upgraded again, up to {@link UpgradeWriteAttempts} times.
	 * The caller must already be allowed to upgrade. ModuleBE_CollectionActions checks that.
	 */
	upgradeCollection = async (force = false): Promise<CollectionUpgradeReport> => {
		const report: CollectionUpgradeReport = {dbKey: this.dbDef.dbKey, written: 0, invalid: [], changed: []};
		let lastUpdated = 0;

		await this.processCollection(async (instances) => {
			let rows = instances;
			for (let attempt = 1; rows.length > 0; attempt++) {
				const storedRows = new Map(rows.map(row => [row._id as string, upgradeStoredRow(row)]));
				const toSave = await this.upgradeInstances(rows, force);
				// @ts-ignore — MongoCollection.upgradeInstances is the upgrade's own raw save and is private to this call
				const result: UpgradeWriteResult<DatabaseProto['dbType']> = await this.collection.upgradeInstances(toSave, storedRows);

				report.written += result.written.length;
				report.invalid.push(...result.invalid);
				lastUpdated = result.written.reduce((latest, row) => Math.max(latest, row.__updated), lastUpdated);
				if (result.changed.length === 0)
					break;

				if (attempt === UpgradeWriteAttempts) {
					report.changed.push(...result.changed);
					break;
				}

				// NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
				// Why: the rows changed after the read. The upgrade must read them again whatever the caller can read.
				rows = await this.collection.query.unManipulatedQuery({where: {_id: {$in: result.changed}}} as unknown as FirestoreQuery<DatabaseProto['dbType']>);
			}
		});

		if (report.invalid.length)
			(this as any).logError(`Upgrade of '${this.dbDef.dbKey}' did not write ${report.invalid.length} invalid rows:`, report.invalid);
		if (report.changed.length)
			(this as any).logError(`Upgrade of '${this.dbDef.dbKey}' did not write ${report.changed.length} rows that kept changing:`, report.changed);
		if (report.written > 0)
			await dispatch_OnCollectionUpgraded.dispatchModuleAsync(this.dbDef.dbKey, lastUpdated);

		return report;
	};

	processCollection = async (processInstances: (instances: DatabaseProto['dbType'][]) => Promise<void>) => {
		if (!(this.collection instanceof MongoCollection))
			throw new BadImplementationException('processCollection requires MongoCollection');

		const itemsCount = this.config.chunksSize ?? CONST_DefaultWriteChunkSize;
		const limit = {page: 0, itemsCount};
		// Pages by _id, so a rewrite cannot move a row to a page already read.
		const query = {limit, orderBy: [{key: '_id', order: 'asc'}]} as FirestoreQuery<DatabaseProto['dbType']>;
		let instances: DatabaseProto['dbType'][];

		// NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
		// Why: upgrade walks every page of the collection. Filtered pages skip rows and leave them on the old version.
		while ((instances = await this.collection.query.unManipulatedQuery(query)).length > 0) {
			(this as any).logWarning(`Upgrading batch(${limit.page}) found instances(${instances.length}) for entity: "${this.dbDef.entityName}" ....`);
			await processInstances(instances);
			limit.page++;
		}
	};

	async upgradeInstances(instances: DatabaseProto['dbType'][], force = false) {
		let instancesToSave: DatabaseProto['dbType'][] = [];
		for (let i = this.config.versions.length - 1; i >= 0; i--) {
			const version = this.config.versions[i];

			const instancesToUpgrade = instances.filter(instance => instance._v === version);
			const nextVersion = this.config.versions[i - 1] ?? version;
			const versionTransition = `${version} => ${nextVersion}`;
			if (instancesToUpgrade.length === 0) {
				(this as any).logVerbose(`No instances to upgrade from ${versionTransition}`);
				continue;
			}

			const upgradeProcessor = this.versionUpgrades[version];
			if (!upgradeProcessor) {
				(this as any).logVerbose(`Will not update ${instancesToUpgrade.length} instances of version ${versionTransition}`);
				(this as any).logVerbose(`No upgrade processor for: ${versionTransition}`);
			} else {
				(this as any).logVerbose(`Upgrade instances(${instancesToUpgrade.length}): ${versionTransition}`);
				await upgradeProcessor?.(instancesToUpgrade);
				instancesToSave.push(...instancesToUpgrade);
			}

			instancesToSave = filterDuplicates(instancesToSave);
			instancesToUpgrade.forEach(instance => instance._v = nextVersion);
		}

		return force ? instances : instancesToSave;
	}
}

export const RuntimeBE_ModulesDB = () => RuntimeModules().all
	.filter((m) => m.isInstanceOf(ModuleBE_BaseDB))
	.map(m => m as unknown as ModuleBE_BaseDB<any>);