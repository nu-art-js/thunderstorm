import {tsValidateExists, tsValidateNumber, tsValidateOptionalId, tsValidateUniqueId, tsValidateValue, type Validator} from '@nu-art/ts-common';
import {Database} from '@nu-art/db-api-shared';
import {CircleMember_DbKey, CircleMemberCard, CircleMemberRole, DatabaseDef_CircleMember} from './types.js';
import {PermissionDBGroup} from '../../consts.js';

const circleMemberRoles: CircleMemberRole[] = ['owner', 'member'];

/** True for `{...}` literals only: not arrays, dates or class instances. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value))
		return false;

	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

/** The card is opaque: only its shape (an optional plain object) is checked. */
export const tsValidateCircleMemberCard: Validator<CircleMemberCard> = [tsValidateExists(false), (card?: CircleMemberCard) => {
	if (isPlainObject(card))
		return;

	return 'card must be a plain object';
}];

const Validator_ModifiableProps: DatabaseDef_CircleMember['modifiablePropsValidator'] = {
	circleId: tsValidateUniqueId,
	accountId: tsValidateUniqueId,
	role: tsValidateValue(circleMemberRoles),
	inviteId: tsValidateOptionalId,
	joinedAt: tsValidateNumber(),
	card: tsValidateCircleMemberCard,
};

const Validator_GeneratedProps: DatabaseDef_CircleMember['generatedPropsValidator'] = {};

export const DBDef_CircleMember: Database<DatabaseDef_CircleMember> = {
	modifiablePropsValidator: Validator_ModifiableProps,
	generatedPropsValidator: Validator_GeneratedProps,
	versions: ['1.0.0'],
	dbKey: CircleMember_DbKey,
	entityName: 'CircleMember',
	frontend: {
		group: PermissionDBGroup,
		name: 'circle-member',
	},
	backend: {
		name: `${PermissionDBGroup}--circle-members`,
	},
};
