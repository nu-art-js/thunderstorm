/*
 * @nu-art/action-processor-frontend - Dev Tools view model
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {actionRunIsLive, type ActionMetaData} from '@nu-art/action-processor-shared';

export type DevToolsAction = ActionMetaData & {
	label?: string;
	destructive?: boolean;
};

export type DevToolsRunStep = {
	actionKey: string;
	status: 'waiting' | 'doing' | 'done' | 'failed';
	startedAt?: number;
	finishedAt?: number;
	error?: string;
};

export type DevToolsRun = {
	actionKey: string;
	status: 'running' | 'stopping' | 'stopped' | 'done' | 'failed';
	startedAt: number;
	finishedAt?: number;
	__updated?: number;
	steps?: DevToolsRunStep[];
};

export type DevToolsGroup = {
	name: string;
	items: DevToolsAction[];
};

export function actionTitle(action: DevToolsAction): string {
	const label = action.label?.trim();
	if (label)
		return label;

	return action.key;
}

export function errorText(error: unknown, fallback: string): string {
	if (error instanceof Error && error.message.trim())
		return error.message;

	if (typeof error === 'string' && error.trim())
		return error.trim();

	return fallback;
}

export function formatClock(date: Date): string {
	const hours = String(date.getHours()).padStart(2, '0');
	const minutes = String(date.getMinutes()).padStart(2, '0');
	const seconds = String(date.getSeconds()).padStart(2, '0');
	return `${hours}:${minutes}:${seconds}`;
}

/** Clock shown on the action. Example: lastRunLabel('14:02:11') is "Today 14:02:11". */
export function lastRunLabel(clock: string | undefined): string {
	if (!clock)
		return 'Not run in this session';

	return `Today ${clock}`;
}

/** Elapsed time for one log row. Example: formatDuration(1200) is "1.2 s". */
export function formatDuration(elapsedMs: number): string {
	const seconds = Math.max(0, elapsedMs) / 1000;
	if (seconds < 10)
		return `${seconds.toFixed(1)} s`;

	return `${Math.round(seconds)} s`;
}

/** localStorage key for the action that stays selected after a refresh. */
export const DevToolsSelectedActionKey = 'dev-tools.refactoring-actions.selected';

export type SelectionStore = {
	getItem: (key: string) => string | null;
	setItem: (key: string, value: string) => void;
	removeItem: (key: string) => void;
};

export function browserSelectionStore(): SelectionStore | undefined {
	if (typeof window === 'undefined')
		return undefined;

	try {
		return window.localStorage;
	} catch {
		return undefined;
	}
}

export function readStoredSelection(store: SelectionStore | undefined): string | undefined {
	if (!store)
		return undefined;

	try {
		const value = store.getItem(DevToolsSelectedActionKey)?.trim();
		return value ? value : undefined;
	} catch {
		return undefined;
	}
}

export function writeStoredSelection(store: SelectionStore | undefined, key: string): void {
	const value = key.trim();
	if (!store || !value)
		return;

	try {
		store.setItem(DevToolsSelectedActionKey, value);
	} catch {
		// Private mode can reject storage. The open view still keeps the selection.
	}
}

export function clearStoredSelection(store: SelectionStore | undefined): void {
	if (!store)
		return;

	try {
		store.removeItem(DevToolsSelectedActionKey);
	} catch {
		// A rejected clear leaves the previous key. The next explicit choice overwrites it.
	}
}

/**
 * The stored action wins when it is still in the catalog.
 * A filter can hide that row. The detail keeps it.
 * Example: resolveSelectedAction(all, destructiveOnly, 'read-diagnostics') returns the read action.
 */
export function resolveSelectedAction(actions: DevToolsAction[], visible: DevToolsAction[], selectedKey: string | undefined): DevToolsAction | undefined {
	if (selectedKey) {
		const stored = actions.find(action => action.key === selectedKey);
		if (stored)
			return stored;
	}

	return visible[0];
}

