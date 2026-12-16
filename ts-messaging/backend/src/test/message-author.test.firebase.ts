/*
 * @nu-art/ts-messaging-backend — Message author cannot be forged on create or update
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {generateHex} from '@nu-art/ts-common';
import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {stormTester} from '@nu-art/storm-testalot';
import {ModuleBE_MessageDB} from '../main/ModuleBE_MessageDB.js';
import {withMessageAuthor} from '../main/message-author.js';
import {
	asAccount,
	createTopicForTest,
	expectForbidden,
	provisionAccounts,
	StormTest_MessagingAcl,
	TEST_MONGO_DB,
} from './utils/helpers.js';

ModuleBE_BaseDB.setMongoDbName(TEST_MONGO_DB);

describe('ts-messaging message author', () => {
	it('create stamps the authenticated writer, not another account id from the client', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [writer, other] = await provisionAccounts(
				`writer-${generateHex(8)}@test.local`,
				`other-${generateHex(8)}@test.local`,
			);
			await asAccount(writer, async () => {
				const topic = await createTopicForTest();
				const message = await ModuleBE_MessageDB.create.item({
					topicId: topic._id,
					text: 'not impersonating',
					_auditorId: other._id,
				} as Parameters<typeof ModuleBE_MessageDB.create.item>[0]);
				expect(message._auditorId).to.equal(writer._id);
			});
		});
	});

	it('update refuses a different _auditorId', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [author, other] = await provisionAccounts(
				`author-${generateHex(8)}@test.local`,
				`other-${generateHex(8)}@test.local`,
			);
			await asAccount(author, async () => {
				const topic = await createTopicForTest();
				const message = await ModuleBE_MessageDB.create.item({
					topicId: topic._id,
					text: 'original',
				});
				await expectForbidden(() => ModuleBE_MessageDB.set.item({
					...message,
					text: 'edited',
					_auditorId: other._id,
				} as Parameters<typeof ModuleBE_MessageDB.set.item>[0]));
			});
		});
	});

	it('withMessageAuthor lets trusted server code name the author', async () => {
		await stormTester(StormTest_MessagingAcl, async () => {
			const [writer, personaAccount] = await provisionAccounts(
				`writer-${generateHex(8)}@test.local`,
				`persona-${generateHex(8)}@test.local`,
			);
			await asAccount(writer, async () => {
				const topic = await createTopicForTest();
				const message = await withMessageAuthor(personaAccount._id, () => ModuleBE_MessageDB.create.item({
					topicId: topic._id,
					text: 'persona line',
				}));
				expect(message._auditorId).to.equal(personaAccount._id);
			});
		});
	});
});