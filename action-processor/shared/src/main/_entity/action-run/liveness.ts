/*
 * @nu-art/action-processor-shared — when a running ActionRun is still alive
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {Minute} from '@nu-art/ts-common';

/**
 * Same window as the refactoring lock.
 * A running row that has not been written in this long belongs to a process that is gone.
 * Example: actionRunIsLive({status: 'running', __updated: Date.now() - ActionRunStaleAfterMs - 1}) is false.
 */
export const ActionRunStaleAfterMs = 60 * Minute;

export function actionRunIsLive(run: {status: string; __updated: number}, now = Date.now()): boolean {
	if (run.status !== 'running' && run.status !== 'stopping')
		return false;

	return now - run.__updated < ActionRunStaleAfterMs;
}
