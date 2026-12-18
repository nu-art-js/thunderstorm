/*
 * @nu-art/action-processor-frontend - Dev Tools screen
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {useEffect, useRef, useState} from 'react';
import {actionRunIsLive, type ActionMetaData, type DB_ActionRun} from '@nu-art/action-processor-shared';
import {ModuleFE_ActionProcessor} from '../ModuleFE_ActionProcessor.js';
import {ModuleFE_ActionRun} from '../_entity/action-run/ModuleFE_ActionRun.js';
import {DevToolsActionDetail, type DevToolsLogLine} from './DevToolsActionDetail.js';
import {DevToolsActionList} from './DevToolsActionList.js';
import {DevToolsFlowDetail} from './DevToolsFlowDetail.js';
import {
	actionTitle,
	alreadyRan,
	browserSelectionStore,
	clearStoredSelection,
	errorText,
	filterDevToolsActions,
	displayedRun,
	flowListStatus,
	flowStepNumber,
	formatClock,
	formatDuration,
	groupDevToolsActions,
	newestRun,
	readStoredSelection,
	resolveSelectedAction,
	runEnabled,
	runInProgress,
	writeStoredSelection,
	type DevToolsAction,
	type DevToolsRun,
} from './dev-tools-model.js';
import './ATS_ActionProcessor.scss';

function readActions(rows: ActionMetaData[]): DevToolsAction[] {
	return rows.map(row => {
		const extra = row as DevToolsAction;
		return {
			key: row.key,
			description: row.description,
			group: row.group,
			label: extra.label,
			destructive: extra.destructive === true,
			once: extra.once === true ? true : undefined,
			completedAt: typeof extra.completedAt === 'number' ? extra.completedAt : undefined,
			steps: Array.isArray(extra.steps) ? extra.steps.filter(step => typeof step === 'string') : undefined,
		};
	});
}

export function ATS_ActionProcessor(props: {canRun?: boolean}) {
	const canRun = props.canRun !== false;
	const [actions, setActions] = useState<DevToolsAction[]>([]);
	const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
	const [loadError, setLoadError] = useState<string | undefined>();
	const [query, setQuery] = useState('');
	const [destructiveOnly, setDestructiveOnly] = useState(false);
	const [hideRan, setHideRan] = useState(false);
	const [armedKey, setArmedKey] = useState<string | undefined>();
	const [selectedKey, setSelectedKey] = useState<string | undefined>(() => readStoredSelection(browserSelectionStore()));
	const [confirm, setConfirm] = useState('');
	const [runningKey, setRunningKey] = useState<string | undefined>();
	const [lastRuns, setLastRuns] = useState<Record<string, string>>({});
	const [log, setLog] = useState<DevToolsLogLine[]>([]);
	const [runs, setRuns] = useState<DB_ActionRun[]>([]);
	const [runsPhase, setRunsPhase] = useState<'loading' | 'ready' | 'error'>('loading');
	const [lostAt, setLostAt] = useState<number | undefined>();
	const [now, setNow] = useState(() => Date.now());
	const lastRead = useRef<number | undefined>(undefined);
	const watchRuns = useRef(false);
	const pendingRuns = useRef(new Set<string>());
	const [pendingCount, setPendingCount] = useState(0);

	useEffect(() => {
		let live = true;
		ModuleFE_ActionProcessor.vv1.list({}).executeSync()
			.then(rows => {
				if (!live)
					return;

				if (!Array.isArray(rows))
					throw new Error('The action list response was not a list.');

				setActions(readActions(rows));
				setPhase('ready');
			})
			.catch((error: unknown) => {
				if (!live)
					return;

				setActions([]);
				setLoadError(errorText(error, 'The action list failed.'));
				setPhase('error');
			});
		return () => {
			live = false;
		};
	}, []);

	const loadRuns = () => {
		ModuleFE_ActionRun.query({where: {}})
			.then(rows => {
				if (!Array.isArray(rows))
					throw new Error('The run list response was not a list.');

				setRuns(rows);
				setRunsPhase('ready');
				setLostAt(undefined);
				lastRead.current = Date.now();
				watchRuns.current = runInProgress(rows) || pendingRuns.current.size > 0;
			})
			.catch(() => {
				if (lastRead.current !== undefined) {
					setLostAt(lastRead.current);
					return;
				}

				setRunsPhase('error');
			});
	};

	useEffect(() => {
		loadRuns();
		const timer = window.setInterval(() => {
			if (watchRuns.current)
				loadRuns();
		}, 1000);
		const clock = window.setInterval(() => {
			if (watchRuns.current)
				setNow(Date.now());
		}, 1000);
		return () => {
			window.clearInterval(timer);
			window.clearInterval(clock);
		};
	}, []);

	const listed = actions.filter(action => {
		if (action.steps?.length)
			return true;

		return !actions.some(other => other.steps?.includes(action.key));
	});
	const visible = filterDevToolsActions(listed, query, destructiveOnly, hideRan);
	const groups = groupDevToolsActions(visible);
	const selected = resolveSelectedAction(listed, visible, selectedKey);
	const busy = runInProgress(runs) || pendingCount > 0;
	const running = selected !== undefined && (runningKey === selected.key || busy);
	const armed = selected !== undefined && armedKey === selected.key;
	const runIsEnabled = runEnabled({canRun, running, action: selected, confirm, armed});
	const environment = typeof window === 'undefined' ? '' : window.location.host;
	const selectedRun = displayedRun(selected ? newestRun(runs, selected.key) as DevToolsRun | undefined : undefined, now);
	const otherRun = runs.find(run => run.actionKey !== selected?.key && actionRunIsLive({status: run.status, __updated: run.__updated ?? now}, now));
	const otherAction = otherRun ? actions.find(action => action.key === otherRun.actionKey) : undefined;
	const otherProgress = flowStepNumber(otherRun as DevToolsRun | undefined);
	const strip = otherAction && otherProgress
		? `${actionTitle(otherAction)} is ${otherRun?.status === 'stopping' ? 'stopping' : 'running'} · step ${otherProgress.current} of ${otherProgress.total}`
		: undefined;

	const runKey = (key: string, body: {again?: boolean; retry?: boolean}) => {
		pendingRuns.current.add(key);
		setPendingCount(pendingRuns.current.size);
		watchRuns.current = true;
		void ModuleFE_ActionProcessor.vv1.execute({key, ...body}).executeSync()
			.catch((error: unknown) => {
				const clock = formatClock(new Date());
				setLog(prev => [{
					time: clock,
					ok: false,
					name: key,
					detail: errorText(error, 'The action failed.'),
					took: '',
				}, ...prev]);
			})
			.finally(() => {
				pendingRuns.current.delete(key);
				setPendingCount(pendingRuns.current.size);
				loadRuns();
			});
		loadRuns();
	};

	useEffect(() => {
		setConfirm('');
		setArmedKey(undefined);
	}, [selected?.key]);

	useEffect(() => {
		if (phase !== 'ready' || !selectedKey)
			return;

		if (actions.some(action => action.key === selectedKey))
			return;

		setSelectedKey(undefined);
		clearStoredSelection(browserSelectionStore());
	}, [phase, actions, selectedKey]);

	const onSelect = (key: string) => {
		setSelectedKey(key);
		writeStoredSelection(browserSelectionStore(), key);
	};

	const onRun = () => {
		if (!selected || !runEnabled({canRun, running, action: selected, confirm, armed: armedKey === selected.key}))
			return;

		const action = selected;
		const key = action.key;
		const again = alreadyRan(action);
		const started = Date.now();
		setRunningKey(key);
		void ModuleFE_ActionProcessor.vv1.execute(again ? {key, again: true} : {key}).executeSync()
			.then(() => {
				const clock = formatClock(new Date());
				const took = formatDuration(Date.now() - started);
				setLastRuns(prev => ({...prev, [key]: clock}));
				setLog(prev => [{time: clock, ok: true, name: actionTitle(action), took}, ...prev]);
				setConfirm('');
				setArmedKey(current => current === key ? undefined : current);
				if (action.once)
					setActions(prev => prev.map(row => row.key === key ? {...row, once: true, completedAt: Date.now()} : row));
			})
			.catch((error: unknown) => {
				const clock = formatClock(new Date());
				const took = formatDuration(Date.now() - started);
				setLog(prev => [{
					time: clock,
					ok: false,
					name: actionTitle(action),
					detail: errorText(error, 'The action failed.'),
					took,
				}, ...prev]);
			})
			.finally(() => {
				setRunningKey(current => current === key ? undefined : current);
			});
	};

	return (
		<div className="dev-tools" id="dev-tools">
			<header className="dev-tools__header">
				<div className="dev-tools__header-copy">
					<span className="dev-tools__crumb">Dev tools › Backend</span>
					<h1 className="dev-tools__title">Refactoring Actions</h1>
					<p className="dev-tools__lede">Flows run on the server. Closing this tab does not stop a run.</p>
				</div>
				{environment && <span className="dev-tools__env-pill">{environment}</span>}
			</header>
			{phase === 'loading' && <p className="dev-tools__empty">Loading actions.</p>}
			{phase === 'error' && <p className="dev-tools__empty" role="alert">{loadError}</p>}
			{phase === 'ready' && (
				<div className="dev-tools__body">
					{strip && <p className="dev-tools__strip" role="status">{strip}</p>}
					<DevToolsActionList
						total={listed.length}
						query={query}
						destructiveOnly={destructiveOnly}
						hideRan={hideRan}
						groups={groups}
						selectedKey={selected?.key}
						statusFor={action => flowListStatus(action, displayedRun(newestRun(runs, action.key) as DevToolsRun | undefined, now))}
						onQuery={setQuery}
						onDestructiveOnly={setDestructiveOnly}
						onHideRan={setHideRan}
						onSelect={onSelect}
					/>
					{selected?.steps ? (
						<DevToolsFlowDetail
							action={selected}
							actions={actions}
							run={selectedRun}
							runs={runs as DevToolsRun[]}
							environment={environment}
							canRun={canRun}
							busy={busy}
							runsPhase={runsPhase}
							lostAt={lostAt}
							armed={armed}
							now={now}
							onRunAll={() => runKey(selected.key, alreadyRan(selected) ? {again: true} : {})}
							onRetry={() => runKey(selected.key, {retry: true})}
							onStop={() => {
								void ModuleFE_ActionProcessor.vv1.stop({key: selected.key}).executeSync().then(() => loadRuns()).catch(() => loadRuns());
							}}
							onRunStep={(stepKey, again) => runKey(stepKey, again ? {again: true} : {})}
							onArm={() => setArmedKey(selected.key)}
							onReload={loadRuns}
						/>
					) : (
					<DevToolsActionDetail
						action={selected}
						environment={environment}
						lastRun={selected ? lastRuns[selected.key] : undefined}
						canRun={canRun}
						running={running}
						armed={armed}
						confirm={confirm}
						runIsEnabled={runIsEnabled}
						log={log}
						emptyLabel={listed.length === 0 ? 'The catalog is empty.' : 'No actions match this search.'}
						onConfirm={setConfirm}
						onArm={() => {
							if (selected)
								setArmedKey(selected.key);
						}}
						onRun={onRun}
						onClearLog={() => setLog([])}
					/>
					)}
				</div>
			)}
		</div>
	);
}
