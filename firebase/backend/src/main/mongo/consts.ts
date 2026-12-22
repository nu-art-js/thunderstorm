/*
 * @nu-art/firebase-backend - Mongo session transaction memory
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {Dispatcher, Logger, MUSTNeverHappenException, UniqueId} from '@nu-art/ts-common';
import {bsonBytes} from './mongo-command-size.js';
import {DB_Prototype} from '@nu-art/db-api-shared';
import {MemKey, MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {DB_EntityDependencyV2, PotentialDependenciesToDelete} from '@nu-art/firebase-shared';
import type {ClientSession} from 'mongodb';

export type CanDeleteDBEntitiesProto = {
	__canDeleteEntitiesProto: <T extends DB_Prototype>(type: T['dbKey'], itemIds: string[]) => Promise<DB_EntityDependencyV2>
};

export const canDeleteDispatcher = new Dispatcher<CanDeleteDBEntitiesProto, '__canDeleteEntitiesProto'>('__canDeleteEntitiesProto');

export type TransactionPreCloseCallback = () => void | Promise<void>;

export type TransactionWrapper = {
	transaction: ClientSession;
	active: boolean;
	writeCount?: number;
	/** BSON bytes of the commands sent in this transaction. */
	writeBytes?: number;
	beginTransaction?: () => void;
	/** Coalesced callbacks drained once before outer TX commit (same session). */
	preClose?: Map<string, TransactionPreCloseCallback>;
	/** Undo work outside Mongo when this transaction does not commit. */
	onFailed?: (() => Promise<unknown>)[];
};

export const MemKey_FirestoreTransaction = new MemKey<TransactionWrapper>('firestore--transaction');

export function getActiveTransaction(): ClientSession | undefined {
	const wrapper = MemKey_FirestoreTransaction.peak();
	if (!wrapper?.active)
		return undefined;

	return wrapper.transaction;
}

/** Count one command. `command` is the document sent to Mongo, and its BSON size is added to the transaction. */
export function markTransactionWrite(command?: unknown): void {
	const wrapper = MemKey_FirestoreTransaction.peak();
	if (!wrapper?.active)
		return;

	if (wrapper.writeCount === 0)
		wrapper.beginTransaction?.();

	wrapper.writeCount = (wrapper.writeCount ?? 0) + 1;
	if (command !== undefined)
		wrapper.writeBytes = (wrapper.writeBytes ?? 0) + bsonBytes(command);
}

/**
 * Defer work to outer TX pre-close (coalesce by key), or run inline when no TX is open.
 * Flush writes must run while the session is still active — before commit.
 */
export async function registerTransactionPreClose(key: string, fn: TransactionPreCloseCallback): Promise<void> {
	if (!MemStorage.getStore()) {
		await fn();
		return;
	}

	const wrapper = MemKey_FirestoreTransaction.peak();
	if (!wrapper?.active) {
		await fn();
		return;
	}

	if (!wrapper.preClose)
		wrapper.preClose = new Map();

	wrapper.preClose.set(key, fn);
}

export async function drainTransactionPreClose(wrapper: TransactionWrapper): Promise<void> {
	const callbacks = wrapper.preClose ? [...wrapper.preClose.values()] : [];
	wrapper.preClose = undefined;
	for (const fn of callbacks)
		await fn();
}

/**
 * Undo work that Mongo cannot roll back. `action` runs when the open transaction is rolled back or its commit fails, after it has ended.
 * The last registered action runs first. A failing action is logged, and the caller still gets the error of the transaction.
 * Example: a secret is stored and then its row is refused. The action puts the previous secret back.
 */
export function onTransactionFailed(action: () => Promise<unknown>): void {
	const wrapper = MemKey_FirestoreTransaction.peak();
	if (!wrapper?.active)
		throw new MUSTNeverHappenException('onTransactionFailed needs an open transaction');

	(wrapper.onFailed ??= []).push(action);
}

/** Run `processAndCommit`, and the {@link onTransactionFailed} actions when it throws. */
export async function undoWhenTransactionFails<T>(wrapper: TransactionWrapper, logger: Logger, processAndCommit: () => Promise<T>): Promise<T> {
	try {
		return await processAndCommit();
	} catch (e) {
		for (const action of [...wrapper.onFailed ?? []].reverse())
			try {
				await action();
			} catch (undoError) {
				logger.logError('Could not undo work of a failed transaction', undoError as Error);
			}
		throw e;
	}
}

export type MemKey_DeletedDocs_Type = {
	transaction: ClientSession;
	deleted: { [dbKey: string]: Set<UniqueId> };
}

export const MemKey_DeletedDocs = new MemKey<MemKey_DeletedDocs_Type[]>('deleted--docs');

export function addDeletedToTransaction(deleted: PotentialDependenciesToDelete) {
	const transaction = getActiveTransaction();
	if (!transaction)
		return;

	const storage = MemKey_DeletedDocs.get([]);
	let item = storage.find(i => i.transaction === transaction);
	if (!item) {
		item = {transaction, deleted: {}};
		storage.push(item);
	}
	if (!item.deleted[deleted.dbKey])
		item.deleted[deleted.dbKey] = new Set<UniqueId>();
	deleted.ids.forEach(id => item!.deleted[deleted.dbKey].add(id));
	MemKey_DeletedDocs.set(storage);
}