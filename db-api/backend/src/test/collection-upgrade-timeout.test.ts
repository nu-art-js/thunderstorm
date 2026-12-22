/*
 * @nu-art/db-api-backend - Collection upgrade requests wait as long as a request can
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {Minute} from '@nu-art/ts-common';
import {ApiDef_CollectionActions, CollectionUpgradeTimeout} from '@nu-art/db-api-shared';

describe('Collection upgrade timeout', () => {
	it('is Cloud Run\'s 60 minute maximum', () => {
		expect(CollectionUpgradeTimeout).to.equal(60 * Minute);
	});

	it('applies to upgrade all and to upgrade of chosen collections', () => {
		expect(ApiDef_CollectionActions.upgrade.all.timeout).to.equal(CollectionUpgradeTimeout);
		expect(ApiDef_CollectionActions.upgrade.collections.timeout).to.equal(CollectionUpgradeTimeout);
	});

	it('leaves the usage check at the default wait', () => {
		expect(ApiDef_CollectionActions.check.usage.timeout).to.equal(undefined);
	});
});
