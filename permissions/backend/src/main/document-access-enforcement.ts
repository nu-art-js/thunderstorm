import type {DB_Prototype} from '@nu-art/db-api-shared';
import {hashToUniqueId} from '@nu-art/db-api-shared';
import type {ModuleBE_BaseDB, PreWriteInterceptor, QueryInterceptor, PreDeleteInterceptor} from '@nu-art/db-api-backend';
import type {DatabaseDef_AccessGroup, DocumentAccessFields, DocumentAccessInner, ScopedAccessIds} from '@nu-art/permissions-shared';
import {AccessGroup_DbKey, AccessScope_Self, AllDocumentAccessKeys, AssignScopeGroupId} from '@nu-art/permissions-shared';
import {filterDuplicates, tsValidateResult, tsValidator_arrayOfUniqueIds, UniqueId} from '@nu-art/ts-common';
import {HttpCodes} from '@nu-art/api-types';
import {MemKey} from '@nu-art/ts-common/mem-storage/MemStorage';
import {DBDef_Session} from '@nu-art/user-account-shared';
import {MemKey_SessionExtraReaders, MemKey_UserAccessIds} from './consts.js';

type AccessCarrier = { __access?: DocumentAccessInner };

/** True only inside an already-authorized purge. Document writer and deleter checks stay off. */
export const MemKey_DocumentAccessBypass = new MemKey<boolean>('permissions--document-access-bypass');

export async function withDocumentAccessBypass<T>(action: () => Promise<T>): Promise<T> {
	const previous = MemKey_DocumentAccessBypass.get(false);
	MemKey_DocumentAccessBypass.set(true);
	try {
		return await action();
	} finally {
		MemKey_DocumentAccessBypass.set(previous);
	}
}

function documentAccessBypassed(): boolean {
	return MemKey_DocumentAccessBypass.get(false);
}

const documentAccessInnerValidator: Record<keyof DocumentAccessInner, typeof tsValidator_arrayOfUniqueIds> = {
	readers: tsValidator_arrayOfUniqueIds,
	writers: tsValidator_arrayOfUniqueIds,
	deleters: tsValidator_arrayOfUniqueIds,
	owners: tsValidator_arrayOfUniqueIds,
};


export type AccessContextResolver<Database extends DB_Prototype = DB_Prototype> =
	(item: Database['uiType']) => Promise<DocumentAccessFields> | DocumentAccessFields;

function getCallerScopedAccessIds(): ScopedAccessIds | undefined {
	return MemKey_UserAccessIds.peak();
}

function resolveAccessIds(scopedDict: ScopedAccessIds, scopeKeys?: string[]): UniqueId[] {
	const selfIds = scopedDict[AccessScope_Self] ?? [];
	if (!scopeKeys)
		return filterDuplicates([...selfIds, ...Object.values(scopedDict).flat()]);

	const scopedIds = scopeKeys.flatMap(key => scopedDict[key] ?? []);
	return filterDuplicates([...selfIds, ...scopedIds]);
}

function defaultAccessFields(callerAccessIds: UniqueId[]): DocumentAccessFields {
	const callerId = callerAccessIds[0];
	return {
		__access: {
			readers: [callerId],
			writers: [callerId],
			deleters: [callerId],
			owners: [callerId],
		}
	};
}

// Same id as GroupId_PermissionsAdmin. Kept local to avoid a cycle with ModuleBE_Permissions.
const permissionsAdminGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/permissions-admin');

function withAdminReader(access: DocumentAccessInner): DocumentAccessInner {
	return {
		...access,
		readers: filterDuplicates([...(access.readers ?? []), permissionsAdminGroupId]),
	};
}

// The read bucket and the bootstrap service account keep bootstrap as their only writer.
const readBucketGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/read-bucket');
const bootstrapServiceAccountGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('bootstrap-admin');

/**
 * Permissions Admin and the assign-scope group can load an ordinary access group and change its members.
 * Example: readers [creator] become [creator, admin, assign-scope]. Writers gain the same two groups.
 */
function withAdminAssigner(access: DocumentAccessInner): DocumentAccessInner {
	const assigners = [permissionsAdminGroupId, AssignScopeGroupId];
	return {
		...access,
		readers: filterDuplicates([...(access.readers ?? []), ...assigners]),
		writers: filterDuplicates([...(access.writers ?? []), ...assigners]),
	};
}

function stampAccessGroupAssigner(dbKey: string, dbItem: {_id?: string}, access: DocumentAccessInner | undefined): DocumentAccessInner | undefined {
	if (dbKey !== AccessGroup_DbKey || !access)
		return access;
	if (dbItem._id === readBucketGroupId || dbItem._id === bootstrapServiceAccountGroupId)
		return access;
	return withAdminAssigner(access);
}

function assertCallerAccess(access: Partial<DocumentAccessInner>, callerIds: UniqueId[], ...keys: (keyof DocumentAccessInner)[]): void {
	if (!keys.some(key => access[key]?.length))
		return;

	if (keys.some(key => access[key]?.some(id => callerIds.includes(id))))
		return;

	throw HttpCodes._4XX.FORBIDDEN('Insufficient document access');
}

function createQueryInterceptor<Database extends DB_Prototype>(
	scopeKeysProvider: () => string[] | undefined
): QueryInterceptor<Database> {
	return (query) => {
		const scopedDict = getCallerScopedAccessIds();
		if (!scopedDict)
			return query;

		const accessIds = resolveAccessIds(scopedDict, scopeKeysProvider());
		const where = (query.where ?? {}) as Record<string, unknown>;
		where.__access = {readers: {$aca: accessIds}};
		query.where = where as typeof query.where;
		return query;
	};
}

