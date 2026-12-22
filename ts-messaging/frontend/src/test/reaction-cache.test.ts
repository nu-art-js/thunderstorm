/*
 * @nu-art/ts-messaging-frontend - Cache selection for emoji reactions
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import type {DB_MessageReaction} from '@nu-art/ts-messaging-shared';
import {callerReaction, reactionsMissingFromResponse} from '../main/reaction-cache.js';

const reaction = (
	_id: string,
	messageId: string,
	emoji: string,
	accountId: string,
): DB_MessageReaction => ({
	_id,
	messageId,
	topicId: 'topic',
	emoji,
	_auditorId: accountId,
} as DB_MessageReaction);

describe('reaction cache', () => {
	it('drops only the caller reaction when two accounts used the same emoji', () => {
		const cached = [
			reaction('other', 'message', '👍', 'other-account'),
			reaction('mine', 'message', '👍', 'caller'),
		];
		const dropped = callerReaction(cached, 'message', '👍', 'caller');
		if (dropped?._id !== 'mine')
			throw new Error(`Expected the caller row, got ${dropped?._id}`);
	});

	it('drops cached reactions the refresh no longer returns, including an empty list', () => {
		const cached = [
			reaction('kept', 'message', '👍', 'caller'),
			reaction('gone', 'message', '🎉', 'caller'),
			reaction('other-message', 'other', '👍', 'caller'),
		];
		const stale = reactionsMissingFromResponse(cached, ['message'], [cached[0]]);
		const ids = stale.map(item => item._id);
		if (ids.length !== 1 || ids[0] !== 'gone')
			throw new Error(`Expected only gone, got ${ids.join(',')}`);

		const cleared = reactionsMissingFromResponse(cached, ['message'], []);
		const clearedIds = cleared.map(item => item._id).sort();
		if (clearedIds.join(',') !== 'gone,kept')
			throw new Error(`Expected both message rows cleared, got ${clearedIds.join(',')}`);
	});
});
