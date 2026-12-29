/*
 * @nu-art/permissions-backend - Permissions Backend
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {_keys, ApiException, asDispatchKey, BadImplementationException, batchActionParallel, currentTimeMillis, Dispatcher, exists, filterDuplicates, filterInstances, flatArray, Module, OnDispatch, UniqueId} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import type {DB_Prototype} from '@nu-art/db-api-shared';
import {hashToUniqueId, stringToUniqueId} from '@nu-art/db-api-shared';
import type {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {RuntimeBE_ModulesDB} from '@nu-art/db-api-backend';
import type {
	DatabaseDef_AccessGroup,
	DatabaseDef_PermissionScope,
	DatabaseDef_UserPermissions,
	DB_AccessGroup,
	DB_PermissionScope,
	DB_UserPermissions,
	DocumentAccessFields,
	DocumentAccessInner,
	ScopedAccessIds
} from '@nu-art/permissions-shared';
import {
	AccessGroup_DbKey,
	AccessScope_Self,
	AllDocumentAccessKeys,
	attachReadBucket,
	getAllRegisteredScopes,
	getPermissionScopeValues,
	getRegisteredGroupDefinitions,
	GroupId_ReadBucket,
	PermissionScope_DbKey,
	PermissionScope_Developer,
	PermissionScope_ServiceAccount,
	permissionScopeId,
	UserPermissions_DbKey,
	type PermissionScope,
} from '@nu-art/permissions-shared';
import {graph_ProjectSetup, ModuleBE_ActionProcessor} from '@nu-art/action-processor-backend';
import {ModuleBE_PermissionScopeDB} from '../_entity/permission-scope/ModuleBE_PermissionScopeDB.js';
import {ModuleBE_UserPermissionsDB} from '../_entity/user-permissions/ModuleBE_UserPermissionsDB.js';
import type {AccessGroupChange, OnAccessGroupChanged} from '../_entity/access-group/ModuleBE_AccessGroupDB.js';
import {ModuleBE_AccessGroupDB} from '../_entity/access-group/ModuleBE_AccessGroupDB.js';
import {
	MemKey_FirestoreTransaction,
	ModuleBE_Firebase,
	MongoCollection,
	registerTransactionPreClose,
	type TransactionWrapper,
} from '@nu-art/firebase-backend';
import {MemKey_CallerAccessBound, MemKey_ServiceAccountId, MemKey_SessionExtraReaders, MemKey_UserAccessIds, MemKey_UserScopePermissions} from '../consts.js';
import {ModuleBE_PermissionsAssert} from './ModuleBE_PermissionsAssert.js';
import {type AccessContextResolver, asSystem, extendStamp, ModuleBE_DocumentAccess, withDocumentAccessBypass} from '@nu-art/document-access-backend';
import {registerPermissionsAccessHooks} from '../document-access-enforcement.js';
import {accessGroupCreateAccess, creatorPersonalGroupId} from '../access-group-stamp.js';
import {DispatchKey_AccountPermissions, graph_OnAccountDeleted, ModuleBE_AccountDB, ModuleBE_SessionDB, OnAccountDeleted, OnNewUserRegistered, OnUserLogin} from '@nu-art/user-account-backend';
import {AccountType_Service, AccountType_User, DB_Account, DatabaseDef_Account, DatabaseDef_Session} from '@nu-art/user-account-shared';
import {HttpCodes} from '@nu-art/api-types';
import {dispatcher_readerRemoving, type ShareTargetApprover, type ShareTargetRequest} from '../document-share-events.js';
import {dispatcher_accountAccessChanged} from '../access-change-events.js';
import {
	developerRunActionsScopeId,
	missingPermissionsAdminScopeValues,
	permissionsAdminScopeEntries,
	retainDeclaredGroupMembers,
	scopeEntriesForDefinedGroup,
	setupEnablerScopeEntries
} from '../developer-admin-scope.js';

export type ShareAccessContext = Partial<DocumentAccessInner>;

export type DefaultScopeGrant = {
	readonly scope: PermissionScope;
	readonly value: string;
};

export interface CollectDefaultScopeValues {
	__collectDefaultScopeValues(): DefaultScopeGrant[];
}

// --- Dispatcher for additional group memberships on registration/login ---

export interface ResolveAdditionalGroupMemberships {
	__resolveAdditionalGroupMemberships(accountId: string, context: 'register' | 'login'): Promise<UniqueId[]>;
}

// --- Service account config ---

/**
 * Per-SA access-ID cache directive. A single source of truth for the caching
 * behavior of one service account — the two modes are mutually exclusive by
 * construction, so the knobs can never conflict:
 *  - `{immutable: true}` — the SA's group membership is immutable by system
 *    design; the materialized access-IDs never expire by time and are
 *    invalidated ONLY by `__onAccessGroupChanged`.
 *  - `{ttlMs}` — a per-SA time-to-live override (for SAs whose membership may
 *    change). When omitted entirely, the global default TTL applies.
 */
export type SAAccessIdCacheDirective =
	| { immutable: true }
	| { ttlMs: number };

export type ServiceAccountConfig = {
	readonly scopes: string[];
	readonly enabled: boolean;
	readonly systemOnly: boolean;
	readonly accessIdCache?: SAAccessIdCacheDirective;
};

export const ServiceAccountId_Bootstrap = 'bootstrap-admin';

type Config = {
	serviceAccounts: Record<string, ServiceAccountConfig>;
	saAccessIdCacheTtlMs?: number;
};

type SAAccessIdCacheEntry = { value: ScopedAccessIds; expiresAt: number };

// Global default SA access-id cache TTL (used when a SA declares no directive).
const DefaultSAAccessIdCacheTtlMs = 60_000;

/** Order-free form of an account's access ids. Example: `{self: [b, a]}` and `{self: [a, b]}` give the same key. */
const accessIdsKey = (accessIds: ScopedAccessIds | undefined): string =>
	Object.keys(accessIds ?? {}).sort().map(scope => `${scope}:${[...(accessIds![scope] ?? [])].sort().join(',')}`).join('|');

// --- Well-known group IDs ---

export const GroupId_AppDefault = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/default');
export const GroupId_PermissionsAdmin = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/permissions-admin');
export const GroupId_BootstrapServiceAccount = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>(ServiceAccountId_Bootstrap);

export const PermissionsInfraGroupIds: Record<keyof DocumentAccessInner, DatabaseDef_AccessGroup['id']> = AllDocumentAccessKeys.reduce((ids, key) => {
	ids[key] = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>(`permissions-infra:${key}`);
	return ids;
}, {} as Record<keyof DocumentAccessInner, DatabaseDef_AccessGroup['id']>);

// --- Module ---

const dispatcher_resolveAdditionalGroupMemberships = new Dispatcher<ResolveAdditionalGroupMemberships, '__resolveAdditionalGroupMemberships'>('__resolveAdditionalGroupMemberships');
const dispatcher_collectDefaultScopeValues = new Dispatcher<CollectDefaultScopeValues, '__collectDefaultScopeValues'>('__collectDefaultScopeValues');

export const DispatchKey_PermissionsInfra = asDispatchKey('setup.permissions-infra');
export const DispatchKey_PermissionsGroups = asDispatchKey('setup.permissions-groups');
export const DispatchKey_PermissionsReadBucket = asDispatchKey('setup.permissions-read-bucket');
export const ActionKey_PermissionsDefaultMembers = 'permissions-default-members';
/** `/state/ModuleBE_Permissions/promote-admin`. When true, the next non-admin human login joins Permissions Admin, then the node is deleted. */
export const RtdbKey_PromotePermissionsAdmin = 'promote-admin';

const PreCloseKey_PermissionsRematerialize = 'permissions.rematerialize';

type PermissionsTxDirty = {
	groups: Set<UniqueId>;
	members: Set<UniqueId>;
	accounts: Set<UniqueId>;
};

