/*
 * @nu-art/action-processor-backend — ActionRun rows
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 *
 * A process with no Mongo module keeps the rows in memory. Unit tests are that process.
 * The app binds the collection from ModuleBE_ActionRunDB.init.
 */

import {HttpCodes} from '@nu-art/api-types';
import {actionRunIsLive, type ActionRunStep, type DB_ActionRun} from '@nu-art/action-processor-shared';
import {BadImplementationException} from '@nu-art/ts-common';

export const ActionRunAlreadyInProgress = 'A run is already in progress';

export type ActionRunDraft = {
	actionKey: string;
	status: DB_ActionRun['status'];
	startedAt: number;
	finishedAt?: number;
	stopAfterStep?: boolean;
	error?: string;
	steps?: ActionRunStep[];
};

/** A partial write. Absent fields stay as they are, so a stop flag is not cleared by a step update. */
export type ActionRunPatch = {
	set?: Partial<Pick<DB_ActionRun, 'status' | 'finishedAt' | 'stopAfterStep' | 'error' | 'steps'>>;
	unset?: Array<'finishedAt' | 'stopAfterStep' | 'error'>;
	/** Apply the patch only while the stored row still has this status. A miss leaves the row untouched. */
	onlyWhenStatus?: DB_ActionRun['status'];
};

export type ActionRunPersistence = {
	insert: (item: ActionRunDraft) => Promise<DB_ActionRun>;
	save: (item: DB_ActionRun) => Promise<DB_ActionRun>;
	patch: (id: string, patch: ActionRunPatch) => Promise<DB_ActionRun>;
	get: (id: string) => Promise<DB_ActionRun | undefined>;
	latest: (actionKey: string) => Promise<DB_ActionRun | undefined>;
	active: () => Promise<DB_ActionRun | undefined>;
};

/**
 * Fields a walk may write from the row it holds.
 * A `running` status is left out, so a stop that landed after the read is not put back.
 * `stopAfterStep` is written only when this row is the one requesting the stop.
 */
export function progressPatch(run: DB_ActionRun, restart = false): ActionRunPatch {
	if (restart) {
		return {
			set: {
				status: 'running',
				...(run.steps ? {steps: run.steps} : {}),
			},
			unset: ['finishedAt', 'error', 'stopAfterStep'],
		};
	}

	const set: NonNullable<ActionRunPatch['set']> = {};
	if (run.status !== 'running')
		set.status = run.status;

	if (run.steps)
		set.steps = run.steps;

	if (run.finishedAt !== undefined)
		set.finishedAt = run.finishedAt;

	if (run.error)
		set.error = run.error;

	if (run.stopAfterStep)
		set.stopAfterStep = true;

	return {set};
}

const memory: DB_ActionRun[] = [];
let sequence = 0;
let persistence: ActionRunPersistence | undefined;

export function bindActionRunPersistence(next: ActionRunPersistence) {
	persistence = next;
}

export function actionRunPersistence(): ActionRunPersistence | undefined {
	return persistence;
}

export function resetActionRunsForTests() {
	memory.length = 0;
	sequence = 0;
}

export function actionRunsForTests(): DB_ActionRun[] {
	return memory.map(clone);
}

function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

/** A row left running by a dead process becomes stopped, so it no longer blocks the next execute. */
export function settleStaleMemoryRuns(now = Date.now()) {
	for (const run of memory) {
		if (run.status !== 'running' && run.status !== 'stopping')
			continue;

		if (actionRunIsLive(run, now))
			continue;

		run.status = 'stopped';
		run.finishedAt = run.finishedAt ?? now;
		run.__updated = now;
	}
}

/** Insert only when no live row is running or stopping. Synchronous so a second execute sees the row. */
export function claimMemoryRun(draft: ActionRunDraft): DB_ActionRun {
	settleStaleMemoryRuns();
	if (memory.some(run => actionRunIsLive(run)))
		throw HttpCodes._4XX.LOCKED(ActionRunAlreadyInProgress);

	const now = draft.startedAt;
	const run: DB_ActionRun = {
		_id: `action-run-${++sequence}` as DB_ActionRun['_id'],
		_v: '1.0.0',
		__created: now,
		__updated: now,
		actionKey: draft.actionKey,
		status: draft.status,
		startedAt: draft.startedAt,
		...(draft.finishedAt !== undefined ? {finishedAt: draft.finishedAt} : {}),
		...(draft.stopAfterStep ? {stopAfterStep: true} : {}),
		...(draft.error ? {error: draft.error} : {}),
		...(draft.steps ? {steps: clone(draft.steps)} : {}),
	};
	memory.push(run);
	return clone(run);
}

export function readMemoryRun(id: string): DB_ActionRun | undefined {
	const found = memory.find(run => run._id === id);
	return found ? clone(found) : undefined;
}

export function patchMemoryRun(id: string, patch: ActionRunPatch): DB_ActionRun {
	const stored = memory.find(run => run._id === id);
	if (!stored)
		throw new BadImplementationException(`Action run ${id} disappeared`);

	if (patch.onlyWhenStatus && stored.status !== patch.onlyWhenStatus)
		return clone(stored);

	for (const key of patch.unset ?? [])
		delete stored[key];

	const set = patch.set;
	if (set?.status !== undefined)
		stored.status = set.status;

	if (set?.finishedAt !== undefined)
		stored.finishedAt = set.finishedAt;

	if (set?.stopAfterStep === true)
		stored.stopAfterStep = true;

	if (set?.error !== undefined)
		stored.error = set.error;

	if (set?.steps)
		stored.steps = clone(set.steps);

	if (stored.stopAfterStep && stored.status === 'running')
		stored.status = 'stopping';

	stored.__updated = Date.now();
	return clone(stored);
}

export function saveMemoryRun(run: DB_ActionRun): DB_ActionRun {
	const index = memory.findIndex(row => row._id === run._id);
	const next = clone(run);
	next.__updated = Date.now();
	if (index < 0)
		memory.push(next);
	else
		memory[index] = next;

	return clone(next);
}

export function latestMemoryRun(actionKey: string): DB_ActionRun | undefined {
	const rows = memory.filter(run => run.actionKey === actionKey);
	rows.sort((a, b) => b.startedAt - a.startedAt);
	return rows[0] ? clone(rows[0]) : undefined;
}

export function activeMemoryRun(now = Date.now()): DB_ActionRun | undefined {
	settleStaleMemoryRuns(now);
	const found = memory.find(run => actionRunIsLive(run, now));
	return found ? clone(found) : undefined;
}

/** Test setup for a row whose __updated is already in the past. */
export function plantMemoryRunForTests(run: DB_ActionRun) {
	memory.push(clone(run));
}
