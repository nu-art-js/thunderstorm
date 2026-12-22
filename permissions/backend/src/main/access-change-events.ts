import {Dispatcher, UniqueId} from '@nu-art/ts-common';

/**
 * Accounts whose reach changed at `at`. No `dbKeys`: their access ids changed, so every collection may differ.
 * With `dbKeys`: a row of those collections was shared with, or unshared from, a group they are in.
 * Example: Harel leaves Nu-Art: `{accountIds: [harel], at}`. Adam unshares Work Cursor: `{accountIds: [adam, harel], dbKeys: ['mcp-clients'], at}`.
 */
export type AccountAccessChange = {
	accountIds: UniqueId[];
	dbKeys?: string[];
	at: number;
};

/** After the accounts' permission rows carry the change. The app moves the sync stamps, so their browsers sync. */
export interface OnAccountAccessChanged {
	__onAccountAccessChanged(change: AccountAccessChange): Promise<void>;
}

export const dispatcher_accountAccessChanged = new Dispatcher<OnAccountAccessChanged, '__onAccountAccessChanged'>('__onAccountAccessChanged');
