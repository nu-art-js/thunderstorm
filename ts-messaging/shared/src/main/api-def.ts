import {ApiDefResolver, BodyApi, HttpMethod} from '@nu-art/api-types';
import {DB_Message} from './message/types.js';
import {DB_MessageReaction} from './reaction/types.js';
import {UniqueId} from '@nu-art/ts-common';

export type PaginatedMessagesRequest = {
	topicId: UniqueId;
	parentMessageId?: UniqueId;
	cursor?: string;
	limit?: number;
};

export type PaginatedMessagesResponse = {
	messages: DB_Message[];
	nextCursor?: string;
	hasMore: boolean;
};

export type ListMessageReactionsRequest = {
	messageIds: UniqueId[];
};

export type ListMessageReactionsResponse = {
	reactions: DB_MessageReaction[];
};

export type MessageReactionMutationRequest = {
	messageId: UniqueId;
	topicId: UniqueId;
	emoji: string;
};

export type API_Messaging = {
	getMessages: BodyApi<PaginatedMessagesResponse, PaginatedMessagesRequest>;
	listMessageReactions: BodyApi<ListMessageReactionsResponse, ListMessageReactionsRequest>;
	addMessageReaction: BodyApi<DB_MessageReaction, MessageReactionMutationRequest>;
	removeMessageReaction: BodyApi<void, MessageReactionMutationRequest>;
};

export const ApiDef_Messaging: ApiDefResolver<API_Messaging> = {
	getMessages: {method: HttpMethod.POST, path: '/v1/messaging/messages/query'},
	listMessageReactions: {method: HttpMethod.POST, path: '/v1/messaging/reactions/query'},
	addMessageReaction: {method: HttpMethod.POST, path: '/v1/messaging/reactions/add'},
	removeMessageReaction: {method: HttpMethod.POST, path: '/v1/messaging/reactions/remove'},
};
