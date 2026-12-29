/*
 * @nu-art/action-processor-backend - Setup project action and the project setup action graph
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ActionDeclaration} from './types.js';
import {BadImplementationException, GraphDispatcher, Logger, Second, type DispatchKey} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {retryOnConflict} from '@nu-art/db-api-backend';
import {asCallerOrSystem} from '@nu-art/document-access-backend';

export interface OnProjectSetupAction {
	__onProjectSetupAction(): Promise<void>;
}

/**
 * The shared project-setup action graph. Packages register actions with @OnDispatch(graph_ProjectSetup,
 * {key, runAfter}), depending on other packages' action keys. Nodes bind by key (any method name).
 */
export const graph_ProjectSetup = new GraphDispatcher<OnProjectSetupAction, '__onProjectSetupAction'>('__onProjectSetupAction', {bindByKey: true});

const projectSetupRoots: DispatchKey[] = [];

/** Cloud Run kills a start at 240s. Setup, including conflict retries, must finish or fail inside 180s. */
export const SetupTimeoutMs = 180 * Second;
const KeepTryingSetupMs = SetupTimeoutMs;

/**
 * The app's root setup action(s). Project setup runs only these and their transitive dependencies.
 * An action nothing reaches never runs. Replaces previous roots.
 */
export const setProjectSetupRoots = (...roots: DispatchKey[]) => {
	projectSetupRoots.splice(0, projectSetupRoots.length, ...roots);
};

/** Whether the app's setup roots reach an action (runtime features gate on the setup they rely on). */
export const projectSetupReaches = (key: DispatchKey): boolean => graph_ProjectSetup.reaches(projectSetupRoots, key);

const Action_SetupProject = async (logger: Logger) => {
	return new MemStorage().init(async () => {
		logger.logInfo('Setting up Project');
		if (!projectSetupRoots.length)
			throw new BadImplementationException('No project setup roots: the app must call setProjectSetupRoots(...) with its root setup action before project setup runs');

		logger.logInfoBold(`SetupProject actions from: [${projectSetupRoots.join(', ')}]`);
		// Every action may run again, so a person who signs up meanwhile makes setup start over instead of fail.
		await withSetupTimeout(retryOnConflict(() => asCallerOrSystem(() => graph_ProjectSetup.dispatchFrom(projectSetupRoots)), KeepTryingSetupMs));

		logger.logInfo('Project Setup Completed!');
	});
};

const withSetupTimeout = async <T>(work: Promise<T>): Promise<T> => {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new BadImplementationException(`Project setup did not finish within ${SetupTimeoutMs / Second} seconds`)), SetupTimeoutMs);
	});
	try {
		return await Promise.race([work, timeout]);
	} finally {
		if (timer)
			clearTimeout(timer);
	}
};

const logger_SetupProject = new Logger('SetupProject');
export const runProjectSetup = () => Action_SetupProject(logger_SetupProject);

export const RAD_SetupProject: ActionDeclaration = {
	key: 'setup-project',
	label: 'Setup project',
	group: 'Initialization',
	description: 'Run the project setup graph from the configured roots.',
	destructive: true,
	processor: Action_SetupProject,
};
