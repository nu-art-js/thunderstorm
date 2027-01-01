import {ModuleBE_BaseDB} from '@nu-art/db-api-backend';
import {
	DatabaseDef_Account,
	DB_Account,
} from '@nu-art/user-account-shared';
import {
	DatabaseDef_LoginAttempt,
	DBDef_LoginAttempt,
	LoginMetadata,
	LoginStatus,
	LoginStatus_Failed,
	LoginStatus_Success,
} from '@nu-art/password-auth-shared';
import {currentTimeMillis, Day, filterKeys, OnDispatch} from '@nu-art/ts-common';
import {asSystem} from '@nu-art/document-access-backend';
import {ModuleBE_Scheduler} from '@nu-art/firebase-backend';
import {OnLoginFailed} from './dispatchers.js';
import {MemKey_HttpRequest} from '@nu-art/http-server';
import {DispatchKey_AccountLoginAttempts, graph_OnAccountDeleted, OnUserLogin, type OnAccountDeleted} from '@nu-art/user-account-backend';

type Config = {
	/** How often old sign-ins are looked for. */
	scheduleInterval: number;
	/** A sign-in holds an IP address and a device, so it is deleted after this time. */
	keepFor: number;
}

export class ModuleBE_LoginAttemptDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_LoginAttempt, Config>
	implements OnLoginFailed, OnUserLogin, OnAccountDeleted {

	__onLoginFailed(accountId: DatabaseDef_Account['id']) {
		return this.createLoginAttempt(accountId, LoginStatus_Failed);
	}

	__onUserLogin(account: DB_Account) {
		this.logDebug(`__onUserLogin: recording success for _id='${account._id}'`);
		return this.createLoginAttempt(account._id, LoginStatus_Success);
	}

	@OnDispatch(graph_OnAccountDeleted, {key: DispatchKey_AccountLoginAttempts})
	async __onAccountDeleted(account: DB_Account): Promise<void> {
		const attempts = await this.query.unManipulatedQuery({where: {accountId: account._id}});
		for (const attempt of attempts)
			await this.delete.unique(attempt._id);
	}

	constructor() {
		super(DBDef_LoginAttempt);
		this.setDefaultConfig({scheduleInterval: Day, keepFor: 365 * Day});
	}

	init() {
		super.init();
		ModuleBE_Scheduler.subscribe(this, this.deleteOld);
	}

	scheduleIntervalMs() {
		return this.config.scheduleInterval;
	}

	async deleteOld(): Promise<void> {
		await asSystem(() => this.delete.query({where: {__created: {$lt: currentTimeMillis() - this.config.keepFor}}}));
	}

	private createLoginAttempt = async (accountId: DatabaseDef_Account['id'], status: LoginStatus) => {
		return this.set.item({
			accountId,
			status,
			metadata: this.collectLoginMetadata()
		});
	};

	/**
	 * A sign-in that is not a password login may come with no body. Example: a Google sign-in's GET callback records no deviceId.
	 */
	collectLoginMetadata = (): LoginMetadata => {
		const request = MemKey_HttpRequest.get();

		return filterKeys({
			ipAddress: (request.headers['x-forwarded-for'] as string) || request.socket?.remoteAddress,
			deviceId: request.body?.deviceId
		});
	};
}

export const ModuleBE_LoginAttemptDB = new ModuleBE_LoginAttemptDB_Class();
