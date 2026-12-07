/*
 * @nu-art/firebase-backend - Collection upgrade keeps each row's system fields
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {restoreSystemFields, upgradeStoredRow, upgradeValidationView} from '../main/mongo/upgrade-write.js';

const access = () => ({readers: ['r'], writers: ['w'], creators: [], deleters: [], owners: ['o']});

function storedRow() {
	return {_id: 'a', _v: '1.0.0', label: 'old', __created: 1, __updated: 2, __access: access()};
}

describe('upgrade write — system fields', () => {
	it('copies only the __ keys of a stored row', () => {
		expect(upgradeStoredRow(storedRow())).to.deep.equal({__created: 1, __updated: 2, __access: access()});
	});

	it('copies deep, so a step that edits the row does not edit the copy', () => {
		const row = storedRow();
		const stored = upgradeStoredRow(row);
		row.__access.writers.push('intruder');
		expect((stored.__access as {writers: string[]}).writers).to.deep.equal(['w']);
	});

	it('gives an empty copy for a row with no system fields', () => {
		expect(upgradeStoredRow({_id: 'a', label: 'x'})).to.deep.equal({});
	});

	it('restores a changed __ key and keeps the data the step wrote', () => {
		const row: Record<string, unknown> = storedRow();
		const stored = upgradeStoredRow(row);
		row.label = 'new';
		row.__access = {readers: [], writers: ['intruder'], creators: [], deleters: [], owners: []};
		restoreSystemFields(row, stored);
		expect(row).to.deep.equal({_id: 'a', _v: '1.0.0', label: 'new', __created: 1, __updated: 2, __access: access()});
	});

	it('brings back a removed __ key and drops an added one', () => {
		const row: Record<string, unknown> = storedRow();
		const stored = upgradeStoredRow(row);
		delete row.__created;
		delete row.__access;
		row.__hardDelete = true;
		restoreSystemFields(row, stored);
		expect(row).to.deep.equal(storedRow());
	});

	it('leaves a row with no stored system fields without any', () => {
		const row: Record<string, unknown> = {_id: 'a', label: 'x', __access: access()};
		restoreSystemFields(row, upgradeStoredRow({_id: 'a', label: 'x'}));
		expect(row).to.deep.equal({_id: 'a', label: 'x'});
	});

	it('does not share objects between the restored row and the stored copy', () => {
		const row: Record<string, unknown> = storedRow();
		const stored = upgradeStoredRow(row);
		restoreSystemFields(row, stored);
		(row.__access as {owners: string[]}).owners.push('intruder');
		expect((stored.__access as {owners: string[]}).owners).to.deep.equal(['o']);
	});
});

describe('upgrade write — what is validated', () => {
	const core = ['__created', '__updated', '__hardDelete'];

	it('drops the __ keys other packages own and keeps the data and the core keys', () => {
		expect(upgradeValidationView(storedRow(), core)).to.deep.equal({_id: 'a', _v: '1.0.0', label: 'old', __created: 1, __updated: 2});
	});

	it('keeps an invalid core key, so the validator still sees it', () => {
		const row = {...storedRow(), __updated: 'not a time'};
		expect(upgradeValidationView(row, core).__updated).to.equal('not a time');
	});

	it('leaves the row itself as it was', () => {
		const row = storedRow();
		upgradeValidationView(row, core);
		expect(row).to.deep.equal(storedRow());
	});
});
