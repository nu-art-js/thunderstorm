/*
 * @nu-art/ts-messaging-frontend - Reaction chip page
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {Thunder} from '@nu-art/thunder-core';

new Thunder({});

import * as React from 'react';
import {createRoot} from 'react-dom/client';
import type {DB_Message, DB_MessageReaction} from '@nu-art/ts-messaging-shared';
import {Component_MessageBubble} from '../../main/ui/Component_MessageBubble/Component_MessageBubble.js';
import '../../main/ui/Component_MessageBubble/Component_MessageBubble.scss';
import '../../../../../widgets/src/main/theme.scss';

const viewerId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const authorId = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const messageId = 'cccccccccccccccccccccccccccccccc';
const topicId = 'dddddddddddddddddddddddddddddddd';
const created = Date.UTC(2026, 11, 16, 12, 0, 0);

const message = {
	_id: messageId,
	_v: '1.0.0',
	__created: created,
	__updated: created,
	topicId,
	text: 'React to this',
	_auditorId: authorId,
} as DB_Message;

let nextId = 0;

function reaction(emoji: string, accountId: string): DB_MessageReaction {
	nextId += 1;
	return {
		_id: nextId.toString(16).padStart(32, 'e'),
		_v: '1.0.0',
		__created: created,
		__updated: created,
		messageId,
		topicId,
		emoji,
		_auditorId: accountId,
	} as DB_MessageReaction;
}

function ReactionPage() {
	const [reactions, setReactions] = React.useState<DB_MessageReaction[]>([reaction('✨', authorId)]);

	return (
		<div className="reaction-page">
			<h1>Message</h1>
			<Component_MessageBubble
				message={message}
				reactions={reactions}
				viewerAccountId={viewerId}
				quickReactionEmojis={['👍']}
				resolveSenderLabel={() => 'Ada'}
				onToggleReaction={(_messageId, emoji, viewerSelected) => {
					setReactions(current => {
						if (viewerSelected)
							return current.filter(item => !(item.emoji === emoji && item._auditorId === viewerId));

						return [...current, reaction(emoji, viewerId)];
					});
				}}
			/>
		</div>
	);
}

createRoot(document.getElementById('test-root')!).render(<ReactionPage/>);

window.TestReady = true;
