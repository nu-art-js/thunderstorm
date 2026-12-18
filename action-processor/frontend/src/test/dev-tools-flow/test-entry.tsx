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
const dec17 = Date.UTC(2026, 11, 17, 15, 4);
const dec2 = Date.UTC(2026, 11, 2, 9, 12);
const failedAt = Date.UTC(2026, 11, 11, 18, 40);

function row(partial: Pick<DB_ActionRun, '_id' | 'actionKey' | 'status' | 'startedAt'> & Partial<DB_ActionRun>): DB_ActionRun {
	return {
		_v: '1.0.0',
		__created: partial.startedAt,
		__updated: partial.finishedAt ?? partial.startedAt,
		...partial,
	};
}

const runs: DB_ActionRun[] = [
	row({
		_id: 'run-prepare' as DB_ActionRun['_id'],
		actionKey: 'prepare-a-project',
		status: 'running',
		startedAt: started,
		steps: [
			{actionKey: 'create-acl-group', status: 'done', startedAt: started, finishedAt: started + 1200},
			{actionKey: 'set-permissions', status: 'doing', startedAt: started},
			{actionKey: 'seed-defaults', status: 'waiting'},
		],
	}),
	row({
		_id: 'run-forest' as DB_ActionRun['_id'],
		actionKey: 'knowledge-forest',
		status: 'failed',
		startedAt: failedAt - 90_000,
		finishedAt: failedAt,
		steps: [
			{actionKey: 'show-maintenance-banner', status: 'done', startedAt: failedAt - 90_000, finishedAt: failedAt - 70_000},
			{actionKey: 'copy-serving-database', status: 'done', startedAt: failedAt - 70_000, finishedAt: failedAt - 40_000},
			{actionKey: 'drop-organization-tables', status: 'failed', startedAt: failedAt - 40_000, finishedAt: failedAt, error: 'Lock timeout'},
			{actionKey: 'permissions-group-cleanup', status: 'waiting'},
			{actionKey: 'write-database-name', status: 'waiting'},
		],
	}),
	row({
		_id: 'run-repair' as DB_ActionRun['_id'],
		actionKey: 'repair-access',
		status: 'done',
		startedAt: dec17 - 4_000,
		finishedAt: dec17,
		steps: [
			{actionKey: 'create-acl-group', status: 'done', startedAt: dec17 - 8_000, finishedAt: dec17 - 4_000},
			{actionKey: 'set-permissions', status: 'done', startedAt: dec17 - 4_000, finishedAt: dec17},
		],
	}),
	row({
		_id: 'run-orphan' as DB_ActionRun['_id'],
		actionKey: 'mcp-orphan-service-accounts',
		status: 'done',
		startedAt: dec2 - 8_000,
		finishedAt: dec2,
		steps: [
			{actionKey: 'retire-orphan-accounts', status: 'done', startedAt: dec2 - 8_000, finishedAt: dec2},
		],
	}),
];

const harness = window as Window & {
	TestReady?: boolean;
	TestRuns?: {runs: DB_ActionRun[]};
	TestHoldExecute?: boolean;
	TestPublishRun?: () => void;
	TestRelease?: () => void;
	TestLastExecute?: {key: string; again?: boolean; retry?: boolean};
	TestStopped?: string;
};
harness.TestRuns = {runs};

