/*
 * @nu-art/permissions-backend — capability ensure diff
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {applyCapabilityEnsure, capabilityEnsureIsDirty} from '../main/_entity/access-group/capability-ensure.js';

const desired = {_id: 'group', key: 'group', label: 'Group', members: ['sa']};

/** An empty input needs a type. A bare `[]` infers `never` and hides `scopeEntries`. */
type EnsureFixture = {
	_id: string;
	type: string;
	key: string;
	label: string;
	members: string[];
	scopeEntries?: string[];
};

describe('capabilityEnsureIsDirty', () => {
	it('writes a missing group', () => {
		expect(capabilityEnsureIsDirty(undefined, desired)).to.equal(true);
	});

	it('leaves a group that already has the required member', () => {
		expect(capabilityEnsureIsDirty({members: ['sa', 'other']}, desired)).to.equal(false);
	});

	it('writes when a required member is absent', () => {
		expect(capabilityEnsureIsDirty({members: ['other']}, desired)).to.equal(true);
	});

	it('writes when an excluded member is still present', () => {
		expect(capabilityEnsureIsDirty({members: ['sa', 'drop']}, {...desired, excludeMembers: ['drop']})).to.equal(true);
	});

	it('writes when a required scope entry is absent', () => {
		expect(capabilityEnsureIsDirty({members: ['sa'], scopeEntries: ['x']}, {...desired, scopeEntries: ['create']})).to.equal(true);
	});

	it('leaves a group that already lists the required scope entry', () => {
		expect(capabilityEnsureIsDirty({members: ['sa'], scopeEntries: ['x', 'create']}, {...desired, scopeEntries: ['create']})).to.equal(false);
	});

	it('writes when an excluded scope entry is still present', () => {
		expect(capabilityEnsureIsDirty({members: ['sa'], scopeEntries: ['create', 'old']}, {...desired, scopeEntries: ['create'], excludeScopeEntries: ['old']})).to.equal(true);
	});

	it('leaves a group that lists the required entry and not the excluded one', () => {
		expect(capabilityEnsureIsDirty({members: ['sa'], scopeEntries: ['x', 'create']}, {...desired, scopeEntries: ['create'], excludeScopeEntries: ['old']})).to.equal(false);
	});

	it('writes a group Permissions Admin cannot read or write', () => {
		const held = {members: ['sa'], __access: {readers: ['admin', 'group'], writers: ['admin']}};
		expect(capabilityEnsureIsDirty({members: ['sa'], __access: {readers: ['group'], writers: ['group']}}, desired, 'admin')).to.equal(true);
		expect(capabilityEnsureIsDirty({members: ['sa'], __access: {readers: ['admin'], writers: ['group']}}, desired, 'admin')).to.equal(true);
		expect(capabilityEnsureIsDirty(held, desired, 'admin')).to.equal(false);
	});
});

describe('applyCapabilityEnsure', () => {
	it('adds a missing group and keeps the loaded rows', () => {
		const loaded = [{
			_id: 'user',
			type: 'user',
			key: 'user',
			label: 'User',
			members: [] as string[],
		}];
		const next = applyCapabilityEnsure(loaded, [desired]);
		expect(next.map(group => group._id)).to.deep.equal(['user', 'group']);
		expect(next[1].members).to.deep.equal(['sa']);
		expect(loaded[0].members).to.deep.equal([]);
	});

	it('unions members onto the existing group', () => {
		const next = applyCapabilityEnsure([{
			_id: 'group',
			type: 'custom',
			key: 'group',
			label: 'Group',
			members: ['other'],
		}], [desired]);
		expect(next).to.have.length(1);
		expect(next[0].members).to.deep.equal(['other', 'sa']);
	});

	it('adds a missing scope entry and keeps the existing ones', () => {
		const next = applyCapabilityEnsure([{
			_id: 'group',
			type: 'custom',
			key: 'group',
			label: 'Group',
			members: ['sa'],
			scopeEntries: ['kept'],
		}], [{...desired, scopeEntries: ['create']}]);
		expect(next[0].scopeEntries).to.deep.equal(['kept', 'create']);
	});

	it('mints a new group with its scope entries', () => {
		const existing: EnsureFixture[] = [];
		const next = applyCapabilityEnsure(existing, [{...desired, scopeEntries: ['create']}]);
		expect(next[0].scopeEntries).to.deep.equal(['create']);
	});

	it('removes an excluded scope entry and keeps every other entry', () => {
		const next = applyCapabilityEnsure([{
			_id: 'group',
			type: 'custom',
			key: 'group',
			label: 'Group',
			members: ['sa'],
			scopeEntries: ['kept', 'old'],
		}], [{...desired, scopeEntries: ['create'], excludeScopeEntries: ['old']}]);
		expect(next[0].scopeEntries).to.deep.equal(['kept', 'create']);
	});
});
