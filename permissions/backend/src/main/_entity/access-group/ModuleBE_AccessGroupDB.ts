import {currentTimeMillis, Dispatcher, filterDuplicates, UniqueId} from '@nu-art/ts-common';
import {hashToUniqueId} from '@nu-art/db-api-shared';
import {HttpCodes} from '@nu-art/api-types';
import {ModuleBE_BaseDB, PostWriteProcessingDataShape} from '@nu-art/db-api-backend';
import type {DatabaseDef_AccessGroup, DB_AccessGroup} from '@nu-art/permissions-shared';
import {DBDef_AccessGroup} from '@nu-art/permissions-shared';
import {CollectionActionType} from '@nu-art/firebase-backend';
import {applyCapabilityEnsure, capabilityEnsureIsDirty, type CapabilityEnsureDesired} from './capability-ensure.js';


/**
 * What changed in the group graph.
 * `groupIds`: every account under these groups is recomputed. Example: a new group, a scope change, a delete.
 * `memberIds`: only accounts under these members are recomputed. Example: adding `sa` to group X touches `sa`, not X's other members.
 */
export type AccessGroupChange = {
	groupIds: UniqueId[];
	memberIds: UniqueId[];
};

export interface OnAccessGroupChanged {
	/** Without `change`, every changed group recomputes all accounts under it. */
	__onAccessGroupChanged(changedGroupIds: UniqueId[], change?: AccessGroupChange): Promise<void>;
}

/** Example: members ['a', 'b'] then ['b', 'c'] gives ['a', 'c']. */
export function memberDiff(before: readonly UniqueId[], after: readonly UniqueId[]): UniqueId[] {
	const was = new Set(before);
	const now = new Set(after);
	return [...before.filter(id => !now.has(id)), ...after.filter(id => !was.has(id))];
}

const dispatcher_accessGroupChanged = new Dispatcher<OnAccessGroupChanged, '__onAccessGroupChanged'>('__onAccessGroupChanged');

export class ModuleBE_AccessGroupDB_Class
	extends ModuleBE_BaseDB<DatabaseDef_AccessGroup> {

	constructor() {
		super(DBDef_AccessGroup);
	}

	/**
	 * Read every access group once, outside a transaction.
	 * Example: setup passes this array into the member diff and the permission walk.
	 */
	async loadGroupsForEnsure(): Promise<DB_AccessGroup[]> {
		// NEVER USE THIS CALL WITHOUT USER EXPLICIT CONSENT.
		// Why: one setup read of every access group. Bootstrap cannot see every group through query.where.
		return this.query.unManipulatedQuery({where: {}});
	}

	/** Keep a group when it is missing or a required member is absent. */
	dirtyCustomGroups(groups: CapabilityEnsureDesired[], existing: readonly DB_AccessGroup[]): CapabilityEnsureDesired[] {
		const byId = new Map<string, DB_AccessGroup>(existing.map(group => [group._id, group]));
		return groups.filter(group => capabilityEnsureIsDirty(byId.get(group._id), group));
	}

	/**
	 * Insert or merge many custom groups in one bulkWrite.
	 * Existing members stay. `members` are added. `excludeMembers` are removed.
	 * Returns the loaded graph with the written members applied, and the ids that were patched.
	 */
	async mergeCustomGroups(groups: CapabilityEnsureDesired[]): Promise<{groups: DB_AccessGroup[]; patchedIds: UniqueId[]}> {
		if (!groups.length)
			return {groups: [], patchedIds: []};

		const loaded = await this.loadGroupsForEnsure();
		const dirty = this.dirtyCustomGroups(groups, loaded);
		await this.patchCustomGroups(dirty);
		return {
			groups: applyCapabilityEnsure(loaded, dirty),
			patchedIds: dirty.map(group => group._id),
		};
	}

	/**
	 * Write only the dirty groups. The access-group hook stamps permissions for this write.
	 * Example: patchCustomGroups([{_id, key, label, members: ['sa']}]) adds `sa` and leaves other members.
	 */
	async patchCustomGroups(groups: CapabilityEnsureDesired[]): Promise<void> {
		if (!groups.length)
			return;

		await this.writeCustomGroupPatch(groups);
	}

	private async writeCustomGroupPatch(groups: CapabilityEnsureDesired[]): Promise<void> {
		const collection = this.asMongoCollection();
		const now = currentTimeMillis();
		const version = collection.getVersion();
		// Same insert stamp as the access-group resolver: permissions-admin can read the row.
		const permissionsAdmin = hashToUniqueId<DatabaseDef_AccessGroup['dbKey']>('group/permissions-admin');
		await this.patch!.all(groups.map(group => ({
			_id: group._id,
			pipeline: [{
				$set: {
					type: {$ifNull: ['$type', 'custom']},
					key: {$ifNull: ['$key', group.key]},
					label: {$ifNull: ['$label', group.label]},
					scopeEntries: {$ifNull: ['$scopeEntries', []]},
					__created: {$ifNull: ['$__created', now]},
					__updated: now,
					_v: version,
					__access: {
						$ifNull: ['$__access', {
							readers: [permissionsAdmin, group._id],
							writers: [permissionsAdmin],
							creators: [],
							deleters: [],
							owners: [],
						}],
					},
					members: {
						$filter: {
							input: {
								$setUnion: [
									{$ifNull: ['$members', []]},
									group.members,
								],
							},
							as: 'member',
							cond: {$not: [{$in: ['$$member', group.excludeMembers ?? []]}]},
						},
					},
				},
			}],
		})));
	}

	protected async preWriteProcessing(instance: DB_AccessGroup, _original: DatabaseDef_AccessGroup['dbType']): Promise<void> {
		if ((instance.type === 'user' || instance.type === 'service-account') && instance.members.length > 0)
			throw HttpCodes._4XX.BAD_REQUEST(`${instance.type} access groups cannot have members`);
	}

	protected async postWriteProcessing(data: PostWriteProcessingDataShape<DatabaseDef_AccessGroup['dbType']>, _actionType: CollectionActionType) {
		const updated = Array.isArray(data.updated) ? data.updated : data.updated ? [data.updated] : [];
		const before = Array.isArray(data.before) ? data.before : data.before ? [data.before] : [];
		const deleted = Array.isArray(data.deleted) ? data.deleted : data.deleted ? [data.deleted] : [];

		const changedGroupIds: UniqueId[] = [];
		const change: AccessGroupChange = {groupIds: [], memberIds: []};

		for (let i = 0; i < updated.length; i++) {
			const prev = before[i];
			if (!prev) {
				changedGroupIds.push(updated[i]._id);
				change.groupIds.push(updated[i]._id);
				continue;
			}

			const members = memberDiff(prev.members, updated[i].members);
			const scopesChanged = JSON.stringify([...(updated[i].scopeEntries ?? [])].sort()) !== JSON.stringify([...(prev.scopeEntries ?? [])].sort());
			if (!members.length && !scopesChanged)
				continue;

			changedGroupIds.push(updated[i]._id);
			if (scopesChanged)
				change.groupIds.push(updated[i]._id);
			else
				change.memberIds.push(...members);
		}

		for (const del of deleted) {
			changedGroupIds.push(del._id);
			change.groupIds.push(del._id);
		}

		if (changedGroupIds.length === 0)
			return;

		await dispatcher_accessGroupChanged.dispatchModuleAsync(filterDuplicates(changedGroupIds), {
			groupIds: filterDuplicates(change.groupIds),
			memberIds: filterDuplicates(change.memberIds),
		});
	}
}

export const ModuleBE_AccessGroupDB = new ModuleBE_AccessGroupDB_Class();
