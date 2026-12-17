/*
 * @nu-art/ts-messaging-backend — per-topic document ACL
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {BadImplementationException, filterDuplicates, Module, UniqueId} from '@nu-art/ts-common';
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
	MemKey_UserAccessIds,
	ModuleBE_AccessGroupDB,
	ModuleBE_Permissions,
} from '@nu-art/permissions-backend';
import {MemKey_AccountId} from '@nu-art/user-account-backend';
import type {DB_Account} from '@nu-art/user-account-shared';
import {MessagingAdminGroupId, parseMessageMentionIds, type DatabaseDef_Message, type DatabaseDef_Topic} from '@nu-art/ts-messaging-shared';

type AccessCarrier = {
	__access?: DocumentAccessInner;
};

/**
 * The access of a topic anchored on a row the caller's module owns.
 * Example: a task topic returns the task's own `__access`, so `{scopeId}/tasks:writer` posts.
 */
export type TopicAnchorAccessResolver = (anchorId: UniqueId) => Promise<DocumentAccessInner>;

/** Topic rows still mint these groups. Delete and own stay on the owning document. */
const TopicEntityAccessKeys = ['readers', 'writers', 'creators'] as const satisfies readonly (keyof DocumentAccessInner)[];

function resolveCallerAccessIds(scopedDict: ScopedAccessIds): UniqueId[] {
	const selfIds = scopedDict[AccessScope_Self] ?? [];
	return filterDuplicates([...selfIds, ...Object.values(scopedDict).flat()]);
}


export class ModuleBE_MessagingAccess_Class
	extends Module {

	private topicDB?: ModuleBE_BaseDB<DatabaseDef_Topic>;
	private readonly anchorAccessResolvers = new Map<string, TopicAnchorAccessResolver>();

	public wireTopic(dbModule: ModuleBE_BaseDB<DatabaseDef_Topic>): void {
		this.topicDB = dbModule;
		ModuleBE_Permissions.setAccessContextResolver(dbModule, item => this.resolveTopicAccess(item));
	}

	/**
	 * A topic anchored on `anchorDbKey` takes its access from `resolver` and mints no topic groups.
	 * Example: registerTopicAnchorAccess('tasks', taskId => task.__access) makes a task topic follow the task's scope.
	 */
	public registerTopicAnchorAccess(anchorDbKey: string, resolver: TopicAnchorAccessResolver): void {
		this.anchorAccessResolvers.set(anchorDbKey, resolver);
	}

	public wireMessage(dbModule: ModuleBE_BaseDB<DatabaseDef_Message>): void {
		ModuleBE_Permissions.setAccessContextResolver(dbModule, item => this.resolveMessageAccess(item));
		dbModule.registerPreWriteInterceptor((dbItem, original) => this.onMessageWrite(dbItem, original));
		dbModule.registerPreDeleteInterceptor(dbItems => this.onMessageDelete(dbItems));
	}

	private async resolveTopicAccess(item: DatabaseDef_Topic['uiType']): Promise<DocumentAccessFields> {
		const topicId = item._id;
		if (!topicId)
			throw new BadImplementationException('Topic _id is required before access groups can be minted');

		const anchor = item.anchor;
		const anchorResolver = anchor?.dbKey ? this.anchorAccessResolvers.get(anchor.dbKey) : undefined;
		if (anchorResolver) {
			const access = await anchorResolver(anchor.id as UniqueId);
			return {__access: {...access, creators: []}};
		}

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
				creators: [],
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
		const topicId = dbItem.topicId ?? original?.topicId;
		const topic = await this.loadTopicUnmanipulated(topicId);
		const callerIds = resolveCallerAccessIds(MemKey_UserAccessIds.get());

		if (!original) {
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

	/** Fail closed. An empty bucket grants nobody. Owner does not stand in for this bucket. */
	private assertBucket(
		access: Partial<DocumentAccessInner> | undefined,
		callerIds: UniqueId[],
		bucket: keyof DocumentAccessInner,
	): void {
		if (access?.[bucket]?.some(id => callerIds.includes(id)))
			return;

		this.logWarning(`REJECTED: message ${bucket} denied`);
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

	async addAccountToTopic(topicId: UniqueId, accountId: UniqueId): Promise<void> {
		const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(accountId);
		await ModuleBE_Permissions.runAsSystemContext([], async () => {
			for (const accessKey of TopicEntityAccessKeys) {
				const groupId = await this.ensureEntityGroup(topicId, accessKey);
				await this.addMemberGroupToAccessGroup(groupId, personalGroupId);
			}
		});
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

	private mergeTopicGroupsIntoCallerAccessIds(topicId: UniqueId): void {
		const current = MemKey_UserAccessIds.peak();
		if (!current)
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
