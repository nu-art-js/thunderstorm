import {Button, ComponentSync} from '@nu-art/thunder-widgets';
import type {UniqueId} from '@nu-art/ts-common';
import type {DB_Message, DB_MessageReaction} from '@nu-art/ts-messaging-shared';
import {Component_MessageBubble, type ResolveSenderLabel} from '../Component_MessageBubble/Component_MessageBubble.js';
import './Component_MessageList.scss';

type Props = {
	messages: DB_Message[];
	reactionsByMessageId?: Map<UniqueId, DB_MessageReaction[]>;
	hasMore: boolean;
	onLoadMore?: () => void;
	onToggleReaction?: (messageId: string, emoji: string, viewerSelected: boolean) => void | Promise<void>;
	quickReactionEmojis?: string[];
	onReplyClick?: (messageId: string) => void;
	resolveSenderLabel?: ResolveSenderLabel;
	viewerAccountId?: UniqueId;
};

type State = Props;

export class Component_MessageList
	extends ComponentSync<Props, State> {

	protected deriveStateFromProps(nextProps: Props, state: State): State {
		state.messages = nextProps.messages;
		state.reactionsByMessageId = nextProps.reactionsByMessageId;
		state.hasMore = nextProps.hasMore;
		state.onLoadMore = nextProps.onLoadMore;
		state.onToggleReaction = nextProps.onToggleReaction;
		state.quickReactionEmojis = nextProps.quickReactionEmojis;
		state.onReplyClick = nextProps.onReplyClick;
		state.resolveSenderLabel = nextProps.resolveSenderLabel;
		state.viewerAccountId = nextProps.viewerAccountId;
		return state;
	}

	render() {
		const {
			messages,
			reactionsByMessageId,
			hasMore,
			onLoadMore,
			onToggleReaction,
			quickReactionEmojis,
			onReplyClick,
			resolveSenderLabel,
			viewerAccountId,
		} = this.state;

		return (
			<div className="ts-messaging__list">
				{hasMore && onLoadMore && (
					<Button variant="text" className="ts-messaging__list__load-more" onClick={onLoadMore}>
						Load older messages
					</Button>
				)}

				{messages.map(msg => (
					<Component_MessageBubble
						key={msg._id}
						message={msg}
						reactions={reactionsByMessageId?.get(msg._id)}
						onToggleReaction={onToggleReaction}
						quickReactionEmojis={quickReactionEmojis}
						onReplyClick={onReplyClick}
						resolveSenderLabel={resolveSenderLabel}
						viewerAccountId={viewerAccountId}
					/>
				))}

				{messages.length === 0 && (
					<div className="ts-messaging__list__empty">No messages yet</div>
				)}
			</div>
		);
	}
}
