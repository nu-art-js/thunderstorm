import {createRef, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode} from 'react';
import {Button, ComponentSync} from '@nu-art/thunder-widgets';
import type {UniqueId} from '@nu-art/ts-common';
import type {DB_Message, DB_MessageReaction} from '@nu-art/ts-messaging-shared';
import {isEmojiToken, readRecentEmojis, rememberEmoji, writeRecentEmojis} from '../../recent-emojis.js';
import {Icon_AddEmoji, Icon_Copy, Icon_Reply} from './message-action-icons.js';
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
	onOpenAttachment?: (assetId: string) => void | Promise<void>;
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
	onOpenAttachment?: Props['onOpenAttachment'];
	resolveSenderLabel?: ResolveSenderLabel;
	viewerAccountId?: UniqueId;
	body?: ReactNode;
	actionsOpen: boolean;
	addingEmoji: boolean;
	emojiDraft: string;
	recentEmojis: string[];
};

export class Component_MessageBubble
	extends ComponentSync<Props, State> {

	private readonly rowRef = createRef<HTMLDivElement>();
	private readonly menuRef = createRef<HTMLDivElement>();
	private readonly draftRef = createRef<HTMLInputElement>();
	private pointerInside = false;

	protected deriveStateFromProps(nextProps: Props, state: State): State {
		const messageChanged = state.message?._id !== nextProps.message._id;
		state.message = nextProps.message;
		state.reactions = nextProps.reactions;
		state.onToggleReaction = nextProps.onToggleReaction;
		state.quickReactionEmojis = nextProps.quickReactionEmojis;
		state.onReplyClick = nextProps.onReplyClick;
		state.onOpenAttachment = nextProps.onOpenAttachment;
		state.resolveSenderLabel = nextProps.resolveSenderLabel;
		state.viewerAccountId = nextProps.viewerAccountId;
		state.body = nextProps.body;
		state.actionsOpen = messageChanged ? false : state.actionsOpen ?? false;
		state.addingEmoji = messageChanged ? false : state.addingEmoji ?? false;
		state.emojiDraft = messageChanged ? '' : state.emojiDraft ?? '';
		state.recentEmojis ??= [];
		return state;
	}

	componentDidMount() {
		window.addEventListener('keydown', this.onWindowKey);
		window.addEventListener('pointerdown', this.onWindowPointerDown);
		window.addEventListener('resize', this.placeMenu);
	}

	componentWillUnmount() {
		window.removeEventListener('keydown', this.onWindowKey);
		window.removeEventListener('pointerdown', this.onWindowPointerDown);
		window.removeEventListener('resize', this.placeMenu);
	}

	componentDidUpdate(_prevProps: Props, prevState: State) {
		if (this.state.actionsOpen)
			this.placeMenu();
		if (this.state.addingEmoji && !prevState.addingEmoji)
			this.draftRef.current?.focus();
	}

	private readonly onReply = () => {
		this.state.onReplyClick?.(this.state.message._id);
		this.closeActions();
	};

	private readonly openActions = () => {
		if (this.state.actionsOpen)
			return;

		this.setState({
			actionsOpen: true,
			addingEmoji: false,
			emojiDraft: '',
			recentEmojis: readRecentEmojis(this.state.viewerAccountId),
		});
	};

	private readonly closeActions = () => {
		if (!this.state.actionsOpen)
			return;

		this.setState({actionsOpen: false, addingEmoji: false, emojiDraft: ''});
	};

	private readonly onWindowKey = (event: KeyboardEvent) => {
		if (event.key === 'Escape')
			this.closeActions();
		if (event.key === 'Shift' && this.pointerInside)
			this.openActions();
	};

	private readonly onWindowPointerDown = (event: PointerEvent) => {
		if (!this.state.actionsOpen)
			return;

		const target = event.target;
		if (!(target instanceof Node))
			return;
		if (this.rowRef.current?.contains(target) || this.menuRef.current?.contains(target))
			return;

		this.closeActions();
	};

	private readonly onPointerEnter = (event: ReactPointerEvent<HTMLDivElement>) => {
		this.pointerInside = true;
		if (event.shiftKey)
			this.openActions();
	};

	private readonly onPointerLeave = () => {
		this.pointerInside = false;
	};

	private readonly onContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
		event.preventDefault();
		this.openActions();
	};

	private readonly placeMenu = () => {
		const row = this.rowRef.current;
		const menu = this.menuRef.current;
		if (!row || !menu)
			return;

		const rect = row.getBoundingClientRect();
		const menuRect = menu.getBoundingClientRect();
		const gap = 8;
		let top = rect.top - menuRect.height - gap;
		if (top < gap)
			top = Math.min(rect.bottom + gap, window.innerHeight - menuRect.height - gap);
		const mine = !!this.state.viewerAccountId && this.state.message._auditorId === this.state.viewerAccountId;
		let left = mine ? rect.right - menuRect.width : rect.left;
		left = Math.max(gap, Math.min(left, window.innerWidth - menuRect.width - gap));
		menu.style.top = `${top}px`;
		menu.style.left = `${left}px`;
	};

	private remember(emoji: string) {
		const recentEmojis = rememberEmoji(readRecentEmojis(this.state.viewerAccountId), emoji);
		writeRecentEmojis(this.state.viewerAccountId, recentEmojis);
		this.setState({recentEmojis});
	}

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
		if (!viewerSelected)
			this.remember(emoji);
		void this.state.onToggleReaction?.(this.state.message._id, emoji, viewerSelected);
	};

	private readonly onSuggest = (emoji: string) => () => {
		const selected = this.groupReactions(this.state.reactions, this.state.viewerAccountId)
			.some(group => group.emoji === emoji && group.viewerSelected);
		if (!selected)
			this.remember(emoji);
		void this.state.onToggleReaction?.(this.state.message._id, emoji, selected);
		this.closeActions();
	};

	private readonly onStartAdd = () => {
		this.setState({addingEmoji: true, emojiDraft: ''});
	};

	private readonly onDraftChange = (event: ChangeEvent<HTMLInputElement>) => {
		this.setState({emojiDraft: event.target.value});
	};

	private readonly onDraftKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			this.commitDraft();
		}
	};

	private readonly commitDraft = () => {
		const emoji = this.state.emojiDraft.trim();
		if (!isEmojiToken(emoji))
			return;

		this.remember(emoji);
		void this.state.onToggleReaction?.(this.state.message._id, emoji, false);
		this.closeActions();
	};

	private readonly onCopy = () => {
		const text = this.state.message.text ?? '';
		void navigator.clipboard?.writeText(text).catch(() => undefined);
		this.closeActions();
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
			<div
				ref={this.rowRef}
				className={`ts-messaging__row ${mine ? 'mine' : 'theirs'}`}
				onPointerEnter={this.onPointerEnter}
				onPointerLeave={this.onPointerLeave}
				onContextMenu={this.onContextMenu}
			>
				<div className="ts-messaging__bubble">
					<div className="ts-messaging__bubble__header">
						<span className="ts-messaging__bubble__sender">{sender}</span>
						<span className="ts-messaging__bubble__time">{timestamp}</span>
					</div>

					{this.state.body ?? (message.text && <div className="ts-messaging__bubble__text">{message.text}</div>)}

					{message.attachments && message.attachments.length > 0 && (
						<div className="ts-messaging__bubble__attachments">
							{message.attachments.map(ref => (
								<button
									key={ref.assetId}
									type="button"
									className="ts-messaging__bubble__attachment"
									aria-label="Open file"
									title="Open file"
									onClick={() => void this.state.onOpenAttachment?.(ref.assetId)}
								>
									File
								</button>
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

				</div>
				{this.state.actionsOpen && this.renderActions(mine)}
			</div>
		);
	}

	private renderActions(mine: boolean) {
		const {recentEmojis, addingEmoji, emojiDraft} = this.state;
		return <div
			ref={this.menuRef}
			className={`ts-messaging__actions ${mine ? 'mine' : 'theirs'}`}
			role="toolbar"
			aria-label="Message actions"
		>
			{recentEmojis.map(emoji => (
				<Button
					key={emoji}
					variant="text"
					className="ts-messaging__actions__emoji"
					aria-label={emoji}
					onClick={this.onSuggest(emoji)}
				>
					{emoji}
				</Button>
			))}
			{recentEmojis.length > 0 && <span className="ts-messaging__actions__divider"/>}
			{addingEmoji
				? <input
					ref={this.draftRef}
					className="ts-messaging__actions__draft"
					aria-label="Emoji"
					value={emojiDraft}
					onChange={this.onDraftChange}
					onKeyDown={this.onDraftKey}
				/>
				: <Button variant="text" className="ts-messaging__actions__action" aria-label="Add emoji" onClick={this.onStartAdd}>
					<Icon_AddEmoji/>
				</Button>}
			<Button variant="text" className="ts-messaging__actions__action" aria-label="Reply" onClick={this.onReply}>
				<Icon_Reply/>
			</Button>
			<Button variant="text" className="ts-messaging__actions__action" aria-label="Copy" onClick={() => this.onCopy()}>
				<Icon_Copy/>
			</Button>
			<div className="ts-messaging__actions__side" hidden/>
		</div>;
	}
}
