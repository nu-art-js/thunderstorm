import {hashToUniqueId} from '@nu-art/db-api-shared';
import type {DatabaseDef_AccessGroup} from '@nu-art/permissions-shared';

/**
 * Stable ids. These groups are not registered, so project setup does not mint them.
 * A message is readable when the caller holds one of the topic's readers.
 */
export const MessagingReadGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/messaging-read');
export const MessagingWriteGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/messaging-write');
export const MessagingDeleteGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/messaging-delete');
export const MessagingAdminGroupId = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/messaging-admin');
