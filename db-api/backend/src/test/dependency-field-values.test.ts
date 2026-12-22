/*
 * @nu-art/db-api-backend - dependency paths walk arrays of objects
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {dependencyFieldValues} from '../main/ModuleBE_BaseDB.js';

describe('dependency field values', () => {
	it('reads a string field', () => {
		expect(dependencyFieldValues({projectId: 'p1'}, 'projectId')).to.deep.equal(['p1']);
	});

	it('reads every id in a string array', () => {
		expect(dependencyFieldValues({assetIds: ['a', 'b']}, 'assetIds')).to.deep.equal(['a', 'b']);
	});

	it('reads assetId from each attachment', () => {
		const message = {attachments: [{assetId: 'a'}, {assetId: 'b'}]};
		expect(dependencyFieldValues(message, 'attachments.assetId')).to.deep.equal(['a', 'b']);
	});

	it('returns nothing when the path is absent', () => {
		expect(dependencyFieldValues({text: 'hi'}, 'attachments.assetId')).to.deep.equal([]);
	});
});
