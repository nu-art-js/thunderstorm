/*
 * @nu-art/action-processor-frontend - Dev Tools view model tests
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {runSingleTestCase, TestModel} from '@nu-art/testalot';
import {
	actionTitle,
	alreadyRan,
	clearStoredSelection,
	confirmReady,
	DevToolsSelectedActionKey,
	errorText,
	filterDevToolsActions,
	environmentMatches,
	displayedRun,
	flowDetailStatus,
	flowListStatus,
	formatDuration,
	formatElapsed,
	groupDevToolsActions,
	lastRunLabel,
	readStoredSelection,
	runInProgress,
	stepRunRequest,
	recordedRunLabel,
	resolveSelectedAction,
	runEnabled,
	writeStoredSelection,
	type DevToolsAction,
	type SelectionStore,
} from '../main/ATS_ActionProcessor/dev-tools-model.js';

const setup: DevToolsAction = {
	key: 'setup-project',
	label: 'Setup project',
	group: 'Initialization',
	description: 'Run the project setup graph from the configured roots.',
	destructive: true,
};

const restamp: DevToolsAction = {
	key: 'knowledge-access-restamp',
	label: 'Knowledge access restamp',
	group: 'Knowledge',
	description: 'Restamp every existing knowledge node.',
	destructive: true,
};

const read: DevToolsAction = {
	key: 'read-diagnostics',
	label: 'Read diagnostics',
	group: 'Diagnostics',
	description: 'Read the current diagnostics.',
	destructive: false,
};

type Input = {name: string};
type Result = {ok: true};
type TestCase_DevTools = TestModel<Input, Result>;

const test = async (input: Input): Promise<Result> => {
	if (input.name === 'title uses the label') {
		expect(actionTitle(setup)).to.equal('Setup project');
		expect(actionTitle({key: 'bare-key', description: '', group: 'Other'})).to.equal('bare-key');
	}

	if (input.name === 'search keeps a title, key, or description match') {
		const actions = [setup, restamp, read];
		expect(filterDevToolsActions(actions, 'restamp', false).map(action => action.key)).to.deep.equal(['knowledge-access-restamp']);
		expect(filterDevToolsActions(actions, 'diagnostics', false).map(action => action.key)).to.deep.equal(['read-diagnostics']);
		expect(filterDevToolsActions(actions, 'SETUP-PROJECT', false).map(action => action.key)).to.deep.equal(['setup-project']);
	}

	if (input.name === 'destructive filter drops safe actions') {
		const visible = filterDevToolsActions([setup, read], '', true);
		expect(visible.map(action => action.key)).to.deep.equal(['setup-project']);
	}

	if (input.name === 'a recorded one-shot stays visible until hide ran, and run waits for enable') {
		const ran: DevToolsAction = {...setup, once: true, completedAt: 1_700_000_000_000};
		expect(alreadyRan(ran)).to.equal(true);
		expect(alreadyRan(setup)).to.equal(false);
		expect(filterDevToolsActions([ran, read], '', false).map(action => action.key)).to.deep.equal(['setup-project', 'read-diagnostics']);
		expect(filterDevToolsActions([ran, read], '', false, true).map(action => action.key)).to.deep.equal(['read-diagnostics']);
		expect(runEnabled({canRun: true, running: false, action: ran, confirm: 'Setup project'})).to.equal(false);
		expect(runEnabled({canRun: true, running: false, action: ran, confirm: 'Setup project', armed: true})).to.equal(true);
		expect(recordedRunLabel(undefined)).to.equal('Not run on this environment');
		expect(recordedRunLabel(1_700_000_000_000)).to.equal('Ran 2023-11-14 22:13 UTC');
	}

	if (input.name === 'groups keep arrival order and counts') {
		const groups = groupDevToolsActions([setup, read, restamp]);
		expect(groups.map(group => [group.name, group.items.length])).to.deep.equal([
			['Initialization', 1],
			['Diagnostics', 1],
			['Knowledge', 1],
		]);
	}

	if (input.name === 'a destructive action runs only after the title is typed') {
		expect(confirmReady(setup, 'setup')).to.equal(false);
		expect(confirmReady(setup, 'Setup project')).to.equal(true);
		expect(confirmReady(read, '')).to.equal(true);
		expect(runEnabled({canRun: true, running: false, action: setup, confirm: 'Setup project'})).to.equal(true);
		expect(runEnabled({canRun: false, running: false, action: setup, confirm: 'Setup project'})).to.equal(false);
		expect(runEnabled({canRun: true, running: true, action: read, confirm: ''})).to.equal(false);
		expect(runEnabled({canRun: true, running: false, action: undefined, confirm: ''})).to.equal(false);
	}

	if (input.name === 'a flow status follows the newest run') {
		const flow: DevToolsAction = {...setup, key: 'prepare', label: 'Prepare a project', steps: ['a', 'b', 'c']};
		expect(flowListStatus(flow, undefined)).to.equal('Not run here');
		expect(flowDetailStatus(flow, undefined)).to.equal('Not run on this environment');
		const running = {
			actionKey: 'prepare',
			status: 'running' as const,
			startedAt: 1,
			steps: [
				{actionKey: 'a', status: 'done' as const, startedAt: 1, finishedAt: 2},
				{actionKey: 'b', status: 'doing' as const, startedAt: 2},
				{actionKey: 'c', status: 'waiting' as const},
			],
		};
		expect(flowListStatus(flow, running)).to.equal('Running · step 2 of 3');
		expect(flowDetailStatus(flow, running)).to.equal('Running · step 2 of 3');
		const failedAt = Date.UTC(2026, 11, 17, 15, 4);
		const failed = {
			actionKey: 'prepare',
			status: 'failed' as const,
			startedAt: 1,
			finishedAt: failedAt,
			steps: [
				{actionKey: 'a', status: 'done' as const},
				{actionKey: 'b', status: 'done' as const},
				{actionKey: 'c', status: 'failed' as const, error: 'Lock timeout'},
			],
		};
		expect(flowListStatus(flow, failed)).to.equal('Failed at step 3');
		expect(flowDetailStatus(flow, failed)).to.equal('Stopped · step 3 failed at 15:04');
		expect(formatElapsed(14_000)).to.equal('0:14');
		expect(environmentMatches('beamz-staging.com', '')).to.equal(false);
		expect(environmentMatches('beamz-staging.com', 'beamz-staging.com')).to.equal(true);
		const fresh = {...running, __updated: Date.now()};
		expect(runInProgress([fresh])).to.equal(true);
		const quiet = {...running, __updated: Date.now() - 61 * 60 * 1000};
		expect(runInProgress([quiet])).to.equal(false);
		expect(displayedRun(quiet)?.status).to.equal('stopped');
		expect(flowListStatus(flow, displayedRun(quiet))).to.equal('Stopped');
		const onceStep: DevToolsAction = {...setup, key: 'name-the-project', once: true, completedAt: 1};
		expect(stepRunRequest(onceStep, false)).to.equal(undefined);
		expect(stepRunRequest(onceStep, true)).to.deep.equal({again: true});
		expect(stepRunRequest(setup, false)).to.deep.equal({});
	}

	if (input.name === 'error text keeps a message and falls back otherwise') {
		expect(errorText(new Error('denied'), 'The action list failed.')).to.equal('denied');
		expect(errorText('  offline  ', 'The action list failed.')).to.equal('offline');
		expect(errorText({code: 500}, 'The action list failed.')).to.equal('The action list failed.');
	}

	if (input.name === 'a stored selection survives and a missing key falls back') {
		const store = memoryStore();
		expect(readStoredSelection(store)).to.equal(undefined);
		expect(readStoredSelection(undefined)).to.equal(undefined);
		writeStoredSelection(store, '  ');
		expect(store.getItem(DevToolsSelectedActionKey)).to.equal(null);
		writeStoredSelection(store, 'read-diagnostics');
		expect(readStoredSelection(store)).to.equal('read-diagnostics');
		clearStoredSelection(store);
		expect(readStoredSelection(store)).to.equal(undefined);

		const visible = filterDevToolsActions([setup, read], '', true);
		expect(resolveSelectedAction([setup, read], visible, 'read-diagnostics')?.key).to.equal('read-diagnostics');
		expect(resolveSelectedAction([setup, read], visible, 'gone')?.key).to.equal('setup-project');
		expect(resolveSelectedAction([setup, read], visible, undefined)?.key).to.equal('setup-project');
		expect(resolveSelectedAction([], [], 'gone')).to.equal(undefined);
		expect(formatDuration(1200)).to.equal('1.2 s');
		expect(formatDuration(20000)).to.equal('20 s');
		expect(lastRunLabel(undefined)).to.equal('Not run in this session');
		expect(lastRunLabel('14:02:11')).to.equal('Today 14:02:11');
	}

	return {ok: true};
};

function memoryStore(): SelectionStore {
	const data = new Map<string, string>();
	return {
		getItem: key => data.get(key) ?? null,
		setItem: (key, value) => {
			data.set(key, value);
		},
		removeItem: key => {
			data.delete(key);
		},
	};
}

const runTestCase = (testCase: TestCase_DevTools) => () => runSingleTestCase(test, testCase);

describe('Dev Tools view model', () => {
	it('title uses the label', runTestCase({input: {name: 'title uses the label'}, result: {ok: true}}));
	it('search keeps a title, key, or description match', runTestCase({input: {name: 'search keeps a title, key, or description match'}, result: {ok: true}}));
	it('destructive filter drops safe actions', runTestCase({input: {name: 'destructive filter drops safe actions'}, result: {ok: true}}));
	it('a recorded one-shot stays visible until hide ran, and run waits for enable', runTestCase({input: {name: 'a recorded one-shot stays visible until hide ran, and run waits for enable'}, result: {ok: true}}));
	it('groups keep arrival order and counts', runTestCase({input: {name: 'groups keep arrival order and counts'}, result: {ok: true}}));
	it('a destructive action runs only after the title is typed', runTestCase({input: {name: 'a destructive action runs only after the title is typed'}, result: {ok: true}}));
	it('a flow status follows the newest run', runTestCase({input: {name: 'a flow status follows the newest run'}, result: {ok: true}}));
	it('error text keeps a message and falls back otherwise', runTestCase({input: {name: 'error text keeps a message and falls back otherwise'}, result: {ok: true}}));
	it('a stored selection survives and a missing key falls back', runTestCase({input: {name: 'a stored selection survives and a missing key falls back'}, result: {ok: true}}));
});
