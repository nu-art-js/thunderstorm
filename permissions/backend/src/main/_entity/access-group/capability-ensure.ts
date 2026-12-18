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
	/** Scope entries the group must list. Existing entries stay. Example: a tags writer group lists hash(`{scopeId}/tags:creators`). */
	scopeEntries?: readonly string[];
	/** Scope entries the group must not list. Other entries stay. Example: a tags writer group drops the old shared hash(`{scopeId}:creators`). */
	excludeScopeEntries?: readonly string[];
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
 * A group is written when it is missing, a required member is absent, an excluded member is still present,
 * a required scope entry is absent, or an excluded scope entry is still present.
 * Example: capabilityEnsureIsDirty(undefined, {members: ['sa']}) is true.
 * Example: capabilityEnsureIsDirty({members: [], scopeEntries: []}, {members: [], scopeEntries: ['c']}) is true.
 * Example: capabilityEnsureIsDirty({members: [], scopeEntries: ['old']}, {members: [], excludeScopeEntries: ['old']}) is true.
 * Example: capabilityEnsureIsDirty({members: ['sa'], __access: {readers: ['g'], writers: ['g']}}, {members: ['sa']}, 'admin') is true.
 */
export function capabilityEnsureIsDirty(
	existing: {
		members?: readonly string[];
		scopeEntries?: readonly string[];
		__access?: {readers?: readonly string[]; writers?: readonly string[]};
	} | undefined,
	desired: Pick<CapabilityEnsureDesired, 'members' | 'excludeMembers' | 'scopeEntries' | 'excludeScopeEntries'>,
	adminGroupId?: string | readonly string[],
): boolean {
	if (!existing)
		return true;

	const requiredIds = adminGroupId === undefined ? [] : typeof adminGroupId === 'string' ? [adminGroupId] : [...adminGroupId];
	if (requiredIds.length > 0) {
		const readers = existing.__access?.readers ?? [];
		const writers = existing.__access?.writers ?? [];
		if (requiredIds.some(id => !readers.includes(id) || !writers.includes(id)))
			return true;
	}

	const members = new Set(existing.members ?? []);
	if (desired.members.some(member => !members.has(member)))
		return true;

	const scopeEntries = new Set(existing.scopeEntries ?? []);
	if ((desired.scopeEntries ?? []).some(entry => !scopeEntries.has(entry)))
		return true;

	if ((desired.excludeScopeEntries ?? []).some(entry => scopeEntries.has(entry)))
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

		const scopeEntries = new Set(existing?.scopeEntries ?? []);
		for (const entry of desired.scopeEntries ?? [])
			scopeEntries.add(entry);
		for (const entry of desired.excludeScopeEntries ?? [])
			scopeEntries.delete(entry);

		if (existing) {
			byId.set(desired._id, {...existing, members: [...members], scopeEntries: [...scopeEntries]});
			continue;
		}

		byId.set(desired._id, {
			_id: desired._id,
			type: 'custom',
			key: desired.key,
			label: desired.label,
			members: [...members],
			scopeEntries: [...scopeEntries],
		} as unknown as Group);
	}
	return [...byId.values()];
}