async function stampResolved<Database extends DB_Prototype>(
	dbItem: Database['uiType'],
	resolver: AccessContextResolver<Database>,
): Promise<void> {
	const item = dbItem as AccessCarrier;
	const resolved = await resolver(dbItem);
	item.__access = withAdminReader(resolved.__access);
}

function createPreWriteInterceptor<Database extends DB_Prototype>(
	resolverProvider: () => AccessContextResolver<Database> | undefined,
	scopeKeysProvider: () => string[] | undefined,
	dbKey: string,
): PreWriteInterceptor<Database> {
	return async (dbItem, original) => {
		if (documentAccessBypassed())
			return;

		const resolver = resolverProvider();
		// A token refresh has no caller. The people named for this login must still be stamped, or the owner's list cannot read the sign-in and calls it expired.
		// Example: Cursor refreshes a job login. Erin and Alice stay readers. A repair names them again when a previous refresh dropped them.
		const namedHolders = dbKey === DBDef_Session.dbKey && (MemKey_SessionExtraReaders.get([]).length > 0 || (!getCallerScopedAccessIds() && !original));
		if (namedHolders && resolver) {
			await stampResolved(dbItem, resolver);
			return;
		}

		const scopedDict = getCallerScopedAccessIds();
		if (!scopedDict)
			return;

		const item = dbItem as AccessCarrier;
		delete item.__access;

		if (!original) {
			if (resolver) {
				const resolved = await resolver(dbItem);
				item.__access = resolved.__access;
			} else {
				const selfIds = scopedDict[AccessScope_Self] ?? [];
				item.__access = defaultAccessFields(selfIds).__access;
			}

			if (item.__access)
				item.__access = stampAccessGroupAssigner(dbKey, dbItem as {_id?: string}, withAdminReader(item.__access));

			return;
		}

		const existingAccess = (original as AccessCarrier).__access;
		if (!existingAccess)
			return;

		item.__access = stampAccessGroupAssigner(dbKey, dbItem as {_id?: string}, copyAccessFields(original as Record<string, unknown>).__access);
		assertCallerAccess(existingAccess, resolveAccessIds(scopedDict, scopeKeysProvider()), 'writers', 'owners');
	};
}

function createPreDeleteInterceptor<Database extends DB_Prototype>(
	scopeKeysProvider: () => string[] | undefined
): PreDeleteInterceptor<Database> {
	return async (dbItems) => {
		if (documentAccessBypassed())
			return;

		const scopedDict = getCallerScopedAccessIds();
		if (!scopedDict)
			return;

		const accessIds = resolveAccessIds(scopedDict, scopeKeysProvider());
		for (const dbItem of dbItems) {
			const access = (dbItem as AccessCarrier).__access;
			if (!access)
				throw HttpCodes._4XX.FORBIDDEN('No delete access to this document');

			assertCallerAccess(access, accessIds, 'deleters', 'owners');
		}
	};
}

export function copyAccessFields(source: Record<string, unknown>): DocumentAccessFields {
	const access = (source as AccessCarrier).__access;
	return {
		__access: {
			readers: [...(access?.readers ?? [])],
			writers: [...(access?.writers ?? [])],
			deleters: [...(access?.deleters ?? [])],
			owners: [...(access?.owners ?? [])],
		}
	};
}

export function deriveEntityGroupId(entityId: UniqueId, accessKey: keyof DocumentAccessInner): DatabaseDef_AccessGroup['id'] {
	return hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>(`${entityId}:${accessKey}`);
}

export function deriveEntityAccessFields(entityId: UniqueId): DocumentAccessFields {
	const inner = AllDocumentAccessKeys.reduce((fields, key) => {
		fields[key] = [deriveEntityGroupId(entityId, key)];
		return fields;
	}, {} as DocumentAccessInner);
	return {__access: inner};
}

function patchCollectionValidator<Database extends DB_Prototype>(dbModule: ModuleBE_BaseDB<Database>) {
	let patched = false;

	dbModule.registerPreWriteInterceptor(async () => {
		if (patched)
			return;

		patched = true;
		const collection = dbModule.collection as any;
		const originalValidate = collection.validateItem.bind(collection);

		collection.validateItem = (dbItem: any) => {
			const extractedAccess = dbItem.__access;
			delete dbItem.__access;

			originalValidate(dbItem);

			if (extractedAccess) {
				const results = tsValidateResult(extractedAccess as DocumentAccessInner, documentAccessInnerValidator);
				if (results)
					throw HttpCodes._4XX.BAD_REQUEST(`Invalid document access fields: ${JSON.stringify(results)}`);
			}

			if (extractedAccess)
				dbItem.__access = extractedAccess;
		};
	});
}

export function wireDocumentAccess<Database extends DB_Prototype>(
	dbModule: ModuleBE_BaseDB<Database>,
	resolverProvider: () => AccessContextResolver<Database> | undefined,
	scopeKeysProvider: () => string[] | undefined
): void {
	patchCollectionValidator(dbModule);
	dbModule.registerQueryInterceptor(createQueryInterceptor(scopeKeysProvider));
	dbModule.registerPreWriteInterceptor(createPreWriteInterceptor(resolverProvider, scopeKeysProvider, dbModule.dbDef.dbKey));
	dbModule.registerPreDeleteInterceptor(createPreDeleteInterceptor(scopeKeysProvider));
}
