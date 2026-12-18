/*
 * @nu-art/action-processor-backend - Action processor backend module
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {_values, ApiException, BadImplementationException, exists, isErrorOfType, Logger, LogLevel, Module, resolveContent, TypedMap,} from '@nu-art/ts-common';
import {HttpCodes} from '@nu-art/api-types';
import {actionRunIsLive, ApiDef_ActionProcessing, type ActionRunStep, type ApiStruct_ActionProcessing, type DB_ActionRun} from '@nu-art/action-processor-shared';
import {ApiHandler} from '@nu-art/http-server';
import {ActionDeclaration} from './types.js';
import {RAD_SetupProject} from './Action_SetupProject.js';
import {withRefactoringActionLock} from './refactoring-action-lock.js';
import {markOnceComplete, onceRecordKey, readOnceCompletions} from './action-once.js';
import {
	ActionRunAlreadyInProgress,
	actionRunPersistence,
	activeMemoryRun,
	claimMemoryRun,
	latestMemoryRun,
	patchMemoryRun,
	progressPatch,
	readMemoryRun,
	type ActionRunDraft,
	type ActionRunPatch,
} from './action-run-store.js';

type Action = {
	action: (data: any) => Promise<any>;
	declaration: ActionDeclaration;
};

const OneRunLockKey = 'one-run';

export class ModuleBE_ActionProcessor_Class
	extends Module {

	private readonly actions: TypedMap<Action> = {};

	constructor() {
		super();
		this.setMinLevel(LogLevel.Verbose);
		this.registerAction(RAD_SetupProject, this);
	}

	readonly registerAction = (rad: ActionDeclaration, logger: Logger) => {
		this.logInfo(`Registering action: ${rad.key}`);
		const steps = rad.steps;
		const hasSteps = Array.isArray(steps);
		const hasProcessor = typeof rad.processor === 'function';
		if (hasSteps === hasProcessor)
			throw new BadImplementationException(`Action ${rad.key} needs a processor or steps, not both`);

		if (this.actions[rad.key])
			throw new BadImplementationException(`ActionProcessor with key ${rad.key} was registered twice!`);

		if (hasSteps) {
			if (steps!.length === 0)
				throw new BadImplementationException(`Action ${rad.key} has no steps`);

			for (const stepKey of steps!) {
				const step = this.actions[stepKey];
				if (!step)
					throw new BadImplementationException(`Action ${rad.key} lists ${stepKey}, which is not registered`);

				if (step.declaration.steps)
					throw new BadImplementationException(`Action ${rad.key} lists ${stepKey}, which is itself a flow`);
			}
		}

		this.actions[rad.key] = {
			action: hasProcessor ? (data: any) => rad.processor!(logger || this, data) : async () => {},
			declaration: rad,
		};
	};

	@ApiHandler(ApiDef_ActionProcessing.vv1.execute)
	async execute(action: ApiStruct_ActionProcessing['vv1']['execute']['Body']): Promise<ApiStruct_ActionProcessing['vv1']['execute']['Response']> {
		this.logWarning(`RECEIVED ACTION: ${action.key}`);
		const actionObj = this.requireAction(action.key);
		if (action.retry === true)
			return this.retry(actionObj, action.data);

		this.assertVisible(actionObj);
		await this.assertNotAlreadyComplete(actionObj, action.again);
		await this.runExclusive(action.key, async () => {
			const run = await this.insertSyncOrAwait(this.draft(actionObj.declaration));
			await this.finish(run, actionObj, 0, action.data, action.again);
		});
	}

	@ApiHandler(ApiDef_ActionProcessing.vv1.stop)
	async stop(action: ApiStruct_ActionProcessing['vv1']['stop']['Body']): Promise<void> {
		this.assertVisible(this.requireAction(action.key));
		const latest = await this.latest(action.key);
		if (!latest || (latest.status !== 'running' && latest.status !== 'stopping'))
			throw HttpCodes._4XX.CONFLICT('This run is not in progress');

		if (!actionRunIsLive(latest)) {
			await this.patch(latest._id, {set: {status: 'stopped', finishedAt: latest.finishedAt ?? Date.now()}});
			return;
		}

		if (latest.status === 'stopping')
			return;

		await this.patch(latest._id, {set: {status: 'stopping', stopAfterStep: true}, onlyWhenStatus: 'running'});
	}

	@ApiHandler(ApiDef_ActionProcessing.vv1.list)
	async list(_query?: ApiStruct_ActionProcessing['vv1']['list']['Params']): Promise<ApiStruct_ActionProcessing['vv1']['list']['Response']> {
		const completions = await readOnceCompletions(this);
		return _values(this.actions)
			.filter(action => !exists(action.declaration.visible) || resolveContent(action.declaration.visible))
			.map(action => {
				const declaration = action.declaration;
				const once = declaration.once === true;
				const completedAt = once ? completions[onceRecordKey(declaration.key)] : undefined;
				return {
					key: declaration.key,
					label: declaration.label ?? declaration.key,
					description: declaration.description,
					group: declaration.group,
					destructive: declaration.destructive === true,
					...(once ? {once: true} : {}),
					...(completedAt !== undefined ? {completedAt} : {}),
					...(declaration.steps ? {steps: [...declaration.steps]} : {}),
				};
			});
	}

	/** Example: completedAt('knowledge-forest-2026-11') is the ms epoch after a successful cutover on this environment. */
	private async completedAt(actionKey: string): Promise<number | undefined> {
		const completions = await readOnceCompletions(this);
		return completions[onceRecordKey(actionKey)];
	}

	private requireAction(key: string): Action {
		const actionObj = this.actions[key];
		if (!actionObj)
			throw HttpCodes._4XX.NOT_FOUND(`NO SUCH ACTION: ${key}`);

		return actionObj;
	}

	private assertVisible(actionObj: Action) {
		if (exists(actionObj.declaration.visible) && !resolveContent(actionObj.declaration.visible))
			throw HttpCodes._4XX.FORBIDDEN('Action Forbidden for User');
	}

	private async assertNotAlreadyComplete(actionObj: Action, again: boolean | undefined) {
		const once = actionObj.declaration.once === true;
		if (once && again !== true && await this.completedAt(actionObj.declaration.key) !== undefined)
			throw HttpCodes._4XX.CONFLICT('This action already ran on this environment');
	}

	private async retry(actionObj: Action, data: unknown) {
		this.assertVisible(actionObj);
		const key = actionObj.declaration.key;
		await this.runExclusive(key, async () => {
			const persistence = actionRunPersistence();
			const latest = persistence ? await persistence.latest(key) : latestMemoryRun(key);
			if (!latest || latest.status !== 'failed')
				throw HttpCodes._4XX.CONFLICT('This run is not failed');

			if (persistence) {
				if (await persistence.active())
					throw HttpCodes._4XX.LOCKED(ActionRunAlreadyInProgress);
			} else if (activeMemoryRun()) {
				throw HttpCodes._4XX.LOCKED(ActionRunAlreadyInProgress);
			}

			const from = this.prepareRetry(latest);
			const saved = await this.writeRun(latest, true);
			await this.finish(saved, actionObj, from, data, undefined);
		});
	}

	/** Marks the failed step waiting and the row running. Returns the step index to continue from. */
	private prepareRetry(run: DB_ActionRun): number {
		run.status = 'running';
		delete run.finishedAt;
		delete run.error;
		delete run.stopAfterStep;
		if (!run.steps)
			return 0;

		const failed = run.steps.findIndex(step => step.status === 'failed');
		if (failed < 0)
			throw HttpCodes._4XX.CONFLICT('This run has no failed step');

		const step = run.steps[failed];
		step.status = 'waiting';
		delete step.error;
		delete step.startedAt;
		delete step.finishedAt;
		return failed;
	}

	private async runExclusive(actionKey: string, work: () => Promise<void>) {
		await withRefactoringActionLock(OneRunLockKey, async () => {
			await withRefactoringActionLock(actionKey, work);
		}, ActionRunAlreadyInProgress);
	}

	/**
	 * Memory insert happens before the first await, so a second execute in this process sees the row.
	 * Mongo insert waits until the one-run lock is held.
	 */
	private insertSyncOrAwait(draft: ActionRunDraft): DB_ActionRun | Promise<DB_ActionRun> {
		const persistence = actionRunPersistence();
		if (!persistence)
			return claimMemoryRun(draft);

		return this.insertStored(draft);
	}

	private async insertStored(draft: ActionRunDraft): Promise<DB_ActionRun> {
		const persistence = actionRunPersistence();
		if (!persistence)
			return claimMemoryRun(draft);

		if (await persistence.active())
			throw HttpCodes._4XX.LOCKED(ActionRunAlreadyInProgress);

		return persistence.insert(draft);
	}

	private draft(declaration: ActionDeclaration): ActionRunDraft {
		const steps: ActionRunStep[] | undefined = declaration.steps?.map(actionKey => ({actionKey, status: 'waiting'}));
		return {
			actionKey: declaration.key,
			status: 'running',
			startedAt: Date.now(),
			...(steps ? {steps} : {}),
		};
	}

	private async finish(run: DB_ActionRun, actionObj: Action, fromStep: number, data: unknown, again: boolean | undefined) {
		const key = actionObj.declaration.key;
		try {
			const outcome = await this.walk(run._id, key, fromStep, data, again);
			if (outcome === 'stopped')
				return;

			const finished = await this.load(run._id);
			finished.status = 'done';
			finished.finishedAt = Date.now();
			delete finished.error;
			await this.writeRun(finished);
			if (actionObj.declaration.once === true)
				await markOnceComplete(this, key, finished.finishedAt);
			this.logWarning(`ACTION '${key}' - SUCCESSFUL`);
		} catch (e: unknown) {
			const current = await this.load(run._id);
			if (current.status === 'running' || current.status === 'stopping') {
				current.status = 'failed';
				current.finishedAt = Date.now();
				current.error = errorMessage(e);
				await this.writeRun(current);
			}
			this.logError(`ACTION '${key}' - FAILED`, e as Error);
			if (isErrorOfType(e, ApiException))
				throw e;

			const message = `ACTION FAILED: ${actionObj.declaration.label ?? key}`;
			throw HttpCodes._5XX.INTERNAL_SERVER_ERROR(message, message, e as Error);
		}
	}

	private async walk(id: DB_ActionRun['_id'], actionKey: string, fromStep: number, data: unknown, again: boolean | undefined): Promise<'done' | 'stopped'> {
		const declaration = this.actions[actionKey].declaration;
		const steps = declaration.steps;
		if (!steps) {
			await this.runProcessor(actionKey, data, again, false);
			return 'done';
		}

		for (let index = fromStep; index < steps.length; index++) {
			if (await this.stopIfRequested(id) === 'stopped')
				return 'stopped';

			let run = await this.load(id);
			const step = run.steps?.[index];
			if (!step || step.actionKey !== steps[index])
				throw new BadImplementationException(`Action ${actionKey} step ${steps[index]} is missing from the run`);

			try {
				if (await this.skipCompletedOneOff(steps[index], again)) {
					step.status = 'done';
					step.finishedAt = Date.now();
					delete step.error;
					await this.writeRun(run);
					continue;
				}

				step.status = 'doing';
				step.startedAt = Date.now();
				delete step.error;
				delete step.finishedAt;
				await this.writeRun(run);
				await this.runProcessor(steps[index], data, again, steps[index] !== actionKey);
				run = await this.load(id);
				const done = run.steps![index];
				done.status = 'done';
				done.finishedAt = Date.now();
				delete done.error;
				await this.writeRun(run);
			} catch (e: unknown) {
				run = await this.load(id);
				const failed = run.steps![index];
				failed.status = 'failed';
				failed.error = errorMessage(e);
				failed.finishedAt = Date.now();
				run.status = 'failed';
				run.finishedAt = failed.finishedAt;
				await this.writeRun(run);
				throw e;
			}
		}

		return 'done';
	}

	private async stopIfRequested(id: DB_ActionRun['_id']): Promise<'done' | 'stopped'> {
		const run = await this.load(id);
		if (!run.stopAfterStep)
			return 'done';

		run.status = 'stopped';
		run.finishedAt = Date.now();
		await this.writeRun(run);
		return 'stopped';
	}

	/**
	 * A one-off step that already succeeded on this environment is marked done and not run again.
	 * again: true runs it. again: false fails the step.
	 */
	private async skipCompletedOneOff(key: string, again: boolean | undefined): Promise<boolean> {
		const actionObj = this.requireAction(key);
		if (actionObj.declaration.once !== true || actionObj.declaration.steps)
			return false;

		if (await this.completedAt(key) === undefined)
			return false;

		if (again === true)
			return false;

		if (again === false)
			throw HttpCodes._4XX.CONFLICT('This action already ran on this environment');

		return true;
	}

	private async runProcessor(key: string, data: unknown, again: boolean | undefined, lock: boolean) {
		const actionObj = this.requireAction(key);
		if (actionObj.declaration.steps)
			throw new BadImplementationException(`Action ${key} is a flow and cannot run as a step`);

		this.assertVisible(actionObj);
		await this.assertNotAlreadyComplete(actionObj, again);
		const invoke = async () => {
			await actionObj.action(data);
		};
		if (lock)
			await withRefactoringActionLock(key, invoke);
		else
			await invoke();

		if (actionObj.declaration.once === true)
			await markOnceComplete(this, key, Date.now());
	}

	/** Newest row for this key, including a run that is still going. Example: a flow whose current step is `doing`. */
	latestRun(actionKey: string): Promise<DB_ActionRun | undefined> {
		return this.latest(actionKey);
	}

	private async latest(actionKey: string): Promise<DB_ActionRun | undefined> {
		const persistence = actionRunPersistence();
		if (!persistence)
			return latestMemoryRun(actionKey);

		return persistence.latest(actionKey);
	}

	private async load(id: DB_ActionRun['_id']): Promise<DB_ActionRun> {
		const persistence = actionRunPersistence();
		const run = persistence ? await persistence.get(id) : readMemoryRun(id);
		if (!run)
			throw new BadImplementationException(`Action run ${id} disappeared`);

		return run;
	}

	/** Writes the fields this walk changed. A running row does not write `status`, so a stop request stays. */
	private async writeRun(run: DB_ActionRun, restart = false): Promise<DB_ActionRun> {
		return this.patch(run._id, progressPatch(run, restart));
	}

	private async patch(id: DB_ActionRun['_id'], patch: ActionRunPatch): Promise<DB_ActionRun> {
		const persistence = actionRunPersistence();
		if (!persistence)
			return patchMemoryRun(id, patch);

		return persistence.patch(id, patch);
	}
}

function errorMessage(error: unknown): string {
	if (error instanceof Error && error.message.trim())
		return error.message;

	return 'The step failed.';
}

export const ModuleBE_ActionProcessor = new ModuleBE_ActionProcessor_Class();
