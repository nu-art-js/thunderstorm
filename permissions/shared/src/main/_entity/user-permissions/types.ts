import {DB_Object, DB_ProtoSeed, DB_Prototype, VersionsDeclaration} from '@nu-art/db-api-shared';
import type {ScopedAccessIds} from '../../document-access.js';

export const UserPermissions_DbKey = 'permissions--user-permissions';
type DBKey = typeof UserPermissions_DbKey;

type VersionTypes_UserPermissions = { '1.0.0': DB_UserPermissions };
type Versions = VersionsDeclaration<['1.0.0'], VersionTypes_UserPermissions>;
type UniqueKeys = '_id';
type GeneratedProps = never;
type Dependencies = {};
type Proto = DB_ProtoSeed<DB_UserPermissions, DBKey, GeneratedProps, Versions, UniqueKeys, Dependencies>;

export type DatabaseDef_UserPermissions = DB_Prototype<Proto>;
export type UI_UserPermissions = DatabaseDef_UserPermissions['uiType'];

export type DB_UserPermissions = DB_Object<DBKey> & {
	scopeEntries: string[];
	accessIds: ScopedAccessIds;
	/**
	 * When this account's access ids last changed. A browser that synced before it re-downloads every collection.
	 * Example: Harel leaves Nu-Art at 1000, so his next sync of every collection is a full sync.
	 */
	accessChangedAt?: number;
	/**
	 * Per collection: when a row of it was shared with, or unshared from, a group this account is in.
	 * Example: Adam unshares Work Cursor from Nu-Art at 1000, so Harel's `mcp-clients` gets 1000.
	 */
	collectionAccessChangedAt?: Record<string, number>;
};
