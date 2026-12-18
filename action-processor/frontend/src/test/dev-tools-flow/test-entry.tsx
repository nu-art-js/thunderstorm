import * as React from 'react';
import {createRoot} from 'react-dom/client';
import '../../../../../widgets/src/main/theme.scss';
import '../../../../../../styles/theme-light/src/main/theme.scss';
import '../../../../../../styles/theme-dark/src/main/theme.scss';
import {ModuleFE_ActionProcessor} from '../../main/ModuleFE_ActionProcessor.js';
import {ModuleFE_ActionRun} from '../../main/_entity/action-run/ModuleFE_ActionRun.js';
import {ATS_ActionProcessor} from '../../main/ATS_ActionProcessor/index.js';
import type {DB_ActionRun} from '@nu-art/action-processor-shared';

document.documentElement.dataset.theme = 'light';

const started = Date.now() - 14_000;
const runs: DB_ActionRun[] = [{
	_id: 'run-prepare' as DB_ActionRun['_id'],
	_v: '1.0.0',
	__created: started,
	__updated: started,
	actionKey: 'prepare-a-project',
	status: 'running',
	startedAt: started,
	steps: [
		{actionKey: 'create-acl-group', status: 'done', startedAt: started, finishedAt: started + 1200},
		{actionKey: 'set-permissions', status: 'doing', startedAt: started},
		{actionKey: 'seed-defaults', status: 'waiting'},
	],
}];

const harness = window as Window & {
	TestReady?: boolean;
	TestRuns?: {runs: DB_ActionRun[]};
	TestHoldExecute?: boolean;
	TestRelease?: () => void;
};
harness.TestRuns = {runs};

const actions = [
	{key: 'create-acl-group', label: 'Create ACL group', group: 'Initialization', description: 'Create the group.', destructive: false},
	{key: 'set-permissions', label: 'Set permissions', group: 'Initialization', description: 'Set the permissions.', destructive: true},
	{key: 'seed-defaults', label: 'Seed defaults', group: 'Initialization', description: 'Seed the defaults.', destructive: false},
	{key: 'copy-database', label: 'Copy database', group: 'Maintenance', description: 'Copy the database.', destructive: false},
	{key: 'drop-tables', label: 'Drop tables', group: 'Maintenance', description: 'Drop the tables.', destructive: true},
	{key: 'permissions-cleanup', label: 'Permissions cleanup', group: 'Maintenance', description: 'Clean up permissions.', destructive: true},
	{
		key: 'prepare-a-project',
		label: 'Prepare a project',
		group: 'Initialization',
		description: 'Create the group, set permissions, then seed defaults.',
		steps: ['create-acl-group', 'set-permissions', 'seed-defaults'],
	},
	{
		key: 'repair-access',
		label: 'Repair access',
		group: 'Initialization',
		description: 'Set permissions again.',
		steps: ['set-permissions'],
	},
	{
		key: 'knowledge-forest',
		label: 'Knowledge forest',
		group: 'Maintenance',
		description: 'Copy, drop, then clean up.',
		steps: ['copy-database', 'drop-tables', 'permissions-cleanup'],
	},
	{
		key: 'seed-a-project',
		label: 'Seed a project',
		group: 'Initialization',
		description: 'Seed the defaults.',
		steps: ['seed-defaults'],
	},
	{
		key: 'name-the-project',
		label: 'Name the project',
		group: 'Initialization',
		description: 'Name it once.',
		once: true,
		completedAt: 1,
	},
	{
		key: 'name-a-project',
		label: 'Name a project',
		group: 'Initialization',
		description: 'Name the project.',
		steps: ['name-the-project'],
	},
];

ModuleFE_ActionProcessor.vv1.list = () => ({
	executeSync: async () => actions,
});

ModuleFE_ActionProcessor.vv1.execute = (payload) => ({
	executeSync: () => new Promise<void>(resolve => {
		if (!harness.TestHoldExecute) {
			resolve();
			return;
		}

		const startedAt = Date.now();
		harness.TestRuns!.runs = [{
			_id: 'run-held' as DB_ActionRun['_id'],
			_v: '1.0.0',
			__created: startedAt,
			__updated: startedAt,
			actionKey: payload.key,
			status: 'running',
			startedAt,
			steps: [{actionKey: 'seed-defaults', status: 'doing', startedAt}],
		}];
		harness.TestRelease = resolve;
	}),
});

ModuleFE_ActionProcessor.vv1.stop = () => ({
	executeSync: async () => undefined,
});

ModuleFE_ActionRun.query = async () => harness.TestRuns?.runs ?? [];

const root = createRoot(document.getElementById('test-root')!);
root.render(<ATS_ActionProcessor canRun={true}/>);

harness.TestReady = true;
