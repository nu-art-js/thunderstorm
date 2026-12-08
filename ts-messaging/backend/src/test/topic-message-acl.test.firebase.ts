/*
 * @nu-art/ts-messaging-backend - Per-topic ACL, message:create gate; mention is not an ACL grant
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {generateHex, type UniqueId} from '@nu-art/ts-common';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {stormTester} from '@nu-art/storm-testalot';
import {deriveEntityGroupId, ModuleBE_AccessGroupDB, ModuleBE_Permissions, ModuleBE_UserPermissionsDB, withDocumentAccessBypass} from '@nu-art/permissions-backend';
import type {DatabaseDef_AccessGroup, DatabaseDef_UserPermissions, DocumentAccessInner} from '@nu-art/permissions-shared';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import type {DB_Account} from '@nu-art/user-account-shared';
import {ModuleBE_MessageDB} from '../main/ModuleBE_MessageDB.js';
import {ModuleBE_MessagingAccess} from '../main/messaging-access-wiring.js';
import {ModuleBE_TopicDB} from '../main/ModuleBE_TopicDB.js';
import {
	asAccount,
	createTopicForTest,
	expectForbidden,
	provisionAccounts,
	StormTest_MessagingAcl,
	TEST_MONGO_DB,
} from './utils/helpers.js';

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

async function createPlainGroup(label: string): Promise<DatabaseDef_AccessGroup['id']> {
	const groupId = generateHex(32) as DatabaseDef_AccessGroup['id'];
	await ModuleBE_Permissions.runAsSystemContext([], () => ModuleBE_AccessGroupDB.create.item({
		_id: groupId,
		type: 'entity',
		key: `${label}-${groupId}`,
		label,
		members: [],
		scopeEntries: [],
	}));
	return groupId;
}

async function addAccountToGroup(accountId: string, groupId: DatabaseDef_AccessGroup['id']): Promise<void> {
	const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(accountId);
	await ModuleBE_Permissions.runAsSystemContext([], async () => {
		const group = await ModuleBE_AccessGroupDB.query.uniqueAssert(groupId);
		if (group.members.includes(personalGroupId))
			return;

		group.members.push(personalGroupId);
		await ModuleBE_AccessGroupDB.set.item(group);
	});
	await ModuleBE_Permissions.recomputePermissionsForUsers([accountId]);
}

async function permissionsUpdatedAt(account: DB_Account): Promise<number | undefined> {
	const id = stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(account._id);
	return (await ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(id))?.__updated;
}

async function topicGroupCount(topicId: UniqueId): Promise<number> {
	const ids = (['readers', 'writers', 'creators', 'deleters', 'owners'] as const).map(key => deriveEntityGroupId(topicId, key));
	let count = 0;
	for (const id of ids)
		if (await ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(id))
			count++;
	return count;
}

describe('ts-messaging per-topic ACL', () => {
	it('topic creator can create a Message on that Topic', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator] = await provisionAccounts(`creator-${generateHex(8)}@test.local`);
			await asAccount(creator, async () => {
				const topic = await createTopicForTest();
				const writers = await ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(
					deriveEntityGroupId(topic._id, 'writers'),
				);
				expect(writers?.scopeEntries ?? []).to.deep.equal([]);
				expect(writers?.members).to.include(stringToUniqueId(creator._id));
				await asAccount(creator, async () => {
					const message = await ModuleBE_MessageDB.create.item({
						topicId: topic._id,
						text: 'hello from creator',
					});
					expect(message.topicId).to.equal(topic._id);
					expect(message._auditorId).to.equal(creator._id);
				});
			});
		});
	});

	it('a topic with an empty writers list rejects every post', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator] = await provisionAccounts(`creator-${generateHex(8)}@test.local`);
			const topic = await asAccount(creator, () => createTopicForTest());
			const stored = await ModuleBE_TopicDB.query.uniqueUnmanipulated(topic._id);
			const access = (stored as {__access?: {readers?: string[]; writers?: string[]; creators?: string[]; deleters?: string[]; owners?: string[]}}).__access;

			await withDocumentAccessBypass(() => ModuleBE_TopicDB.set.item({
				...stored,
				__access: {
					readers: [...(access?.readers ?? [])],
					writers: [],
					creators: [...(access?.creators ?? [])],
					deleters: [...(access?.deleters ?? [])],
					owners: [...(access?.owners ?? [])],
				},
			} as Parameters<typeof ModuleBE_TopicDB.set.item>[0]));

			await asAccount(creator, () => expectForbidden(() => ModuleBE_MessageDB.create.item({
				topicId: topic._id,
				text: 'writers empty',
			})));
		});
	});

	it('creator removed from the topic writers group cannot create a Message', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator] = await provisionAccounts(`creator-${generateHex(8)}@test.local`);
			const topic = await asAccount(creator, () => createTopicForTest());
			const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(creator._id);

			await ModuleBE_Permissions.runAsSystemContext([], async () => {
				const group = await ModuleBE_AccessGroupDB.query.uniqueAssert(deriveEntityGroupId(topic._id, 'writers'));
				group.members = group.members.filter(id => id !== personalGroupId);
				await ModuleBE_AccessGroupDB.set.item(group);
			});
			await ModuleBE_Permissions.recomputePermissionsForUsers([creator._id]);

			await asAccount(creator, () => expectForbidden(() => ModuleBE_MessageDB.create.item({
				topicId: topic._id,
				text: 'writer removed',
			})));
		});
	});

	it('anchored topic takes the anchor access, mints no groups, and writes no permissions', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [writer, reader, stranger] = await provisionAccounts(
				`writer-${generateHex(8)}@test.local`,
				`reader-${generateHex(8)}@test.local`,
				`stranger-${generateHex(8)}@test.local`,
			);
			const readerGroupId = await createPlainGroup('anchor-readers');
			const writerGroupId = await createPlainGroup('anchor-writers');
			await addAccountToGroup(reader._id, readerGroupId);
			await addAccountToGroup(writer._id, writerGroupId);
			const dbKey = `anchored-${generateHex(8)}`;
			const access: DocumentAccessInner = {
				readers: [readerGroupId, writerGroupId],
				writers: [writerGroupId],
				creators: [writerGroupId],
				deleters: [writerGroupId],
				owners: [writerGroupId],
			};
			ModuleBE_MessagingAccess.registerTopicAccess(dbKey, async () => ({__access: {...access, creators: []}}));

			const before = await permissionsUpdatedAt(writer);
			const topic = await asAccount(writer, () => ModuleBE_TopicDB.create.item({anchor: {dbKey, id: generateHex(32)}}));
			const stored = await ModuleBE_TopicDB.query.uniqueUnmanipulated(topic._id) as {__access?: DocumentAccessInner} | undefined;
			expect(stored?.__access?.writers).to.deep.equal([writerGroupId]);
			expect(stored?.__access?.creators).to.deep.equal([]);
			expect(await topicGroupCount(topic._id)).to.equal(0);

			const message = await asAccount(writer, () => ModuleBE_MessageDB.create.item({topicId: topic._id, text: 'from the writer group'}));
			expect(message.topicId).to.equal(topic._id);
			expect(await permissionsUpdatedAt(writer)).to.equal(before);

			await asAccount(reader, () => expectForbidden(() => ModuleBE_MessageDB.create.item({topicId: topic._id, text: 'reader cannot post'})));
			await asAccount(stranger, () => expectForbidden(() => ModuleBE_MessageDB.create.item({topicId: topic._id, text: 'stranger cannot post'})));
		});
	});

	it('unrelated account cannot create a Message on that Topic', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator, stranger] = await provisionAccounts(
				`creator-${generateHex(8)}@test.local`,
				`stranger-${generateHex(8)}@test.local`,
			);
			const topic = await asAccount(creator, () => createTopicForTest());

			await asAccount(stranger, () => expectForbidden(() => ModuleBE_MessageDB.create.item({
				topicId: topic._id,
				text: 'should be forbidden',
			})));
		});
	});

	it('mention does not grant Message create on that Topic', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator, mentioned] = await provisionAccounts(
				`creator-${generateHex(8)}@test.local`,
				`mentioned-${generateHex(8)}@test.local`,
			);
			const {topic, parent} = await asAccount(creator, async () => {
				const createdTopic = await createTopicForTest();
				const createdParent = await asAccount(creator, () => ModuleBE_MessageDB.create.item({
					topicId: createdTopic._id,
					text: 'hello mentioned',
					mention: [mentioned._id],
				}));
				return {topic: createdTopic, parent: createdParent};
			});

			await asAccount(mentioned, () => expectForbidden(() => ModuleBE_MessageDB.create.item({
				topicId: topic._id,
				text: 'reply after mention',
				parentMessageId: parent._id,
			})));
		});
	});

	it('mentioned account is not a Topic owner — cannot delete Topic or edit someone else\'s Message', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator, mentioned] = await provisionAccounts(
				`creator-${generateHex(8)}@test.local`,
				`mentioned-${generateHex(8)}@test.local`,
			);
			const {topic, message} = await asAccount(creator, async () => {
				const createdTopic = await createTopicForTest();
				const createdMessage = await asAccount(creator, () => ModuleBE_MessageDB.create.item({
					topicId: createdTopic._id,
					text: 'owned by creator',
					mention: [mentioned._id],
				}));
				return {topic: createdTopic, message: createdMessage};
			});

			await asAccount(mentioned, async () => {
				await expectForbidden(() => ModuleBE_TopicDB.delete.unique(topic._id));
				await expectForbidden(() => ModuleBE_MessageDB.set.item({
					...message,
					text: 'mentioned must not edit this',
				}));
			});
		});
	});

	it('author can update own Message; mentioned account cannot', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator, mentioned] = await provisionAccounts(
				`creator-${generateHex(8)}@test.local`,
				`mentioned-${generateHex(8)}@test.local`,
			);
			const updated = await asAccount(creator, async () => {
				const topic = await createTopicForTest();
				const message = await asAccount(creator, () => ModuleBE_MessageDB.create.item({
					topicId: topic._id,
					text: 'original',
					mention: [mentioned._id],
				}));
				const edited = await ModuleBE_MessageDB.set.item({
					...message,
					text: 'edited by author',
				});
				expect(edited.text).to.equal('edited by author');
				return edited;
			});

			await asAccount(mentioned, () => expectForbidden(() => ModuleBE_MessageDB.set.item({
				...updated,
				text: 'mentioned must not edit author message',
			})));
		});
	});
});
