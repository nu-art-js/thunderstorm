/*
 * @nu-art/action-processor-backend — run project setup on boot when the flag or app version says so
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {BadImplementationException, ImplementationMissingException, Logger, Second} from '@nu-art/ts-common';
import {ModuleBE_ActionProcessor} from './ModuleBE_ActionProcessor.js';
import {runProjectSetup} from './Action_SetupProject.js';

/** RTDB flag. Full path: `/state/ModuleBE_ActionProcessor/run-setup-on-boot`. */
export const Path_RunSetupOnBoot = 'run-setup-on-boot';
/** Last app version that finished setup. Full path: `/state/ModuleBE_ActionProcessor/setup-completed-version`. */
export const Path_SetupCompletedVersion = 'setup-completed-version';

/** Cloud Run kills a start at 240s. Boot setup, including conflict retries, must finish or fail inside 180s. */
export const SetupTimeoutMs = 180 * Second;

const logger = new Logger('SetupOnBoot');

export type SetupOnBootStore = {
	readFlag(): Promise<boolean>;
	writeFlag(value: boolean): Promise<void>;
	readVersion(): Promise<string | undefined>;
	writeVersion(version: string): Promise<void>;
};

let injectedStore: SetupOnBootStore | undefined;

/** Tests inject a store. Production reads and writes the Realtime Database. */
export function setSetupOnBootStore(store: SetupOnBootStore | undefined): void {
	injectedStore = store;
}

function requireDatabaseUrl(): string {
	let url: unknown;
	try {
		url = ModuleBE_Firebase.createAdminSession().app.options.databaseURL;
	} catch (e: unknown) {
		throw new ImplementationMissingException('Project setup on boot needs a Realtime Database URL', e instanceof Error ? e : undefined);
	}

	if (typeof url !== 'string' || url.length === 0)
		throw new ImplementationMissingException('Project setup on boot needs a Realtime Database URL');

	return url;
}

function flagRef() {
	requireDatabaseUrl();
	return ModuleBE_Firebase.createModuleStateFirebaseRef<boolean>(ModuleBE_ActionProcessor, Path_RunSetupOnBoot);
}

function versionRef() {
	requireDatabaseUrl();
	return ModuleBE_Firebase.createModuleStateFirebaseRef<string>(ModuleBE_ActionProcessor, Path_SetupCompletedVersion);
}

const rtdbStore: SetupOnBootStore = {
	async readFlag() {
		return (await flagRef().get()) === true;
	},
	async writeFlag(value: boolean) {
		await flagRef().set(value);
	},
	async readVersion() {
		const version = await versionRef().get();
		return typeof version === 'string' && version.length > 0 ? version : undefined;
	},
	async writeVersion(version: string) {
		await versionRef().set(version);
	},
};

function store(): SetupOnBootStore {
	return injectedStore ?? rtdbStore;
}

export async function readRunSetupOnBootFlag(): Promise<boolean> {
	return store().readFlag();
}

export async function writeRunSetupOnBootFlag(value: boolean): Promise<void> {
	await store().writeFlag(value);
}

export async function readSetupCompletedVersion(): Promise<string | undefined> {
	return store().readVersion();
}

export async function writeSetupCompletedVersion(version: string): Promise<void> {
	await store().writeVersion(version);
}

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

/**
 * Boot setup. Runs when `run-setup-on-boot` is true, or when the last completed
 * version differs from `currentVersion`. The manual `setup-project` action does
 * not use this gate. Success saves the version and clears the flag. Failure
 * leaves both as they were. Boot setup must finish or fail within 180 seconds.
 */
export async function runSetupOnBoot(currentVersion: string): Promise<void> {
	const flag = await readRunSetupOnBootFlag();
	const completed = await readSetupCompletedVersion();
	if (!flag && completed === currentVersion) {
		logger.logInfo(`setupOnBoot=skip, version=${currentVersion}`);
		return;
	}

	logger.logInfo(`setupOnBoot=run, version=${currentVersion}`);
	await withSetupTimeout(runProjectSetup());
	await writeSetupCompletedVersion(currentVersion);
	await writeRunSetupOnBootFlag(false);
}
