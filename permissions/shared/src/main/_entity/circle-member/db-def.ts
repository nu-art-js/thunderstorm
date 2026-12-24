import {tsValidateExists, tsValidateNumber, tsValidateOptionalId, tsValidateUniqueId, type Validator} from '@nu-art/ts-common';
import {Database, defineVersionUpgradeProcessor} from '@nu-art/db-api-shared';
import {CircleMember_DbKey, CircleMemberCard, DatabaseDef_CircleMember} from './types.js';
import {PermissionDBGroup} from '../../consts.js';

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
	inviteId: tsValidateOptionalId,
	joinedAt: tsValidateNumber(),
	card: tsValidateCircleMemberCard,
};

const Validator_GeneratedProps: DatabaseDef_CircleMember['generatedPropsValidator'] = {};

/** 1.0.0 to 1.1.0: a member row has no role. */
export const upgradeCircleMember_V1_0_0 = defineVersionUpgradeProcessor<DatabaseDef_CircleMember['dbType']>(item => {
	delete (item as { role?: unknown }).role;
});

export const DBDef_CircleMember: Database<DatabaseDef_CircleMember> = {
	modifiablePropsValidator: Validator_ModifiableProps,
	generatedPropsValidator: Validator_GeneratedProps,
	versions: ['1.1.0', '1.0.0'],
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
