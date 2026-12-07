/*
 * @nu-art/firebase-backend - Collection upgrade raw write helpers
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {deepClone} from '@nu-art/ts-common';

/** What a row held before its upgrade steps ran. The raw write puts these back and matches on `__updated`. */
export type UpgradeStoredRow = Readonly<Record<string, unknown>> & {readonly __updated?: number};

/** One row the raw write did not write, and why. */
export type UpgradeInvalidRow = {_id: string; error: string};

export type UpgradeWriteResult<T> = {
	/** Rows now stored at the latest version. */
	written: T[];
	/** Rows that failed validation. Nothing was written for them. */
	invalid: UpgradeInvalidRow[];
	/** Rows another write changed or deleted after the read. Nothing was written for them. */
	changed: string[];
};

const isSystemField = (key: string) => key.startsWith('__');

/**
 * The system fields (`__` keys) of a stored row, copied. Taken before the upgrade steps run.
 * Example: `{_id, _v, title, __created, __updated, __access}` gives `{__created, __updated, __access}`.
 */
export function upgradeStoredRow(row: object): UpgradeStoredRow {
	const stored: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(row))
		if (isSystemField(key))
			stored[key] = deepClone(value);

	return stored;
}

/**
 * Upgrade steps own the data fields only. Every `__` key goes back to what the stored row held:
 * a changed key is restored, an added key is dropped, a removed key comes back.
 * Example: a step that sets `__access.writers` to [] leaves the stored writers in place.
 */
export function restoreSystemFields(item: Record<string, unknown>, stored: UpgradeStoredRow): void {
	for (const key of Object.keys(item))
		if (isSystemField(key))
			delete item[key];

	for (const [key, value] of Object.entries(stored))
		item[key] = deepClone(value);
}

/**
 * What the raw write validates: the row without the `__` keys the collection's own validator does not define.
 * Those keys belong to other packages (`__access` to permissions), which teach the validator about them only
 * inside their write interceptors, and the raw write runs none. They are restored as stored, so there is nothing new to check.
 * Example: `{_id, label, __created, __updated, __access}` with core keys `__created, __updated` gives `{_id, label, __created, __updated}`.
 */
export function upgradeValidationView<T extends object>(item: T, coreSystemKeys: readonly string[]): T {
	const view = {...item} as Record<string, unknown>;
	for (const key of Object.keys(view))
		if (isSystemField(key) && !coreSystemKeys.includes(key))
			delete view[key];

	return view as T;
}
