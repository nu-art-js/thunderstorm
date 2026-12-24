/*
 * @nu-art/document-access-backend - The group ids of a request, and the explicit system context
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {MemKey, MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import type {ScopedAccessIds} from '@nu-art/document-access-shared';

/** The group ids this request acts with. Without them every read, write and delete of a document is refused. */
export const MemKey_UserAccessIds = new MemKey<ScopedAccessIds>('user-access-ids');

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

/** Recognized by reference, so no stored group or access list can ever stand in for it. */
const SystemAccessIds: ScopedAccessIds = Object.freeze({});

/** The group ids in this context, or undefined when nobody set them. */
export const contextAccessIds = (): ScopedAccessIds | undefined =>
	MemStorage.getStore() ? MemKey_UserAccessIds.peak() : undefined;

/** True inside `asSystem`. A nested person or service account context ends it. */
export const isSystemAccess = (): boolean => contextAccessIds() === SystemAccessIds;

/**
 * Work that belongs to no person. It reads and changes every document.
 * A new document gets the stamp of its collection's rule. Without a rule it is sealed: only the system reaches it.
 * The action runs in its own context, so a MemKey it sets does not reach the caller.
 * Example: finding the session of a request, before anyone knows who the person is.
 */
export async function asSystem<R>(action: () => Promise<R>): Promise<R> {
	return new MemStorage().init(async () => {
		MemKey_UserAccessIds.set(SystemAccessIds);
		return action();
	});
}

/**
 * For code that runs both before and after sign-in. A caller keeps their own access. Without one it runs as the system.
 * Example: a session is saved during a password login (nobody is known yet) and when a signed-in person changes their password.
 */
export async function asCallerOrSystem<R>(action: () => Promise<R>): Promise<R> {
	return contextAccessIds() ? action() : asSystem(action);
}
