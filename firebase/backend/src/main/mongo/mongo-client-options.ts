/*
 * @nu-art/firebase-backend — MongoClient options
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import type {MongoClientOptions} from 'mongodb';
import {BadImplementationException} from '@nu-art/ts-common';


/**
 * The longest a database call may wait before it fails.
 * The driver's own defaults wait forever for a pooled connection and for a socket reply.
 * A stalled connection then hangs every request that touches the database.
 */
export const MongoTimeoutDefaults = Object.freeze({
	/**
	 * A primary (or a readable server) must be found within this time.
	 * A cold Cloud Run container takes 15-18 s to find the Atlas primary; a timeout below that closes the topology on every cold start.
	 */
	serverSelectionTimeoutMS: 30_000,
	/** A pooled connection must be free within this time. */
	waitQueueTimeoutMS: 10_000,
	/** A reply must arrive within this time. Longer than any legitimate single command. */
	socketTimeoutMS: 60_000,
});

type MongoTimeoutKey = keyof typeof MongoTimeoutDefaults;

/**
 * Connections the pool keeps open to each server, so a cold start's first burst of calls finds them ready.
 * Opening one (TLS and auth) takes long enough that a burst on an empty pool waits past waitQueueTimeoutMS.
 */
export const MongoMinPoolSizeDefault = 10;

/**
 * The client settings the RTDB config may set, under the module config `mongo.client`.
 * Example: `{"serverSelectionTimeoutMS": 45000, "minPoolSize": 3}`. A field left out keeps the code default.
 */
export type MongoClientSettings = Partial<Record<MongoTimeoutKey | 'minPoolSize', number>>;

const SettingKeys: readonly (keyof MongoClientSettings)[] = [...Object.keys(MongoTimeoutDefaults) as MongoTimeoutKey[], 'minPoolSize'];

/**
 * Options for a new MongoClient on `url`.
 * Each value comes from the URL when it sets it, else from `settings` (the RTDB config), else from the code default.
 * A URL that sets minPoolSize or maxPoolSize keeps its own pool size.
 * Example: `mongodb://h/db?socketTimeoutMS=5000` with `{minPoolSize: 3}` → socketTimeoutMS 5000, minPoolSize 3, the other two timeouts from the defaults.
 * Throws when `settings` holds an unknown field or a value that is not a whole number of at least 0.
 */
export function mongoClientOptions(url: string, settings: MongoClientSettings = {}): MongoClientOptions {
	assertMongoClientSettings(settings);
	const inUrl = urlOptionKeys(url);
	const options: MongoClientOptions = {monitorCommands: true, serverMonitoringMode: 'poll'};
	for (const key of Object.keys(MongoTimeoutDefaults) as MongoTimeoutKey[]) {
		if (!inUrl.has(key.toLowerCase()))
			options[key] = settings[key] ?? MongoTimeoutDefaults[key];
	}

	if (!inUrl.has('minpoolsize') && !inUrl.has('maxpoolsize'))
		options.minPoolSize = settings.minPoolSize ?? MongoMinPoolSizeDefault;

	return options;
}

function assertMongoClientSettings(settings: MongoClientSettings): void {
	const failures = Object.entries(settings).flatMap(([key, value]) => {
		if (!SettingKeys.includes(key as keyof MongoClientSettings))
			return [`${key}: unknown setting`];

		return Number.isInteger(value) && (value as number) >= 0 ? [] : [`${key}: must be a whole number of at least 0, got ${JSON.stringify(value)}`];
	});

	if (failures.length > 0)
		throw new BadImplementationException(`Invalid mongo.client config — ${failures.join('; ')}`);
}

/** Option names in the URL query, lower-cased (the driver reads them case-insensitively). */
function urlOptionKeys(url: string): Set<string> {
	const query = url.split('?')[1];
	if (!query)
		return new Set();

	return new Set(query.split('&').map(pair => pair.split('=')[0].toLowerCase()));
}