/** A one-shot action whose success is already recorded on this environment. */
export function alreadyRan(action: DevToolsAction | undefined): boolean {
	return action?.once === true && typeof action.completedAt === 'number';
}

/**
 * What "run this step" sends.
 * A one-off that already ran sends nothing until Enable another run, then `{again: true}`.
 */
export function stepRunRequest(action: DevToolsAction | undefined, armed: boolean): {again?: boolean} | undefined {
	if (!alreadyRan(action))
		return {};

	if (!armed)
		return undefined;

	return {again: true};
}

/**
 * Clock for a recorded success. Example: recordedRunLabel(undefined) is "Not run on this environment".
 * Example: recordedRunLabel(1_700_000_000_000) starts with "Ran ".
 */
export function recordedRunLabel(completedAt: number | undefined): string {
	if (completedAt === undefined)
		return 'Not run on this environment';

	const stamp = new Date(completedAt).toISOString().slice(0, 16).replace('T', ' ');
	return `Ran ${stamp} UTC`;
}

export function filterDevToolsActions(actions: DevToolsAction[], query: string, destructiveOnly: boolean, hideRan = false): DevToolsAction[] {
	const needle = query.trim().toLowerCase();
	return actions.filter(action => {
		if (destructiveOnly && action.destructive !== true)
			return false;

		if (hideRan && alreadyRan(action))
			return false;

		if (!needle)
			return true;

		const haystack = `${actionTitle(action)} ${action.key} ${action.description} ${action.group}`.toLowerCase();
		return haystack.includes(needle);
	});
}

export function groupDevToolsActions(actions: DevToolsAction[]): DevToolsGroup[] {
	const order: string[] = [];
	const groups = new Map<string, DevToolsAction[]>();
	for (const action of actions) {
		const name = action.group.trim() || 'Other';
		const items = groups.get(name);
		if (!items) {
			groups.set(name, [action]);
			order.push(name);
			continue;
		}

		items.push(action);
	}

	return order.map(name => ({name, items: groups.get(name)!}));
}

export function confirmReady(action: DevToolsAction | undefined, confirm: string): boolean {
	if (!action?.destructive)
		return true;

	return confirm.trim() === actionTitle(action);
}

export function runEnabled(input: {canRun: boolean; running: boolean; action?: DevToolsAction; confirm: string; armed?: boolean}): boolean {
	if (!input.canRun || input.running || !input.action)
		return false;

	if (alreadyRan(input.action) && input.armed !== true)
		return false;

	return confirmReady(input.action, input.confirm);
}

const RunMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Example: formatRunDay(Date.UTC(2026, 11, 17, 15, 4)) is "Dec 17". */
export function formatRunDay(ms: number): string {
	const date = new Date(ms);
	return `${RunMonths[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** Example: formatRunTime(Date.UTC(2026, 11, 17, 15, 4)) is "15:04". */
export function formatRunTime(ms: number): string {
	const date = new Date(ms);
	const hours = String(date.getUTCHours()).padStart(2, '0');
	const minutes = String(date.getUTCMinutes()).padStart(2, '0');
	return `${hours}:${minutes}`;
}

/** Example: formatElapsed(14_000) is "0:14". */
export function formatElapsed(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	const minutes = Math.floor(total / 60);
	const seconds = total % 60;
	return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function newestRun<Run extends {actionKey: string; startedAt: number}>(runs: Run[], actionKey: string): Run | undefined {
	const rows = runs.filter(run => run.actionKey === actionKey);
	rows.sort((a, b) => b.startedAt - a.startedAt);
	return rows[0];
}

/** A running row whose last write is older than the lock window is not in progress. */
export function runInProgress(runs: {status: string; __updated?: number}[], now = Date.now()): boolean {
	return runs.some(run => actionRunIsLive({status: run.status, __updated: run.__updated ?? now}, now));
}

/** The header treats a dead running row as stopped. The stored steps stay as they were written. */
export function displayedRun<Run extends DevToolsRun>(run: Run | undefined, now = Date.now()): Run | undefined {
	if (!run || run.__updated === undefined)
		return run;

	if (actionRunIsLive({status: run.status, __updated: run.__updated}, now))
		return run;

	if (run.status !== 'running' && run.status !== 'stopping')
		return run;

	return {...run, status: 'stopped', finishedAt: run.finishedAt ?? run.__updated};
}

/** 1-based step the status line is talking about. */
export function flowStepNumber(run: DevToolsRun | undefined): {current: number; total: number} | undefined {
	const steps = run?.steps;
	if (!steps || steps.length === 0)
		return undefined;

	const active = steps.findIndex(step => step.status === 'doing' || step.status === 'failed');
	if (active >= 0)
		return {current: active + 1, total: steps.length};

	let lastDone = 0;
	steps.forEach((step, index) => {
		if (step.status === 'done')
			lastDone = index + 1;
	});
	return {current: Math.max(1, lastDone), total: steps.length};
}

/** Short line on the list row. Example: flowListStatus(flow, runningStep2) is "Running · step 2 of 3". */
export function flowListStatus(action: DevToolsAction, run: DevToolsRun | undefined): string | undefined {
	if (!action.steps)
		return undefined;

	if (!run)
		return 'Not run here';

	const progress = flowStepNumber(run);
	if (run.status === 'running' && progress)
		return `Running · step ${progress.current} of ${progress.total}`;

	if (run.status === 'stopping' && progress)
		return `Stopping · step ${progress.current} of ${progress.total}`;

	if (run.status === 'failed' && progress)
		return `Failed at step ${progress.current}`;

	if (run.status === 'stopped')
		return 'Stopped';

	if (run.status === 'done')
		return `Done · ${formatRunDay(run.finishedAt ?? run.startedAt)}`;

	return undefined;
}

/** Full line in the detail header. */
export function flowDetailStatus(action: DevToolsAction, run: DevToolsRun | undefined): string {
	if (!run)
		return 'Not run on this environment';

	const progress = flowStepNumber(run);
	if (run.status === 'running' && progress)
		return `Running · step ${progress.current} of ${progress.total}`;

	if (run.status === 'stopping' && progress)
		return `Stopping after step ${progress.current}`;

	if (run.status === 'failed' && progress)
		return `Stopped · step ${progress.current} failed at ${formatRunTime(run.finishedAt ?? run.startedAt)}`;

	if (run.status === 'stopped' && progress)
		return `Stopped after step ${progress.current}`;

	if (run.status === 'done')
		return `Done · ${formatRunDay(run.finishedAt ?? run.startedAt)}, ${formatRunTime(run.finishedAt ?? run.startedAt)}`;

	return actionTitle(action);
}

export function chipWord(status: DevToolsRunStep['status']): string {
	if (status === 'doing')
		return 'Doing';

	if (status === 'done')
		return 'Done';

	if (status === 'failed')
		return 'Failed';

	return 'Waiting';
}

/**
 * Other flows that list this step.
 * Example: while Prepare a project is doing Set permissions, Repair access's row reads "Running in Prepare a project".
 */
export function stepFlowTags(stepKey: string, currentKey: string, actions: DevToolsAction[], runs: DevToolsRun[]): string[] {
	const tags: string[] = [];
	for (const action of actions) {
		if (action.key === currentKey || !action.steps?.includes(stepKey))
			continue;

		const run = newestRun(runs, action.key);
		const doing = (run?.status === 'running' || run?.status === 'stopping')
			&& run.steps?.some(step => step.actionKey === stepKey && step.status === 'doing');
		const title = actionTitle(action);
		tags.push(doing ? `Running in ${title}` : `Also in ${title}`);
	}
	return tags;
}

/** The environment field matches when the typed value is the host, character for character. */
export function environmentMatches(environment: string, typed: string): boolean {
	return environment.length > 0 && typed === environment;
}

export function actionByKey(actions: DevToolsAction[], key: string): DevToolsAction | undefined {
	return actions.find(action => action.key === key);
}
