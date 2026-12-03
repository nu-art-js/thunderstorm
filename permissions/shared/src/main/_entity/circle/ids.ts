import type {UniqueId} from '@nu-art/ts-common';
import {hashToUniqueId, stringToUniqueId} from '@nu-art/db-api-shared';
import type {DatabaseDef_AccessGroup} from '../access-group/types.js';

/** The circle's access group has the circle's own id. Its members are the members' personal groups. */
export const circleGroupId = (circleId: UniqueId) => stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(circleId);

/** The owner group holds only the owner's personal group, so a transfer is one membership change. */
export const circleOwnerGroupId = (circleId: UniqueId) => hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>(`${circleId}:owner`);

/** A personal access group id is the account id. */
export const personalGroupIdOf = (accountId: UniqueId) => stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(accountId);
