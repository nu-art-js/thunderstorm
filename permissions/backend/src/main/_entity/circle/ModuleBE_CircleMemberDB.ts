import {HttpCodes} from '@nu-art/api-types';
import {ModuleBE_BaseDB, PostWriteProcessingDataShape} from '@nu-art/db-api-backend';
import type {CircleMemberCard, DatabaseDef_CircleMember, DB_CircleMember} from '@nu-art/permissions-shared';
import {DBDef_CircleMember, isPlainObject} from '@nu-art/permissions-shared';
import {CollectionActionType} from '@nu-art/firebase-backend';
import {Dispatcher} from '@nu-art/ts-common';
import {circleWriteAllowed} from './circle-context.js';
import {dispatcher_circleLeaving} from './circle-events.js';
import {ModuleBE_Permissions} from '../../modules/ModuleBE_Permissions.js';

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
	}

	/**
	 * Rows are created only by create-circle (the owner) and accept (a member).
	 * circleId, accountId, inviteId and joinedAt never change. The role changes only through transfer.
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

		if (instance.role !== original.role && !circleWriteAllowed('transfer'))
			throw HttpCodes._4XX.FORBIDDEN('A member role changes only through transfer');
	}

	/**
	 * Leave (own row), removal (owner deletes a member) and delete-circle all pass here.
	 * After the document-access check: the owner row stays while other members remain,
	 * then `__onCircleLeaving` is awaited for each row; a failing listener stops the delete.
	 */
	async canDeleteItems(dbItems: DatabaseDef_CircleMember['dbType'][]) {
		await super.canDeleteItems(dbItems);

		const deletingIds = new Set(dbItems.map(item => item._id));
		for (const item of dbItems) {
			if (item.role !== 'owner')
				continue;

			const rows = await ModuleBE_Permissions.runAsSystemContext([], () => this.query.where({circleId: item.circleId}));
			if (rows.some(row => !deletingIds.has(row._id)))
				throw HttpCodes._4XX.FORBIDDEN('The circle owner cannot leave while other members remain');
		}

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
