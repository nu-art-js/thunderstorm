/*
 * @nu-art/password-auth-backend - Sign-ups that meet another change of the same groups
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {runProjectSetup, setProjectSetupRoots} from '@nu-art/action-processor-backend';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import {asSystem} from '@nu-art/document-access-backend';
import {ModuleBE_Firebase} from '@nu-art/firebase-backend';
import {MemKey_HttpRequest, MemKey_HttpResponse} from '@nu-art/http-server';
import {DispatchKey_PermissionsGroups, GroupId_AppDefault, ModuleBE_AccessGroupDB} from '@nu-art/permissions-backend';
import {stormTester, type StormTestInput} from '@nu-art/storm-testalot';
import {generateHex, sleep} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {ModuleBE_AccountDB} from '@nu-art/user-account-backend';
import {expect} from 'chai';
import {ModuleBE_PasswordAuth} from './_main.js';
import {DefaultStormTestConfig_PasswordAuth} from './utils/helpers.js';

/** Longer than a few quick tries. On a server far from its database a sign-up holds the default group for seconds. */
const SlowSignUpMs = 1000;

const Test_Mongo: StormTestInput = {
	...DefaultStormTestConfig_PasswordAuth,
	modules: [ModuleBE_Firebase, ...DefaultStormTestConfig_PasswordAuth.modules],
	config: {
		...DefaultStormTestConfig_PasswordAuth.config,
		ModuleBE_Firebase: {
			mongo: {
				mongoUrl: `mongodb://${process.env.MONGODB_EMULATOR_HOST}`,
				params: {directConnection: 'true', replicaSet: 'rs0'},
			},
		},
	},
};

/** Each request has its own memory, as on a server. */
const signUp = (name: string) => new MemStorage().init(async () => {
	MemKey_HttpRequest.set({headers: {}, socket: {remoteAddress: '127.0.0.1'}, body: {}} as never);
	MemKey_HttpResponse.set({setHeader: () => undefined} as never);
	const account = await ModuleBE_PasswordAuth.registerAccount({email: `${name}@test.local`, password: '1234', passwordCheck: '1234', deviceId: generateHex(32)});
	return stringToUniqueId(account._id);
});

const defaultMembers = async () => (await asSystem(() => ModuleBE_AccessGroupDB.query.unique(GroupId_AppDefault)))!.members;

describe('Accounts - Register while the same groups change', () => {
	const {onAccountCreated} = ModuleBE_AccountDB.impl;
	beforeEach(() => {
		setProjectSetupRoots(DispatchKey_PermissionsGroups);
		ModuleBE_AccountDB.impl.onAccountCreated = async account => {
			await onAccountCreated(account);
			await sleep(SlowSignUpMs);
		};
	});
	afterEach(() => {
		setProjectSetupRoots();
		ModuleBE_AccountDB.impl.onAccountCreated = onAccountCreated;
	});

	it('people who sign up at the same moment all get an account and join the default group', async () => {
		await stormTester(Test_Mongo, async () => {
			await runProjectSetup();
			const people = await Promise.all(['ada', 'bob', 'eve'].map(signUp));
			expect(await defaultMembers()).to.include.members(people);
		});
	});

	it('a person who signs up while setup runs gets an account, and setup completes', async () => {
		await stormTester(Test_Mongo, async () => {
			await runProjectSetup();
			const setups = async () => {
				for (let i = 0; i < 5; i++)
					await runProjectSetup();
			};
			const [person] = await Promise.all([signUp('ada'), setups()]);
			expect(await defaultMembers()).to.include(person);
		});
	});
});
