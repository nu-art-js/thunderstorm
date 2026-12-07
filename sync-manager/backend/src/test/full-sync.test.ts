/*
 * @nu-art/sync-manager-backend — when a browser re-downloads a whole collection
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {needsFullSync} from '../main/full-sync.js';

describe('needsFullSync', () => {
	it('a browser with nothing yet, or one past the purge of deleted rows, gets a full sync', () => {
		expect(needsFullSync(0, {lastUpdated: 500})).to.equal(true);
		expect(needsFullSync(0, {lastUpdated: 0})).to.equal(false);
		expect(needsFullSync(400, {lastUpdated: 900, oldestDeleted: 500})).to.equal(true);
		expect(needsFullSync(600, {lastUpdated: 900, oldestDeleted: 500})).to.equal(false);
	});

	it('a caller whose access changed after the browser\'s stamp gets a full sync, once', () => {
		// Adam unshares Work Cursor from Nu-Art at 1000; Harel's browser holds 900.
		expect(needsFullSync(900, {lastUpdated: 1000}, 1000)).to.equal(true);
		// The full sync returned the moved stamp, 1000. The next sync is not full again.
		expect(needsFullSync(1000, {lastUpdated: 1000}, 1000)).to.equal(false);
		// Adam's browser: his own access did not change.
		expect(needsFullSync(900, {lastUpdated: 1000}, undefined)).to.equal(false);
	});
});
