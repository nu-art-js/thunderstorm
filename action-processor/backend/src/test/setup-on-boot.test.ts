/*
 * @nu-art/action-processor-backend — boot setup runs for a flag or a new version, and the manual action always runs
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {asDispatchKey, Dispatcher, Logger, OnDispatch} from '@nu-art/ts-common';
import {graph_ProjectSetup, RAD_SetupProject, setProjectSetupRoots} from '../main/Action_SetupProject.js';
import {
	readRunSetupOnBootFlag,
	readSetupCompletedVersion,
	runSetupOnBoot,
	setSetupOnBootStore,
	writeRunSetupOnBootFlag,
	writeSetupCompletedVersion,
	type SetupOnBootStore,
} from '../main/setup-on-boot.js';

const Key_Boot = asDispatchKey('test.boot-setup');

const memory: {flag?: boolean; version?: string} = {};

const memoryStore: SetupOnBootStore = {
	async readFlag() {
		return memory.flag === true;
	},
	async writeFlag(value: boolean) {
		memory.flag = value;
	},
	async readVersion() {
		return memory.version;
	},
	async writeVersion(version: string) {
		memory.version = version;
	},
};

function resetMemoryStore(): void {
	delete memory.flag;
	delete memory.version;
}

describe('Project setup on boot', () => {
	const calls: string[] = [];
	let previousResolver: typeof Dispatcher.modulesResolver;
	let failNext = false;

	before(() => {
		previousResolver = Dispatcher.modulesResolver;
		Dispatcher.modulesResolver = () => [];
	});

	after(() => {
		Dispatcher.modulesResolver = previousResolver;
	});

	beforeEach(() => {
		calls.length = 0;
		failNext = false;
		resetMemoryStore();
		setSetupOnBootStore(memoryStore);
		graph_ProjectSetup.clear();

		class Module_Boot {
			@OnDispatch(graph_ProjectSetup, {key: Key_Boot})
			async boot() {
				calls.push('setup');
				if (failNext)
					throw new Error('setup failed');
			}
		}

		new Module_Boot();
		setProjectSetupRoots(Key_Boot);
	});

	afterEach(() => {
		setProjectSetupRoots();
		graph_ProjectSetup.clear();
		setSetupOnBootStore(undefined);
		resetMemoryStore();
	});

	it('runs setup when the flag is true, then clears the flag and saves the version', async () => {
		await writeRunSetupOnBootFlag(true);
		await runSetupOnBoot('1.0.32');

		expect(calls).to.deep.equal(['setup']);
		expect(await readRunSetupOnBootFlag()).to.equal(false);
		expect(await readSetupCompletedVersion()).to.equal('1.0.32');
	});

	it('runs setup when the last completed version differs from the current version', async () => {
		await writeSetupCompletedVersion('1.0.31');
		await runSetupOnBoot('1.0.32');

		expect(calls).to.deep.equal(['setup']);
		expect(await readSetupCompletedVersion()).to.equal('1.0.32');
	});

	it('skips setup when the version matches and the flag is off', async () => {
		await writeSetupCompletedVersion('1.0.32');
		await writeRunSetupOnBootFlag(false);
		await runSetupOnBoot('1.0.32');

		expect(calls).to.deep.equal([]);
		expect(await readSetupCompletedVersion()).to.equal('1.0.32');
		expect(await readRunSetupOnBootFlag()).to.equal(false);
	});

	it('keeps the flag and the previous version when setup fails', async () => {
		failNext = true;
		await writeRunSetupOnBootFlag(true);
		await writeSetupCompletedVersion('1.0.31');

		let error: Error | undefined;
		try {
			await runSetupOnBoot('1.0.32');
		} catch (e: any) {
			error = e;
		}

		expect(error?.message).to.equal('setup failed');
		expect(await readRunSetupOnBootFlag()).to.equal(true);
		expect(await readSetupCompletedVersion()).to.equal('1.0.31');
	});

	it('runs the manual setup-project action even when boot would skip', async () => {
		await writeSetupCompletedVersion('1.0.32');
		await writeRunSetupOnBootFlag(false);
		await runSetupOnBoot('1.0.32');
		expect(calls).to.deep.equal([]);

		await RAD_SetupProject.processor!(new Logger('setup-on-boot-test'));
		expect(calls).to.deep.equal(['setup']);
	});

	it('throws when there is no Realtime Database URL and no injected store', async () => {
		setSetupOnBootStore(undefined);

		let error: unknown;
		try {
			await readRunSetupOnBootFlag();
		} catch (e: unknown) {
			error = e;
		}

		expect((error as Error).message).to.equal('Project setup on boot needs a Realtime Database URL');
	});
});
