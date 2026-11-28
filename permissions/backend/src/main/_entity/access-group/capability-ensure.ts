/*
 * @nu-art/permissions-backend — decide which capability groups an ensure must write
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

export type CapabilityEnsureDesired = {
	_id: string;
	key: string;
	label: string;
	members: readonly string[];
	excludeMembers?: readonly string[];
};

type EnsureGroup = {
	_id: string;
	type: string;
	key: string;
	label: string;
	members: string[];
	scopeEntries?: readonly string[];
};

/**
 * A group is written when it is missing, a required member is absent, or an excluded member is still present.
 * Example: capabilityEnsureIsDirty(undefined, {members: ['sa']}) is true.
 */
export function capabilityEnsureIsDirty(
	existing: {members?: readonly string[]} | undefined,
	desired: Pick<CapabilityEnsureDesired, 'members' | 'excludeMembers'>,
): boolean {
	if (!existing)
		return true;

	const members = new Set(existing.members ?? []);
	if (desired.members.some(member => !members.has(member)))
		return true;

	return (desired.excludeMembers ?? []).some(member => members.has(member));
}

/**
 * Copy the loaded groups and apply the dirty ensure onto that copy.
 * A missing group is added as a custom group. The database is not read again.
 * Example: applyCapabilityEnsure([], [{_id: 'g', key: 'g', label: 'g', members: ['sa']}])[0].members is ['sa'].
 */
export function applyCapabilityEnsure<Group extends EnsureGroup>(
	groups: readonly Group[],
	dirty: readonly CapabilityEnsureDesired[],
): Group[] {
	const byId = new Map<string, Group>(groups.map(group => [group._id, group]));
	for (const desired of dirty) {
		const existing = byId.get(desired._id);
		const members = new Set(existing?.members ?? []);
		for (const member of desired.members)
			members.add(member);
		for (const member of desired.excludeMembers ?? [])
			members.delete(member);

		if (existing) {
			byId.set(desired._id, {...existing, members: [...members]});
			continue;
		}

		byId.set(desired._id, {
			_id: desired._id,
			type: 'custom',
			key: desired.key,
			label: desired.label,
			members: [...members],
			scopeEntries: [],
		} as unknown as Group);
	}
	return [...byId.values()];
}
