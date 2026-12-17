/*
 * @nu-art/ts-messaging-frontend - Frontend cache for emoji reactions on a message
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {CrudApiDef} from '@nu-art/db-api-shared';
import type {ApiCallerEventType} from '@nu-art/db-api-shared';
import {buildConfigFromDBDef, ModuleFE_BaseApi} from '@nu-art/db-api-frontend';
import {ThunderDispatcher} from '@nu-art/thunder-core';
import {ApiCaller} from '@nu-art/http-client';
import {
	API_Messaging,
	ApiDef_Messaging,
	DatabaseDef_MessageReaction,
	DBDef_MessageReaction,
	DB_MessageReaction,
	ListMessageReactionsResponse,
	MessageReactionMutationRequest,
} from '@nu-art/ts-messaging-shared';
import type {UniqueId} from '@nu-art/ts-common';

import {callerReaction, reactionsMissingFromResponse} from './reaction-cache.js';

export interface OnMessageReactionsUpdated {
	__onMessageReactionsUpdated: (...params: ApiCallerEventType<DatabaseDef_MessageReaction['dbType']>) => void;
}

export const dispatch_onMessageReactionsUpdated = new ThunderDispatcher<OnMessageReactionsUpdated, '__onMessageReactionsUpdated'>('__onMessageReactionsUpdated');

export class ModuleFE_MessageReaction_Class
	extends ModuleFE_BaseApi<DatabaseDef_MessageReaction> {

	constructor() {
		super({
			config: buildConfigFromDBDef<DatabaseDef_MessageReaction>(DBDef_MessageReaction),
			crudApiDef: CrudApiDef<DatabaseDef_MessageReaction>(DBDef_MessageReaction.dbKey),
			dispatcher: (...args) => dispatch_onMessageReactionsUpdated.dispatchAll(...args),
		});
	}

	listForMessage(messageId: UniqueId): DB_MessageReaction[] {
		return this.cache.all().filter(reaction => reaction.messageId === messageId);
	}

	groupByMessageId(messageIds: UniqueId[]): Map<UniqueId, DB_MessageReaction[]> {
		const idSet = new Set(messageIds);
		const map = new Map<UniqueId, DB_MessageReaction[]>();
		for (const reaction of this.cache.all()) {
			if (!idSet.has(reaction.messageId))
				continue;

			const list = map.get(reaction.messageId) ?? [];
			list.push(reaction);
			map.set(reaction.messageId, list);
		}
		return map;
	}

	async fetchReactionsForMessages(messageIds: UniqueId[]): Promise<ListMessageReactionsResponse> {
		const response = await this.loadReactions({messageIds});
		const returned = response.reactions;
		const stale = reactionsMissingFromResponse(this.cache.all(), messageIds, returned);
		if (stale.length)
			await this.onEntriesDeleted(stale);

		if (returned.length)
			await this.onEntriesUpdated(returned);

		return response;
	}

	async addReaction(request: MessageReactionMutationRequest): Promise<DB_MessageReaction> {
		const reaction = await this.submitReaction(request);
		await this.onEntriesUpdated([reaction]);
		return reaction;
	}

	async removeReaction(request: MessageReactionMutationRequest, accountId: UniqueId): Promise<void> {
		await this.deleteReaction(request);
		const existing = callerReaction(this.cache.all(), request.messageId, request.emoji, accountId);
		if (existing)
			await this.onEntriesDeleted([existing]);
	}

	@ApiCaller(ApiDef_Messaging.listMessageReactions)
	async loadReactions(body: API_Messaging['listMessageReactions']['Body']): Promise<ListMessageReactionsResponse> {
		void body;
		return undefined as unknown as ListMessageReactionsResponse;
	}

	@ApiCaller(ApiDef_Messaging.addMessageReaction)
	async submitReaction(body: API_Messaging['addMessageReaction']['Body']): Promise<DB_MessageReaction> {
		void body;
		return undefined as unknown as DB_MessageReaction;
	}

	@ApiCaller(ApiDef_Messaging.removeMessageReaction)
	async deleteReaction(body: API_Messaging['removeMessageReaction']['Body']): Promise<void> {
		void body;
	}
}

export const ModuleFE_MessageReaction = new ModuleFE_MessageReaction_Class();