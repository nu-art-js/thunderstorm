/*
 * @nu-art/password-auth-backend - A sign-in is deleted after a year
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {currentTimeMillis, Day, generateHex} from '@nu-art/ts-common';
import {stormTester} from '@nu-art/storm-testalot';
import {asSystem} from '@nu-art/document-access-backend';
import {DefaultStormTestConfig_PasswordAuth} from './utils/helpers.js';
import {ModuleBE_FailedLoginAttemptDB, ModuleBE_LoginAttemptDB, ModuleBE_PasswordAuth} from './_main.js';

const email = 'person@example.com';
const password = 'Password-1';
const deviceId = generateHex(32);

describe('Password Auth - old sign-ins', () => {
	for (const module of [ModuleBE_LoginAttemptDB, ModuleBE_FailedLoginAttemptDB])
		it(`deletes what is older than a year and keeps the rest - ${module.dbDef.dbKey}`, async () => {
			await stormTester(DefaultStormTestConfig_PasswordAuth, async () => {
				const {_id: accountId} = await ModuleBE_PasswordAuth.registerAccount({email, password, passwordCheck: password, deviceId});
				const rows = () => asSystem(() => module.query.unManipulatedQuery({where: {accountId}}) as Promise<{_id: string}[]>);
				const signInWrongly = () => ModuleBE_PasswordAuth.handleLogin({email, password: 'wrong', deviceId}).catch(() => undefined);
				const age = (_id: string, days: number) =>
					module.collection['mongoCollection'].updateOne({_id} as never, {$set: {__created: currentTimeMillis() - days * Day}} as never);

				await signInWrongly();
				const [old] = await rows();
				await age(old._id, 366);
				await signInWrongly();
				const recent = (await rows()).filter(({_id}) => _id !== old._id);
				expect(recent).to.have.length.greaterThan(0);
				await age(recent[0]._id, 364);

				await module.deleteOld();
				expect((await rows()).map(({_id}) => _id)).to.have.members(recent.map(({_id}) => _id));
			});
		});
});
