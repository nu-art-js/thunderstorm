import {Database} from '@nu-art/db-api-shared';
import {exists, InvalidResult, tsValidateString, tsValidateUniqueId} from '@nu-art/ts-common';
import {MessagingDBGroup} from '../consts.js';
import {DatabaseDef_MessageReaction} from './types.js';

const Validator_GeneratedProps_MessageReaction: DatabaseDef_MessageReaction['generatedPropsValidator'] = {
	_auditorId: tsValidateUniqueId,
};

const Validator_ModifiableProps_MessageReaction = (instance?: DatabaseDef_MessageReaction['uiType']): InvalidResult<DatabaseDef_MessageReaction['uiType']> => {
	if (!exists(instance))
		return 'No object received';

	if (!exists(instance.messageId))
		return 'messageId is required';

	if (!exists(instance.topicId))
		return 'topicId is required';

	if (!exists(instance.emoji) || instance.emoji.length === 0)
		return 'emoji is required';

	return undefined;
};

export const DBDef_MessageReaction: Database<DatabaseDef_MessageReaction> = {
	dbKey: 'message-reactions',
	entityName: 'MessageReaction',
	modifiablePropsValidator: Validator_ModifiableProps_MessageReaction as DatabaseDef_MessageReaction['modifiablePropsValidator'],
	generatedPropsValidator: Validator_GeneratedProps_MessageReaction,
	generatedProps: ['_auditorId'],
	versions: ['1.0.0'],
	uniqueKeys: ['messageId', 'emoji', '_auditorId'],
	frontend: {
		group: MessagingDBGroup,
		name: 'message-reaction',
	},
	backend: {
		name: 'message-reactions',
	},
};