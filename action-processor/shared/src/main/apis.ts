/*
 * @nu-art/action-processor-shared - Action processor API definitions and types
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ApiDefResolver, BodyApi, HttpMethod, QueryApi} from '@nu-art/api-types';
import {Minute} from '@nu-art/ts-common';

export type Request_ActionToProcess = { key: string; data?: any; again?: boolean; retry?: boolean };
export type Request_ActionToStop = { key: string };
export type ActionMetaData = {
	key: string;
	description: string;
	group: string;
	label?: string;
	destructive?: boolean;
	/** Present when a successful run on this environment is recorded and a later run must pass again. */
	once?: boolean;
	/** Ms epoch of the recorded success. Absent until a one-shot action has succeeded here. */
	completedAt?: number;
	/** Registered action keys, in run order. Absent on a leaf. */
	steps?: string[];
};

export type ApiStruct_ActionProcessing = {
	vv1: {
		execute: BodyApi<void, Request_ActionToProcess>;
		stop: BodyApi<void, Request_ActionToStop>;
		list: QueryApi<ActionMetaData[]>;
	};
};

export const ApiDef_ActionProcessing: ApiDefResolver<ApiStruct_ActionProcessing> = {
	vv1: {
		execute: {method: HttpMethod.POST, path: 'v1/action-processor/execute', timeout: 60 * Minute},
		stop: {method: HttpMethod.POST, path: 'v1/action-processor/stop'},
		list: {method: HttpMethod.GET, path: 'v1/action-processor/list'},
	},
};
