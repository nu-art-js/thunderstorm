/*
 * @nu-art/action-processor-shared — one ActionRun per refactoring execution
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {DB_Object, DB_ProtoSeed, DB_Prototype, VersionsDeclaration} from '@nu-art/db-api-shared';

export const ActionRun_DbKey = 'action-processor--action-run';
type DBKey = typeof ActionRun_DbKey;

export const ActionRunStatuses = ['running', 'stopping', 'stopped', 'done', 'failed'] as const;
export type ActionRunStatus = typeof ActionRunStatuses[number];

export const ActionRunStepStatuses = ['waiting', 'doing', 'done', 'failed'] as const;
export type ActionRunStepStatus = typeof ActionRunStepStatuses[number];

/** One step inside a flow run. A leaf run has no steps. */
export type ActionRunStep = {
	actionKey: string;
	status: ActionRunStepStatus;
	startedAt?: number;
	finishedAt?: number;
	error?: string;
};

export type DB_ActionRun = DB_Object<DBKey> & {
	actionKey: string;
	status: ActionRunStatus;
	startedAt: number;
	finishedAt?: number;
	/** Set when Stop after this step was requested. The current step finishes, then the run becomes stopped. */
	stopAfterStep?: boolean;
	/** Present on a failed leaf, which has no steps to hang the message on. */
	error?: string;
	steps?: ActionRunStep[];
};

type VersionTypes_ActionRun = {'1.0.0': DB_ActionRun};
type Versions = VersionsDeclaration<['1.0.0'], VersionTypes_ActionRun>;
type Proto = DB_ProtoSeed<DB_ActionRun, DBKey, never, Versions, '_id', {}>;

export type DatabaseDef_ActionRun = DB_Prototype<Proto>;
export type UI_ActionRun = DatabaseDef_ActionRun['uiType'];
