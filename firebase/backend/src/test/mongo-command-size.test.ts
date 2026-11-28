/*
 * @nu-art/firebase-backend — Mongo command size split
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {BadImplementationException} from '@nu-art/ts-common';
import {bsonBytes, splitByCommandBytes} from '../main/mongo/mongo-command-size.js';

describe('splitByCommandBytes', () => {
	it('keeps items together while they fit in one command', () => {
		const items = [{n: 1}, {n: 2}];
		const chunks = splitByCommandBytes(items, bsonBytes, bsonBytes(items[0]) + bsonBytes(items[1]));
		expect(chunks).to.have.length(1);
		expect(chunks[0].items).to.deep.equal(items);
		expect(chunks[0].bytes).to.equal(bsonBytes(items[0]) + bsonBytes(items[1]));
	});

	it('starts a new command when the next item does not fit', () => {
		const items = [{n: 1}, {n: 2}];
		const chunks = splitByCommandBytes(items, bsonBytes, bsonBytes(items[0]));
		expect(chunks.map(chunk => chunk.items)).to.deep.equal([[items[0]], [items[1]]]);
	});

	it('rejects one item that is larger than the command', () => {
		const item = {n: 1};
		expect(() => splitByCommandBytes([item], bsonBytes, bsonBytes(item) - 1)).to.throw(BadImplementationException);
	});
});
