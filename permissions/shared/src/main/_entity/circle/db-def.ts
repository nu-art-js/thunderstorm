import {tsValidateArray, tsValidateNumber, tsValidateResult, tsValidateString, tsValidateUniqueId, tsValidateCustom} from '@nu-art/ts-common';
import {Database, defineVersionUpgradeProcessor} from '@nu-art/db-api-shared';
import {Circle_DbKey, CircleInvite, DatabaseDef_Circle} from './types.js';
import {PermissionDBGroup} from '../../consts.js';

const Validator_CircleInvite = {
	id: tsValidateUniqueId,
	createdAt: tsValidateNumber(),
	expiresAt: tsValidateNumber(),
	maxUses: tsValidateNumber(),
	revokedAt: tsValidateNumber(false),
};

const tsValidateCircleInvite = tsValidateCustom<CircleInvite>((invite?: CircleInvite, _parent?: any, strict = true) => tsValidateResult(invite, Validator_CircleInvite, undefined, strict) as any);

const Validator_ModifiableProps: DatabaseDef_Circle['modifiablePropsValidator'] = {
	label: tsValidateString(),
	invites: tsValidateArray(tsValidateCircleInvite),
};

const Validator_GeneratedProps: DatabaseDef_Circle['generatedPropsValidator'] = {};

/** 1.0.0 to 1.1.0: the owner group alone says who owns a circle. It already holds the owner named on the row. */
export const upgradeCircle_V1_0_0 = defineVersionUpgradeProcessor<DatabaseDef_Circle['dbType']>(item => {
	delete (item as { ownerAccountId?: unknown }).ownerAccountId;
});

export const DBDef_Circle: Database<DatabaseDef_Circle> = {
	modifiablePropsValidator: Validator_ModifiableProps,
	generatedPropsValidator: Validator_GeneratedProps,
	versions: ['1.1.0', '1.0.0'],
	dbKey: Circle_DbKey,
	entityName: 'Circle',
	frontend: {
		group: PermissionDBGroup,
		name: 'circle',
	},
	backend: {
		name: `${PermissionDBGroup}--circles`,
	},
};
