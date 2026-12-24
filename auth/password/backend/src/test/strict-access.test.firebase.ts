/*
 * @nu-art/password-auth-backend - Signing in works while every query without group ids is refused
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {generateHex} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {asSystem} from '@nu-art/document-access-backend';
import {ModuleBE_AccountDB, ModuleBE_SessionDB} from '@nu-art/user-account-backend';
import {ModuleBE_Permissions, ServiceAccountId_Bootstrap} from '@nu-art/permissions-backend';
import {ModuleBE_Email} from '@nu-art/ts-email-backend';
import {DefaultStormTestConfig_PasswordAuth, TestHelper_InterceptJwtHeader} from './utils/helpers.js';
import {ModuleBE_PasswordAuth, ModuleBE_PasswordResetTokenDB} from './_main.js';

const email = 'person@example.com';
const password = 'Password-1';
const deviceId = generateHex(32);

const StormTestConfig: StormTestInput = {
	...DefaultStormTestConfig_PasswordAuth,
	modules: [...DefaultStormTestConfig_PasswordAuth.modules, ModuleBE_PasswordResetTokenDB],
};

const register = () => ModuleBE_PasswordAuth.registerAccount({email, password, passwordCheck: password, deviceId});

const refusal = async (action: () => Promise<unknown>): Promise<number | undefined> => {
	try {
		await action();
	} catch (e: any) {
		return e.responseCode;
	}
	return undefined;
};

describe('Password Auth - strict document access', () => {
	it('refuses a query without group ids, and finds the session of a signed-in request', async () => {
		await stormTester(StormTestConfig, async () => {
			const account = await register();
			expect(await refusal(() => ModuleBE_AccountDB.query.where({})), 'accounts').to.equal(403);
			expect(await refusal(() => ModuleBE_SessionDB.query.where({})), 'sessions').to.equal(403);
			expect(await refusal(() => new MemStorage().init(() => ModuleBE_AccountDB.set.item({...account, description: 'x'}))), 'edit').to.equal(403);

			const jwt = await TestHelper_InterceptJwtHeader(ModuleBE_PasswordAuth.handleLogin({email, password, deviceId}));
			const session = await ModuleBE_SessionDB._session.query.byJwt(jwt);
			expect(session.accountId).to.equal(account._id);
		});
	});

	it('resets a password without anyone signed in, and the reset token stays out of reach of every person', async () => {
		await stormTester(StormTestConfig, async () => {
			const account = await register();
			const send = ModuleBE_Email.send;
			ModuleBE_Email.send = (async () => undefined) as never;
			try {
				await ModuleBE_PasswordAuth.requestReset({email});
			} finally {
				ModuleBE_Email.send = send;
			}

			const [resetToken] = await asSystem(() => ModuleBE_PasswordResetTokenDB.query.where({accountId: account._id}));
			const visibleToAdmin = await ModuleBE_Permissions.runAsServiceAccount(ServiceAccountId_Bootstrap, () =>
				ModuleBE_PasswordResetTokenDB.query.where({accountId: account._id}));
			expect(visibleToAdmin, 'an administrator').to.deep.equal([]);

			await ModuleBE_PasswordAuth.executeReset({token: resetToken.token, password: 'Password-2', passwordCheck: 'Password-2'});
			expect(await refusal(() => ModuleBE_PasswordAuth.handleLogin({email, password, deviceId})), 'old password').to.equal(401);
			const signedIn = await ModuleBE_PasswordAuth.handleLogin({email, password: 'Password-2', deviceId});
			expect(signedIn._id).to.equal(account._id);
			expect(await refusal(() => ModuleBE_PasswordAuth.executeReset({token: resetToken.token, password, passwordCheck: password})), 'used token').to.equal(400);
		});
	});
});
