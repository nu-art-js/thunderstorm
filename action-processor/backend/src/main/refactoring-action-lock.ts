/*
 * @nu-art/action-processor-backend — one refactoring action at a time across instances
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {HttpCodes} from '@nu-art/api-types';
import {ActionRunStaleAfterMs} from '@nu-art/action-processor-shared';
import {lockedOperation, ModuleBE_Firebase} from '@nu-art/firebase-backend';

/** Matches the Cloud Run maximum of 60 minutes so a killed action cannot leave the lock held. */
export const RefactoringActionLockTimeoutMs = ActionRunStaleAfterMs;

/** RTDB rejects . # $ [ ] in a path. Example: refactoringActionLockKey('maintenance.set') */
export function refactoringActionLockKey(actionKey: string): string {
	const safeKey = actionKey.replace(/[.#$\[\]]/g, '-');
	return `refactoring-action--${safeKey}`;
}

/**
 * One run of this action at a time, on this instance or another.
 * A process with no Realtime Database URL runs the action with no lock. Tests are that process.
 */
export async function withRefactoringActionLock<T>(actionKey: string, action: () => Promise<T>, busyMessage = 'This action is already in progress'): Promise<T> {
	const databaseURL = ModuleBE_Firebase.createAdminSession().app.options.databaseURL;
	if (!databaseURL)
		return action();

	return lockedOperation(
		refactoringActionLockKey(actionKey),
		RefactoringActionLockTimeoutMs,
		action,
		HttpCodes._4XX.LOCKED(busyMessage),
	);
}
