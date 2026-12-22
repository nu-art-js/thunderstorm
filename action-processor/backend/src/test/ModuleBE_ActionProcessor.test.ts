/*
 * @nu-art/action-processor-backend - Tests for ModuleBE_ActionProcessor
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {ApiException, asDispatchKey, BadImplementationException, Dispatcher, OnDispatch} from '@nu-art/ts-common';
import {ModuleBE_ActionProcessor} from '../main/ModuleBE_ActionProcessor.js';
import {graph_ProjectSetup, RAD_SetupProject, setProjectSetupRoots} from '../main/Action_SetupProject.js';

describe('ModuleBE_ActionProcessor', () => {
	describe('registerAction', () => {
		it('throws BadImplementationException when same key is registered twice', () => {
			try {
				ModuleBE_ActionProcessor.registerAction(RAD_SetupProject, ModuleBE_ActionProcessor);
				expect.fail('expected BadImplementationException');
			} catch (e) {
				expect(e).to.be.instanceOf(BadImplementationException);
				expect((e as Error).message).to.include('setup-project');
				expect((e as Error).message).to.include('registered twice');
			}
		});
	});

	describe('list', () => {
		it('returns at least one registered action with setup-project', async () => {
			const actions = await ModuleBE_ActionProcessor.list();
			expect(actions).to.be.an('array');
			expect(actions.length).to.be.at.least(1);
			const setupProject = actions.find(a => a.key === 'setup-project');
			expect(setupProject).to.not.be.undefined;
			expect(setupProject).to.have.property('description');
			expect(setupProject).to.have.property('group');
			expect(setupProject!.group).to.equal('Initialization');
			expect(setupProject!.label).to.equal('Setup project');
			expect(setupProject!.destructive).to.equal(true);
		});
	});

	describe('one-shot', () => {
		it('records a success and refuses the next run until again', async () => {
			const key = 'once-probe';
			const listed = await ModuleBE_ActionProcessor.list();
			if (!listed.some(action => action.key === key)) {
				ModuleBE_ActionProcessor.registerAction({
					key,
					description: 'One-shot probe',
					group: 'Test',
					once: true,
					processor: async () => {},
				}, ModuleBE_ActionProcessor);
			}

			await ModuleBE_ActionProcessor.execute({key, again: true});
			const recorded = (await ModuleBE_ActionProcessor.list()).find(action => action.key === key);
			expect(recorded?.once).to.equal(true);
			expect(recorded?.completedAt).to.be.a('number');

			try {
				await ModuleBE_ActionProcessor.execute({key});
				expect.fail('expected ApiException');
			} catch (e) {
				expect(e).to.be.instanceOf(ApiException);
				expect((e as ApiException).responseCode).to.equal(409);
				expect((e as Error).message).to.include('already ran');
			}

			await ModuleBE_ActionProcessor.execute({key, again: true});
		});
	});

	describe('execute', () => {
		it('throws ApiException 404 for unknown action key', async () => {
			try {
				await ModuleBE_ActionProcessor.execute({key: 'nonexistent-key'});
				expect.fail('expected ApiException');
			} catch (e) {
				expect(e).to.be.instanceOf(ApiException);
				expect((e as ApiException).responseCode).to.equal(404);
				expect((e as Error).message).to.include('NO SUCH ACTION');
				expect((e as Error).message).to.include('nonexistent-key');
			}
		});

		it('resolves when action key exists (setup-project with an app root)', async () => {
			const Key_TestRoot = asDispatchKey('test.action-processor-root');

			class Module_TestRoot {
				@OnDispatch(graph_ProjectSetup, {key: Key_TestRoot})
				async root() {
				}
			}

			const previous = Dispatcher.modulesResolver;
			try {
				Dispatcher.modulesResolver = () => [];
				graph_ProjectSetup.clear();
				new Module_TestRoot();
				setProjectSetupRoots(Key_TestRoot);
				await ModuleBE_ActionProcessor.execute({key: 'setup-project'});
			} finally {
				setProjectSetupRoots();
				graph_ProjectSetup.clear();
				Dispatcher.modulesResolver = previous;
			}
		});
	});
});
