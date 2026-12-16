/*
 * @nu-art/ts-messaging-backend — Message DB module
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {asOptionalArray, BadImplementationException, exists} from '@nu-art/ts-common';
import {HttpCodes} from '@nu-art/api-types';
import {ModuleBE_BaseDB, PostWriteProcessingDataShape} from '@nu-art/db-api-backend';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import {CollectionActionType} from '@nu-art/firebase-backend';
import {DBDef_Message, DatabaseDef_Message, DatabaseDef_Topic, MessageMention_Default} from '@nu-art/ts-messaging-shared';
import {getAuditorId} from '@nu-art/user-account-backend';
import {dispatch_OnMessageMentioned} from './dispatchers.js';
import {MemKey_MessageAuthorId} from './message-author.js';
import {ModuleBE_MessagingAccess} from './messaging-access-wiring.js';
import {ModuleBE_TopicDB} from './ModuleBE_TopicDB.js';

export class ModuleBE_MessageDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_Message> {

	constructor() {
		super(DBDef_Message);
	}

	init() {
		super.init();
		ModuleBE_MessagingAccess.wireMessage(this);
	}

	protected async preWriteProcessing(dbInstance: DatabaseDef_Message['uiType'], originalDbInstance: DatabaseDef_Message['dbType']) {
		if (originalDbInstance) {
			if (exists(dbInstance._auditorId) && dbInstance._auditorId !== originalDbInstance._auditorId)
				throw HttpCodes._4XX.FORBIDDEN('Message author cannot be changed');

			dbInstance._auditorId = originalDbInstance._auditorId;
		} else {
			const trustedAuthor = MemKey_MessageAuthorId.peak();
			dbInstance._auditorId = trustedAuthor ?? await getAuditorId();
		}

		if (originalDbInstance)
			return;

		// Always overwrite. Client mention[] is not an allow-list — see resolveCreateMentions.
		dbInstance.mention = await ModuleBE_MessagingAccess.resolveCreateMentions(
			dbInstance.topicId,
			dbInstance._auditorId,
			dbInstance.text,
		);
	}

	protected async postWriteProcessing(data: PostWriteProcessingDataShape<DatabaseDef_Message['dbType']>, actionType: CollectionActionType) {
		if (actionType !== 'create')
			return;

		const created = asOptionalArray(data.updated) ?? [];
		for (const message of created) {
			const mentionedAccountIds = message.mention ?? MessageMention_Default;
			if (mentionedAccountIds.length === 0)
				continue;

			const topic = await ModuleBE_TopicDB.query.uniqueUnmanipulated(stringToUniqueId<DatabaseDef_Topic['dbKey']>(message.topicId));
			if (!topic)
				throw new BadImplementationException(`Topic not found for mentioned message topicId=${message.topicId}`);

			await dispatch_OnMessageMentioned.dispatchModuleAsync({
				topic,
				message,
				mentionedAccountIds,
			});
		}
	}
}

export const ModuleBE_MessageDB = new ModuleBE_MessageDB_Class();
