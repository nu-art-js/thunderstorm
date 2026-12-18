import * as React from 'react';
import {createRoot} from 'react-dom/client';
import '../../../../../widgets/src/main/theme.scss';
import '../../../../../../styles/theme-light/src/main/theme.scss';
import '../../../../../../styles/theme-dark/src/main/theme.scss';
import {ModuleFE_ActionProcessor} from '../../main/ModuleFE_ActionProcessor.js';
import {ModuleFE_ActionRun} from '../../main/_entity/action-run/ModuleFE_ActionRun.js';
import {ATS_ActionProcessor} from '../../main/ATS_ActionProcessor/index.js';

document.documentElement.dataset.theme = 'light';

// App.scss sets this on every element. The card has to wrap prose anyway.
const globalNowrap = document.createElement('style');
globalNowrap.textContent = '* { white-space: nowrap; }';
document.head.appendChild(globalNowrap);

const actions = [
	{
		key: 'setup-project',
		label: 'Setup project',
		group: 'Initialization',
		description: 'Run the project setup graph from the configured roots.',
		destructive: true,
	},
	{
		key: 'knowledge-access-restamp',
		label: 'Knowledge access restamp',
		group: 'Knowledge',
		description: 'Restamp every existing knowledge node with the current structural mint bag, or inherit from parent.',
		destructive: true,
	},
	{
		key: 'knowledge-forest-2026-11',
		label: 'Knowledge forest 2026-11',
		group: 'Maintenance',
		description: 'November 2026 knowledge forest refactor. Show the banner for two minutes, copy the serving database into knowledge-forest-2026-11, drop organization and organization-unit from that database, run the permissions group member cleanup, then write the new database name with the plane still closed.',
		destructive: true,
		once: true,
	},
];

ModuleFE_ActionProcessor.vv1.list = () => ({
	executeSync: async () => actions,
});

ModuleFE_ActionProcessor.vv1.execute = () => ({
	executeSync: async () => undefined,
});

ModuleFE_ActionProcessor.vv1.stop = () => ({
	executeSync: async () => undefined,
});

ModuleFE_ActionRun.query = async () => [];

const root = createRoot(document.getElementById('test-root')!);
root.render(<ATS_ActionProcessor canRun={true}/>);

window.TestReady = true;
