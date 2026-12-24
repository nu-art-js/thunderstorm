/*
 * @nu-art/document-access-backend - Helpers for building a stamp
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import type {UniqueId} from '@nu-art/ts-common';
import {hashToUniqueId} from '@nu-art/db-api-shared';
import {AllDocumentAccessKeys, type DocumentAccessFields, type DocumentAccessInner} from '@nu-art/document-access-shared';

export type AccessCarrier = {__access?: DocumentAccessInner};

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

export function deriveEntityGroupId(entityId: UniqueId, accessKey: keyof DocumentAccessInner): UniqueId {
	return hashToUniqueId<string>(`${entityId}:${accessKey}`);
}

export function deriveEntityAccessFields(entityId: UniqueId): DocumentAccessFields {
	const inner = AllDocumentAccessKeys.reduce((fields, key) => {
		fields[key] = [deriveEntityGroupId(entityId, key)];
		return fields;
	}, {} as DocumentAccessInner);
	return {__access: inner};
}

/** The stamp of a system document whose collection has no rule. No group is on it, so only the system reaches it. */
export const sealedAccess = (): DocumentAccessInner => ({readers: [], writers: [], deleters: [], owners: []});

export const isSealed = (access: Partial<DocumentAccessInner>): boolean =>
	AllDocumentAccessKeys.every(key => !access[key]?.length);
