import {SessionKey_BE} from '@nu-art/user-account-backend';
import {MemKey} from '@nu-art/ts-common/mem-storage/MemStorage';
import type {DBPointer, UniqueId} from '@nu-art/ts-common';
import type {ScopedAccessIds} from '@nu-art/permissions-shared';
import {SessionData_StrictMode} from '@nu-art/permissions-shared';

export const SessionKey_StrictMode_BE = new SessionKey_BE<SessionData_StrictMode>('strictMode');

export const MemKey_UserScopePermissions = new MemKey<string[]>('user-scope-permissions');

/** The caller's access change stamps, loaded with their permissions. See `DB_UserPermissions.accessChangedAt`. */
export type UserAccessChangedAt = { all?: number; collections?: Record<string, number> };
export const MemKey_UserAccessChangedAt = new MemKey<UserAccessChangedAt>('user-access-changed-at', false);

/**
 * When the caller's access to `dbKey` last changed, or undefined outside a request.
 * Example: `{all: 900, collections: {'mcp-clients': 1000}}` gives 1000 for `mcp-clients` and 900 for any other collection.
 */
export const callerAccessChangedAt = (dbKey: string): number | undefined => {
	const stamps = MemKey_UserAccessChangedAt.peak();
	if (!stamps)
		return undefined;

	return Math.max(stamps.all ?? 0, stamps.collections?.[dbKey] ?? 0) || undefined;
};
export const MemKey_UserEntityContexts = new MemKey<DBPointer[]>('user-entity-contexts');
export const MemKey_ServiceAccountId = new MemKey<string>('service-account-id');
export const MemKey_UserAccessIds = new MemKey<ScopedAccessIds>('user-access-ids');

/** Set by `boundCallerAccessBy` so a later reload of this request applies the same bound. */
export type CallerAccessBound = {accountId: UniqueId; exemptGroupIds: UniqueId[]};
export const MemKey_CallerAccessBound = new MemKey<CallerAccessBound>('caller-access-bound');

/**
 * Extra readers for a login session created in this context. A refreshed session keeps them.
 * Example: a sign-in to Alice's MCP connection by Erin is readable by Alice and Erin, not only by the connection's job account.
 */
export const MemKey_SessionExtraReaders = new MemKey<UniqueId[]>('session-extra-readers');
