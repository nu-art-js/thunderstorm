/*
 * @nu-art/document-access-backend - What a permissions module adds to the stamp
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import type {UniqueId} from '@nu-art/ts-common';
import type {DocumentAccessInner} from '@nu-art/document-access-shared';

export type StampedItem = {_id?: string} & Record<string, unknown>;

/**
 * Hooks a module can add to stamping. This package knows group ids only, so whatever depends on what a group is comes in here.
 */
export type DocumentAccessHooks = {
	/** The stamp of a new document whose collection has no rule. Without this hook such a document is refused. */
	defaultStamp?: (dbKey: string, item: StampedItem, selfIds: UniqueId[]) => DocumentAccessInner;
	/** Adds to the stamp of a new document, and to the stamp an edited document keeps. */
	extendStamp?: (dbKey: string, item: StampedItem, access: DocumentAccessInner, isNew: boolean) => DocumentAccessInner;
	/** True when an edit must be stamped by the collection's rule again, and not keep its stamp. */
	stampAgain?: (dbKey: string) => boolean;
};

const registeredHooks = new Set<DocumentAccessHooks>();

/** Adding the same hooks twice has no effect. */
export const registerDocumentAccessHooks = (hooks: DocumentAccessHooks): void => {
	registeredHooks.add(hooks);
};

export const unregisterDocumentAccessHooks = (hooks: DocumentAccessHooks): void => {
	registeredHooks.delete(hooks);
};

export const resolveDefaultStamp = (dbKey: string, item: StampedItem, selfIds: UniqueId[]): DocumentAccessInner | undefined => {
	for (const hooks of registeredHooks) {
		if (hooks.defaultStamp)
			return hooks.defaultStamp(dbKey, item, selfIds);
	}
	return undefined;
};

export const extendStamp = (dbKey: string, item: StampedItem, access: DocumentAccessInner, isNew: boolean): DocumentAccessInner =>
	[...registeredHooks].reduce((extended, hooks) => hooks.extendStamp?.(dbKey, item, extended, isNew) ?? extended, access);

export const mustStampAgain = (dbKey: string): boolean =>
	[...registeredHooks].some(hooks => hooks.stampAgain?.(dbKey));
