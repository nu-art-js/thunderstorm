/*
 * @nu-art/document-access-backend - Stamps documents and checks the stamp
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import type {DB_Prototype} from '@nu-art/db-api-shared';
import type {ModuleBE_BaseDB, PreDeleteInterceptor, PreWriteInterceptor, QueryInterceptor} from '@nu-art/db-api-backend';
import {AccessScope_Self, type DocumentAccessFields, type DocumentAccessInner, type ScopedAccessIds} from '@nu-art/document-access-shared';
import {filterDuplicates, tsValidateResult, tsValidator_arrayOfUniqueIds, UniqueId} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {HttpCodes} from '@nu-art/api-types';
import {contextAccessIds, isSystemAccess, MemKey_DocumentAccessBypass} from './access-context.js';
import {type AccessCarrier, copyAccessFields, isSealed, sealedAccess} from './access-fields.js';
import {extendStamp, mustStampAgain, resolveDefaultStamp, type StampedItem} from './hooks.js';

const documentAccessInnerValidator: Record<keyof DocumentAccessInner, typeof tsValidator_arrayOfUniqueIds> = {
	readers: tsValidator_arrayOfUniqueIds,
	writers: tsValidator_arrayOfUniqueIds,
	deleters: tsValidator_arrayOfUniqueIds,
	owners: tsValidator_arrayOfUniqueIds,
};

export type AccessContextResolver<Database extends DB_Prototype = DB_Prototype> =
	(item: Database['uiType']) => Promise<DocumentAccessFields> | DocumentAccessFields;

const documentAccessBypassed = (): boolean => !!MemStorage.getStore() && MemKey_DocumentAccessBypass.get(false);

/** Always strict: work without a person or the system context is refused, never let through. */
function assertAccessIds(dbKey: string, operation: 'read' | 'write' | 'delete'): ScopedAccessIds {
	const scopedDict = contextAccessIds();
	if (!scopedDict)
		throw HttpCodes._4XX.FORBIDDEN('No access context', `Refused a ${operation} of '${dbKey}': no group ids are set. Load the caller's groups first, or run it inside asSystem(...)`);

	return scopedDict;
}

function resolveAccessIds(scopedDict: ScopedAccessIds, scopeKeys?: string[]): UniqueId[] {
	const selfIds = scopedDict[AccessScope_Self] ?? [];
	if (!scopeKeys)
		return filterDuplicates([...selfIds, ...Object.values(scopedDict).flat()]);

	const scopedIds = scopeKeys.flatMap(key => scopedDict[key] ?? []);
	return filterDuplicates([...selfIds, ...scopedIds]);
}

function assertCallerAccess(access: Partial<DocumentAccessInner>, callerIds: UniqueId[], ...keys: (keyof DocumentAccessInner)[]): void {
	if (keys.some(key => access[key]?.some(id => callerIds.includes(id))))
		return;

	throw HttpCodes._4XX.FORBIDDEN('Insufficient document access');
}

function createQueryInterceptor<Database extends DB_Prototype>(
	dbKey: string,
	scopeKeysProvider: () => string[] | undefined
): QueryInterceptor<Database> {
	return (query) => {
		const scopedDict = assertAccessIds(dbKey, 'read');
		if (isSystemAccess())
			return query;

		const accessIds = resolveAccessIds(scopedDict, scopeKeysProvider());
		const where = (query.where ?? {}) as Record<string, unknown>;
		where.__access = {readers: {$aca: accessIds}};
		query.where = where as typeof query.where;
		return query;
	};
}

/** The stamp of a new document: its collection's rule, or the default a module registered. */
async function stampNew<Database extends DB_Prototype>(
	dbKey: string,
	dbItem: Database['uiType'],
	scopedDict: ScopedAccessIds,
	resolver?: AccessContextResolver<Database>,
): Promise<DocumentAccessInner> {
	const item = dbItem as StampedItem;
	if (resolver)
		return extendStamp(dbKey, item, (await resolver(dbItem)).__access, true);

	if (isSystemAccess())
		return sealedAccess();

	const access = resolveDefaultStamp(dbKey, item, scopedDict[AccessScope_Self] ?? []);
	if (!access)
		throw HttpCodes._4XX.FORBIDDEN('No access rule', `Refused a new document in '${dbKey}': the collection has no rule for who gets access. Add one with setAccessContextResolver`);

	return extendStamp(dbKey, item, access, true);
}

function createPreWriteInterceptor<Database extends DB_Prototype>(
	resolverProvider: () => AccessContextResolver<Database> | undefined,
	scopeKeysProvider: () => string[] | undefined,
	dbKey: string,
): PreWriteInterceptor<Database> {
	return async (dbItem, original) => {
		if (documentAccessBypassed())
			return;

		const scopedDict = assertAccessIds(dbKey, 'write');
		const resolver = resolverProvider();
		const item = dbItem as AccessCarrier;
		delete item.__access;

		if (!original || (resolver && mustStampAgain(dbKey))) {
			item.__access = await stampNew(dbKey, dbItem, scopedDict, resolver);
			return;
		}

		const existingAccess = (original as AccessCarrier).__access;
		if (!existingAccess) {
			// Written before stamping, or outside it. Nobody is named on it, so only the system may edit it.
			if (isSystemAccess())
				return;

			throw HttpCodes._4XX.FORBIDDEN('No write access to this document', `Refused a write of '${dbKey}': the stored document has no stamp`);
		}

		if (!isSystemAccess())
			assertCallerAccess(existingAccess, resolveAccessIds(scopedDict, scopeKeysProvider()), 'writers', 'owners');

		const kept = copyAccessFields(original as Record<string, unknown>).__access;
		item.__access = isSealed(kept) ? kept : extendStamp(dbKey, dbItem as StampedItem, kept, false);
	};
}

function createPreDeleteInterceptor<Database extends DB_Prototype>(
	dbKey: string,
	scopeKeysProvider: () => string[] | undefined
): PreDeleteInterceptor<Database> {
	return async (dbItems) => {
		if (documentAccessBypassed())
			return;

		const scopedDict = assertAccessIds(dbKey, 'delete');
		if (isSystemAccess())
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

function patchCollectionValidator<Database extends DB_Prototype>(dbModule: ModuleBE_BaseDB<Database>) {
	// A module that is initialized again gets a new collection, and that one is patched too.
	let patched: unknown;

	dbModule.registerPreWriteInterceptor(async () => {
		const collection = dbModule.collection as any;
		if (patched === collection)
			return;

		patched = collection;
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
	const dbKey = dbModule.dbDef.dbKey;
	patchCollectionValidator(dbModule);
	dbModule.registerQueryInterceptor(createQueryInterceptor(dbKey, scopeKeysProvider));
	dbModule.registerPreWriteInterceptor(createPreWriteInterceptor(resolverProvider, scopeKeysProvider, dbKey));
	dbModule.registerPreDeleteInterceptor(createPreDeleteInterceptor(dbKey, scopeKeysProvider));
}
