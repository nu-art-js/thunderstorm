/*
 * @nu-art/ts-messaging-frontend - Which cached reactions a refresh or a remove should drop
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import type {DB_MessageReaction} from '@nu-art/ts-messaging-shared';
import type {UniqueId} from '@nu-art/ts-common';

export const callerReaction = (
	cached: readonly DB_MessageReaction[],
	messageId: UniqueId,
	emoji: string,
	accountId: UniqueId,
): DB_MessageReaction | undefined =>
	cached.find(reaction =>
		reaction.messageId === messageId
		&& reaction.emoji === emoji
		&& reaction._auditorId === accountId);

export const reactionsMissingFromResponse = (
	cached: readonly DB_MessageReaction[],
	messageIds: readonly UniqueId[],
	returned: readonly DB_MessageReaction[],
): DB_MessageReaction[] => {
	const requested = new Set(messageIds);
	const kept = new Set(returned.map(reaction => reaction._id));
	return cached.filter(reaction => requested.has(reaction.messageId) && !kept.has(reaction._id));
};
