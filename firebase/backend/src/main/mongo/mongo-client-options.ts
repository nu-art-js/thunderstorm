/*
 * @nu-art/firebase-backend — MongoClient options
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import type {MongoClientOptions} from 'mongodb';


/**
 * The longest a database call may wait before it fails.
 * The driver's own defaults wait forever for a pooled connection and for a socket reply.
 * A stalled connection then hangs every request that touches the database.
 */
export const MongoTimeoutDefaults = Object.freeze({
	/** A primary (or a readable server) must be found within this time. */
	serverSelectionTimeoutMS: 10_000,
	/** A pooled connection must be free within this time. */
	waitQueueTimeoutMS: 10_000,
	/** A reply must arrive within this time. Longer than any legitimate single command. */
	socketTimeoutMS: 60_000,
});

type MongoTimeoutKey = keyof typeof MongoTimeoutDefaults;

/**
 * Options for a new MongoClient on `url`.
 * A timeout already set in the URL wins over the default.
 * Example: `mongodb://h/db?socketTimeoutMS=5000` keeps 5000 and gets the other two defaults.
 */
export function mongoClientOptions(url: string): MongoClientOptions {
	const inUrl = urlOptionKeys(url);
	const options: MongoClientOptions = {monitorCommands: true, serverMonitoringMode: 'poll'};
	for (const key of Object.keys(MongoTimeoutDefaults) as MongoTimeoutKey[]) {
		if (!inUrl.has(key.toLowerCase()))
			options[key] = MongoTimeoutDefaults[key];
	}

	return options;
}

/** Option names in the URL query, lower-cased (the driver reads them case-insensitively). */
function urlOptionKeys(url: string): Set<string> {
	const query = url.split('?')[1];
	if (!query)
		return new Set();

	return new Set(query.split('&').map(pair => pair.split('=')[0].toLowerCase()));
}
