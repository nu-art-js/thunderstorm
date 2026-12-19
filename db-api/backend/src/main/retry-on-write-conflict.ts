/*
 * Thunderstorm db-api-backend — retry a write another transaction is changing
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {sleep} from '@nu-art/ts-common';

const WriteAttempts = 5;
const WriteRetryDelayMs = 50;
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

/** For a write that must not be lost. Example: a person saves the label while a run stores its result. */
export const retryOnConflict = async <T>(write: () => Promise<T>): Promise<T> => {
	for (let attempt = 1; ; attempt++) {
		try {
			return await write();
		} catch (error) {
			if (!isWriteConflict(error) || attempt === WriteAttempts)
				throw error;

			await sleep(attempt * WriteRetryDelayMs);
		}
	}
};