const actions = [
	{key: 'create-acl-group', label: 'Create ACL group', group: 'Initialization', description: 'Creates the project’s access group if it is missing.', destructive: false},
	{key: 'set-permissions', label: 'Set permissions', group: 'Initialization', description: 'Grants the default roles to the project group.', destructive: true},
	{key: 'seed-defaults', label: 'Seed defaults', group: 'Initialization', description: 'Writes default tags, personas and scopes.', destructive: false},
	{key: 'seed-project-defaults', label: 'Seed project defaults', group: 'Fixtures', description: 'Seed one project.', destructive: false},
	{key: 'show-maintenance-banner', label: 'Show maintenance banner', group: 'Maintenance', description: 'Show the banner.', destructive: false},
	{key: 'copy-serving-database', label: 'Copy serving database', group: 'Maintenance', description: 'Copy the serving database.', destructive: false},
	{key: 'drop-organization-tables', label: 'Drop organization tables', group: 'Maintenance', description: 'Drop organization tables.', destructive: true},
	{key: 'permissions-group-cleanup', label: 'Permissions group member cleanup', group: 'Maintenance', description: 'Clean up group members.', destructive: true},
	{key: 'write-database-name', label: 'Write new database name', group: 'Maintenance', description: 'Write the new database name.', destructive: false},
	{key: 'restamp-nodes', label: 'Restamp nodes', group: 'Knowledge', description: 'Restamp each node.', destructive: true},
	{key: 'retire-orphan-accounts', label: 'Retire orphan accounts', group: 'Maintenance', description: 'Retire accounts with no owner.', destructive: true},
	{
		key: 'prepare-a-project',
		label: 'Prepare a project',
		group: 'Initialization',
		description: 'Create the group, set permissions, then seed defaults.',
		steps: ['create-acl-group', 'set-permissions', 'seed-defaults'],
	},
	{
		key: 'knowledge-access-restamp',
		label: 'Knowledge access restamp',
		group: 'Knowledge',
		description: 'Restamp every knowledge node.',
		destructive: true,
		steps: ['restamp-nodes'],
	},
	{
		key: 'knowledge-forest',
		label: 'Knowledge forest 2026-11',
		group: 'Maintenance',
		description: 'Show the banner, copy the database, drop organization tables, clean up permissions, then write the new database name.',
		destructive: true,
		once: true,
		steps: ['show-maintenance-banner', 'copy-serving-database', 'drop-organization-tables', 'permissions-group-cleanup', 'write-database-name'],
	},
	{
		key: 'repair-access',
		label: 'Repair access',
		group: 'Maintenance',
		description: 'Create the group, then set permissions again.',
		steps: ['create-acl-group', 'set-permissions'],
	},
	{
		key: 'mcp-orphan-service-accounts',
		label: 'MCP orphan service accounts',
		group: 'Maintenance',
		description: 'Retire service accounts that no longer have an owner.',
		destructive: true,
		once: true,
		completedAt: dec2,
		steps: ['retire-orphan-accounts'],
	},
	{
		key: 'seed-a-project',
		label: 'Seed a project',
		group: 'Fixtures',
		description: 'Seed the defaults.',
		steps: ['seed-project-defaults'],
	},
	{
		key: 'name-the-project',
		label: 'Name the project',
		group: 'Fixtures',
		description: 'Name it once.',
		once: true,
		completedAt: 1,
	},
	{
		key: 'name-a-project',
		label: 'Name a project',
		group: 'Fixtures',
		description: 'Name the project.',
		steps: ['name-the-project'],
	},
];

ModuleFE_ActionProcessor.vv1.list = () => ({
	executeSync: async () => actions,
});

ModuleFE_ActionProcessor.vv1.execute = (payload) => ({
	executeSync: () => new Promise<void>(resolve => {
		harness.TestLastExecute = payload;
		if (!harness.TestHoldExecute) {
			resolve();
			return;
		}

		harness.TestPublishRun = () => {
			const startedAt = Date.now();
			harness.TestRuns!.runs = [{
				_id: 'run-held' as DB_ActionRun['_id'],
				_v: '1.0.0',
				__created: startedAt,
				__updated: startedAt,
				actionKey: payload.key,
				status: 'running',
				startedAt,
				steps: [{actionKey: 'seed-project-defaults', status: 'doing', startedAt}],
			}];
		};
		harness.TestRelease = resolve;
	}),
});

ModuleFE_ActionProcessor.vv1.stop = (payload) => ({
	executeSync: async () => {
		harness.TestStopped = payload.key;
		const now = Date.now();
		harness.TestRuns!.runs = harness.TestRuns!.runs.map(run => run.actionKey === payload.key && run.status === 'running'
			? {...run, status: 'stopping', stopAfterStep: true, __updated: now}
			: run);
	},
});

ModuleFE_ActionRun.query = async () => harness.TestRuns?.runs ?? [];

const root = createRoot(document.getElementById('test-root')!);
root.render(<ATS_ActionProcessor canRun={true}/>);

harness.TestReady = true;
