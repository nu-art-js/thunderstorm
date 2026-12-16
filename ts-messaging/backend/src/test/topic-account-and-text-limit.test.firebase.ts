/*
 * @nu-art/ts-messaging-backend - topic account membership + message text limit
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {ApiException, generateHex} from '@nu-art/ts-common';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {stormTester} from '@nu-art/storm-testalot';
import type {StormTestInput} from '@nu-art/storm-testalot';
import {deriveEntityGroupId, ModuleBE_AccessGroupDB, ModuleBE_Permissions} from '@nu-art/permissions-backend';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import type {DatabaseDef_AccessGroup} from '@nu-art/permissions-shared';
import {ModuleBE_MessageDB} from '../main/ModuleBE_MessageDB.js';
import {ModuleBE_MessagingAccess} from '../main/messaging-access-wiring.js';
import {
	asAccount,
	createTopicForTest,
	expectForbidden,
	provisionAccounts,
	StormTest_MessagingAcl,
	TEST_MONGO_DB,
} from './utils/helpers.js';

const TextLimit = 64;

const StormTest_TopicAccountText: StormTestInput = {
	...StormTest_MessagingAcl,
	config: {
		...StormTest_MessagingAcl.config,
		ModuleBE_MessagingAccess: {maxMessageTextLength: TextLimit},
	},
};

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

async function membersOf(topicId: string, accessKey: 'readers' | 'writers', accountId: string): Promise<boolean> {
	const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(accountId);
	const group = await ModuleBE_AccessGroupDB.query.uniqueUnmanipulated(deriveEntityGroupId(topicId, accessKey));
	return !!group?.members.includes(personalGroupId);
}

describe('ts-messaging topic account membership and text limit', () => {
	it('addAccountToTopic grants read and write; removeAccountFromTopic revokes both', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator, guest] = await provisionAccounts(
				`creator-${generateHex(8)}@test.local`,
				`guest-${generateHex(8)}@test.local`,
			);

			const {topic, message} = await asAccount(creator, async () => {
				const createdTopic = await createTopicForTest();
				await ModuleBE_MessagingAccess.addAccountToTopic(createdTopic._id, guest._id);
				await ModuleBE_Permissions.recomputePermissionsForUsers([guest._id]);
				expect(await membersOf(createdTopic._id, 'readers', guest._id)).to.equal(true);
				expect(await membersOf(createdTopic._id, 'writers', guest._id)).to.equal(true);

				const createdMessage = await ModuleBE_MessageDB.create.item({
					topicId: createdTopic._id,
					text: 'visible to guest after add',
				});

				await asAccount(guest, async () => {
					const read = await ModuleBE_MessageDB.query.unique(createdMessage._id);
					expect(read?._id).to.equal(createdMessage._id);
					await ModuleBE_MessageDB.create.item({
						topicId: createdTopic._id,
						text: 'guest post after add',
					});
				});

				await ModuleBE_MessagingAccess.removeAccountFromTopic(createdTopic._id, guest._id);
				await ModuleBE_Permissions.recomputePermissionsForUsers([guest._id]);

				return {topic: createdTopic, message: createdMessage};
			});

			const stillThere = await asAccount(creator, () => ModuleBE_MessageDB.query.unique(message._id));
			expect(stillThere?._id).to.equal(message._id);

			await asAccount(guest, async () => {
				const read = await ModuleBE_MessageDB.query.unique(message._id);
				expect(read).to.equal(undefined);
				await expectForbidden(() => ModuleBE_MessageDB.create.item({
					topicId: topic._id,
					text: 'guest post after remove',
				}));
			});
		});
	});

	it('removeAccountFromTopic twice is a no-op when the account is not on the topic', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [creator, guest] = await provisionAccounts(
				`creator-${generateHex(8)}@test.local`,
				`guest-${generateHex(8)}@test.local`,
			);

			await asAccount(creator, async () => {
				const topic = await createTopicForTest();
				await ModuleBE_MessagingAccess.addAccountToTopic(topic._id, guest._id);
				await ModuleBE_MessagingAccess.removeAccountFromTopic(topic._id, guest._id);
				await ModuleBE_MessagingAccess.removeAccountFromTopic(topic._id, guest._id);
				expect(await membersOf(topic._id, 'readers', guest._id)).to.equal(false);
				expect(await membersOf(topic._id, 'writers', guest._id)).to.equal(false);
			});
		});
	});

	it('accepts text at maxMessageTextLength and refuses longer text with limit and length in the error', async () => {
		await stormTester(StormTest_TopicAccountText, async () => {
			const [creator] = await provisionAccounts(`creator-${generateHex(8)}@test.local`);
			const atLimit = 'a'.repeat(TextLimit);
			const overLimit = 'b'.repeat(TextLimit + 1);

			await asAccount(creator, async () => {
				const topic = await createTopicForTest();
				const message = await ModuleBE_MessageDB.create.item({topicId: topic._id, text: atLimit});
				expect(message.text).to.equal(atLimit);

				try {
					await ModuleBE_MessageDB.create.item({topicId: topic._id, text: overLimit});
					expect.fail('expected ApiException');
				} catch (e) {
					expect(e).to.be.instanceOf(ApiException);
					expect((e as ApiException).responseCode).to.equal(400);
					const errorText = String((e as ApiException).message ?? e);
					expect(errorText).to.include(String(TextLimit));
					expect(errorText).to.include(String(TextLimit + 1));
				}
			});
		});
	});
});