class ModuleBE_Permissions_Class
	extends Module<Config>
	implements OnAccessGroupChanged, OnNewUserRegistered, OnUserLogin, OnAccountDeleted {

	// Per-entry expiry cache (keyed by SA personal group id). Each entry carries
	// its own `expiresAt` so different SAs can have different TTLs — or no time
	// expiry at all (immutable SAs use Number.POSITIVE_INFINITY). Invalidated
	// wholesale by __onAccessGroupChanged.
	private readonly saAccessIdCache = new Map<UniqueId, SAAccessIdCacheEntry>();
	/** Dirty rematerialize state scoped to an open TX wrapper — never module-global. */
	private readonly dirtyByTx = new WeakMap<TransactionWrapper, PermissionsTxDirty>();
	private shareTargetApprover: ShareTargetApprover = () => true;
	private defaultMembersActionRegistered = false;

	constructor() {
		super();
		this.setDefaultConfig({
			serviceAccounts: {
				[ServiceAccountId_Bootstrap]: {
					scopes: ['permissions-ui:view', 'access-group:create', 'access-group:assign-scope', 'service-account:run'],
					enabled: true,
					systemOnly: true,
				}
			}
		});
	}

	private readonly permissionsAccessResolver = (item: any): DocumentAccessFields => {
		if (item._id === GroupId_ReadBucket)
			return {
				__access: {
					readers: [GroupId_PermissionsAdmin, GroupId_BootstrapServiceAccount],
					writers: [GroupId_BootstrapServiceAccount],
					deleters: [],
					owners: [],
				}
			};

		if (item._id === GroupId_BootstrapServiceAccount)
			return {
				__access: {
					readers: [GroupId_PermissionsAdmin, GroupId_BootstrapServiceAccount],
					writers: [GroupId_BootstrapServiceAccount],
					deleters: [],
					owners: [],
				}
			};

		return {
			__access: {
				readers: [GroupId_PermissionsAdmin, item._id],
				writers: [GroupId_PermissionsAdmin],
				deleters: [],
				owners: [],
			}
		};
	};

	/**
	 * A person who creates an access group reads, writes, deletes and owns it with permissions-admin.
	 * A system create keeps the permissions-admin stamp. The caller is read at create time.
	 */
	private readonly accessGroupAccessResolver = (item: DatabaseDef_AccessGroup['uiType']): DocumentAccessFields => {
		if (item._id === GroupId_ReadBucket || item._id === GroupId_BootstrapServiceAccount)
			return this.permissionsAccessResolver(item);

		// A circle belongs to its owner group. The person who created it holds nothing personally, so nothing stays behind when they stop being an owner.
		if (item.type === 'circle')
			return {__access: accessGroupCreateAccess(item._id!)};

		return {__access: accessGroupCreateAccess(item._id!, creatorPersonalGroupId())};
	};

	/** Self-own + bootstrap SA — stamped at account create under auth SA context. */
	private readonly accountAccessResolver = (item: DatabaseDef_Account['uiType']): DocumentAccessFields => {
		const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(item._id!);
		return {
			__access: {
				owners: [personalGroupId],
				readers: [personalGroupId, GroupId_BootstrapServiceAccount],
				writers: [personalGroupId, GroupId_BootstrapServiceAccount],
				deleters: [GroupId_BootstrapServiceAccount],
			}
		};
	};

	/** Scoped to accountId — owner must delete superseded rows on session reissue/rotate. */
	private readonly sessionAccessResolver = async (item: DatabaseDef_Session['uiType']): Promise<DocumentAccessFields> => {
		const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(item.accountId!);
		const extraReaders = filterDuplicates([...MemKey_SessionExtraReaders.get([]), ...await this.linkedSessionExtraReaders(item, personalGroupId)]);
		return {
			__access: {
				owners: [personalGroupId],
				readers: [personalGroupId, GroupId_BootstrapServiceAccount, ...extraReaders],
				writers: [personalGroupId, GroupId_BootstrapServiceAccount],
				deleters: [personalGroupId, GroupId_BootstrapServiceAccount],
			}
		};
	};

	/**
	 * The extra readers of the session a refresh replaces. A refresh writes a new row, so without this they would be lost.
	 * Example: Erin's sign-in to Alice's connection refreshes, and Alice still reads the new row.
	 */
	private async linkedSessionExtraReaders(item: DatabaseDef_Session['uiType'], personalGroupId: UniqueId): Promise<UniqueId[]> {
		if (!item.linkedSessionId)
			return [];

		const linked = await ModuleBE_SessionDB.query.uniqueUnmanipulated(item.linkedSessionId as DatabaseDef_Session['id']) as {__access?: DocumentAccessInner} | undefined;
		const base = new Set<string>([personalGroupId, GroupId_BootstrapServiceAccount, GroupId_PermissionsAdmin]);
		return (linked?.__access?.readers ?? []).filter(id => !base.has(id));
	}

	protected init() {
		super.init();
		this.setAccessContextResolver(ModuleBE_AccessGroupDB, this.accessGroupAccessResolver);
		this.setAccessContextResolver(ModuleBE_PermissionScopeDB, this.permissionsAccessResolver);
		this.setAccessContextResolver(ModuleBE_UserPermissionsDB, this.permissionsAccessResolver);
		this.setAccessContextResolver(ModuleBE_AccountDB, this.accountAccessResolver);
		this.setAccessContextResolver(ModuleBE_SessionDB, this.sessionAccessResolver);
		registerPermissionsAccessHooks();
		ModuleBE_DocumentAccess.wireAllModules();
		this.registerDefaultMembersAction();
	}

	/**
	 * Repair action for environments whose Default group is missing users or whose
	 * Default / Permissions Admin scopes drifted. Setup already does the same work;
	 * this action is the admin-screen repair after a deploy.
	 */
	private registerDefaultMembersAction() {
		if (this.defaultMembersActionRegistered)
			return;

		ModuleBE_ActionProcessor.registerAction({
			key: ActionKey_PermissionsDefaultMembers,
			label: 'Default group members',
			group: 'Maintenance',
			description: 'Ensure Default and Permissions Admin, write the agreed scopes onto those groups, and add every user account to Default. Service accounts stay out. A second run writes nothing new. Run after deploy when existing users are missing from Default.',
			destructive: true,
			processor: async logger => {
				await this.ensureDefinedGroups();
				logger.logInfo(`permissions-default-members done`);
			},
		}, this);
		this.defaultMembersActionRegistered = true;
	}

	setAccessContextResolver<Database extends DB_Prototype>(
		dbModule: ModuleBE_BaseDB<Database>,
		resolver: AccessContextResolver<Database>,
		scopeKeys?: string[]
	): void {
		ModuleBE_DocumentAccess.setAccessContextResolver(dbModule, resolver, scopeKeys);
	}

	// --- Share API ---

	public async share(dbKey: string, entityId: UniqueId, accessContext: ShareAccessContext): Promise<void> {
		const dbModule = this.resolveDbModule(dbKey);
		const mongoCol = this.assertMongoCollection(dbModule);

		const entity = await dbModule.query.unique(entityId);
		if (!entity)
			throw HttpCodes._4XX.NOT_FOUND(`Entity not found: ${dbKey}/${entityId}`);

		this.assertShareAccess(entity);

		const addToSet = this.buildAddToSetUpdate(accessContext);
		if (!addToSet)
			return;

		const result = await mongoCol.mongoCollection.updateOne(
			{_id: entityId} as any,
			{$addToSet: addToSet}
		);

		if (result.matchedCount === 0)
			throw HttpCodes._4XX.NOT_FOUND(`Entity disappeared during share: ${dbKey}/${entityId}`);
	}

	private resolveDbModule(dbKey: string): ModuleBE_BaseDB<any> {
		const dbModule = RuntimeBE_ModulesDB().find(m => m.dbDef.dbKey === dbKey);
		if (!dbModule)
			throw HttpCodes._4XX.BAD_REQUEST(`No DB module registered for dbKey '${dbKey}'`);

		return dbModule;
	}

	private assertMongoCollection(dbModule: ModuleBE_BaseDB<any>): MongoCollection<any> {
		if (!(dbModule.collection instanceof MongoCollection))
			throw HttpCodes._5XX.INTERNAL_SERVER_ERROR('Share API requires MongoDB backend');

		return dbModule.collection;
	}

	// --- Reader shares: one id in a row's __access.readers is the whole record ---

	/** Default allows every target. The app replaces it to restrict who a row may be shared with. */
	setShareTargetApprover(approver: ShareTargetApprover): void {
		this.shareTargetApprover = approver;
	}

	/** Caller must write or own the row. Adds `groupId` to the row's readers. */
	async shareReader(dbKey: string, id: UniqueId, groupId: UniqueId): Promise<void> {
		const {mongoCol} = await this.loadRowForReaderChange(dbKey, id, groupId, 'share');
		await this.updateReaders(mongoCol, dbKey, id, {$addToSet: {'__access.readers': groupId}});
		await this.stampCollectionAccessChange(dbKey, groupId);
	}

	/** Caller must write or own the row. `__onReaderRemoving` is awaited, then `groupId` leaves the row's readers. */
	async unshareReader(dbKey: string, id: UniqueId, groupId: UniqueId): Promise<void> {
		const {mongoCol} = await this.loadRowForReaderChange(dbKey, id, groupId, 'unshare');
		await dispatcher_readerRemoving.dispatchModuleAsync({dbKey, id, groupIds: [groupId]});
		await this.updateReaders(mongoCol, dbKey, id, {$pull: {'__access.readers': groupId}});
		await this.stampCollectionAccessChange(dbKey, groupId);
	}

	private async loadRowForReaderChange(dbKey: string, id: UniqueId, groupId: UniqueId, action: ShareTargetRequest['action']) {
		this.assertNotSystemShare();
		const dbModule = this.resolveDbModule(dbKey);
		const mongoCol = this.assertMongoCollection(dbModule);
		const entity = await dbModule.query.unique(id);
		if (!entity)
			throw HttpCodes._4XX.NOT_FOUND(`Entity not found: ${dbKey}/${id}`);

		this.assertCallerWritesRow(entity);
		if (!await this.shareTargetApprover({action, dbKey, id, groupId}))
			throw HttpCodes._4XX.FORBIDDEN(`Share target refused: ${groupId}`);

		return {entity, mongoCol};
	}

	/** Share and unshare act for a caller, never in the bootstrap system context. */
	private assertNotSystemShare(): void {
		if (MemKey_ServiceAccountId.get('') === ServiceAccountId_Bootstrap)
			throw HttpCodes._4XX.FORBIDDEN('Reader shares never run in a system context');
	}

	private assertCallerWritesRow(entity: Record<string, any>): void {
		const callerIds = filterDuplicates(Object.values(MemKey_UserAccessIds.get({})).flat());
		const access: Partial<DocumentAccessInner> | undefined = entity.__access;
		const canWrite = access?.writers?.some(id => callerIds.includes(id))
			|| access?.owners?.some(id => callerIds.includes(id));

		if (!canWrite)
			throw HttpCodes._4XX.FORBIDDEN('Write access required to share a document');
	}

	/** The row's `__updated` moves too, so a browser that still reads it gets the new readers on its next delta sync. */
	private async updateReaders(mongoCol: MongoCollection<any>, dbKey: string, id: UniqueId, update: Record<string, any>): Promise<void> {
		const result = await mongoCol.mongoCollection.updateOne({_id: id} as any, {...update, $set: {__updated: currentTimeMillis()}});
		if (result.matchedCount === 0)
			throw HttpCodes._4XX.NOT_FOUND(`Entity disappeared during share: ${dbKey}/${id}`);
	}

	/** Only the bootstrap account skips the check. Every other service account needs write access like a user. */
	private assertShareAccess(entity: Record<string, any>): void {
		if (MemKey_ServiceAccountId.get('') === ServiceAccountId_Bootstrap)
			return;

		const scopedDict = MemKey_UserAccessIds.peak();
		if (!scopedDict)
			throw HttpCodes._4XX.FORBIDDEN('No access context — cannot share');

		const callerIds = filterDuplicates(Object.values(scopedDict).flat());
		const access: Partial<DocumentAccessInner> | undefined = entity.__access;
		const hasWriteAccess = access?.writers?.some(id => callerIds.includes(id))
			|| access?.owners?.some(id => callerIds.includes(id));

		if (!hasWriteAccess)
			throw HttpCodes._4XX.FORBIDDEN('Write access required to share a document');
	}

	private buildAddToSetUpdate(accessContext: ShareAccessContext): Record<string, { $each: UniqueId[] }> | undefined {
		const update: Record<string, { $each: UniqueId[] }> = {};

		for (const key of AllDocumentAccessKeys) {
			const groupIds = accessContext[key];
			if (!groupIds?.length)
				continue;

			update[`__access.${key}`] = {$each: groupIds};
		}

		return _keys(update).length > 0 ? update : undefined;
	}

	// --- Project setup ---

	async ensureDefinedGroups() {
		await this.runAsServiceAccount(ServiceAccountId_Bootstrap, async () => {
			this.logDebug('[FIRST_USER] bootstrap: starting ensureDefinedGroups');
			await this.ensureBootstrapSAAccessGroup();
			await this.ensureServiceAccountAccessGroups();
			await this.ensureScopeEntities();
			await this.ensureDefaultGroup();
			await this.ensurePermissionsAdminGroup();
			await this.ensureAppDefinedGroups();
			await this.syncPersonalGroupsForExistingAccounts();
			await this.addExistingUsersToDefaultGroup();
			await this.stampUnstampedUserPermissionsUnderBootstrap();
			await this.recomputePermissionsForAllUsers();
			this.logInfoBold('Recomputed UserPermissions for all users');
			this.logDebug('[FIRST_USER] bootstrap: ensureDefinedGroups complete');
		});
	}

	// --- Account lifecycle hooks ---

	/**
	 * The only request-path ensure: enough groups for a session that can execute setup.
	 * Personal group, Bootstrap Admin (SA), Permissions Admin with developer:run-actions
	 * (and that scope row), first human joins that group (or a later human when
	 * `/state/ModuleBE_Permissions/promote-admin` is true), the read bucket if this
	 * human is a Permissions Admin (empty members), rematerialize this account.
	 * Default and the rest of the admin catalog are project setup. Callers receive the
	 * read bucket on the request, not as members.
	 */
	private async ensureSetupEnablerIdentity(account: DB_Account): Promise<void> {
		await this.ensurePersonalAccessGroup(account);
		await this.ensureBootstrapSAAccessGroupExists();
		await this.ensurePermissionsAdminSetupEnabler();
		await this.promoteIfNoAdmin(account);
		await this.ensureReadBucketOnAdmin(account);
	}

	async ensureAccountPermissionIdentity(account: DB_Account): Promise<void> {
		await this.runAsServiceAccount(ServiceAccountId_Bootstrap, async () => {
			await this.ensureSetupEnablerIdentity(account);
			await this.scheduleAccountPermissionsRefresh(account._id);
		});
	}

	async __onNewUserRegistered(account: DB_Account) {
		await this.runAsServiceAccount(ServiceAccountId_Bootstrap, async () => {
			await this.ensureSetupEnablerIdentity(account);
			await this.scheduleAccountPermissionsRefresh(account._id);
		});
	}

	async __onUserLogin(account: DB_Account) {
		this.logDebug(`__onUserLogin: processing permissions for _id='${account._id}' email='${account.email}'`);
		await this.runAsServiceAccount(ServiceAccountId_Bootstrap, async () => {
			await this.ensureSetupEnablerIdentity(account);
			await this.resolveAdditionalGroupMemberships(account, 'login');
			await this.scheduleAccountPermissionsRefresh(account._id);
		});
	}

	@OnDispatch(graph_OnAccountDeleted, {key: DispatchKey_AccountPermissions})
	async __onAccountDeleted(account: DB_Account) {
		await this.runAsServiceAccount(ServiceAccountId_Bootstrap, async () => {
			const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(account._id);
			const userPermId = stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(account._id);
			const [personalGroup, userPerm, parents] = await Promise.all([
				ModuleBE_AccessGroupDB.query.unique(personalGroupId),
				ModuleBE_UserPermissionsDB.query.unique(userPermId),
				ModuleBE_AccessGroupDB.query.unManipulatedQuery({where: {members: {$ac: personalGroupId}}}),
			]);
			const released = parents
				.filter(group => group._id !== personalGroupId)
				.map(group => ({...group, members: group.members.filter(memberId => memberId !== personalGroupId)}));
			// One after another: leaving the groups writes the permissions row again, so that row goes last.
			if (released.length > 0)
				await ModuleBE_AccessGroupDB.set.all(released);

			// Neither row names anyone who may delete it.
			await asSystem(async () => {
				if (personalGroup)
					await ModuleBE_AccessGroupDB.delete.unique(personalGroupId);
				if (userPerm)
					await ModuleBE_UserPermissionsDB.delete.unique(userPermId);
			});
		});
	}

	private async ensurePersonalAccessGroup(account: DB_Account) {
		const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(account._id);
		const existing = await ModuleBE_AccessGroupDB.query.unique(personalGroupId);
		this.logDebug(`[FIRST_USER] ensurePersonalAccessGroup: personalGroupId=${personalGroupId}, existing=${!!existing}`);
		if (existing)
			return;

		await ModuleBE_AccessGroupDB.create.item({
			_id: personalGroupId,
			type: 'user',
			key: AccessScope_Self,
			label: `User (${account.email ?? account._id})`,
			members: [],
		});
		const verify = await ModuleBE_AccessGroupDB.query.unique(personalGroupId);
		this.logDebug(`[FIRST_USER] ensurePersonalAccessGroup: created, verified=${!!verify}`);
	}

	private promoteAdminFlagRef() {
		return ModuleBE_Firebase.createModuleStateFirebaseRef<boolean>(this, RtdbKey_PromotePermissionsAdmin);
	}

	private async promoteAdminFlagSet(): Promise<boolean> {
		try {
			return (await this.promoteAdminFlagRef().get()) === true;
		} catch {
			return false;
		}
	}

	private async clearPromoteAdminFlag(): Promise<void> {
		try {
			await this.promoteAdminFlagRef().delete();
		} catch {
			// no Realtime Database in some tests
		}
	}

	private async promoteIfNoAdmin(account: DB_Account) {
		if (account.type === AccountType_Service)
			return;

		const adminGroup = await ModuleBE_AccessGroupDB.query.unique(GroupId_PermissionsAdmin);
		this.logDebug(`[FIRST_USER] promoteIfNoAdmin: adminGroup=${!!adminGroup}, members=${JSON.stringify(adminGroup?.members)}`);
		if (!adminGroup) {
			this.logDebug('[FIRST_USER] promoteIfNoAdmin: NO admin group found — returning');
			return;
		}

		const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(account._id);
		if (adminGroup.members.includes(personalGroupId))
			return;

		const hasRealMembers = adminGroup.members.some(m => m !== GroupId_BootstrapServiceAccount);
		const promoteFlag = await this.promoteAdminFlagSet();
		if (hasRealMembers && !promoteFlag) {
			this.logDebug(`[FIRST_USER] promoteIfNoAdmin: admin already has non-SA members — returning`);
			return;
		}

		adminGroup.members.push(personalGroupId);
		await ModuleBE_AccessGroupDB.set.item(adminGroup);
		if (promoteFlag)
			await this.clearPromoteAdminFlag();
		this.logInfo(JSON.stringify({
			event: 'bootstrap/role assigned',
			accountId: account._id,
			personalGroupId,
			adminGroupId: GroupId_PermissionsAdmin,
			viaFlag: promoteFlag,
		}));
		this.logDebug(`[FIRST_USER] promoteIfNoAdmin: promoted ${personalGroupId} to admin`);
	}

	private async ensureReadBucketOnAdmin(account: DB_Account) {
		if (account.type === AccountType_Service)
			return;

		const adminGroup = await ModuleBE_AccessGroupDB.query.unique(GroupId_PermissionsAdmin);
		if (!adminGroup)
			return;

		const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(account._id);
		if (!adminGroup.members.includes(personalGroupId))
			return;

		const existing = await ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(GroupId_ReadBucket);
		if (existing)
			return;

		await ModuleBE_AccessGroupDB.create.item({
			_id: GroupId_ReadBucket,
			type: 'entity',
			key: 'read-bucket',
			label: 'Read bucket',
			members: [],
		});
		this.logInfoBold('Read bucket created');
	}

	private async resolveAdditionalGroupMemberships(account: DB_Account, context: 'register' | 'login') {
		const results: UniqueId[][] = await dispatcher_resolveAdditionalGroupMemberships.dispatchModuleAsync(account._id, context);
		const additionalGroupIds = filterDuplicates(flatArray(results));
		if (additionalGroupIds.length === 0)
			return;

		const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(account._id);
		const typedGroupIds = additionalGroupIds.map(id => stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(id));
		const groups = filterInstances(await ModuleBE_AccessGroupDB.query.all(typedGroupIds));

		const modifiedGroups = groups.filter(group => !group.members.includes(personalGroupId));
		if (modifiedGroups.length === 0)
			return;

		modifiedGroups.forEach(group => group.members.push(personalGroupId));
		await ModuleBE_AccessGroupDB.set.all(modifiedGroups);
		modifiedGroups.forEach(group => this.logInfo(`Added user ${account._id} to group '${group.label}'`));
	}

	// --- Permission recomputation (materialized DB_UserPermissions) ---

	/**
	 * UserPermissions docs are PermissionsAdmin-writer-only. Always rematerialize under a
	 * fresh bootstrap SA MemStorage so a polluted outer MemKey_UserAccessIds (e.g. apex
	 * registration stamping the new account's access ids into an enclosing SA context)
	 * cannot 403 the write — including deferred TX preClose rematerialize.
	 */
	async recomputePermissionsForUsers(accountIds: UniqueId[], allGroups?: readonly DB_AccessGroup[]): Promise<void> {
		if (!accountIds.length)
			return;

		await this.runAsServiceAccount(ServiceAccountId_Bootstrap, () => this.recomputePermissionsForUsersUnderBootstrap(accountIds, allGroups));
	}

	private async recomputePermissionsForUsersUnderBootstrap(accountIds: UniqueId[], allGroups?: readonly DB_AccessGroup[]): Promise<void> {
		const groups = allGroups ?? await ModuleBE_AccessGroupDB.query.where({});
		this.logDebug(`[FIRST_USER] recomputePermissionsForUsers: accountIds=${JSON.stringify(accountIds)}, allGroups=${groups.length}`);

		const entitiesToUpsert: DB_UserPermissions[] = await Promise.all(accountIds.map(async accountId => {
			const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(accountId);
			const {scopeEntries, accessIds} = await this.materializeFromGroups(personalGroupId, groups);
			this.logDebug(`[FIRST_USER] materialized for ${accountId}: scopes=${scopeEntries.length}, accessIds=${JSON.stringify(accessIds)}`);
			return {
				_id: stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(accountId),
				scopeEntries,
				accessIds,
			} as DB_UserPermissions;
		}));

		await this.writeUserPermissions(entitiesToUpsert);
	}

	/**
	 * Writes materialized rows. Each keeps its stored change stamps; a row whose access ids differ from the stored ones gets `accessChangedAt`.
	 * Then `__onAccountAccessChanged` for those accounts.
	 * Example: Harel leaves Nu-Art, his ids lose the Nu-Art group, so his row gets `accessChangedAt` and his browser full-syncs.
	 */
	private async writeUserPermissions(rows: DB_UserPermissions[]): Promise<void> {
		if (rows.length === 0)
			return;

		const stored = filterInstances(await ModuleBE_UserPermissionsDB.query.all(rows.map(row => row._id)));
		const storedById = new Map(stored.map(row => [row._id, row]));
		const at = currentTimeMillis();
		const changed: UniqueId[] = [];
		for (const row of rows) {
			const previous = storedById.get(row._id);
			if (previous?.collectionAccessChangedAt)
				row.collectionAccessChangedAt = previous.collectionAccessChangedAt;

			if (previous && accessIdsKey(previous.accessIds) === accessIdsKey(row.accessIds)) {
				if (exists(previous.accessChangedAt))
					row.accessChangedAt = previous.accessChangedAt;
				continue;
			}

			row.accessChangedAt = at;
			changed.push(row._id);
		}

		await ModuleBE_UserPermissionsDB.set.all(rows);
		if (changed.length > 0)
			await dispatcher_accountAccessChanged.dispatchModuleAsync({accountIds: changed, at});
	}

	/**
	 * A row of `dbKey` was shared with, or unshared from, `groupId`. Every account in that group gets the collection stamp.
	 * Example: Adam unshares Work Cursor from Nu-Art, so Harel's `mcp-clients` stamp moves and his browser re-downloads that collection.
	 */
	private async stampCollectionAccessChange(dbKey: string, groupId: UniqueId): Promise<void> {
		// Bookkeeping after the caller's share or unshare passed its checks: permission rows are written by the system only.
		await this.runAsSystemContext([], async () => {
			const allGroups = await ModuleBE_AccessGroupDB.query.where({});
			const accountIds = this.affectedAccountIds({groupIds: [groupId], memberIds: []}, allGroups);
			if (accountIds.length === 0)
				return;

			const at = currentTimeMillis();
			const rows = filterInstances(await ModuleBE_UserPermissionsDB.query.all(accountIds.map(id => stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(id))));
			rows.forEach(row => row.collectionAccessChangedAt = {...row.collectionAccessChangedAt, [dbKey]: at});
			await ModuleBE_UserPermissionsDB.set.all(rows);
			await dispatcher_accountAccessChanged.dispatchModuleAsync({accountIds: rows.map(row => row._id), dbKeys: [dbKey], at});
		});
	}

	async recomputePermissionsForAllUsers(): Promise<void> {
		await this.runAsServiceAccount(ServiceAccountId_Bootstrap, () => this.recomputePermissionsForAllUsersUnderBootstrap());
	}

	private async recomputePermissionsForAllUsersUnderBootstrap(): Promise<void> {
		const allGroups = await ModuleBE_AccessGroupDB.query.where({});
		const userGroups = allGroups.filter(g => g.type === 'user');
		if (!userGroups.length)
			return;

		await batchActionParallel(userGroups, 50, async batch => {
			const entitiesToUpsert: DB_UserPermissions[] = await Promise.all(batch.map(async pg => {
				const {scopeEntries, accessIds} = await this.materializeFromGroups(pg._id, allGroups);
				return {
					_id: stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(pg._id),
					scopeEntries,
					accessIds,
				} as DB_UserPermissions;
			}));

			await this.writeUserPermissions(entitiesToUpsert);
		});
	}

	private async materializeFromGroups(personalGroupId: UniqueId, allGroups: readonly DB_AccessGroup[]): Promise<{ scopeEntries: string[]; accessIds: ScopedAccessIds }> {
		const personalGroup = allGroups.find(g => g._id === personalGroupId);
		const accessIds: ScopedAccessIds = {
			[AccessScope_Self]: [personalGroupId],
		};

		if (!personalGroup)
			return {scopeEntries: [], accessIds};

		const reachableGroups = this.walkGroupGraphUp(personalGroupId, allGroups);

		const allScopeIds: UniqueId[] = [];
		if (personalGroup.scopeEntries?.length)
			allScopeIds.push(...personalGroup.scopeEntries);

		for (const group of reachableGroups) {
			if (!accessIds[group.key])
				accessIds[group.key] = [];

			accessIds[group.key] = filterDuplicates([...accessIds[group.key], group._id]);

			if (group.scopeEntries?.length)
				allScopeIds.push(...group.scopeEntries);
		}

		const dedupedScopeIds = filterDuplicates(allScopeIds);
		const scopeEntries = dedupedScopeIds.length > 0
			? await this.resolveScopeIdsToStrings(dedupedScopeIds)
			: [];

		return {scopeEntries, accessIds};
	}

	// --- Access group change handler ---

	async __onAccessGroupChanged(changedGroupIds: UniqueId[], change?: AccessGroupChange): Promise<void> {
		// Single correctness mechanism for immutable SAs: clearing the cache here
		// forces every SA (including immutable ones with no time expiry) to
		// re-materialize its access-ids on the next resolve.
		this.logDebug(`__onAccessGroupChanged: clearing SA access-id cache (${this.saAccessIdCache.size} entries) for ${changedGroupIds.length} changed groups`);
		this.saAccessIdCache.clear();
		await this.scheduleGroupPermissionsRefresh(change ?? {groupIds: changedGroupIds, memberIds: []});
	}

	async rematerializeForGroups(changedGroupIds: UniqueId[]): Promise<void> {
		await this.rematerializeForChange({groupIds: changedGroupIds, memberIds: []});
	}

	private async rematerializeForChange(change: AccessGroupChange): Promise<void> {
		const affectedAccountIds = await this.resolveAffectedAccountIds(change);
		if (affectedAccountIds.length > 0)
			await this.recomputePermissionsForUsers(affectedAccountIds);
	}

	/**
	 * Accounts whose reachable groups change.
	 * Under a changed group: every account that reaches it. Example: a scope added to X recomputes all of X's members.
	 * Under a changed member: only accounts that are, or reach, that member. Example: `sa` joins X, so X's other members stay.
	 */
	private affectedAccountIds(change: AccessGroupChange, allGroups: readonly DB_AccessGroup[]): UniqueId[] {
		if (!change.groupIds.length && !change.memberIds.length)
			return [];

		const changed = new Set(change.groupIds);
		const members = new Set(change.memberIds);
		const affectedAccountIds: UniqueId[] = [];
		for (const personalGroup of allGroups) {
			if (personalGroup.type !== 'user')
				continue;

			if (members.has(personalGroup._id)) {
				affectedAccountIds.push(personalGroup._id);
				continue;
			}

			const reachable = this.walkGroupGraphUp(personalGroup._id, allGroups);
			if (reachable.some(group => changed.has(group._id) || members.has(group._id)))
				affectedAccountIds.push(personalGroup._id);
		}
		return affectedAccountIds;
	}

	private async resolveAffectedAccountIds(change: AccessGroupChange): Promise<UniqueId[]> {
		if (!change.groupIds.length && !change.memberIds.length)
			return [];

		const allGroups = await this.loadGroupGraph();
		return this.affectedAccountIds(change, allGroups);
	}

	/**
	 * Every access group, read as bootstrap.
	 * Who to recompute must not depend on the caller. Example: a human saving a job's access cannot read the job's personal group.
	 */
	private async loadGroupGraph(): Promise<DB_AccessGroup[]> {
		return this.runAsServiceAccount(ServiceAccountId_Bootstrap, () => ModuleBE_AccessGroupDB.query.where({}));
	}

	private async scheduleGroupPermissionsRefresh(change: AccessGroupChange): Promise<void> {
		const wrapper = MemStorage.getStore() ? MemKey_FirestoreTransaction.peak() : undefined;
		if (!wrapper?.active) {
			// A person may create a group. The recompute is permissions' own bookkeeping, so it runs as the system, like the pre-close one.
			await this.runAsSystemContext([], () => this.rematerializeForChange(change));
			return;
		}

		const dirty = this.getOrCreateTxDirty(wrapper);
		change.groupIds.forEach(id => dirty.groups.add(id));
		change.memberIds.forEach(id => dirty.members.add(id));
		await registerTransactionPreClose(PreCloseKey_PermissionsRematerialize, () => this.flushDirtyRematerializeAsSystem(wrapper));
	}

	/**
	 * The pre-close drain runs in whatever context opened the TX.
	 * Example: a member deletes their circle row; the circle group changes as bootstrap, but the TX belongs to the member,
	 * whose scopes cannot elevate to bootstrap. The recompute is permissions' own bookkeeping, so it runs as the system.
	 */
	private flushDirtyRematerializeAsSystem(wrapper: TransactionWrapper): Promise<void> {
		return this.runAsSystemContext([], () => this.flushDirtyRematerialize(wrapper));
	}

	private async scheduleAccountPermissionsRefresh(accountId: UniqueId): Promise<void> {
		const wrapper = MemStorage.getStore() ? MemKey_FirestoreTransaction.peak() : undefined;
		if (!wrapper?.active) {
			await this.recomputePermissionsForUsers([accountId]);
			return;
		}

		const dirty = this.getOrCreateTxDirty(wrapper);
		dirty.accounts.add(accountId);
		await registerTransactionPreClose(PreCloseKey_PermissionsRematerialize, () => this.flushDirtyRematerializeAsSystem(wrapper));
	}

	private getOrCreateTxDirty(wrapper: TransactionWrapper): PermissionsTxDirty {
		let dirty = this.dirtyByTx.get(wrapper);
		if (!dirty) {
			dirty = {groups: new Set(), members: new Set(), accounts: new Set()};
			this.dirtyByTx.set(wrapper, dirty);
		}
		return dirty;
	}

	private async flushDirtyRematerialize(wrapper: TransactionWrapper): Promise<void> {
		const dirty = this.dirtyByTx.get(wrapper);
		this.dirtyByTx.delete(wrapper);
		if (!dirty)
			return;

		const accountIds = new Set(dirty.accounts);
		if (!dirty.groups.size && !dirty.members.size && accountIds.size === 0)
			return;

		const allGroups = await this.loadGroupGraph();
		this.affectedAccountIds({groupIds: [...dirty.groups], memberIds: [...dirty.members]}, allGroups).forEach(id => accountIds.add(id));

		if (accountIds.size)
			await this.recomputePermissionsForUsers([...accountIds], allGroups);
	}

	private walkGroupGraphUp(startGroupId: UniqueId, allGroups: readonly DB_AccessGroup[]): DB_AccessGroup[] {
		const visited = new Set<UniqueId>();
		const queue: UniqueId[] = [startGroupId];
		const result: DB_AccessGroup[] = [];

		while (queue.length > 0) {
			const currentId = queue.shift()!;
			if (visited.has(currentId))
				continue;

			visited.add(currentId);

			const parents = allGroups.filter(g => g.members.includes(currentId));
			for (const parent of parents) {
				result.push(parent);
				queue.push(parent._id);
			}
		}

		return result;
	}

	private async resolveScopeIdsToStrings(scopeIds: UniqueId[]): Promise<string[]> {
		const typedScopeIds = scopeIds.map(id => stringToUniqueId<DatabaseDef_PermissionScope['dbKey']>(id));
		const scopeEntities = filterInstances(await ModuleBE_PermissionScopeDB.query.all(typedScopeIds));
		return this.deduplicateScopeEntries(scopeEntities);
	}

	private deduplicateScopeEntries(scopeEntities: DB_PermissionScope[]): string[] {
		const scopeMaxIdx: Record<string, { value: string; idx: number }> = {};
		const unregistered: string[] = [];
		for (const entity of scopeEntities) {
			const scopeValues = getPermissionScopeValues(entity.key);
			// Dynamic per-instance scopes (e.g. organization/{id}) are not in the
			// global registry — collapsing them by idx=-1 keeps the first value
			// (often can-invite) and drops admin. Keep every distinct key:value.
			if (!scopeValues) {
				unregistered.push(`${entity.key}:${entity.value}`);
				continue;
			}

			const valueIdx = scopeValues.indexOf(entity.value);
			const current = scopeMaxIdx[entity.key];
			if (!current || valueIdx > current.idx)
				scopeMaxIdx[entity.key] = {value: entity.value, idx: valueIdx};
		}

		return [
			..._keys(scopeMaxIdx).map(k => `${k}:${scopeMaxIdx[k].value}`),
			...filterDuplicates(unregistered),
		];
	}

	// --- Bounding a caller by another account ---

	/**
	 * Load this caller's permissions the way the request did, then apply the bound again when one was set.
	 * A room group granted during this request is invisible until this runs in the request's own store.
	 */
	async reloadCallerAccess(): Promise<void> {
		await ModuleBE_PermissionsAssert.LoadPermissionsMiddleware();
		const bound = MemKey_CallerAccessBound.peak();
		if (!bound)
			return;

		await this.boundCallerAccessBy(bound.accountId);
	}

	/**
	 * Limit this request to what another account may also reach.
	 * Access ids: keep those the bounding account holds, plus the caller's own personal ids. Nothing is added.
	 * Scopes: cap each at the bounding account's value. Drop a scope it lacks.
	 * Example: a job holds knowledge readers [A, B] and the person signed in holds A only, so the request runs with [A].
	 * Example: the job holds `tasks:write`, the person `tasks:read`, so the request has `tasks:read`.
	 */
	async boundCallerAccessBy(boundingAccountId: UniqueId): Promise<void> {
		MemKey_CallerAccessBound.set({accountId: boundingAccountId});
		const boundingId = stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(boundingAccountId);
		// Consented unmanipulated read: the bounding row belongs to another account, so the caller's filter cannot see it.
		const bounding = await ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(boundingId);
		const current = MemKey_UserAccessIds.get({});
		const selfIds = new Set<string>(current[AccessScope_Self] ?? []);
		const allowed = new Set<string>(Object.values(bounding?.accessIds ?? {}).flat());

		const accessIds: ScopedAccessIds = {};
		for (const key of _keys(current)) {
			const kept = (current[key] ?? []).filter(id => selfIds.has(id) || allowed.has(id));
			if (kept.length)
				accessIds[key] = kept;
		}
		MemKey_UserAccessIds.set(attachReadBucket(accessIds));
		MemKey_UserScopePermissions.set(this.capScopeEntries(MemKey_UserScopePermissions.get([]), bounding?.scopeEntries ?? []));
	}

	/**
	 * Each entry at most the bound's value for that scope key.
	 * Example: entries `['tasks:write']`, bound `['tasks:read']` gives `['tasks:read']`. Bound `[]` gives `[]`.
	 * An unregistered scope (no value order) is kept only when the bound has the same entry.
	 */
	private capScopeEntries(entries: string[], bound: string[]): string[] {
		const boundSet = new Set(bound);
		const result: string[] = [];
		for (const entry of entries) {
			const split = entry.lastIndexOf(':');
			const key = entry.substring(0, split);
			const value = entry.substring(split + 1);
			const values = getPermissionScopeValues(key);
			if (!values) {
				if (boundSet.has(entry))
					result.push(entry);
				continue;
			}

			const boundIdx = Math.max(-1, ...bound
				.filter(boundEntry => boundEntry.startsWith(key + ':'))
				.map(boundEntry => values.indexOf(boundEntry.substring(key.length + 1))));
			const valueIdx = values.indexOf(value);
			if (boundIdx === -1 || valueIdx === -1)
				continue;

			result.push(`${key}:${values[Math.min(valueIdx, boundIdx)]}`);
		}
		return filterDuplicates(result);
	}

	// --- Service account elevation ---

	async runAsSystemContext<R>(extraSelfAccessIds: UniqueId[], action: () => Promise<R>): Promise<R> {
		const memStorage = new MemStorage();
		return memStorage.init(async () => {
			const accessIds = await this.materializeBootstrapAccessIds();
			await this.mergeExpandedGroupAccess(accessIds, extraSelfAccessIds);
			MemKey_ServiceAccountId.set(ServiceAccountId_Bootstrap);
			MemKey_UserScopePermissions.set(this.resolveBootstrapScopes());
			MemKey_UserAccessIds.set(attachReadBucket(accessIds));
			return action();
		});
	}

	/** Add each group id plus the groups that contain it, using the same walk as a user access list. */
	private async mergeExpandedGroupAccess(accessIds: ScopedAccessIds, groupIds: UniqueId[]): Promise<void> {
		if (groupIds.length === 0)
			return;

		// NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
		// Why: parent groups must be visible. A filtered query hides groups the current caller cannot read, and the walk then misses them.
		const allGroups = await ModuleBE_AccessGroupDB.query.unManipulatedQuery({where: {}});
		for (const groupId of filterDuplicates(groupIds)) {
			accessIds[AccessScope_Self] = filterDuplicates([...(accessIds[AccessScope_Self] ?? []), groupId]);
			for (const group of this.walkGroupGraphUp(groupId, allGroups)) {
				accessIds[group.key] = filterDuplicates([...(accessIds[group.key] ?? []), group._id]);
			}
		}
	}

	async runAsServiceAccount<R>(saId: string, action: () => Promise<R>): Promise<R> {
		const saConfig = this.config.serviceAccounts[saId];
		if (!saConfig || !saConfig.enabled)
			throw new ApiException(403, `Service account '${saId}' is not enabled`);

		if (saConfig.systemOnly)
			this.assertSystemOnlyElevationAllowed(saId);

		const scopes = saId === ServiceAccountId_Bootstrap
			? this.resolveBootstrapScopes()
			: saConfig.scopes;

		const personalGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>(saId);
		const memStorage = new MemStorage();
		return memStorage.init(async () => {
			const accessIds = saId === ServiceAccountId_Bootstrap
				? await this.materializeBootstrapAccessIds()
				: await this.resolveSAAccessIds(personalGroupId, saConfig.accessIdCache);

			MemKey_ServiceAccountId.set(saId);
			MemKey_UserScopePermissions.set(scopes);
			MemKey_UserAccessIds.set(attachReadBucket(accessIds));
			return action();
		});
	}

	private async resolveSAAccessIds(personalGroupId: UniqueId, directive?: SAAccessIdCacheDirective): Promise<ScopedAccessIds> {
		const cached = this.getCachedSAAccessIds(personalGroupId);
		if (cached) {
			this.logDebug(`resolveSAAccessIds: cache hit for SA group ${personalGroupId}`);
			return cached;
		}

		this.logDebug(`resolveSAAccessIds: cache miss for SA group ${personalGroupId} — materializing`);
		return this.runAsServiceAccount(ServiceAccountId_Bootstrap, async () => {
			const allGroups = await ModuleBE_AccessGroupDB.query.where({});
			const {accessIds} = await this.materializeFromGroups(personalGroupId, allGroups);
			return this.setCachedSAAccessIds(personalGroupId, accessIds, directive);
		});
	}

	/**
	 * Read a cached SA access-id entry, honoring its per-entry expiry. Immutable
	 * entries (expiresAt === Infinity) never expire by time. Expired entries are
	 * evicted on access.
	 */
	private getCachedSAAccessIds(personalGroupId: UniqueId): ScopedAccessIds | undefined {
		const entry = this.saAccessIdCache.get(personalGroupId);
		if (!entry)
			return undefined;

		if (Date.now() > entry.expiresAt) {
			this.saAccessIdCache.delete(personalGroupId);
			return undefined;
		}

		return entry.value;
	}

	private setCachedSAAccessIds(personalGroupId: UniqueId, value: ScopedAccessIds, directive?: SAAccessIdCacheDirective): ScopedAccessIds {
		this.saAccessIdCache.set(personalGroupId, {value, expiresAt: this.computeCacheExpiry(directive)});
		return value;
	}

	/**
	 * Effective expiry timestamp for a cache entry. Precedence (SSOT):
	 *  1. `{immutable: true}`  -> never expires by time (only on group change).
	 *  2. `{ttlMs}`            -> per-SA TTL override.
	 *  3. no directive         -> global default (`saAccessIdCacheTtlMs`, else
	 *     DefaultSAAccessIdCacheTtlMs).
	 */
	private computeCacheExpiry(directive?: SAAccessIdCacheDirective): number {
		if (directive && 'immutable' in directive)
			return Number.POSITIVE_INFINITY;

		const ttlMs = directive && 'ttlMs' in directive
			? directive.ttlMs
			: (this.config.saAccessIdCacheTtlMs ?? DefaultSAAccessIdCacheTtlMs);

		return Date.now() + ttlMs;
	}

	private async materializeBootstrapAccessIds(): Promise<ScopedAccessIds> {
		// NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
		// Why: outer MemKey_UserAccessIds can be a dirty user context. Bootstrap elevation must see the full group graph to rebuild its own access ids.
		const allGroups = await ModuleBE_AccessGroupDB.query.unManipulatedQuery({where: {}});
		const {accessIds} = await this.materializeFromGroups(GroupId_BootstrapServiceAccount, allGroups);
		return {
			...accessIds,
			'permissions-admin': filterDuplicates([...(accessIds['permissions-admin'] ?? []), GroupId_PermissionsAdmin]),
		};
	}

	private resolveBootstrapScopes(): string[] {
		return [
			'permissions-ui:view',
			'access-group:create',
			'access-group:assign-scope',
			`${PermissionScope_ServiceAccount.key}:run`,
		];
	}

	/**
	 * System-only SAs may run outside a user request, when already elevated as an SA,
	 * or when the caller holds `service-account:run` (seeded on permissions-admin).
	 */
	private assertSystemOnlyElevationAllowed(saId: string): void {
		const store = MemStorage.getStore();
		if (!store)
			return;

		if (MemKey_ServiceAccountId.peak() !== undefined)
			return;

		const userScopes = MemKey_UserScopePermissions.peak();
		if (userScopes === undefined)
			return;

		const elevationScope = `${PermissionScope_ServiceAccount.key}:run`;
		if (userScopes.includes(elevationScope))
			return;

		throw new ApiException(403, `System-only service account '${saId}' cannot be used within a user context without '${elevationScope}'`);
	}

	// --- Bootstrap: ensure service account access group ---

	private async ensureBootstrapSAAccessGroupExists() {
		const existing = await ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(GroupId_BootstrapServiceAccount);
		if (existing)
			return;

		await ModuleBE_AccessGroupDB.create.item({
			_id: GroupId_BootstrapServiceAccount,
			type: 'service-account',
			key: ServiceAccountId_Bootstrap,
			label: 'Bootstrap Admin (SA)',
			members: [],
		});
		this.logInfoBold('Created bootstrap service account access group');
	}

	/**
	 * Permissions Admin with developer:run-actions, and that scope row.
	 * Unions onto a stored group. Does not write the rest of the admin catalog.
	 */
	private async ensurePermissionsAdminSetupEnabler() {
		const runId = developerRunActionsScopeId();
		await ModuleBE_PermissionScopeDB.set.all([
			{_id: runId, key: PermissionScope_Developer.key, value: 'run-actions'},
		]);

		const existing = await ModuleBE_AccessGroupDB.query.unique(GroupId_PermissionsAdmin);
		if (!existing) {
			await ModuleBE_AccessGroupDB.create.item({
				_id: GroupId_PermissionsAdmin,
				type: 'custom',
				key: 'permissions-admin',
				label: 'Permissions Admin',
				members: [GroupId_BootstrapServiceAccount],
				scopeEntries: setupEnablerScopeEntries(),
			});
			this.logInfoBold('Permissions Admin created with developer:run-actions');
			return;
		}

		const members = filterDuplicates([GroupId_BootstrapServiceAccount, ...(existing.members ?? [])]);
		const scopeEntries = filterDuplicates([...(existing.scopeEntries ?? []), runId]);
		if (members.length === existing.members.length && scopeEntries.length === (existing.scopeEntries ?? []).length)
			return;

		await ModuleBE_AccessGroupDB.set.item({
			...existing,
			members,
			scopeEntries,
		});
	}

	private async ensureBootstrapSAAccessGroup() {
		await this.ensureBootstrapSAAccessGroupExists();
		const existing = await ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(GroupId_BootstrapServiceAccount) as (DB_AccessGroup & { __access?: DocumentAccessInner }) | undefined;
		if (!existing)
			return;

		const readers = existing.__access?.readers ?? [];
		if (readers.includes(GroupId_PermissionsAdmin))
			return;

		// A normal save copies the old access and drops this change. The bypass keeps the new readers.
		const next = {
			...existing,
			__access: {
				readers: filterDuplicates([...readers, GroupId_PermissionsAdmin]),
				writers: existing.__access?.writers?.length ? existing.__access.writers : [GroupId_BootstrapServiceAccount],
				deleters: existing.__access?.deleters ?? [],
				owners: existing.__access?.owners ?? [],
			},
		};
		await withDocumentAccessBypass(() => ModuleBE_AccessGroupDB.set.item(next as DB_AccessGroup));
		this.logInfoBold('Permissions Admin can read the bootstrap service account group');
	}

	private async ensureServiceAccountAccessGroups() {
		const saKeys = _keys(this.config.serviceAccounts).filter(saId => saId !== ServiceAccountId_Bootstrap);
		if (saKeys.length === 0)
			return;

		const entries = saKeys.map(saId => ({
			saId,
			groupId: hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>(saId),
		}));

		const existing = filterInstances(await ModuleBE_AccessGroupDB.query.all(entries.map(e => e.groupId)));
		const existingIds = new Set(existing.map(g => g._id));

		const toCreate = entries
			.filter(e => !existingIds.has(e.groupId))
			.map(e => ({
				_id: e.groupId,
				type: 'service-account' as const,
				key: e.saId,
				label: `SA: ${e.saId}`,
				members: [],
			}));

		if (toCreate.length === 0)
			return;

		await ModuleBE_AccessGroupDB.create.all(toCreate);
		this.logInfoBold(`Created ${toCreate.length} service account access groups`);
	}

	/**
	 * A stored row written before stamping has no `__access`. A normal save then
	 * refuses the write, and an asSystem update leaves the row unstamped. Setup
	 * writes the same create stamp a new row would get: the collection resolver,
	 * then extendStamp. The permissions bypass keeps that bag on the write.
	 */
	private async stampUnstampedPermissionScope(scope: Pick<DB_PermissionScope, '_id' | 'key' | 'value'>) {
		const existing = await ModuleBE_PermissionScopeDB.query.uniqueUnmanipulated(scope._id) as (DB_PermissionScope & {__access?: DocumentAccessInner}) | undefined;
		if (!exists(existing) || exists(existing.__access))
			return;

		await withDocumentAccessBypass(() => ModuleBE_PermissionScopeDB.set.item({
			...existing,
			__access: extendStamp(PermissionScope_DbKey, existing, this.permissionsAccessResolver(existing).__access, true),
		} as DB_PermissionScope));
		this.logInfo(`Stamped permission scope id=${scope._id}`);
	}

	private async stampUnstampedAccessGroup(groupId: DatabaseDef_AccessGroup['id']) {
		const existing = await ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(groupId) as (DB_AccessGroup & {__access?: DocumentAccessInner}) | undefined;
		if (!exists(existing) || exists(existing.__access))
			return;

		await withDocumentAccessBypass(() => ModuleBE_AccessGroupDB.set.item({
			...existing,
			__access: extendStamp(AccessGroup_DbKey, existing, this.accessGroupAccessResolver(existing).__access, true),
		} as DB_AccessGroup));
		this.logInfo(`Stamped access group id=${groupId}`);
	}

	/**
	 * Boot and setup stamp a stored user-permissions row that has no `__access`.
	 * The write is the same create stamp a new row would get. Login then rewrites
	 * the row. A row that already has `__access` stays as it is.
	 */
	async stampUnstampedUserPermissions(): Promise<void> {
		await this.runAsServiceAccount(ServiceAccountId_Bootstrap, () => this.stampUnstampedUserPermissionsUnderBootstrap());
	}

	private async stampUnstampedUserPermissionsUnderBootstrap() {
		const rows = await ModuleBE_UserPermissionsDB.query.unManipulatedQuery({where: {}}) as (DB_UserPermissions & {__access?: DocumentAccessInner})[];
		for (const row of rows)
			await this.stampUnstampedUserPermission(row);
	}

	private async stampUnstampedUserPermission(row: DB_UserPermissions) {
		const existing = await ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(row._id) as (DB_UserPermissions & {__access?: DocumentAccessInner}) | undefined;
		if (!exists(existing) || exists(existing.__access))
			return;

		await withDocumentAccessBypass(() => ModuleBE_UserPermissionsDB.set.item({
			...existing,
			__access: extendStamp(UserPermissions_DbKey, existing, this.permissionsAccessResolver(existing).__access, true),
		} as DB_UserPermissions));
		this.logInfo(`Stamped user-permissions id=${row._id}`);
	}

	// --- Bootstrap: ensure permissions infrastructure access groups ---

	private async ensurePermissionsInfraAccessGroups() {
		const entries = AllDocumentAccessKeys.map(accessKey => ({
			accessKey,
			groupId: PermissionsInfraGroupIds[accessKey],
		}));

		for (const entry of entries)
			await this.stampUnstampedAccessGroup(entry.groupId);

		const existing = filterInstances(await ModuleBE_AccessGroupDB.query.all(entries.map(e => e.groupId)));
		const existingMap = new Map(existing.map(g => [g._id, g]));

		const items = entries.map(e => {
			const existingGroup = existingMap.get(e.groupId);
			const members = filterDuplicates([GroupId_PermissionsAdmin, ...(existingGroup?.members ?? [])]);
			return {
				_id: e.groupId,
				type: 'entity' as const,
				key: 'permissions',
				label: `Permissions Infra ${e.accessKey}`,
				members,
			};
		});

		await ModuleBE_AccessGroupDB.set.all(items);
		this.logInfoBold('Ensured permissions infrastructure access groups');
	}

	// --- Bootstrap: ensure scope entities ---

	private async ensureScopeEntities() {
		const registeredScopes = getAllRegisteredScopes();
		this.logDebug(`Registered scopes: ${registeredScopes.length} definitions`);

		const scopeEntities = registeredScopes.flatMap(scope =>
			scope.values.map(value => ({
				_id: permissionScopeId(scope.key, value),
				key: scope.key,
				value,
			}))
		);

		if (scopeEntities.length === 0)
			return;

		for (const scopeEntity of scopeEntities)
			await this.stampUnstampedPermissionScope(scopeEntity);

		await ModuleBE_PermissionScopeDB.set.all(scopeEntities);
		this.logInfoBold(`Ensured ${scopeEntities.length} scope entities`);
	}

	// --- Bootstrap: ensure default group ---

	private async ensureDefaultGroup() {
		await this.stampUnstampedAccessGroup(GroupId_AppDefault);
		const existing = await ModuleBE_AccessGroupDB.query.unique(GroupId_AppDefault);
		const grants = dispatcher_collectDefaultScopeValues.dispatchModule().flat();
		const scopeEntries = filterDuplicates(grants.map(grant => {
			if (!grant.scope.values.includes(grant.value))
				throw new BadImplementationException(`Invalid default scope value '${grant.value}' for scope '${grant.scope.key}'`);
			return permissionScopeId(grant.scope.key, grant.value);
		}));

		await ModuleBE_AccessGroupDB.set.all([{
			_id: GroupId_AppDefault,
			type: 'custom' as const,
			key: 'default',
			label: 'Default',
			members: existing?.members ?? [],
			scopeEntries,
		}]);

		this.logInfoBold(`Default group ensured with ${scopeEntries.length} scope entries`);
	}

	// --- Bootstrap: permissions admin group ---

	/**
	 * A scope value added to Permissions Admin after the group was stored. Setup writes the agreed catalog.
	 * Example: collection:upgrade reaches a deployment whose setup ran before that scope existed.
	 */
	async ensurePermissionsAdminScopeValues() {
		const admin = await ModuleBE_AccessGroupDB.query.unique(GroupId_PermissionsAdmin);
		const missing = missingPermissionsAdminScopeValues(admin);
		if (!admin || missing.length === 0)
			return;

		const entities = missing.map(({key, value}) => ({_id: permissionScopeId(key, value), key, value}));
		await ModuleBE_PermissionScopeDB.set.all(entities);
		await ModuleBE_AccessGroupDB.set.item({
			...admin,
			scopeEntries: filterDuplicates([...(admin.scopeEntries ?? []), ...entities.map(entity => entity._id)]),
		});
		this.logInfoBold(`Permissions Admin gained ${entities.map(({key, value}) => `${key}:${value}`).join(', ')}`);
	}

	private async ensurePermissionsAdminGroup() {
		const scopeEntries = permissionsAdminScopeEntries();

		await this.stampUnstampedAccessGroup(GroupId_PermissionsAdmin);
		const existingAdmin = await ModuleBE_AccessGroupDB.query.unique(GroupId_PermissionsAdmin);
		const adminMembers = filterDuplicates([GroupId_BootstrapServiceAccount, ...(existingAdmin?.members ?? [])]);
		this.logDebug(`[FIRST_USER] ensurePermissionsAdminGroup: id=${GroupId_PermissionsAdmin}, existing=${!!existingAdmin}, members=${JSON.stringify(adminMembers)}, scopes=${scopeEntries.length}`);
		await ModuleBE_AccessGroupDB.set.all([{
			_id: GroupId_PermissionsAdmin,
			type: 'custom' as const,
			key: 'permissions-admin',
			label: 'Permissions Admin',
			members: adminMembers,
			scopeEntries,
		}]);

		this.logInfoBold('Permissions Admin group upserted');
	}

	// --- Bootstrap: app-defined groups ---

	private async ensureAppDefinedGroups() {
		const groupDefs = getRegisteredGroupDefinitions();
		if (groupDefs.length === 0)
			return;

		const entries = groupDefs.map(def => ({
			def,
			groupId: hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>(`group/${def.key}`),
		}));

		for (const entry of entries)
			await this.stampUnstampedAccessGroup(entry.groupId);

		const existing = filterInstances(await ModuleBE_AccessGroupDB.query.all(entries.map(e => e.groupId)));
		const existingMap = new Map(existing.map(g => [g._id, g]));

		const definedGroupIds = new Set(entries.map(entry => entry.groupId));
		const items = entries.map(e => {
			const existingGroup = existingMap.get(e.groupId);
			const declaredMemberIds = (e.def.memberKeys ?? []).map(key =>
				hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>(`group/${key}`)
			);
			const mergedMembers = retainDeclaredGroupMembers(declaredMemberIds, existingGroup?.members, definedGroupIds);
			return {
				_id: e.groupId,
				type: 'custom' as const,
				key: e.def.scopeKey ?? e.def.key,
				label: e.def.label,
				members: mergedMembers,
				scopeEntries: scopeEntriesForDefinedGroup(e.def),
			};
		});

		await ModuleBE_AccessGroupDB.set.all(items);
		this.logInfoBold(`Ensured ${groupDefs.length} application-defined groups: [${groupDefs.map(d => d.label).join(', ')}]`);
	}

	// --- Bootstrap: sync personal groups for existing accounts ---

	/** Setup action: the four permissions-infra groups exist, and Permissions Admin is a member of each. */
	@OnDispatch(graph_ProjectSetup, {key: DispatchKey_PermissionsInfra})
	async setupPermissionsInfra(): Promise<void> {
		await this.runAsServiceAccount(ServiceAccountId_Bootstrap, () => this.ensurePermissionsInfraAccessGroups());
	}

	/** Setup action: bootstrap SA leftover-reader, other SA groups, scopes, Default, admin catalog, app-defined groups; personal groups; every user in Default; recompute. Idempotent. Infra is setup.permissions-infra. */
	@OnDispatch(graph_ProjectSetup, {key: DispatchKey_PermissionsGroups, runAfter: [DispatchKey_PermissionsInfra]})
	async setupPermissionsGroups(): Promise<void> {
		await this.ensureDefinedGroups();
	}

	/** Setup action: the read bucket exists and has no members. Callers receive it on the request. */
	@OnDispatch(graph_ProjectSetup, {key: DispatchKey_PermissionsReadBucket, runAfter: [DispatchKey_PermissionsGroups]})
	async setupReadBucket(): Promise<void> {
		await this.runAsServiceAccount(ServiceAccountId_Bootstrap, () => this.ensureReadBucketGroup());
	}

	private async ensureReadBucketGroup() {
		await this.stampUnstampedAccessGroup(GroupId_ReadBucket);
		const existing = await ModuleBE_AccessGroupDB.query.unique(GroupId_ReadBucket);
		if (existing && (existing.members ?? []).length === 0)
			return;

		await ModuleBE_AccessGroupDB.set.item({
			_id: GroupId_ReadBucket,
			type: 'entity' as const,
			key: 'read-bucket',
			label: existing?.label ?? 'Read bucket',
			members: [],
		});
		this.logInfoBold('Read bucket ensured with no members');
	}

	private async syncPersonalGroupsForExistingAccounts() {
		const accounts = await ModuleBE_AccountDB.query.where({});
		this.logDebug(`Found ${accounts.length} accounts for personal group sync`);

		for (const account of accounts)
			await this.ensurePersonalAccessGroup(account);
	}

	/** Union every user account into Default. Service accounts stay out. Never removes a member. */
	private async addExistingUsersToDefaultGroup() {
		const defaultGroup = await ModuleBE_AccessGroupDB.query.unique(GroupId_AppDefault);
		if (!defaultGroup)
			return;

		const accounts = await ModuleBE_AccountDB.query.where({});
		const userMemberIds = accounts
			.filter(account => account.type === AccountType_User)
			.map(account => stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(account._id));
		const missing = userMemberIds.filter(id => !defaultGroup.members.includes(id));
		if (missing.length === 0)
			return;

		defaultGroup.members = filterDuplicates([...defaultGroup.members, ...missing]);
		await ModuleBE_AccessGroupDB.set.item(defaultGroup);
		this.logInfo(`default-group membersAdded=${missing.length} members=${defaultGroup.members.length}`);
	}
}

export const ModuleBE_Permissions = new ModuleBE_Permissions_Class();
