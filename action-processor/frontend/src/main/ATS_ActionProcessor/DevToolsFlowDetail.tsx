/*
 * @nu-art/action-processor-frontend — a flow and its newest run
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {useEffect, useRef, useState} from 'react';
import {
	actionByKey,
	actionTitle,
	alreadyRan,
	chipWord,
	environmentMatches,
	flowDetailStatus,
	flowStepNumber,
	formatDuration,
	formatElapsed,
	stepFlowTags,
	stepRunRequest,
	type DevToolsAction,
	type DevToolsRun,
	type DevToolsRunStep,
} from './dev-tools-model.js';

type Props = {
	action: DevToolsAction;
	actions: DevToolsAction[];
	run?: DevToolsRun;
	runs: DevToolsRun[];
	environment: string;
	canRun: boolean;
	busy: boolean;
	runsPhase: 'loading' | 'ready' | 'error';
	lostAt?: number;
	armed: boolean;
	now: number;
	onRunAll: () => void;
	onRetry: () => void;
	onStop: () => void;
	onRunStep: (stepKey: string, again: boolean) => void;
	onArm: () => void;
	onReload: () => void;
};

export function DevToolsFlowDetail(props: Props) {
	const [confirm, setConfirm] = useState<{title: string; keys: string[]; onConfirm: () => void} | undefined>();
	const [armedStep, setArmedStep] = useState<string | undefined>();
	useEffect(() => setArmedStep(undefined), [props.action.key]);
	const title = actionTitle(props.action);
	const leaf = (props.action.steps ?? []).length === 0;
	const steps = leaf ? [props.action.key] : props.action.steps ?? [];
	const status = props.runsPhase === 'loading'
		? 'Reading run state from the server…'
		: flowDetailStatus(props.action, props.run);
	const failedFromRun = props.run?.steps?.findIndex(step => step.status === 'failed') ?? -1;
	const failedIndex = failedFromRun >= 0 ? failedFromRun : (leaf && props.run?.status === 'failed' ? 0 : -1);
	const ran = alreadyRan(props.action);
	const buttons = props.runsPhase === 'ready' ? headerButtons(props, steps, failedIndex, ran) : [];
	const progress = flowStepNumber(props.run);
	const fraction = !progress ? 0 : props.run?.status === 'done' ? 1 : progress.current / progress.total;

	const start = (keys: string[], onConfirm: () => void) => {
		const removes = keys.filter(key => actionByKey(props.actions, key)?.destructive === true);
		if (removes.length === 0) {
			onConfirm();
			return;
		}

		setConfirm({
			title: leaf ? `Run ${title}?` : keys.length === steps.length ? `Run all ${keys.length} steps of ${title}?` : `Run ${keys.length} ${keys.length === 1 ? 'step' : 'steps'} of ${title}?`,
			keys,
			onConfirm,
		});
	};

	return (
		<div className="dev-tools__detail-column">
			<section className="dev-tools__detail" aria-labelledby="dev-tools-action-title">
				<div className="dev-tools__detail-body">
					<div className="dev-tools__card-head">
						<div className="dev-tools__card-titles">
							<h2 id="dev-tools-action-title" className="dev-tools__name">{title}</h2>
							<p className="dev-tools__card-meta">
								<span>{props.action.group}</span>
								<span> · {steps.length} {steps.length === 1 ? 'step' : 'steps'} · </span>
								<span className={statusClass(props.run?.status)} role="status">{status}</span>
								{props.action.once && <span className="dev-tools__pill dev-tools__pill--once">One-off</span>}
							</p>
						</div>
						<div className="dev-tools__run-row">
							{buttons.map(button => (
								<button
									key={button.label}
									type="button"
									className={button.primary ? 'dev-tools__run' : 'dev-tools__enable'}
									disabled={button.disabled}
									onClick={() => {
										if (button.kind === 'stop') {
											props.onStop();
											return;
										}
										if (button.kind === 'arm') {
											props.onArm();
											return;
										}
										start(button.keys, button.run);
									}}
								>
									{button.kind !== 'arm' && button.kind !== 'stop' && <PlayIcon/>}
									{button.label}
								</button>
							))}
						</div>
					</div>
					{progress && (
						<div className="dev-tools__progress" aria-hidden="true">
							<span style={{width: `${Math.round(fraction * 100)}%`}}/>
						</div>
					)}
					{props.lostAt !== undefined && (
						<p className="dev-tools__lost" role="status">
							Lost contact. Showing state from {clock(props.lostAt)}.
							<button type="button" className="dev-tools__enable" onClick={props.onReload}>Retry</button>
						</p>
					)}
					{props.runsPhase === 'error' && props.lostAt === undefined && (
						<p className="dev-tools__lost" role="alert">
							The run state could not be read.
							<button type="button" className="dev-tools__enable" onClick={props.onReload}>Retry</button>
						</p>
					)}
					{!props.canRun && <p className="dev-tools__note">Running an action requires developer:run-actions.</p>}
				{props.runsPhase !== 'loading' && (
					<ol className="dev-tools__steps">
						{steps.map((stepKey, index) => {
							const declared = actionByKey(props.actions, stepKey);
							const recorded = props.run?.steps?.[index];
							const stepStatus = recorded?.status ?? (leaf ? runAsStepStatus(props.run) : 'waiting');
							const stepName = declared ? actionTitle(declared) : stepKey;
							const request = stepRunRequest(declared, armedStep === stepKey || (leaf && props.armed));
							const tags = stepFlowTags(stepKey, props.action.key, props.actions, props.runs);
							return (
								<li key={`${stepKey}-${index}`} className="dev-tools__step">
									<span className={stepIndexClass(stepStatus)}>{index + 1}</span>
									<div className="dev-tools__step-text">
										<div className="dev-tools__step-line">
											<CopyStepName name={stepName}/>
											<span className="dev-tools__step-name">{stepName}</span>
											{tags.map(tag => <span key={tag} className="dev-tools__share">{tag}</span>)}
										</div>
										{declared?.description && <p className="dev-tools__step-desc">{declared.description}</p>}
										{stepStatus === 'failed' && recorded?.error && <p className="dev-tools__step-error">{recorded.error}</p>}
										{!request && props.canRun && !props.busy && props.runsPhase === 'ready' && (
											<button type="button" className="dev-tools__enable" onClick={() => setArmedStep(stepKey)}>
												Enable another run
											</button>
										)}
									</div>
									<StepChip status={stepStatus} recorded={recorded} now={props.now}/>
									<button
										type="button"
										className="dev-tools__icon-button"
										aria-label={request ? `Run only ${stepName}` : 'Already run'}
										disabled={!props.canRun || props.busy || props.runsPhase !== 'ready' || !request}
										onClick={() => {
											if (!request)
												return;

											start([stepKey], () => props.onRunStep(stepKey, request.again === true));
										}}
									>
										<PlayIcon/>
									</button>
								</li>
							);
						})}
					</ol>
				)}
				</div>
			</section>
			{confirm && (
				<ConfirmRun
					title={confirm.title}
					environment={props.environment}
					token={title}
					leaf={leaf}
					once={props.action.once === true}
					steps={confirm.keys.map(key => ({
						name: actionTitle(actionByKey(props.actions, key) ?? {key, description: '', group: ''}),
						destructive: actionByKey(props.actions, key)?.destructive === true,
					}))}
					onCancel={() => setConfirm(undefined)}
					onConfirm={() => {
						const run = confirm.onConfirm;
						setConfirm(undefined);
						run();
					}}
				/>
			)}
		</div>
	);
}

function headerButtons(props: Props, steps: string[], failedIndex: number, ran: boolean): HeaderButton[] {
	const disabled = !props.canRun || props.busy;
	const status = props.run?.status;
	if (status === 'stopping')
		return [];

	if (status === 'running') {
		return [{
			kind: 'stop',
			label: 'Stop after this step',
			disabled: !props.canRun,
			primary: false,
			keys: [],
			run: () => {},
		}, {
			kind: 'all',
			label: 'Run all',
			disabled: true,
			primary: true,
			keys: steps,
			run: props.onRunAll,
		}];
	}

	if (status === 'failed' && failedIndex >= 0) {
		const rest = steps.slice(failedIndex);
		return [{
			kind: 'retry',
			label: `Retry step ${failedIndex + 1}`,
			disabled,
			primary: true,
			keys: rest,
			run: props.onRetry,
		}, {
			kind: 'all',
			label: 'Run all from start',
			disabled,
			primary: false,
			keys: steps,
			run: props.onRunAll,
		}];
	}

	if (ran && !props.armed) {
		return [{
			kind: 'arm',
			label: 'Enable another run',
			disabled: !props.canRun || props.busy,
			primary: false,
			keys: [],
			run: () => {},
		}, {
			kind: 'all',
			label: 'Already run',
			disabled: true,
			primary: true,
			keys: steps,
			run: props.onRunAll,
		}];
	}

	return [{
		kind: 'all',
		label: 'Run all',
		disabled,
		primary: true,
		keys: steps,
		run: props.onRunAll,
	}];
}

function runAsStepStatus(run: DevToolsRun | undefined): DevToolsRunStep['status'] {
	if (run?.status === 'running' || run?.status === 'stopping')
		return 'doing';

	if (run?.status === 'done')
		return 'done';

	if (run?.status === 'failed')
		return 'failed';

	return 'waiting';
}

type HeaderButton = {
	kind: 'all' | 'retry' | 'stop' | 'arm';
	label: string;
	disabled: boolean;
	primary: boolean;
	keys: string[];
	run: () => void;
};

function stepIndexClass(status: DevToolsRunStep['status']): string {
	const tone = status === 'doing' || status === 'done' || status === 'failed' ? ` dev-tools__step-index--${status}` : '';
	return `dev-tools__step-index${tone}`;
}

function StepChip(props: {status: DevToolsRunStep['status']; recorded?: DevToolsRunStep; now: number}) {
	const timing = chipTiming(props.status, props.recorded, props.now);
	return (
		<span className="dev-tools__step-aside">
			<span className={`dev-tools__chip dev-tools__chip--${props.status}`}>
				<ChipIcon status={props.status}/>
				{chipWord(props.status)}
			</span>
			{timing && <span className="dev-tools__chip-time">{timing}</span>}
		</span>
	);
}

function chipTiming(status: DevToolsRunStep['status'], recorded: DevToolsRunStep | undefined, now: number): string | undefined {
	if (status === 'doing' && recorded?.startedAt !== undefined)
		return formatElapsed(now - recorded.startedAt);

	if ((status === 'done' || status === 'failed') && recorded?.startedAt !== undefined && recorded.finishedAt !== undefined)
		return formatDuration(recorded.finishedAt - recorded.startedAt);

	return undefined;
}

function ConfirmRun(props: {
	title: string;
	environment: string;
	token: string;
	leaf: boolean;
	once: boolean;
	steps: {name: string; destructive: boolean}[];
	onCancel: () => void;
	onConfirm: () => void;
}) {
	const [typed, setTyped] = useState('');
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		input.current?.focus();
	}, []);
	const ready = environmentMatches(props.token, typed);
	const count = props.steps.length;

	return (
		<div className="dev-tools__confirm-overlay" role="presentation" onClick={props.onCancel}>
			<div
				className="dev-tools__confirm-dialog"
				role="dialog"
				aria-labelledby="dev-tools-confirm-title"
				onClick={event => event.stopPropagation()}
			>
				<div className="dev-tools__confirm-body">
					<h3 id="dev-tools-confirm-title" className="dev-tools__confirm-title">{props.title}</h3>
					<p className="dev-tools__note">
						On <span className="dev-tools__env">{props.environment}</span>. {props.leaf
							? 'The server runs this action. You can close this tab while it runs.'
							: 'The server runs them in order and stops at the first failure. You can close this tab while it runs.'}
					</p>
					<ol className="dev-tools__confirm-steps">
						{props.steps.map((step, index) => (
							<li key={step.name}>
								<CopyStepName name={step.name} onCopied={() => input.current?.focus()}/>
								<span className="dev-tools__confirm-step-index">{index + 1}</span>
								<span className="dev-tools__confirm-step-name">{step.name}</span>
								{step.destructive && (
									<span className="dev-tools__confirm-removes">
										<WarningGlyph/>
										Removes data
									</span>
								)}
							</li>
						))}
					</ol>
					<div className="dev-tools__confirm-label">
						<CopyStepName name={props.token} onCopied={() => input.current?.focus()}/>
						<label htmlFor="dev-tools-environment">Type</label>
						<code className="dev-tools__code">{props.token}</code>
						<label htmlFor="dev-tools-environment">to confirm</label>
					</div>
					<input
						ref={input}
						id="dev-tools-environment"
						className="dev-tools__confirm-input"
						aria-label={`Type ${props.token} to confirm`}
						value={typed}
						autoComplete="off"
						onChange={event => setTyped(event.target.value)}
					/>
					{props.once && (
						<p className="dev-tools__confirm-once">One-off: after it finishes, this {props.leaf ? 'action' : 'flow'} is marked done for this environment.</p>
					)}
				</div>
				<div className="dev-tools__confirm-actions">
					<button type="button" className="dev-tools__enable" onClick={props.onCancel}>Cancel</button>
					<button type="button" className="dev-tools__run dev-tools__run--danger" disabled={!ready} onClick={props.onConfirm}>
						Run {count} {count === 1 ? 'step' : 'steps'}
					</button>
				</div>
			</div>
		</div>
	);
}

function CopyStepName(props: {name: string; onCopied?: () => void}) {
	const [copied, setCopied] = useState(false);
	const timer = useRef<number | undefined>(undefined);
	useEffect(() => () => window.clearTimeout(timer.current), []);

	return (
		<button
			type="button"
			className={copied ? 'dev-tools__copy dev-tools__copy--done' : 'dev-tools__copy'}
			aria-label={copied ? `Copied ${props.name}` : `Copy ${props.name}`}
			title={copied ? 'Copied' : 'Copy'}
			onClick={async event => {
				event.stopPropagation();
				try {
					await navigator.clipboard.writeText(props.name);
				} catch {
					return;
				}
				setCopied(true);
				window.clearTimeout(timer.current);
				timer.current = window.setTimeout(() => setCopied(false), 1500);
				props.onCopied?.();
			}}
		>
			<span className="dev-tools__copy-glyph" aria-hidden="true"/>
		</button>
	);
}

function WarningGlyph() {
	return (
		<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
			<path d="M12 4l9 16H3z"/>
			<path d="M12 10v4"/>
		</svg>
	);
}

function statusClass(status: DevToolsRun['status'] | undefined): string {
	if (status === 'running' || status === 'stopping')
		return 'dev-tools__flow-status dev-tools__flow-status--running';

	if (status === 'failed')
		return 'dev-tools__flow-status dev-tools__flow-status--failed';

	if (status === 'done')
		return 'dev-tools__flow-status dev-tools__flow-status--done';

	return 'dev-tools__flow-status';
}

function clock(ms: number): string {
	const date = new Date(ms);
	const hours = String(date.getHours()).padStart(2, '0');
	const minutes = String(date.getMinutes()).padStart(2, '0');
	const seconds = String(date.getSeconds()).padStart(2, '0');
	return `${hours}:${minutes}:${seconds}`;
}

function PlayIcon() {
	return (
		<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
			<path d="M7 5v14l12-7z"/>
		</svg>
	);
}

function ChipIcon(props: {status: DevToolsRunStep['status']}) {
	if (props.status === 'done') {
		return (
			<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true">
				<path d="M5 12l5 5L20 7"/>
			</svg>
		);
	}
	if (props.status === 'failed') {
		return (
			<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true">
				<path d="M6 6l12 12M18 6L6 18"/>
			</svg>
		);
	}
	if (props.status === 'doing') {
		return (
			<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
				<circle cx="12" cy="12" r="5"/>
			</svg>
		);
	}
	return (
		<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
			<circle cx="12" cy="12" r="7"/>
		</svg>
	);
}
