/*
 * @nu-art/storm-testalot - Storm-aware test harness
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {AsyncVoidFunction, generateHex, Module, ModuleManager, RecursiveObjectOfPrimitives} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {FIREBASE_DEFAULT_PROJECT_ID, ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {Storm} from '@nu-art/storm-core';
import {ModuleBE_Auth} from '@nu-art/google-services-backend';
import {TestModel} from '@nu-art/testalot';

export type StormTestConfig = {
	databaseName?: string;
	modules: Module[];
	config: RecursiveObjectOfPrimitives;
};

export type StormTestInput = {
	modules: Module[];
	config?: RecursiveObjectOfPrimitives;
	cleanup?: AsyncVoidFunction;
	before?: AsyncVoidFunction;
	after?: AsyncVoidFunction;
};

export class StormTest {
	private firebaseConfig;
	private testConfig;

	constructor(config: StormTestConfig) {
		this.testConfig = config;
		const database = config.databaseName
			?? process.env.TS_TEST_ISOLATION_ID
			?? `t${generateHex(8)}`;
		const rtdbHost = (process.env.FIREBASE_DATABASE_EMULATOR_HOST ?? 'localhost:8102').replace(/^https?:\/\//, '');
		this.firebaseConfig = {
			project_id: database,
			databaseURL: `http://${rtdbHost}/?ns=${database}`,
			isEmulator: true
		};
		process.env.FUNCTIONS_EMULATOR = 'true';
		process.env.GCLOUD_PROJECT = database;
		process.env.GOOGLE_CLOUD_PROJECT = database;
		ModuleBE_Auth.setDefaultConfig({auth: {[FIREBASE_DEFAULT_PROJECT_ID]: this.firebaseConfig}});
	}

	async init() {
		// Every test case builds a Storm on the one HTTP server of the process, and a route can be added to it only once.
		const storm = new Storm({rootLiveliness: false, envKey: 'local', pathToDefaultConfig: '_config/default', pathToEnvOverrideConfig: '_config/test'})
			.addModulePack(this.testConfig.modules)
			.setConfig({...this.testConfig.config, isDebug: true});
		storm.init();
		await storm.prepareMongoBoot();
		return this;
	}

	async cleanup() {
		await ModuleBE_Firebase.__resetForTests();
		await ModuleManager.destroy();
	}
}

export const stormTester = async <TestCase extends TestModel<any, any>>(stormTestInput: StormTestInput, testCaseRunner: () => Promise<void>) => {
	const stormTest = new StormTest({modules: stormTestInput.modules, config: stormTestInput.config ?? {}});
	try {
		await stormTest.init();
	} catch (error) {
		await stormTest.cleanup();
		throw error;
	}

	await new MemStorage().init(async () => {
		try {
			await stormTestInput.before?.();
			await testCaseRunner();
		} finally {
			try {
				await stormTestInput.after?.();
			} finally {
				await stormTest.cleanup();
			}
		}
	});
};
