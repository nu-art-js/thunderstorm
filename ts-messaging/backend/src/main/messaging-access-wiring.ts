/*
 * @nu-art/ts-messaging-backend — per-topic document ACL
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {BadImplementationException, exists, filterDuplicates, Module, UniqueId, tsValidateNumber} from '@nu-art/ts-common';
import {HttpCodes} from '@nu-art/api-types';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import type {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {
	AccessScope_Self,
	AllDocumentAccessKeys,
	type DatabaseDef_AccessGroup,
	type DocumentAccessFields,
	type DocumentAccessInner,
	type ScopedAccessIds,
} from '@nu-art/permissions-shared';
import {
	copyAccessFields,
	deriveEntityAccessFields,
	deriveEntityGroupId,
	MemKey_DocumentAccessBypass,
	MemKey_UserAccessIds,
	ModuleBE_AccessGroupDB,
	ModuleBE_Permissions,
} from '@nu-art/permissions-backend';
import {MemKey_AccountId} from '@nu-art/user-account-backend';
import type {DB_Account} from '@nu-art/user-account-shared';
import {
	DefaultMaxMessageTextLength,
	MessagingAdminGroupId,
	parseMessageMentionIds,
	type DatabaseDef_Message,
	type DatabaseDef_MessageReaction,
	type DatabaseDef_Topic,
} from '@nu-art/ts-messaging-shared';
import {isSystemAccess} from '@nu-art/document-access-backend';

/** The owner of an anchor supplies the topic's groups. A task conversation passes the scope's tasks groups. */
export type TopicAccessResolver = (
	item: DatabaseDef_Topic['uiType'],
) => Promise<DocumentAccessFields> | DocumentAccessFields;

type AccessCarrier = {
	__access?: DocumentAccessInner;
};

/** Topic rows still mint these groups. Delete and own stay on the owning document. */
const TopicEntityAccessKeys = ['readers', 'writers'] as const satisfies readonly (keyof DocumentAccessInner)[];

function resolveCallerAccessIds(scopedDict: ScopedAccessIds): UniqueId[] {
	const selfIds = scopedDict[AccessScope_Self] ?? [];
	return filterDuplicates([...selfIds, ...Object.values(scopedDict).flat()]);
}


type MessagingAccessConfig = {
	maxMessageTextLength: number;
};

