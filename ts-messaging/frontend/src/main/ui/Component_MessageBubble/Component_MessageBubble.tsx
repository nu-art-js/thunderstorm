import type {ReactNode} from 'react';
import {Button, ComponentSync} from '@nu-art/thunder-widgets';
import type {UniqueId} from '@nu-art/ts-common';
import type {DB_Message, DB_MessageReaction} from '@nu-art/ts-messaging-shared';
import './Component_MessageBubble.scss';

export type ResolveSenderLabel = (accountId: string) => string;

type ReactionGroup = {
	emoji: string;
	count: number;
	viewerSelected: boolean;
};

type Props = {
	message: DB_Message;
	reactions?: DB_MessageReaction[];
	onToggleReaction?: (messageId: string, emoji: string, viewerSelected: boolean) => void | Promise<void>;
	quickReactionEmojis?: string[];
	onReplyClick?: (messageId: string) => void;
	resolveSenderLabel?: ResolveSenderLabel;
	viewerAccountId?: UniqueId;
	body?: ReactNode;
};

type State = {
	message: DB_Message;
	reactions?: DB_MessageReaction[];
	onToggleReaction?: Props['onToggleReaction'];
	quickReactionEmojis?: string[];
	onReplyClick?: Props['onReplyClick'];
	resolveSenderLabel?: ResolveSenderLabel;
	viewerAccountId?: UniqueId;
	body?: ReactNode;
};

export class Component_MessageBubble
	extends ComponentSync<Props, State> {

	protected deriveStateFromProps(nextProps: Props, state: State): State {
		state.message = nextProps.message;
		state.reactions = nextProps.reactions;
		state.onToggleReaction = nextProps.onToggleReaction;
		state.quickReactionEmojis = nextProps.quickReactionEmojis;
		state.onReplyClick = nextProps.onReplyClick;
		state.resolveSenderLabel = nextProps.resolveSenderLabel;
		state.viewerAccountId = nextProps.viewerAccountId;
		state.body = nextProps.body;
		return state;
	}

	private readonly onReply = () => {
		this.state.onReplyClick?.(this.state.message._id);
	};

	private groupReactions(reactions: DB_MessageReaction[] | undefined, viewerAccountId?: UniqueId): ReactionGroup[] {
		if (!reactions?.length)
			return [];

		const byEmoji = new Map<string, ReactionGroup>();
		for (const reaction of reactions) {
			const existing = byEmoji.get(reaction.emoji) ?? {emoji: reaction.emoji, count: 0, viewerSelected: false};
			existing.count += 1;
			if (viewerAccountId && reaction._auditorId === viewerAccountId)
				existing.viewerSelected = true;
			byEmoji.set(reaction.emoji, existing);
		}

		return [...byEmoji.values()];
	}

	private readonly onReactionChip = (emoji: string, viewerSelected: boolean) => () => {
		void this.state.onToggleReaction?.(this.state.message._id, emoji, viewerSelected);
	};

	render() {
		const {message, reactions, quickReactionEmojis, resolveSenderLabel, viewerAccountId} = this.state;
		const reactionGroups = this.groupReactions(reactions, viewerAccountId);
		const quickEmojis = quickReactionEmojis ?? [];
		const mine = !!viewerAccountId && message._auditorId === viewerAccountId;
		const sender = resolveSenderLabel?.(message._auditorId) ?? message._auditorId;
		const timestamp = message.__created
			? new Date(message.__created).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
			: '';

		return (
			<div className={`ts-messaging__row ${mine ? 'mine' : 'theirs'}`}>
				<div className="ts-messaging__bubble">
					<div className="ts-messaging__bubble__header">
						<span className="ts-messaging__bubble__sender">{sender}</span>
						<span className="ts-messaging__bubble__time">{timestamp}</span>
					</div>

					{this.state.body ?? (message.text && <div className="ts-messaging__bubble__text">{message.text}</div>)}

					{message.attachments && message.attachments.length > 0 && (
						<div className="ts-messaging__bubble__attachments">
							{message.attachments.map(ref => (
								<span key={ref.assetId} className="ts-messaging__bubble__attachment">{ref.assetId}</span>
							))}
						</div>
					)}

					{(reactionGroups.length > 0 || (this.state.onToggleReaction && quickEmojis.length > 0)) && (
						<div className="ts-messaging__bubble__reactions">
							{reactionGroups.map(group => (
								<Button
									key={group.emoji}
									variant="text"
									className={`ts-messaging__bubble__reaction${group.viewerSelected ? ' selected' : ''}`}
									aria-label={`${group.emoji} ${group.count}`}
									onClick={this.onReactionChip(group.emoji, group.viewerSelected)}
									disabled={!this.state.onToggleReaction}
								>
									<span className="ts-messaging__bubble__reaction-emoji">{group.emoji}</span>
									<span className="ts-messaging__bubble__reaction-count">{group.count}</span>
								</Button>
							))}
							{this.state.onToggleReaction && quickEmojis.map(emoji => (
								<Button
									key={`quick-${emoji}`}
									variant="text"
									className="ts-messaging__bubble__reaction add"
									aria-label={`React ${emoji}`}
									onClick={this.onReactionChip(emoji, false)}
								>
									<span className="ts-messaging__bubble__reaction-emoji">{emoji}</span>
								</Button>
							))}
						</div>
					)}

					{this.state.onReplyClick && (
						<Button variant="text" className="ts-messaging__bubble__reply-btn" onClick={this.onReply}>
							Reply
						</Button>
					)}
				</div>
			</div>
		);
	}
}
