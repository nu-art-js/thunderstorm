import {Module} from '@nu-art/ts-common';
import {ApiHandler} from '@nu-art/http-server';
import {
	API_Messaging,
	ApiDef_Messaging,
	ListMessageReactionsRequest,
	ListMessageReactionsResponse,
	MessageReactionMutationRequest,
	PaginatedMessagesRequest,
	PaginatedMessagesResponse,
} from '@nu-art/ts-messaging-shared';
import {ModuleBE_MessageDB} from './ModuleBE_MessageDB.js';
import {ModuleBE_MessageReactionDB} from './ModuleBE_MessageReactionDB.js';

const DefaultPageSize = 50;

export class ModuleBE_MessagingApi_Class
	extends Module {

	constructor() {
		super('MessagingApi');
	}

	@ApiHandler(ApiDef_Messaging.getMessages)
	async getMessages(body: API_Messaging['getMessages']['Body']): Promise<PaginatedMessagesResponse> {
		return this.listMessages(body);
	}

	@ApiHandler(ApiDef_Messaging.listMessageReactions)
	async listMessageReactions(body: API_Messaging['listMessageReactions']['Body']): Promise<ListMessageReactionsResponse> {
		return this.queryReactions(body);
	}

	@ApiHandler(ApiDef_Messaging.addMessageReaction)
	async addMessageReaction(body: API_Messaging['addMessageReaction']['Body']) {
		return ModuleBE_MessageReactionDB.addReaction(body);
	}

	@ApiHandler(ApiDef_Messaging.removeMessageReaction)
	async removeMessageReaction(body: API_Messaging['removeMessageReaction']['Body']): Promise<void> {
		await ModuleBE_MessageReactionDB.removeReaction(body);
	}

	async queryReactions(request: ListMessageReactionsRequest): Promise<ListMessageReactionsResponse> {
		if (!request.messageIds?.length)
			return {reactions: []};

		// @ts-ignore — Mongo $in on messageId
		const reactions = await ModuleBE_MessageReactionDB.query.custom({
			where: {messageId: {$in: request.messageIds}},
		});

		return {reactions};
	}

	async listMessages(request: PaginatedMessagesRequest): Promise<PaginatedMessagesResponse> {
		const limit = request.limit ?? DefaultPageSize;

		// Build MongoDB-style where clause — typed as Record because of $exists/$lt operators
		const where: Record<string, unknown> = {topicId: request.topicId};

		if (request.parentMessageId)
			where.parentMessageId = request.parentMessageId;
		else
			where.$or = [{parentMessageId: {$exists: false}}, {parentMessageId: null}];

		if (request.cursor)
			where.__created = {$lt: Number(request.cursor)};

		// @ts-ignore — query.custom where/orderBy types don't cover MongoDB operators or DB_Object meta fields
		const messages = await ModuleBE_MessageDB.query.custom({where, limit: limit + 1, orderBy: [{key: '__created', order: 'desc'}]});
		const hasMore = messages.length > limit;
		const page = hasMore ? messages.slice(0, limit) : messages;
		const nextCursor = hasMore && page.length > 0 ? String(page[page.length - 1].__created) : undefined;

		return {messages: page, nextCursor, hasMore};
	}
}

export const ModuleBE_MessagingApi = new ModuleBE_MessagingApi_Class();
