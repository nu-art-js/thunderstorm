/*
 * @nu-art/action-processor-backend — one successful run of a one-shot action per environment
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {type Module} from '@nu-art/ts-common';

/** One recorded success. Example: {at: 1_700_000_000_000}. */
export type OnceRecord = {
	at: number;
};

const memory = new Map<string, number>();

/** RTDB rejects . # $ [ ] in a path. Example: onceRecordKey('maintenance.set') is 'maintenance-set'. */
export function onceRecordKey(actionKey: string): string {
	return actionKey.replace(/[.#$[\]]/g, '-');
}

/** The ms epoch on a recorded success, or undefined when the node has none. */
export function completedAtFromOnceNode(node: unknown, actionKey: string): number | undefined {
	if (!node || typeof node !== 'object')
		return undefined;

	const record = (node as Record<string, unknown>)[onceRecordKey(actionKey)];
	if (!record || typeof record !== 'object')
		return undefined;

	const at = (record as {at?: unknown}).at;
	return typeof at === 'number' && Number.isInteger(at) && at > 0 ? at : undefined;
}

function databaseUrl(): string | undefined {
	try {
		const url = ModuleBE_Firebase.createAdminSession().app.options.databaseURL;
		return typeof url === 'string' && url.length > 0 ? url : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Success times for one-shot actions on this environment.
 * A process with no Realtime Database URL keeps them in memory. Unit tests are that process.
 * Example: readOnceCompletions(ModuleBE_ActionProcessor)['knowledge-forest-2026-11'] is the ms epoch.
 */
export async function readOnceCompletions(module: Module): Promise<Record<string, number>> {
	if (!databaseUrl())
		return Object.fromEntries(memory);

	const node = await ModuleBE_Firebase.createModuleStateFirebaseRef<Record<string, OnceRecord>>(module, 'once').get();
	if (!node || typeof node !== 'object')
		return {};

	const completions: Record<string, number> = {};
	for (const [key, record] of Object.entries(node)) {
		const at = completedAtFromOnceNode({[key]: record}, key);
		if (at !== undefined)
			completions[key] = at;
	}
	return completions;
}

/**
 * Records one success under `/state/<module>/once/<key>`.
 * Example: markOnceComplete(module, 'knowledge-forest-2026-11', 1_700_000_000_000).
 */
export async function markOnceComplete(module: Module, actionKey: string, at: number): Promise<void> {
	const key = onceRecordKey(actionKey);
	if (!databaseUrl()) {
		memory.set(key, at);
		return;
	}

	await ModuleBE_Firebase.createModuleStateFirebaseRef<OnceRecord>(module, `once/${key}`).set({at});
}
