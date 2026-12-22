import {DB_Object, DB_ProtoSeed, DB_Prototype, VersionsDeclaration} from '@nu-art/db-api-shared';
import type {DB_Account} from '@nu-art/user-account-shared';
import {UniqueId} from '@nu-art/ts-common';

export const MessageReaction_DbKey = 'message-reactions';
type DBKey = typeof MessageReaction_DbKey;

type VersionTypes_MessageReaction = {'1.0.0': DB_MessageReaction};
type Versions = VersionsDeclaration<['1.0.0'], VersionTypes_MessageReaction>;
type UniqueKeys = 'messageId' | 'emoji' | '_auditorId';
type GeneratedKeys = '_auditorId';
type Dependencies = {};
type Proto = DB_ProtoSeed<DB_MessageReaction, DBKey, GeneratedKeys, Versions, UniqueKeys, Dependencies>;

export type DB_MessageReaction = DB_Object<DBKey> & {
	messageId: UniqueId;
	topicId: UniqueId;
	emoji: string;
	_auditorId: DB_Account['_id'];
};

export type DatabaseDef_MessageReaction = DB_Prototype<Proto>;
export type UI_MessageReaction = DatabaseDef_MessageReaction['uiType'];