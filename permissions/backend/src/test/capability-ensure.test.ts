/*
 * @nu-art/permissions-backend — capability ensure diff
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {applyCapabilityEnsure, capabilityEnsureIsDirty} from '../main/_entity/access-group/capability-ensure.js';

const desired = {_id: 'group', key: 'group', label: 'Group', members: ['sa']};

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
});
