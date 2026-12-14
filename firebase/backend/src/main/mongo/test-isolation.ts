/*
 * @nu-art/firebase-backend - Per-file Mongo names when Node runs tests in parallel
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

/** Node's runner sets this in the child process for one test file. */
export const ENV_TEST_ISOLATION_ID = 'TS_TEST_ISOLATION_ID';

/** One Mongo database per test file on the shared Atlas-local container. */
export function qualifyTestMongoDbName(dbName: string): string {
	const isolation = process.env[ENV_TEST_ISOLATION_ID];
	if (!isolation)
		return dbName;
	if (dbName === isolation || dbName.startsWith(`${isolation}_`))
		return dbName;
	const next = `${isolation}_${dbName}`;
	return next.length > 63 ? next.slice(0, 63) : next;
}
