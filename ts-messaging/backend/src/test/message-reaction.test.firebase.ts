/*
 * @nu-art/ts-messaging-backend - Message reactions
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {generateHex, Module} from '@nu-art/ts-common';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {stormTester} from '@nu-art/storm-testalot';
import type {StormTestInput} from '@nu-art/storm-testalot';
import {ModuleBE_MessageDB} from '../main/ModuleBE_MessageDB.js';
import {ModuleBE_MessageReactionDB} from '../main/ModuleBE_MessageReactionDB.js';
import {ModuleBE_MessagingAccess} from '../main/messaging-access-wiring.js';
import {ModuleBE_MessagingApi} from '../main/ModuleBE_MessagingApi.js';
import type {MessageReactionChangedPayload, OnMessageReactionChanged} from '../main/dispatchers.js';
import {
	asAccount,
	createTopicForTest,
	expectForbidden,
	provisionAccounts,
	StormTest_MessagingAcl,
	TEST_MONGO_DB,
} from './utils/helpers.js';

class ReactionSpy_Class
	extends Module
	implements OnMessageReactionChanged {

	public calls: MessageReactionChangedPayload[] = [];

	public __onMessageReactionChanged(payload: MessageReactionChangedPayload) {
		this.calls.push(payload);
	}
}

const ReactionSpy = new ReactionSpy_Class();

const StormTest_Reactions: StormTestInput = {
	...StormTest_MessagingAcl,
	modules: [...StormTest_MessagingAcl.modules, ReactionSpy],
};

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

describe('ts-messaging message reactions', () => {
	it('adds, lists, and removes a reaction for the caller', async () => {
		await stormTester(StormTest_Reactions, async () => {
			ReactionSpy.calls = [];
			const [creator] = await provisionAccounts(`creator-${generateHex(8)}@test.local`);
			const {topic, message} = await asAccount(creator, async () => {
				const createdTopic = await createTopicForTest();
				const createdMessage = await ModuleBE_MessageDB.create.item({
					topicId: createdTopic._id,
					text: 'react to this',
				});
				return {topic: createdTopic, message: createdMessage};
			});

			const reaction = await asAccount(creator, () => ModuleBE_MessageReactionDB.addReaction({
				messageId: message._id,
				topicId: topic._id,
				emoji: '✨',
			}));
			expect(reaction.emoji).to.equal('✨');
			expect(reaction._auditorId).to.equal(creator._id);

			const listed = await asAccount(creator, () => ModuleBE_MessagingApi.queryReactions({messageIds: [message._id]}));
			expect(listed.reactions).to.have.length(1);
			expect(listed.reactions[0]._id).to.equal(reaction._id);

			await asAccount(creator, () => ModuleBE_MessageReactionDB.removeReaction({
				messageId: message._id,
				topicId: topic._id,
				emoji: '✨',
			}));
			const afterRemove = await asAccount(creator, () => ModuleBE_MessagingApi.queryReactions({messageIds: [message._id]}));
			expect(afterRemove.reactions).to.have.length(0);
			expect(ReactionSpy.calls.some(call => call.change === 'added')).to.equal(true);
			expect(ReactionSpy.calls.some(call => call.change === 'removed')).to.equal(true);
		});
	});

	it('adding the same emoji twice updates time without a second record', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator] = await provisionAccounts(`creator-${generateHex(8)}@test.local`);
			const {topic, message} = await asAccount(creator, async () => {
				const createdTopic = await createTopicForTest();
				const createdMessage = await ModuleBE_MessageDB.create.item({
					topicId: createdTopic._id,
					text: 'duplicate reaction',
				});
				return {topic: createdTopic, message: createdMessage};
			});

			const first = await asAccount(creator, () => ModuleBE_MessageReactionDB.addReaction({
				messageId: message._id,
				topicId: topic._id,
				emoji: '🎈',
			}));

			const second = await asAccount(creator, () => ModuleBE_MessageReactionDB.addReaction({
				messageId: message._id,
				topicId: topic._id,
				emoji: '🎈',
			}));

			expect(second._id).to.equal(first._id);
			expect(second.__updated).to.be.at.least(first.__updated);

			const listed = await asAccount(creator, () => ModuleBE_MessagingApi.queryReactions({messageIds: [message._id]}));
			expect(listed.reactions).to.have.length(1);
		});
	});

	it('refuses a caller who cannot read the message', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator, stranger] = await provisionAccounts(
				`creator-${generateHex(8)}@test.local`,
				`stranger-${generateHex(8)}@test.local`,
			);
			const {topic, message} = await asAccount(creator, async () => {
				const createdTopic = await createTopicForTest();
				const createdMessage = await ModuleBE_MessageDB.create.item({
					topicId: createdTopic._id,
					text: 'private to topic',
				});
				return {topic: createdTopic, message: createdMessage};
			});

			await asAccount(stranger, () => expectForbidden(() => ModuleBE_MessageReactionDB.addReaction({
				messageId: message._id,
				topicId: topic._id,
				emoji: '🔒',
			})));

			const listed = await asAccount(stranger, () => ModuleBE_MessagingApi.queryReactions({messageIds: [message._id]}));
			expect(listed.reactions).to.have.length(0);
		});
	});

	it('deletes reactions when the message is deleted', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator] = await provisionAccounts(`creator-${generateHex(8)}@test.local`);
			const {topic, message} = await asAccount(creator, async () => {
				const createdTopic = await createTopicForTest();
				const createdMessage = await ModuleBE_MessageDB.create.item({
					topicId: createdTopic._id,
					text: 'will cascade',
				});
				await ModuleBE_MessageReactionDB.addReaction({
					messageId: createdMessage._id,
					topicId: createdTopic._id,
					emoji: '🧹',
				});
				return {topic: createdTopic, message: createdMessage};
			});

			await asAccount(creator, () => ModuleBE_MessageDB.delete.unique(message._id));
			const listed = await asAccount(creator, () => ModuleBE_MessagingApi.queryReactions({messageIds: [message._id]}));
			expect(listed.reactions).to.have.length(0);
		});
	});
});