export class ModuleBE_MessagingAccess_Class
	extends Module<MessagingAccessConfig> {

	private topicDB?: ModuleBE_BaseDB<DatabaseDef_Topic>;
	private messageDB?: ModuleBE_BaseDB<DatabaseDef_Message>;
	private readonly topicAccessByAnchor = new Map<string, TopicAccessResolver>();

	constructor() {
		super();
		this.setDefaultConfig({maxMessageTextLength: DefaultMaxMessageTextLength});
		this.setConfigValidator({maxMessageTextLength: tsValidateNumber()});
	}

	/**
	 * Keep the owner's groups and mint none.
	 * Example: registerTopicAccess('task', item => taskAccess(item)) stamps `{scopeId}/tasks:*`.
	 */
	registerTopicAccess(anchorDbKey: string, resolver: TopicAccessResolver): void {
		this.topicAccessByAnchor.set(anchorDbKey, resolver);
	}

	public wireTopic(dbModule: ModuleBE_BaseDB<DatabaseDef_Topic>): void {
		this.topicDB = dbModule;
		ModuleBE_Permissions.setAccessContextResolver(dbModule, item => this.resolveTopicAccess(item));
	}

	public wireMessage(dbModule: ModuleBE_BaseDB<DatabaseDef_Message>): void {
		this.messageDB = dbModule;
		ModuleBE_Permissions.setAccessContextResolver(dbModule, item => this.resolveMessageAccess(item));
		dbModule.registerPreWriteInterceptor((dbItem, original) => this.onMessageWrite(dbItem, original));
		dbModule.registerPreDeleteInterceptor(dbItems => this.onMessageDelete(dbItems));
	}

	public wireReaction(dbModule: ModuleBE_BaseDB<DatabaseDef_MessageReaction>): void {
		ModuleBE_Permissions.setAccessContextResolver(dbModule, item => this.resolveReactionAccess(item));
		dbModule.registerPreWriteInterceptor((dbItem, original) => this.onReactionWrite(dbItem, original));
		dbModule.registerPreDeleteInterceptor(dbItems => this.onReactionDelete(dbItems));
	}

	private async resolveTopicAccess(item: DatabaseDef_Topic['uiType']): Promise<DocumentAccessFields> {
		const owner = item.anchor?.dbKey ? this.topicAccessByAnchor.get(item.anchor.dbKey) : undefined;
		if (owner)
			return owner(item);

		const topicId = item._id;
		if (!topicId)
			throw new BadImplementationException('Topic _id is required before access groups can be minted');

		await this.mintTopicGroups(topicId);
		return deriveEntityAccessFields(topicId);
	}

	private async resolveMessageAccess(item: DatabaseDef_Message['uiType']): Promise<DocumentAccessFields> {
		const topic = await this.loadTopicUnmanipulated(item.topicId);
		const topicAccess = copyAccessFields(topic).__access;
		const authorId = item._auditorId ?? MemKey_AccountId.get();
		const authorGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(authorId);

		// read: everyone on the topic. write: the author only.
		// delete: the author, the topic delete list, and an admin. owner: the topic owner.
		return {
			__access: {
				readers: [...(topicAccess.readers ?? [])],
				writers: [authorGroupId],
				deleters: filterDuplicates([
					authorGroupId,
					...(topicAccess.deleters ?? []),
					MessagingAdminGroupId,
				]),
				owners: [...(topicAccess.owners ?? [])],
			},
		};
	}

	private async onMessageWrite(dbItem: DatabaseDef_Message['uiType'], original: DatabaseDef_Message['dbType']): Promise<void> {
		if (exists(dbItem.text))
			this.assertMessageTextLength(dbItem.text);

		const topicId = dbItem.topicId ?? original?.topicId;
		const topic = await this.loadTopicUnmanipulated(topicId);
		const callerIds = resolveCallerAccessIds(MemKey_UserAccessIds.get());

		if (!original) {
			// Empty writers grants nobody. A task conversation's writers are `{scopeId}/tasks:writer`.
			this.assertBucket((topic as AccessCarrier).__access, callerIds, 'writers');
			return;
		}

		this.assertBucket((original as AccessCarrier).__access, callerIds, 'writers');
	}

	private async onMessageDelete(dbItems: DatabaseDef_Message['dbType'][]): Promise<void> {
		const callerIds = resolveCallerAccessIds(MemKey_UserAccessIds.get());
		for (const item of dbItems)
			this.assertBucket((item as AccessCarrier).__access, callerIds, 'deleters');
	}

	private async resolveReactionAccess(item: DatabaseDef_MessageReaction['uiType']): Promise<DocumentAccessFields> {
		const topic = await this.loadTopicUnmanipulated(item.topicId);
		const topicAccess = copyAccessFields(topic).__access;
		const reactorId = item._auditorId ?? MemKey_AccountId.get();
		const reactorGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(reactorId);

		return {
			__access: {
				readers: [...(topicAccess.readers ?? [])],
				writers: [reactorGroupId],
				deleters: [reactorGroupId],
				owners: [reactorGroupId],
			},
		};
	}

	private async onReactionWrite(
		dbItem: DatabaseDef_MessageReaction['uiType'],
		original: DatabaseDef_MessageReaction['dbType'],
	): Promise<void> {
		const callerIds = resolveCallerAccessIds(MemKey_UserAccessIds.get());

		if (!original) {
			const topic = await this.loadTopicUnmanipulated(dbItem.topicId);
			this.assertBucket((topic as AccessCarrier).__access, callerIds, 'writers', 'reaction');
			await this.assertMessageReadable(dbItem.messageId);
			return;
		}

		this.assertBucket((original as AccessCarrier).__access, callerIds, 'writers', 'reaction');
	}

	private async onReactionDelete(dbItems: DatabaseDef_MessageReaction['dbType'][]): Promise<void> {
		if (MemKey_DocumentAccessBypass.get(false))
			return;

		const callerIds = resolveCallerAccessIds(MemKey_UserAccessIds.get());
		for (const item of dbItems)
			this.assertBucket((item as AccessCarrier).__access, callerIds, 'deleters', 'reaction');
	}

	private async assertMessageReadable(messageId: UniqueId): Promise<void> {
		if (!this.messageDB)
			throw new BadImplementationException('Message DB is not wired — call wireMessage from ModuleBE_MessageDB.init');

		const message = await this.messageDB.query.unique(stringToUniqueId<DatabaseDef_Message['dbKey']>(messageId));
		if (!message) {
			this.logWarning('REJECTED: reaction message read denied');
			throw HttpCodes._4XX.FORBIDDEN('Insufficient document access');
		}
	}

	/** Fail closed. An empty bucket grants nobody. Owner does not stand in for this bucket. */
	private assertBucket(
		access: Partial<DocumentAccessInner> | undefined,
		callerIds: UniqueId[],
		bucket: keyof DocumentAccessInner,
		kind: 'message' | 'reaction' = 'message',
	): void {
		if (access?.[bucket]?.some(id => callerIds.includes(id)))
			return;

		this.logWarning(`REJECTED: ${kind} ${bucket} denied`);
		throw HttpCodes._4XX.FORBIDDEN('Insufficient document access');
	}

	/**
	 * Backend-owned mention allow-list. Do not "simplify" this.
	 *
	 * Client `mention[]` is ignored. `@_id(<accountId>)` in text is a claim.
	 * A referenced account that is missing, not a topic writer, or the sender is a 400 —
	 * do not drop it and continue. Mention never grants Topic ACL.
	 *
	 * Allow-list = topic writers other than the sender. Valid `@_id` tokens become mention[].
	 * No tokens: 1:1 infers the other writer; multi stays empty.
	 */
	async resolveCreateMentions(
		topicId: UniqueId,
		senderAccountId: UniqueId,
		text?: string,
	): Promise<DB_Account['_id'][]> {
		const writerIds = await this.listTopicWriterAccountIds(topicId);
		const claimed = parseMessageMentionIds(text);
		if (claimed.some(id => id === senderAccountId || !writerIds.has(id)))
			throw HttpCodes._4XX.BAD_REQUEST('Invalid mention');

		if (claimed.length)
			return claimed as DB_Account['_id'][];

		const others = [...writerIds].filter(id => id !== senderAccountId);
		if (others.length === 1)
			return [others[0] as DB_Account['_id']];

		return [];
	}

	async listTopicWriterAccountIds(topicId: UniqueId): Promise<Set<string>> {
		const topic = await this.loadTopicUnmanipulated(topicId);
		const writerGroupIds = ((topic as AccessCarrier).__access?.writers ?? [])
			.map(id => stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(id));
		const accountIds = new Set<string>();
		const pending: DatabaseDef_AccessGroup['id'][] = [...writerGroupIds];
		const seen = new Set<string>();

		while (pending.length > 0) {
			const groupId = pending.pop()!;
			if (seen.has(groupId))
				continue;

			seen.add(groupId);
			const group = await ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(groupId);
			if (!group)
				continue;

			if (group.type === 'user') {
				accountIds.add(group._id);
				continue;
			}

			for (const memberId of group.members)
				pending.push(stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(memberId));
		}

		return accountIds;
	}

	/** Adds the account to the topic readers and writers entity groups. The caller checks permission. */
	async addAccountToTopic(topicId: UniqueId, accountId: UniqueId): Promise<void> {
		const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(accountId);
		await ModuleBE_Permissions.runAsSystemContext([], async () => {
			for (const accessKey of TopicEntityAccessKeys) {
				const groupId = await this.ensureEntityGroup(topicId, accessKey);
				await this.addMemberGroupToAccessGroup(groupId, personalGroupId);
			}
		});
	}

	/** Removes the account from the topic readers and writers entity groups. The caller checks permission. */
	async removeAccountFromTopic(topicId: UniqueId, accountId: UniqueId): Promise<void> {
		const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(accountId);
		await ModuleBE_Permissions.runAsSystemContext([], async () => {
			for (const accessKey of TopicEntityAccessKeys) {
				const groupId = deriveEntityGroupId(topicId, accessKey);
				await this.removeMemberGroupFromAccessGroup(groupId, personalGroupId);
			}
		});
	}

	private assertMessageTextLength(text: string): void {
		const limit = this.config.maxMessageTextLength;
		const length = text.length;
		if (length > limit)
			throw HttpCodes._4XX.BAD_REQUEST(`Message text length ${length} exceeds limit ${limit}`);
	}

	private async mintTopicGroups(topicId: UniqueId): Promise<void> {
		const creatorPersonalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(MemKey_AccountId.get());

		// Nested MemStorage as bootstrap — runAsServiceAccount(Bootstrap) is systemOnly
		// and 403s when LoadPermissionsMiddleware has already set UserScopePermissions.
		await ModuleBE_Permissions.runAsSystemContext([], async () => {
			for (const accessKey of TopicEntityAccessKeys) {
				const groupId = await this.ensureEntityGroup(topicId, accessKey);
				await this.addMemberGroupToAccessGroup(groupId, creatorPersonalGroupId);
			}
			await this.ensureEntityGroup(topicId, 'deleters');
			await this.ensureEntityGroup(topicId, 'owners');
		});

		this.mergeTopicGroupsIntoCallerAccessIds(topicId);
	}

	private async ensureEntityGroup(
		topicId: UniqueId,
		accessKey: keyof DocumentAccessInner,
	): Promise<DatabaseDef_AccessGroup['id']> {
		const groupId = deriveEntityGroupId(topicId, accessKey);
		const existing = await ModuleBE_AccessGroupDB.query.unique(groupId);
		if (existing)
			return groupId;

		await ModuleBE_AccessGroupDB.create.item({
			_id: groupId,
			type: 'entity',
			key: `${topicId}:${accessKey}`,
			label: `Topic ${accessKey}`,
			members: [],
			scopeEntries: [],
		});
		this.logDebug(`ensureEntityGroup: created ${groupId} topicId=${topicId} accessKey=${accessKey}`);
		return groupId;
	}

	private async addMemberGroupToAccessGroup(
		groupId: DatabaseDef_AccessGroup['id'],
		memberGroupId: DatabaseDef_AccessGroup['id'],
	): Promise<void> {
		const group = await ModuleBE_AccessGroupDB.query.uniqueAssert(groupId);
		if (group.members.includes(memberGroupId))
			return;

		group.members.push(memberGroupId);
		await ModuleBE_AccessGroupDB.set.item(group);
	}

	private async removeMemberGroupFromAccessGroup(
		groupId: DatabaseDef_AccessGroup['id'],
		memberGroupId: DatabaseDef_AccessGroup['id'],
	): Promise<void> {
		const group = await ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(groupId);
		if (!group || !group.members.includes(memberGroupId))
			return;

		group.members = group.members.filter(id => id !== memberGroupId);
		await ModuleBE_AccessGroupDB.set.item(group);
	}

	private mergeTopicGroupsIntoCallerAccessIds(topicId: UniqueId): void {
		const current = MemKey_UserAccessIds.peak();
		if (!current || isSystemAccess())
			return;

		const merged: ScopedAccessIds = {...current};
		for (const accessKey of AllDocumentAccessKeys) {
			const groupId = deriveEntityGroupId(topicId, accessKey);
			const groupKey = `${topicId}:${accessKey}`;
			merged[groupKey] = filterDuplicates([...(merged[groupKey] ?? []), groupId]);
		}
		MemKey_UserAccessIds.set(merged);
	}

	private async loadTopicUnmanipulated(topicId: UniqueId): Promise<DatabaseDef_Topic['dbType']> {
		if (!this.topicDB)
			throw new BadImplementationException('Topic DB is not wired — call wireTopic from ModuleBE_TopicDB.init');

		const topic = await this.topicDB.query.uniqueUnmanipulated(stringToUniqueId<DatabaseDef_Topic['dbKey']>(topicId));
		if (!topic)
			throw HttpCodes._4XX.NOT_FOUND(`Topic not found: ${topicId}`);

		return topic;
	}
}

export const ModuleBE_MessagingAccess = new ModuleBE_MessagingAccess_Class();
