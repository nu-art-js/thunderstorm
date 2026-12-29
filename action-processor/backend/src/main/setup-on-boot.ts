/*
 * @nu-art/action-processor-backend — run project setup on boot when the flag or app version says so
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {Logger} from '@nu-art/ts-common';
import {ModuleBE_ActionProcessor} from './ModuleBE_ActionProcessor.js';
import {runProjectSetup} from './Action_SetupProject.js';

/** RTDB flag. Full path: `/state/ModuleBE_ActionProcessor/run-setup-on-boot`. */
export const Path_RunSetupOnBoot = 'run-setup-on-boot';
/** Last app version that finished setup. Full path: `/state/ModuleBE_ActionProcessor/setup-completed-version`. */
export const Path_SetupCompletedVersion = 'setup-completed-version';

const logger = new Logger('SetupOnBoot');

const memory: {flag?: boolean; version?: string} = {};

function databaseUrl(): string | undefined {
	try {
		const url = ModuleBE_Firebase.createAdminSession().app.options.databaseURL;
		return typeof url === 'string' && url.length > 0 ? url : undefined;
	} catch {
		return undefined;
	}
}

function flagRef() {
	return ModuleBE_Firebase.createModuleStateFirebaseRef<boolean>(ModuleBE_ActionProcessor, Path_RunSetupOnBoot);
}

function versionRef() {
	return ModuleBE_Firebase.createModuleStateFirebaseRef<string>(ModuleBE_ActionProcessor, Path_SetupCompletedVersion);
}

export async function readRunSetupOnBootFlag(): Promise<boolean> {
	if (!databaseUrl())
		return memory.flag === true;

	return (await flagRef().get()) === true;
}

export async function writeRunSetupOnBootFlag(value: boolean): Promise<void> {
	if (!databaseUrl()) {
		memory.flag = value;
		return;
	}

	await flagRef().set(value);
}

export async function readSetupCompletedVersion(): Promise<string | undefined> {
	if (!databaseUrl())
		return memory.version;

	const version = await versionRef().get();
	return typeof version === 'string' && version.length > 0 ? version : undefined;
}

export async function writeSetupCompletedVersion(version: string): Promise<void> {
	if (!databaseUrl()) {
		memory.version = version;
		return;
	}

	await versionRef().set(version);
}

/** Test helper. Unit tests have no Realtime Database URL, so the boot state lives in memory. */
export function resetSetupOnBootMemory(): void {
	delete memory.flag;
	delete memory.version;
}

/**
 * Boot setup. Runs when `run-setup-on-boot` is true, or when the last completed
 * version differs from `currentVersion`. The manual `setup-project` action does
 * not use this gate. Success saves the version and clears the flag. Failure
 * leaves both as they were.
 */
export async function runSetupOnBoot(currentVersion: string): Promise<void> {
	const flag = await readRunSetupOnBootFlag();
	const completed = await readSetupCompletedVersion();
	if (!flag && completed === currentVersion) {
		logger.logInfo(`setupOnBoot=skip, version=${currentVersion}`);
		return;
	}

	logger.logInfo(`setupOnBoot=run, version=${currentVersion}`);
	await runProjectSetup();
	await writeSetupCompletedVersion(currentVersion);
	await writeRunSetupOnBootFlag(false);
}
