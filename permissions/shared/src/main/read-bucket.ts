import {hashToUniqueId} from '@nu-art/db-api-shared';
import type {ScopedAccessIds} from './document-access.js';
import type {DatabaseDef_AccessGroup} from './_entity/access-group/types.js';

/**
 * The read bucket: created empty on Permissions Admin login if it is missing. Nobody is a member.
 * Every request that loads a caller attaches this id to MemKey_UserAccessIds.
 * Public-read entities put it in __access.readers. Only the bootstrap system service account writes it.
 */
export const AccessKey_ReadBucket = 'read-bucket';
export const GroupId_ReadBucket = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/read-bucket');

/** Put the read bucket on this caller. Does not write the group. Idempotent. */
export function attachReadBucket(accessIds: ScopedAccessIds): ScopedAccessIds {
	const held = accessIds[AccessKey_ReadBucket] ?? [];
	if (held.includes(GroupId_ReadBucket))
		return accessIds;

	return {...accessIds, [AccessKey_ReadBucket]: [...held, GroupId_ReadBucket]};
}
