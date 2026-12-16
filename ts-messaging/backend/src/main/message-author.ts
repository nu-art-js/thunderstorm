/*
 * @nu-art/ts-messaging-backend — Trusted message author for server-side writes
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import type {UniqueId} from '@nu-art/ts-common';
import {MemKey, MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';

/** Set only inside {@link withMessageAuthor}. Not exposed on any HTTP API. */
export const MemKey_MessageAuthorId = new MemKey<UniqueId>('ts-messaging--message-author-id');

/**
 * Create or update a message as another account. Call only from trusted server code
 * (persona reply, assistant agent line, migrations). Nested calls stack via MemStorage.
 */
export async function withMessageAuthor<R>(authorId: UniqueId, action: () => Promise<R>): Promise<R> {
	return new MemStorage().init(async () => {
		MemKey_MessageAuthorId.set(authorId);
		return action();
	});
}