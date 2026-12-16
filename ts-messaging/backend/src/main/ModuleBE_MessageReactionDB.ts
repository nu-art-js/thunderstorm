/*
 * @nu-art/ts-messaging-backend — MessageReaction DB module
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {asOptionalArray, exists} from '@nu-art/ts-common';
import {HttpCodes} from '@nu-art/api-types';
import {ModuleBE_BaseDB, PostWriteProcessingDataShape} from '@nu-art/db-api-backend';
import {CollectionActionType} from '@nu-art/firebase-backend';
import {ModuleBE_Permissions, withDocumentAccessBypass} from '@nu-art/permissions-backend';
import {
	DatabaseDef_MessageReaction,
	DBDef_MessageReaction,
	type MessageReactionMutationRequest,
} from '@nu-art/ts-messaging-shared';
import {getAuditorId} from '@nu-art/user-account-backend';
import {dispatch_OnMessageReactionChanged, type MessageReactionChange} from './dispatchers.js';
import {ModuleBE_MessagingAccess} from './messaging-access-wiring.js';
import {ModuleBE_MessageDB} from './ModuleBE_MessageDB.js';

export class ModuleBE_MessageReactionDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_MessageReaction> {

	constructor() {
		super(DBDef_MessageReaction);
	}

	init() {
		super.init();
		ModuleBE_MessagingAccess.wireReaction(this);
		ModuleBE_MessageDB.registerPreDeleteInterceptor(messages => this.deleteReactionsForMessages(messages));
	}

	protected async preWriteProcessing(
		dbInstance: DatabaseDef_MessageReaction['uiType'],
		originalDbInstance: DatabaseDef_MessageReaction['dbType'],
	) {
		if (originalDbInstance) {
			if (exists(dbInstance._auditorId) && dbInstance._auditorId !== originalDbInstance._auditorId)
				throw HttpCodes._4XX.FORBIDDEN('Reaction account cannot be changed');
			dbInstance._auditorId = originalDbInstance._auditorId;
		} else
			dbInstance._auditorId = await getAuditorId();
	}

	protected async postWriteProcessing(
		data: PostWriteProcessingDataShape<DatabaseDef_MessageReaction['dbType']>,
		actionType: CollectionActionType,
	) {
		const deleted = (asOptionalArray(data.deleted) ?? []).filter(
			(reaction): reaction is DatabaseDef_MessageReaction['dbType'] => exists(reaction),
		);
		for (const reaction of deleted) {
			await dispatch_OnMessageReactionChanged.dispatchModuleAsync({
				change: 'removed',
				reaction,
				messageId: reaction.messageId,
				topicId: reaction.topicId,
			});
		}

		if (actionType === 'delete')
			return;

		const updated = asOptionalArray(data.updated) ?? [];
		const change: MessageReactionChange = actionType === 'create' || !data.before ? 'added' : 'updated';
		for (const reaction of updated) {
			await dispatch_OnMessageReactionChanged.dispatchModuleAsync({
				change,
				reaction,
				messageId: reaction.messageId,
				topicId: reaction.topicId,
			});
		}
	}

	async addReaction(request: MessageReactionMutationRequest): Promise<DatabaseDef_MessageReaction['dbType']> {
		const accountId = await getAuditorId();
		return this.set.item({
			messageId: request.messageId,
			topicId: request.topicId,
			emoji: request.emoji,
			_auditorId: accountId,
		});
	}

	async removeReaction(request: MessageReactionMutationRequest): Promise<void> {
		const accountId = await getAuditorId();
		const existing = await this.query.custom({
			where: {
				messageId: request.messageId,
				topicId: request.topicId,
				emoji: request.emoji,
				_auditorId: accountId,
			} as DatabaseDef_MessageReaction['dbType'],
			limit: 1,
		});
		if (!existing[0])
			return;

		await this.delete.unique(existing[0]._id);
	}

	async deleteReactionsForMessages(messages: {readonly _id: string}[]): Promise<void> {
		const messageIds = messages.map(message => message._id);
		if (messageIds.length === 0)
			return;

		await ModuleBE_Permissions.runAsSystemContext([], () => withDocumentAccessBypass(async () => {
			// @ts-ignore — Mongo $in on messageId
			const reactions = await this.query.unManipulatedQuery({where: {messageId: {$in: messageIds}}});
			if (reactions.length === 0)
				return;

			await this.delete.all(reactions.map(reaction => reaction._id));
		}));
	}
}

export const ModuleBE_MessageReactionDB = new ModuleBE_MessageReactionDB_Class();