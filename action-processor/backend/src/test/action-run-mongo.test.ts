/*
 * @nu-art/action-processor-backend — ActionRun writes against Mongo
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {execFile} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {expect} from 'chai';
import {ActionRunStaleAfterMs, DBDef_ActionRun, type DatabaseDef_ActionRun} from '@nu-art/action-processor-shared';
import {ApiException} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {MongoCollection} from '@nu-art/firebase-backend';
import {settleOpenActionRuns, writeActionRunPatch} from '../main/_entity/action-run/ModuleBE_ActionRunDB.js';
import {assertActionRunServerWrite, withActionRunServerWrite} from '../main/action-run-server-write.js';

const require = createRequire(import.meta.url);
type ReplicaClient = {
	connect(): Promise<void>;
	db(name: string): any;
	close(): Promise<void>;
};
const firebaseEntry = realpathSync(fileURLToPath(import.meta.resolve('@nu-art/firebase-backend')));
const {MongoClient} = require(require.resolve('mongodb', {paths: [dirname(firebaseEntry)]})) as {
	MongoClient: new (url: string) => ReplicaClient;
};

const exec = promisify(execFile);
const Container = 'action-run-flows-mongo';
const HostPort = 27021;
const DatabaseName = 'action-run-patch-test';

async function startReplica(): Promise<() => Promise<void>> {
	await exec('docker', ['rm', '-f', Container]).catch(() => undefined);
	await exec('docker', [
		'run', '-d', '--name', Container,
		'-p', `${HostPort}:27017`,
		'mongo:7', '--replSet', 'rs0', '--bind_ip_all',
	]);
	const stop = async () => {
		await exec('docker', ['rm', '-f', Container]).catch(() => undefined);
	};
	const deadline = Date.now() + 40_000;
	let started = false;
	while (Date.now() < deadline) {
		try {
			await exec('docker', ['exec', Container, 'mongosh', '--quiet', '--eval', 'db.runCommand({ping:1})']);
			if (!started) {
				await exec('docker', ['exec', Container, 'mongosh', '--quiet', '--eval', 'rs.initiate()']);
				started = true;
			}
			const {stdout} = await exec('docker', ['exec', Container, 'mongosh', '--quiet', '--eval', 'rs.status().myState']);
			if (stdout.trim() === '1')
				return stop;
		} catch {
			// The server is still opening.
		}
		await new Promise(resolve => setTimeout(resolve, 400));
	}
	await stop();
	throw new Error('local Mongo did not become primary');
}

function collectionFor(client: ReplicaClient): MongoCollection<DatabaseDef_ActionRun> {
	return new MongoCollection(async () => client.db(DatabaseName), DBDef_ActionRun, {
		preWriteProcessing: async () => {
			assertActionRunServerWrite();
		},
		canDeleteItems: async () => {
			assertActionRunServerWrite();
		},
		upgradeInstances: async () => undefined,
	});
}

async function refuse(work: () => Promise<unknown>) {
	try {
		await work();
		expect.fail('expected the client write to be refused');
	} catch (error) {
		expect(error).to.be.instanceOf(ApiException);
		expect((error as ApiException).responseCode).to.equal(403);
	}
}

describe('ActionRun on Mongo', function () {
	this.timeout(60_000);
	let stop: () => Promise<void>;
	let client: ReplicaClient;
	let collection: MongoCollection<DatabaseDef_ActionRun>;

	before(async () => {
		stop = await startReplica();
		client = new MongoClient(`mongodb://127.0.0.1:${HostPort}/?directConnection=true`);
		await client.connect();
		collection = collectionFor(client);
	});

	after(async () => {
		await client?.db(DatabaseName).dropDatabase().catch(() => undefined);
		await client?.close().catch(() => undefined);
		await stop?.();
	});

	it('writes a patch, refuses a client, and a late stop does not revive a finished row', async () => {
		await new MemStorage().init(async () => {
			await refuse(() => collection.create.item({actionKey: 'blocked', status: 'running', startedAt: 1}));

			const created = await withActionRunServerWrite(() => collection.create.item({
				actionKey: 'flow',
				status: 'running',
				startedAt: 1,
				finishedAt: 2,
				error: 'try again',
				stopAfterStep: true,
				steps: [{actionKey: 'a', status: 'failed', error: 'try again', finishedAt: 2}],
			}));

			const restarted = await writeActionRunPatch(collection, created._id, {
				set: {status: 'running', steps: [{actionKey: 'a', status: 'waiting'}]},
				unset: ['finishedAt', 'error', 'stopAfterStep'],
			});
			expect(restarted.status).to.equal('running');
			expect(restarted.finishedAt).to.equal(undefined);
			expect(restarted.error).to.equal(undefined);
			expect(restarted.stopAfterStep).to.equal(undefined);
			expect(restarted.steps?.[0].status).to.equal('waiting');

			const done = await writeActionRunPatch(collection, created._id, {set: {status: 'done', finishedAt: 9}});
			const missed = await writeActionRunPatch(collection, created._id, {
				set: {status: 'stopping', stopAfterStep: true},
				onlyWhenStatus: 'running',
			});
			expect(missed.status).to.equal('done');
			expect(missed.stopAfterStep).to.equal(undefined);
			expect(missed.__updated).to.equal(done.__updated);

			const staleAt = Date.now() - ActionRunStaleAfterMs - 5_000;
			const aged = await withActionRunServerWrite(() => collection.create.item({
				actionKey: 'stale',
				status: 'running',
				startedAt: staleAt,
			}));
			await collection.mongoCollection.updateOne(
				{_id: aged._id},
				{$set: {__created: staleAt, __updated: staleAt}},
			);
			const fresh = await withActionRunServerWrite(() => collection.create.item({
				actionKey: 'fresh',
				status: 'running',
				startedAt: Date.now(),
			}));
			const live = await settleOpenActionRuns(collection);
			expect(live?._id).to.equal(fresh._id);
			const stale = await collection.query.unique(aged._id);
			expect(stale?.status).to.equal('stopped');
			expect(stale?.finishedAt).to.be.a('number');

			await refuse(() => collection.delete.unique(fresh._id));
		});
	});
});
