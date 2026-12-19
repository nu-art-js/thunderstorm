/*
 * @nu-art/firebase-backend — a Mongo timeout nobody awaited does not kill the process
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

/**
 * Mongo errors that end one call and leave the client usable: the call waited too long for a server, a pooled connection, or a reply.
 * The next call may succeed. Example: a cold start whose pool is still opening connections fails a few calls with MongoWaitQueueTimeoutError.
 */
export const TransientMongoErrorNames: readonly string[] = Object.freeze([
	'MongoWaitQueueTimeoutError',
	'MongoServerSelectionError',
	'MongoNetworkTimeoutError',
]);

/** True for an error that TransientMongoErrorNames names. */
export function isTransientMongoError(error: unknown): boolean {
	return error instanceof Error && TransientMongoErrorNames.includes(error.name);
}

/**
 * Logs a transient Mongo error and returns. Throws anything else, which exits the process as Node does without a handler.
 * Example: a MongoWaitQueueTimeoutError logs one line; a TypeError is thrown.
 */
export function handleUnhandledRejection(reason: unknown, log: (message: string) => void): void {
	if (!isTransientMongoError(reason))
		throw reason;

	const error = reason as Error;
	log(`Unhandled ${error.name} — the call failed and the process keeps running: ${error.message}`);
}

let installed = false;

/**
 * Installs handleUnhandledRejection once per process, so a fire-and-forget query that timed out does not exit the process.
 * Example: void collection.findOne({}) rejecting with MongoWaitQueueTimeoutError logs one line; a TypeError still crashes.
 */
export function installTransientMongoRejectionGuard(log: (message: string) => void): void {
	if (installed)
		return;

	installed = true;
	process.on('unhandledRejection', (reason: unknown) => handleUnhandledRejection(reason, log));
}
