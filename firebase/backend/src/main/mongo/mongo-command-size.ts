/*
 * @nu-art/firebase-backend — size a Mongo command before it is sent
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {BadImplementationException} from '@nu-art/ts-common';
import {BSON} from 'mongodb';

/** One Mongo command document cannot exceed 16 MB. */
export const MongoCommandLimitBytes = 16 * 1024 * 1024;

/**
 * Room for the command name, the collection, and the session fields.
 * Those bytes sit outside the operations we measure.
 */
export const MongoCommandMarginBytes = 64 * 1024;

export type CommandChunk<T> = {
	items: T[];
	bytes: number;
};

/** BSON size of one document. Example: bsonBytes({_id: 'a'}) is the size of that document. */
export function bsonBytes(value: unknown): number {
	return BSON.calculateObjectSize(value as BSON.Document);
}

/**
 * Group items so each group stays inside one Mongo command.
 * Example: splitByCommandBytes([a, b], sizeOf, sizeOf(a)) returns two groups when b does not fit with a.
 */
export function splitByCommandBytes<T>(
	items: readonly T[],
	sizeOf: (item: T) => number,
	limit = MongoCommandLimitBytes - MongoCommandMarginBytes,
): CommandChunk<T>[] {
	const chunks: CommandChunk<T>[] = [];
	let itemsInChunk: T[] = [];
	let bytes = 0;

	for (const item of items) {
		const itemBytes = sizeOf(item);
		if (itemBytes > limit)
			throw new BadImplementationException(`Mongo command item is ${itemBytes} bytes. The command limit is ${limit} bytes.`);

		if (itemsInChunk.length > 0 && bytes + itemBytes > limit) {
			chunks.push({items: itemsInChunk, bytes});
			itemsInChunk = [];
			bytes = 0;
		}

		itemsInChunk.push(item);
		bytes += itemBytes;
	}

	if (itemsInChunk.length > 0)
		chunks.push({items: itemsInChunk, bytes});

	return chunks;
}
