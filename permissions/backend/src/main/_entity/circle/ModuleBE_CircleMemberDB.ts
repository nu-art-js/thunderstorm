import {HttpCodes} from '@nu-art/api-types';
import {ModuleBE_BaseDB, PostWriteProcessingDataShape} from '@nu-art/db-api-backend';
import type {CircleMemberCard, DatabaseDef_CircleMember, DB_CircleMember} from '@nu-art/permissions-shared';
import {DBDef_CircleMember, isPlainObject, upgradeCircleMember_V1_0_0} from '@nu-art/permissions-shared';
import {CollectionActionType} from '@nu-art/firebase-backend';
import {Dispatcher} from '@nu-art/ts-common';
import {circleWriteAllowed} from './circle-context.js';
import {dispatcher_circleLeaving} from './circle-events.js';
import {removeCircleOwner} from './circle-owners.js';

const ImmutableMemberProps: (keyof DB_CircleMember)[] = ['circleId', 'accountId', 'inviteId', 'joinedAt'];

export type CircleMembershipChange = {
	added: DB_CircleMember[];
	removed: DB_CircleMember[];
};

/** Internal: keeps each circle group's members equal to its member rows. */
export interface OnCircleMembershipChanged {
	__onCircleMembershipChanged(change: CircleMembershipChange): Promise<void>;
}

const dispatcher_circleMembershipChanged = new Dispatcher<OnCircleMembershipChanged, '__onCircleMembershipChanged'>('__onCircleMembershipChanged');

/**
 * A card is a name and an optional picture. An email or any other field is refused.
 * Example: `{name: 'Ada', email: 'ada@example.com'}` throws.
 */
export function assertCircleMemberCard(card?: CircleMemberCard): void {
	if (card === undefined)
		return;

	if (!isPlainObject(card))
		throw HttpCodes._4XX.BAD_REQUEST('A member card must be a plain object');

	for (const [key, value] of Object.entries(card)) {
		if (key !== 'name' && key !== 'avatar')
			throw HttpCodes._4XX.BAD_REQUEST('A member card is a name and an optional picture');

		if (typeof value === 'string' && value.includes('@'))
			throw HttpCodes._4XX.BAD_REQUEST('A member card cannot contain an email');
	}
}

export class ModuleBE_CircleMemberDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_CircleMember> {

	constructor() {
		super(DBDef_CircleMember);
		this.registerVersionUpgradeProcessor('1.0.0', upgradeCircleMember_V1_0_0);
	}

	/**
	 * Rows are created only by create-circle and accept.
	 * circleId, accountId, inviteId and joinedAt never change.
	 * Who may write at all (the member or the owner group) is the row's writers.
	 */
	protected async preWriteProcessing(instance: DB_CircleMember, original?: DatabaseDef_CircleMember['dbType']): Promise<void> {
		assertCircleMemberCard(instance.card);
		if (!original) {
			if (!circleWriteAllowed('create'))
				throw HttpCodes._4XX.FORBIDDEN('A circle member is added only by creating the circle or accepting an invite');

			return;
		}

		const changed = ImmutableMemberProps.filter(key => instance[key] !== original[key]);
		if (changed.length)
			throw HttpCodes._4XX.FORBIDDEN(`Circle member fields cannot change: ${changed.join(', ')}`);
	}

	/**
	 * Leave (own row), removal (an owner deletes a member) and delete-circle all pass here.
	 * After the document-access check: someone who leaves also stops being an owner, in the same transaction, and the last owner cannot leave,
	 * then `__onCircleLeaving` is awaited for each row; a failing listener stops the delete.
	 */
	async canDeleteItems(dbItems: DatabaseDef_CircleMember['dbType'][]) {
		await super.canDeleteItems(dbItems);

		if (!circleWriteAllowed('delete'))
			for (const item of dbItems)
				await removeCircleOwner(item.circleId, item.accountId);

		for (const item of dbItems)
			await dispatcher_circleLeaving.dispatchModuleAsync({circleId: item.circleId, accountId: item.accountId});
	}

	protected async postWriteProcessing(data: PostWriteProcessingDataShape<DatabaseDef_CircleMember['dbType']>, _actionType: CollectionActionType) {
		const updated = Array.isArray(data.updated) ? data.updated : data.updated ? [data.updated] : [];
		const before = Array.isArray(data.before) ? data.before : data.before ? [data.before] : [];
		const deleted = Array.isArray(data.deleted) ? data.deleted : data.deleted ? [data.deleted] : [];

		const added = updated.filter((_row, index) => !before[index]);
		if (!added.length && !deleted.length)
			return;

		await dispatcher_circleMembershipChanged.dispatchModuleAsync({added, removed: deleted});
	}
}

export const ModuleBE_CircleMemberDB = new ModuleBE_CircleMemberDB_Class();
