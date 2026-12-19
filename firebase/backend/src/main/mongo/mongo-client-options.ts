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
 * Connections the pool keeps open, so a cold start's first burst of calls finds them ready.
 * Opening one (TLS and auth) takes long enough that a burst on an empty pool waits past waitQueueTimeoutMS.
 */
export const MongoMinPoolSizeDefault = 10;

/**
 * Options for a new MongoClient on `url`.
 * A timeout already set in the URL wins over the default. A URL that sets minPoolSize or maxPoolSize keeps its own pool size.
 * Example: `mongodb://h/db?socketTimeoutMS=5000` keeps 5000 and gets the other two timeouts and minPoolSize 10.
 */
export function mongoClientOptions(url: string): MongoClientOptions {
	const inUrl = urlOptionKeys(url);
	const options: MongoClientOptions = {monitorCommands: true, serverMonitoringMode: 'poll'};
	for (const key of Object.keys(MongoTimeoutDefaults) as MongoTimeoutKey[]) {
		if (!inUrl.has(key.toLowerCase()))
			options[key] = MongoTimeoutDefaults[key];
	}

	if (!inUrl.has('minpoolsize') && !inUrl.has('maxpoolsize'))
		options.minPoolSize = MongoMinPoolSizeDefault;

	return options;
}

/** Option names in the URL query, lower-cased (the driver reads them case-insensitively). */
function urlOptionKeys(url: string): Set<string> {
	const query = url.split('?')[1];
	if (!query)
		return new Set();

	return new Set(query.split('&').map(pair => pair.split('=')[0].toLowerCase()));
}
