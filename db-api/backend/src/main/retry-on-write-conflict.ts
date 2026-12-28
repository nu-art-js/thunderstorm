/*
 * Thunderstorm db-api-backend — retry a write another transaction is changing
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {getActiveTransaction} from '@nu-art/firebase-backend';
import {Second, sleep} from '@nu-art/ts-common';

/** Longer than a slow transaction. Creating a workspace on a server far from its database takes 8 seconds. */
const KeepTryingMs = 20 * Second;
const WriteRetryDelayMs = 50;
const WriteRetryMaxDelayMs = Second;
const MongoCode_WriteConflict = 112;

/** Another transaction is writing the same row. Only this code counts, so any other database error stays an error. */
export const isWriteConflict = (error: unknown): boolean => {
	const seen = new Set<unknown>();
	let current = error;
	while (current && typeof current === 'object' && !seen.has(current)) {
		seen.add(current);
		const {code, cause} = current as {code?: unknown; cause?: unknown};
		if (code === MongoCode_WriteConflict)
			return true;

		current = cause;
	}
	return false;
};

/**
 * For a write that must not be lost. Example: a person saves the label while a run stores its result.
 * Tries again until the other transaction has ended, for `keepTryingMs` from the first try.
 * Inside a transaction it runs once: a conflict ends the whole transaction, so only the outermost call can start it again.
 */
export const retryOnConflict = async <T>(write: () => Promise<T>, keepTryingMs = KeepTryingMs): Promise<T> => {
	if (getActiveTransaction())
		return write();

	const giveUpAt = Date.now() + keepTryingMs;
	for (let attempt = 1; ; attempt++) {
		try {
			return await write();
		} catch (error) {
			if (!isWriteConflict(error) || Date.now() >= giveUpAt)
				throw error;

			await sleep(Math.min(attempt * WriteRetryDelayMs, WriteRetryMaxDelayMs));
		}
	}
};
