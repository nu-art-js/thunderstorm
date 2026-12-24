/*
 * @nu-art/document-access-backend - Stamping and the strict check, without the permissions module
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {MemStorage} from '@nu-art/ts-common/mem-storage';
import {AccessScope_Self, type DocumentAccessFields, type DocumentAccessInner} from '@nu-art/document-access-shared';
import {
	asCallerOrSystem,
	asSystem,
	deriveEntityAccessFields,
	type DocumentAccessHooks,
	isSystemAccess,
	MemKey_UserAccessIds,
	registerDocumentAccessHooks,
	unregisterDocumentAccessHooks,
	wireDocumentAccess,
	withDocumentAccessBypass,
} from '../main/index.js';

type Item = {_id?: string; title?: string; __access?: DocumentAccessInner};
type PreWrite = (item: Item, original?: Item) => Promise<void>;
type PreDelete = (items: Item[]) => Promise<void>;
type Query = (query: {where?: Record<string, unknown>}) => {where?: Record<string, unknown>};

const rule = (): DocumentAccessFields => deriveEntityAccessFields('workspace-1');
const stamp = rule().__access;
const groupsOf = (key: keyof DocumentAccessInner) => ({[AccessScope_Self]: ['person'], [`workspace-1:${key}`]: stamp[key]});

const wire = (resolver?: () => DocumentAccessFields) => {
	const preWrites: PreWrite[] = [];
	const queries: Query[] = [];
	const preDeletes: PreDelete[] = [];
	const db = {
		dbDef: {dbKey: 'notes'},
		collection: {validateItem() {}},
		registerPreWriteInterceptor(fn: PreWrite) { preWrites.push(fn); },
		registerQueryInterceptor(fn: Query) { queries.push(fn); },
		registerPreDeleteInterceptor(fn: PreDelete) { preDeletes.push(fn); },
	};
	wireDocumentAccess(db as never, () => resolver, () => undefined);
	return {preWrite: preWrites.at(-1)!, query: queries.at(-1)!, preDelete: preDeletes.at(-1)!};
};

const as = <R>(accessIds: Record<string, string[]>, action: () => Promise<R>) => new MemStorage().init(async () => {
	MemKey_UserAccessIds.set(accessIds);
	return action();
});

const refused = async (action: () => unknown, message?: string) => {
	let error: any;
	try {
		await action();
	} catch (e: any) {
		error = e;
	}
	expect(error, 'expected a refusal').to.not.equal(undefined);
	expect(error.responseCode).to.equal(403);
	if (message)
		expect(`${error.message} ${error.debugMessage ?? ''}`).to.include(message);
};

describe('document access without the permissions module', () => {
	describe('no group ids', () => {
		const {preWrite, query, preDelete} = wire(rule);
		const cases = {
			read: () => query({where: {}}),
			create: () => preWrite({title: 'new'}),
			edit: () => preWrite({title: 'edit'}, {title: 'old', __access: stamp}),
			delete: () => preDelete([{__access: stamp}]),
		};
		for (const [name, action] of Object.entries(cases)) {
			it(`refuses a ${name} inside a request`, () => new MemStorage().init(() => refused(action)));
			it(`refuses a ${name} outside any context`, () => refused(action));
		}
	});

	describe('a person', () => {
		it('reads only documents stamped with one of their groups', () => as(groupsOf('readers'), async () => {
			const filtered = wire(rule).query({where: {title: 'x'}});
			expect(filtered.where).to.deep.equal({title: 'x', __access: {readers: {$aca: ['person', stamp.readers[0]]}}});
		}));

		it('gets the rule\'s stamp on a new document, whatever they send', () => as(groupsOf('writers'), async () => {
			const item: Item = {title: 'new', __access: {readers: ['me'], writers: ['me'], deleters: ['me'], owners: ['me']}};
			await wire(rule).preWrite(item);
			expect(item.__access).to.deep.equal(stamp);
		}));

		it('can\'t create a document in a collection without a rule', () => as(groupsOf('writers'), () => refused(() => wire().preWrite({title: 'new'}))));

		it('edits with the writers group, and the stamp stays', () => as(groupsOf('writers'), async () => {
			const item: Item = {title: 'edit', __access: {readers: ['me'], writers: ['me'], deleters: ['me'], owners: ['me']}};
			await wire(rule).preWrite(item, {title: 'old', __access: stamp});
			expect(item.__access).to.deep.equal(stamp);
		}));

		it('deletes with the deleters group', () => as(groupsOf('deleters'), () => wire(rule).preDelete([{__access: stamp}])));

		it('can\'t edit or delete as a reader', () => as(groupsOf('readers'), async () => {
			const {preWrite, preDelete} = wire(rule);
			await refused(() => preWrite({title: 'edit'}, {title: 'old', __access: stamp}));
			await refused(() => preDelete([{__access: stamp}]));
		}));

		it('can\'t edit or delete a document without a stamp', () => as(groupsOf('owners'), async () => {
			const {preWrite, preDelete} = wire(rule);
			await refused(() => preWrite({title: 'edit'}, {title: 'old'}));
			await refused(() => preDelete([{title: 'old'}]));
		}));

		it('can\'t edit or delete a document that names nobody for it', () => as(groupsOf('readers'), async () => {
			const {preWrite, preDelete} = wire(rule);
			const readOnly = {readers: stamp.readers, writers: [], deleters: [], owners: []};
			await refused(() => preWrite({title: 'edit'}, {title: 'old', __access: readOnly}));
			await refused(() => preDelete([{__access: readOnly}]));
		}));
	});

	describe('the system', () => {
		it('reads, edits and deletes every document, and the stamp stays', () => asSystem(async () => {
			const {query, preWrite, preDelete} = wire(rule);
			expect(query({where: {title: 'x'}}).where).to.deep.equal({title: 'x'});

			const item: Item = {title: 'edit'};
			await preWrite(item, {title: 'old', __access: stamp});
			expect(item.__access).to.deep.equal(stamp);
			await preDelete([{__access: stamp}, {}]);
		}));

		it('edits a document without a stamp, which stays without one', () => asSystem(async () => {
			const item: Item = {title: 'edit'};
			await wire(rule).preWrite(item, {title: 'old'});
			expect(item).to.deep.equal({title: 'edit'});
		}));

		it('gives a new document the rule\'s stamp', () => asSystem(async () => {
			const item: Item = {title: 'new'};
			await wire(rule).preWrite(item);
			expect(item.__access).to.deep.equal(stamp);
		}));

		it('seals a new document without a rule, so no person can edit or delete it', async () => {
			const {preWrite, preDelete} = wire();
			const item: Item = {title: 'token'};
			await asSystem(() => preWrite(item));
			expect(item.__access).to.deep.equal({readers: [], writers: [], deleters: [], owners: []});

			await as(groupsOf('owners'), async () => {
				await refused(() => preWrite({title: 'edit'}, item));
				await refused(() => preDelete([item]));
			});
		});

		it('ends inside a nested person context, and does not leak out', () => new MemStorage().init(async () => {
			await asSystem(async () => {
				expect(isSystemAccess()).to.equal(true);
				await as({}, async () => expect(isSystemAccess()).to.equal(false));
			});
			expect(isSystemAccess()).to.equal(false);
		}));

		it('is never an empty or a stored access list', () => as({}, async () => {
			expect(isSystemAccess()).to.equal(false);
			await refused(() => wire(rule).preWrite({title: 'edit'}, {title: 'old', __access: stamp}));
		}));
	});

	it('asCallerOrSystem keeps the caller\'s own access', async () => {
		await as(groupsOf('readers'), () => asCallerOrSystem(async () => expect(isSystemAccess()).to.equal(false)));
		await asCallerOrSystem(async () => expect(isSystemAccess()).to.equal(true));
	});

	it('the bypass keeps the given stamp', () => as(groupsOf('readers'), () => withDocumentAccessBypass(async () => {
		const item: Item = {title: 'edit', __access: {readers: ['a'], writers: [], deleters: [], owners: []}};
		await wire(rule).preWrite(item, {title: 'old', __access: stamp});
		expect(item.__access?.readers).to.deep.equal(['a']);
	})));

	describe('hooks', () => {
		const hooks: DocumentAccessHooks = {
			defaultStamp: (_dbKey, _item, selfIds) => ({readers: selfIds, writers: selfIds, deleters: selfIds, owners: selfIds}),
			extendStamp: (_dbKey, _item, access, isNew) => isNew ? {...access, readers: [...access.readers, 'admin']} : access,
		};
		beforeEach(() => registerDocumentAccessHooks(hooks));
		afterEach(() => unregisterDocumentAccessHooks(hooks));

		it('stamp a collection without a rule and extend a new stamp', () => as(groupsOf('readers'), async () => {
			const item: Item = {title: 'new'};
			await wire().preWrite(item);
			expect(item.__access).to.deep.equal({readers: ['person', 'admin'], writers: ['person'], deleters: ['person'], owners: ['person']});
		}));

		it('do not open a sealed document', () => asSystem(async () => {
			const item: Item = {title: 'token'};
			await wire().preWrite(item);
			expect(item.__access?.readers).to.deep.equal([]);
		}));
	});
});
