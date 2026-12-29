/*
 * @nu-art/firebase-backend — FirebaseRef set, update, patch and get against the Realtime Database emulator
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {ModuleBE_Auth} from '@nu-art/google-services-backend';

import {FIREBASE_DEFAULT_PROJECT_ID, ModuleBE_Firebase} from '../../main/index.js';

const database = 'demo-test';
const Path_Value = '/firebase-ref-test/value';
const Path_Object = '/firebase-ref-test/object';

function setupFirebaseEmulator(): void {
	process.env.FUNCTIONS_EMULATOR = 'true';
	process.env.GCLOUD_PROJECT = database;
	const rtdbHost = (process.env.FIREBASE_DATABASE_EMULATOR_HOST ?? 'localhost:8102').replace(/^https?:\/\//, '');
	ModuleBE_Auth.setDefaultConfig({
		auth: {
			[FIREBASE_DEFAULT_PROJECT_ID]: {
				project_id: database,
				databaseURL: `http://${rtdbHost}/?ns=${database}`,
				isEmulator: true,
			},
		},
	});
}

function db() {
	return ModuleBE_Firebase.createAdminSession().getDatabase();
}

describe('FirebaseRef — Realtime Database emulator', () => {
	before(() => {
		setupFirebaseEmulator();
	});

	afterEach(async () => {
		await db().ref(Path_Value).delete();
		await db().ref(Path_Object).delete();
	});

	after(async () => {
		await ModuleBE_Firebase.__resetForTests();
	});

	it('get returns undefined when the path has no value', async () => {
		expect(await db().ref(Path_Value).get()).to.equal(undefined);
		expect(await db().get(Path_Value)).to.equal(undefined);
	});

	it('get returns the fallback only when the path has no value', async () => {
		expect(await db().ref<boolean>(Path_Value).get(true)).to.equal(true);
		expect(await db().ref<boolean>(Path_Value).get(false)).to.equal(false);
		expect(await db().ref<number>(Path_Value).get(7)).to.equal(7);
		expect(await db().get(Path_Value, 'missing')).to.equal('missing');
	});

	it('set and get keep false, true, 0, empty string, text, and objects', async () => {
		const ref = db().ref<boolean | number | string | {ok: boolean}>(Path_Value);

		await ref.set(false);
		expect(await ref.get()).to.equal(false);
		expect(await db().ref<boolean>(Path_Value).get(true)).to.equal(false);
		expect(await db().get(Path_Value)).to.equal(false);

		await ref.set(true);
		expect(await ref.get()).to.equal(true);

		await ref.set(0);
		expect(await ref.get()).to.equal(0);
		expect(await db().ref<number>(Path_Value).get(7)).to.equal(0);
		expect(await db().get(Path_Value, 7)).to.equal(0);

		await ref.set('');
		expect(await ref.get()).to.equal('');
		expect(await db().get(Path_Value, 'missing')).to.equal('');

		await ref.set('ready');
		expect(await ref.get()).to.equal('ready');

		await ref.set({ok: false});
		expect(await ref.get()).to.deep.equal({ok: false});
	});

	it('set replaces the previous value at that path', async () => {
		const ref = db().ref<{name: string; count: number}>(Path_Object);
		await ref.set({name: 'first', count: 1});
		await ref.set({name: 'second', count: 2});
		expect(await ref.get()).to.deep.equal({name: 'second', count: 2});

		await db().set(Path_Object, {name: 'third', count: 3});
		expect(await db().get(Path_Object)).to.deep.equal({name: 'third', count: 3});
	});

	it('patch writes the given fields and leaves the others', async () => {
		const ref = db().ref<{name: string; enabled: boolean; count: number}>(Path_Object);
		await ref.set({name: 'alpha', enabled: true, count: 3});
		await ref.patch({enabled: false, count: 0});
		expect(await ref.get()).to.deep.equal({name: 'alpha', enabled: false, count: 0});

		await db().patch(Path_Object, {name: 'patched', enabled: true});
		expect(await db().get(Path_Object)).to.deep.equal({name: 'patched', enabled: true, count: 0});
	});

	it('update writes the given fields and leaves the others', async () => {
		const ref = db().ref<{name: string; enabled: boolean; count: number}>(Path_Object);
		await ref.set({name: 'beta', enabled: true, count: 4});
		await db().update(Path_Object, {enabled: false, count: 0});
		expect(await ref.get()).to.deep.equal({name: 'beta', enabled: false, count: 0});

		await db().update(Path_Object, {name: 'updated'});
		expect(await db().get(Path_Object)).to.deep.equal({name: 'updated', enabled: false, count: 0});
	});
});
