import type {UniqueId} from '@nu-art/ts-common';
import {DB_Object, DB_ProtoSeed, DB_Prototype, VersionsDeclaration} from '@nu-art/db-api-shared';

export const CircleMember_DbKey = 'permissions--circle-members';
type DBKey = typeof CircleMember_DbKey;

/** An opaque object owned by the app. Permissions stores it and never reads inside it. */
export type CircleMemberCard = Record<string, unknown>;

/** 1.0.0 also kept a role on the row. */
type DB_CircleMember_V1_0_0 = DB_CircleMember & { role: 'owner' | 'member' };

type VersionTypes_CircleMember = { '1.1.0': DB_CircleMember; '1.0.0': DB_CircleMember_V1_0_0 };
type Versions = VersionsDeclaration<['1.1.0', '1.0.0'], VersionTypes_CircleMember>;
type UniqueKeys = '_id';
type GeneratedProps = never;
type Dependencies = {};
type Proto = DB_ProtoSeed<DB_CircleMember, DBKey, GeneratedProps, Versions, UniqueKeys, Dependencies>;

export type DatabaseDef_CircleMember = DB_Prototype<Proto>;
export type UI_CircleMember = DatabaseDef_CircleMember['uiType'];

/** One account's membership in one circle. An owner has a row like everyone else; the circle's owner group says who the owners are. */
export type DB_CircleMember = DB_Object<DBKey> & {
	circleId: UniqueId;
	accountId: UniqueId;
	inviteId?: UniqueId;
	joinedAt: number;
	card?: CircleMemberCard;
};
