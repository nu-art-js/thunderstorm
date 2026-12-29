/*
 * @nu-art/action-processor-backend — boot setup flag and version live in the Realtime Database emulator
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {generateHex} from '@nu-art/ts-common';
import {FIREBASE_DEFAULT_PROJECT_ID, ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {JWT_Input, ModuleBE_Auth} from '@nu-art/google-services-backend';
import {ModuleBE_ActionProcessor} from '../main/ModuleBE_ActionProcessor.js';
import {
	Path_RunSetupOnBoot,
	Path_SetupCompletedVersion,
	readRunSetupOnBootFlag,
	readSetupCompletedVersion,
	setSetupOnBootStore,
	writeRunSetupOnBootFlag,
	writeSetupCompletedVersion,
} from '../main/setup-on-boot.js';

const database = 'demo-test';

async function setupFirebaseEmulator(): Promise<void> {
	process.env.FUNCTIONS_EMULATOR = 'true';
	process.env.GCLOUD_PROJECT = database;
	const rtdbHost = (process.env.FIREBASE_DATABASE_EMULATOR_HOST ?? 'localhost:8102').replace(/^https?:\/\//, '');
	ModuleBE_Auth.setDefaultConfig({
		auth: {
			[FIREBASE_DEFAULT_PROJECT_ID]: {
				project_id: generateHex(4),
				databaseURL: `http://${rtdbHost}/?ns=${database}`,
				isEmulator: true,
			} as JWT_Input,
		},
	});
}

function readModuleState<T>(relativePath: string): Promise<T | undefined> {
	return ModuleBE_Firebase.createModuleStateFirebaseRef<T>(ModuleBE_ActionProcessor, relativePath).get();
}

describe('Project setup on boot — Realtime Database emulator', () => {
	before(async () => {
		setSetupOnBootStore(undefined);
		await setupFirebaseEmulator();
	});

	afterEach(async () => {
		await ModuleBE_Firebase.createModuleStateFirebaseRef(ModuleBE_ActionProcessor, Path_RunSetupOnBoot).delete();
		await ModuleBE_Firebase.createModuleStateFirebaseRef(ModuleBE_ActionProcessor, Path_SetupCompletedVersion).delete();
	});

	after(async () => {
		await ModuleBE_Firebase.__resetForTests();
	});

	it('writes and reads the boot flag and completed version in the Realtime Database', async () => {
		expect(await readRunSetupOnBootFlag()).to.equal(false);
		expect(await readSetupCompletedVersion()).to.equal(undefined);

		await writeRunSetupOnBootFlag(true);
		await writeSetupCompletedVersion('1.0.32');

		expect(await readRunSetupOnBootFlag()).to.equal(true);
		expect(await readSetupCompletedVersion()).to.equal('1.0.32');
		expect(await readModuleState<boolean>(Path_RunSetupOnBoot)).to.equal(true);
		expect(await readModuleState<string>(Path_SetupCompletedVersion)).to.equal('1.0.32');

		await writeRunSetupOnBootFlag(false);
		expect(await readRunSetupOnBootFlag()).to.equal(false);
		expect(await readModuleState<boolean>(Path_RunSetupOnBoot)).to.equal(false);
	});
});
