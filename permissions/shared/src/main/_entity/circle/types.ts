import type {UniqueId} from '@nu-art/ts-common';
import {DB_Object, DB_ProtoSeed, DB_Prototype, VersionsDeclaration} from '@nu-art/db-api-shared';

export const Circle_DbKey = 'permissions--circles';
type DBKey = typeof Circle_DbKey;

/** One invite link of a circle. Uses are counted from the member rows that carry its id. */
export type CircleInvite = {
	id: UniqueId;
	createdAt: number;
	expiresAt: number;
	maxUses: number;
	revokedAt?: number;
};

/** 1.0.0 also named one owner on the row. */
type DB_Circle_V1_0_0 = DB_Circle & { ownerAccountId: UniqueId };

type VersionTypes_Circle = { '1.1.0': DB_Circle; '1.0.0': DB_Circle_V1_0_0 };
type Versions = VersionsDeclaration<['1.1.0', '1.0.0'], VersionTypes_Circle>;
type UniqueKeys = '_id';
type GeneratedProps = never;
type Dependencies = {};
type Proto = DB_ProtoSeed<DB_Circle, DBKey, GeneratedProps, Versions, UniqueKeys, Dependencies>;

export type DatabaseDef_Circle = DB_Prototype<Proto>;
export type UI_Circle = DatabaseDef_Circle['uiType'];

/**
 * A circle. Its access group has the same id (type `circle`, members = the members' personal groups).
 * The owner group (see circleOwnerGroupId) owns the circle: its members are the owners, and no field repeats who they are.
 */
export type DB_Circle = DB_Object<DBKey> & {
	label: string;
	invites: CircleInvite[];
};
