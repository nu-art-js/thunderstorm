/*
 * @nu-art/action-processor-backend — a flow writes one ActionRun as it walks
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {ActionRunStaleAfterMs, type DB_ActionRun} from '@nu-art/action-processor-shared';
import {ApiException, BadImplementationException} from '@nu-art/ts-common';
import {MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';
import {ModuleBE_ActionProcessor} from '../main/ModuleBE_ActionProcessor.js';
import {assertActionRunServerWrite, withActionRunServerWrite} from '../main/action-run-server-write.js';
import {actionRunsForTests, claimMemoryRun, latestMemoryRun, patchMemoryRun, plantMemoryRunForTests, progressPatch, readMemoryRun, resetActionRunsForTests} from '../main/action-run-store.js';

function register(declaration: Parameters<typeof ModuleBE_ActionProcessor.registerAction>[0]) {
	try {
		ModuleBE_ActionProcessor.registerAction(declaration, ModuleBE_ActionProcessor);
	} catch (e) {
		if (e instanceof BadImplementationException && (e as Error).message.includes('registered twice'))
			return;

		throw e;
	}
}

async function waitUntil(predicate: () => boolean) {
	for (let attempt = 0; attempt < 40; attempt++) {
		if (predicate())
			return;

		await Promise.resolve();
	}
	throw new Error('timed out waiting for the run');
}

describe('ActionRun flows', () => {
	beforeEach(() => {
		resetActionRunsForTests();
	});

	it('rejects an action that has both a processor and steps', () => {
		expect(() => register({
			key: 'both-probe',
			description: 'Invalid',
			group: 'Test',
			processor: async () => {},
			steps: ['setup-project'],
		})).to.throw(BadImplementationException);
	});

	it('writes waiting, then doing, then done, and a leaf has no steps', async () => {
		register({key: 'leaf-a', description: 'A', group: 'Test', processor: async () => {}});
		register({key: 'leaf-b', description: 'B', group: 'Test', processor: async () => {}});
		register({
			key: 'flow-ok',
			description: 'Flow',
			group: 'Test',
			steps: ['leaf-a', 'leaf-b'],
		});

		await ModuleBE_ActionProcessor.execute({key: 'leaf-a'});
		const leaf = latestMemoryRun('leaf-a');
		expect(leaf?.status).to.equal('done');
		expect(leaf?.steps).to.equal(undefined);

		await ModuleBE_ActionProcessor.execute({key: 'flow-ok'});
		const flow = latestMemoryRun('flow-ok');
		expect(flow?.status).to.equal('done');
		expect(flow?.steps?.map(step => step.status)).to.deep.equal(['done', 'done']);
		expect(flow?.steps?.[0].startedAt).to.be.a('number');
		expect(flow?.steps?.[0].finishedAt).to.be.a('number');
	});

	it('stores the error on the failed step and leaves the rest waiting', async () => {
		register({key: 'ok-step', description: 'Ok', group: 'Test', processor: async () => {}});
		register({
			key: 'bad-step',
			description: 'Bad',
			group: 'Test',
			processor: async () => {
				throw new Error('Lock timeout on organization-unit after 30 s');
			},
		});
		register({key: 'later-step', description: 'Later', group: 'Test', processor: async () => {}});
		register({
			key: 'flow-fail',
			description: 'Fails',
			group: 'Test',
			steps: ['ok-step', 'bad-step', 'later-step'],
		});

		try {
			await ModuleBE_ActionProcessor.execute({key: 'flow-fail'});
			expect.fail('expected the flow to fail');
		} catch (e) {
			expect((e as Error).message).to.match(/Lock timeout|ACTION FAILED/);
		}

		const flow = latestMemoryRun('flow-fail');
		expect(flow?.status).to.equal('failed');
		expect(flow?.steps?.map(step => step.status)).to.deep.equal(['done', 'failed', 'waiting']);
		expect(flow?.steps?.[1].error).to.equal('Lock timeout on organization-unit after 30 s');
	});

	it('rejects a second execute while a run is in progress', async () => {
		let release: () => void = () => {};
		let started = false;
		register({
			key: 'slow-step',
			description: 'Slow',
			group: 'Test',
			processor: async () => {
				started = true;
				await new Promise<void>(resolve => {
					release = resolve;
				});
			},
		});
		register({key: 'other-step', description: 'Other', group: 'Test', processor: async () => {}});
		register({key: 'flow-slow', description: 'Slow flow', group: 'Test', steps: ['slow-step']});
		register({key: 'flow-other', description: 'Other flow', group: 'Test', steps: ['other-step']});

		const first = ModuleBE_ActionProcessor.execute({key: 'flow-slow'});
		try {
			await waitUntil(() => started);
			try {
				await ModuleBE_ActionProcessor.execute({key: 'flow-other'});
				expect.fail('expected 423');
			} catch (e) {
				expect(e).to.be.instanceOf(ApiException);
				expect((e as ApiException).responseCode).to.equal(423);
				expect((e as Error).message).to.include('A run is already in progress');
			}
		} finally {
			release();
			await first;
		}

		expect(actionRunsForTests().some(run => run.status === 'running')).to.equal(false);
	});

	it('finishes the current step and then stops', async () => {
		let release: () => void = () => {};
		let started = false;
		register({
			key: 'stop-current',
			description: 'Current',
			group: 'Test',
			processor: async () => {
				started = true;
				await new Promise<void>(resolve => {
					release = resolve;
				});
			},
		});
		register({key: 'stop-later', description: 'Later', group: 'Test', processor: async () => {}});
		register({
			key: 'flow-stop',
			description: 'Stop',
			group: 'Test',
			steps: ['stop-current', 'stop-later'],
		});

		const pending = ModuleBE_ActionProcessor.execute({key: 'flow-stop'});
		try {
			await waitUntil(() => started);
			await ModuleBE_ActionProcessor.stop({key: 'flow-stop'});
			expect(latestMemoryRun('flow-stop')?.status).to.equal('stopping');
		} finally {
			release();
		}
		await pending;

		const flow = latestMemoryRun('flow-stop');
		expect(flow?.status).to.equal('stopped');
		expect(flow?.steps?.map(step => step.status)).to.deep.equal(['done', 'waiting']);
	});

	it('retries the failed step on the same row and then continues', async () => {
		let fail = true;
		register({key: 'retry-ok', description: 'Ok', group: 'Test', processor: async () => {}});
		register({
			key: 'retry-flaky',
			description: 'Flaky',
			group: 'Test',
			processor: async () => {
				if (fail)
					throw new Error('try again');
			},
		});
		register({
			key: 'flow-retry',
			description: 'Retry',
			group: 'Test',
			steps: ['retry-ok', 'retry-flaky'],
		});

		try {
			await ModuleBE_ActionProcessor.execute({key: 'flow-retry'});
		} catch {
			// The failed row is what retry continues.
		}

		const failed = latestMemoryRun('flow-retry');
		expect(failed?.status).to.equal('failed');
		fail = false;
		await ModuleBE_ActionProcessor.execute({key: 'flow-retry', retry: true});
		const retried = latestMemoryRun('flow-retry');
		expect(retried?._id).to.equal(failed?._id);
		expect(retried?.status).to.equal('done');
		expect(retried?.steps?.map(step => step.status)).to.deep.equal(['done', 'done']);
		expect(actionRunsForTests().filter(run => run.actionKey === 'flow-retry')).to.have.length(1);
	});

	it('a run that has gone quiet no longer blocks, and stop marks it stopped', async () => {
		const staleId = 'stale-run' as DB_ActionRun['_id'];
		plantMemoryRunForTests({
			_id: staleId,
			_v: '1.0.0',
			__created: 1,
			__updated: Date.now() - ActionRunStaleAfterMs - 1_000,
			actionKey: 'stale-key',
			status: 'running',
			startedAt: 1,
		});
		register({key: 'stale-key', description: 'Stuck', group: 'Test', processor: async () => {}});
		register({key: 'after-stale', description: 'Next', group: 'Test', processor: async () => {}});

		await ModuleBE_ActionProcessor.execute({key: 'after-stale'});
		expect(latestMemoryRun('stale-key')?.status).to.equal('stopped');
		expect(latestMemoryRun('after-stale')?.status).to.equal('done');

		plantMemoryRunForTests({
			_id: 'stale-stop' as DB_ActionRun['_id'],
			_v: '1.0.0',
			__created: 1,
			__updated: Date.now() - ActionRunStaleAfterMs - 1_000,
			actionKey: 'stale-stop-key',
			status: 'running',
			startedAt: 2,
		});
		register({key: 'stale-stop-key', description: 'Stop stuck', group: 'Test', processor: async () => {}});
		await ModuleBE_ActionProcessor.stop({key: 'stale-stop-key'});
		expect(latestMemoryRun('stale-stop-key')?.status).to.equal('stopped');
	});

	it('skips a one-off step that already ran, and retry does not run it again', async () => {
		let onceCalls = 0;
		let fail = true;
		register({
			key: 'once-shared',
			description: 'Once',
			group: 'Test',
			once: true,
			processor: async () => {
				onceCalls++;
			},
		});
		register({
			key: 'flaky-before',
			description: 'Flaky',
			group: 'Test',
			processor: async () => {
				if (fail)
					throw new Error('not yet');
			},
		});
		register({key: 'after-once', description: 'After', group: 'Test', processor: async () => {}});
		register({
			key: 'flow-skip-once',
			description: 'Skip',
			group: 'Test',
			steps: ['once-shared', 'after-once'],
		});
		register({
			key: 'flow-retry-once',
			description: 'Retry once',
			group: 'Test',
			steps: ['flaky-before', 'once-shared'],
		});

		await ModuleBE_ActionProcessor.execute({key: 'once-shared'});
		expect(onceCalls).to.equal(1);

		await ModuleBE_ActionProcessor.execute({key: 'flow-skip-once'});
		expect(onceCalls).to.equal(1);
		expect(latestMemoryRun('flow-skip-once')?.steps?.map(step => step.status)).to.deep.equal(['done', 'done']);

		try {
			await ModuleBE_ActionProcessor.execute({key: 'flow-skip-once', again: false});
			expect.fail('expected the completed one-off to fail the run');
		} catch (e) {
			expect(e).to.be.instanceOf(ApiException);
			expect((e as ApiException).responseCode).to.equal(409);
		}

		try {
			await ModuleBE_ActionProcessor.execute({key: 'flow-retry-once'});
		} catch {
			// The failed row is what retry continues.
		}
		fail = false;
		await ModuleBE_ActionProcessor.execute({key: 'flow-retry-once', retry: true});
		expect(onceCalls).to.equal(1);
		expect(latestMemoryRun('flow-retry-once')?.status).to.equal('done');
		expect(latestMemoryRun('flow-retry-once')?.steps?.map(step => step.status)).to.deep.equal(['done', 'done']);
	});

	it('again runs a one-off step that already completed', async () => {
		let calls = 0;
		register({
			key: 'once-again',
			description: 'Once again',
			group: 'Test',
			once: true,
			processor: async () => {
				calls++;
			},
		});
		register({
			key: 'flow-again',
			description: 'Run the one-off again',
			group: 'Test',
			steps: ['once-again'],
		});

		await ModuleBE_ActionProcessor.execute({key: 'once-again'});
		expect(calls).to.equal(1);

		await ModuleBE_ActionProcessor.execute({key: 'flow-again', again: true});
		expect(calls).to.equal(2);
		expect(latestMemoryRun('flow-again')?.status).to.equal('done');
		expect(latestMemoryRun('flow-again')?.steps?.map(step => step.status)).to.deep.equal(['done']);
	});

	it('a stop that lands after the row is finished leaves it finished', () => {
		const run = claimMemoryRun({
			actionKey: 'late-stop',
			status: 'running',
			startedAt: 1,
			steps: [{actionKey: 'a', status: 'doing', startedAt: 1}],
		});
		const finished = patchMemoryRun(run._id, {set: {status: 'done', finishedAt: 9}});
		const missed = patchMemoryRun(run._id, {set: {status: 'stopping', stopAfterStep: true}, onlyWhenStatus: 'running'});
		expect(missed.status).to.equal('done');
		expect(missed.stopAfterStep).to.equal(undefined);
		expect(missed.__updated).to.equal(finished.__updated);

		const next = claimMemoryRun({
			actionKey: 'still-open',
			status: 'running',
			startedAt: 2,
		});
		const stopping = patchMemoryRun(next._id, {set: {status: 'stopping', stopAfterStep: true}, onlyWhenStatus: 'running'});
		expect(stopping.status).to.equal('stopping');
		expect(stopping.stopAfterStep).to.equal(true);
	});

	it('keeps a stop when the step save still holds the row from before the stop', () => {
		const run = claimMemoryRun({
			actionKey: 'race',
			status: 'running',
			startedAt: 1,
			steps: [{actionKey: 'a', status: 'doing', startedAt: 1}],
		});
		const stale = readMemoryRun(run._id)!;
		patchMemoryRun(run._id, {set: {status: 'stopping', stopAfterStep: true}});
		stale.steps![0].status = 'done';
		stale.steps![0].finishedAt = 2;
		patchMemoryRun(run._id, progressPatch(stale));

		const stored = readMemoryRun(run._id);
		expect(stored?.status).to.equal('stopping');
		expect(stored?.stopAfterStep).to.equal(true);
		expect(stored?.steps?.[0].status).to.equal('done');
	});

	it('a finished single action stays done when stop arrives during it', async () => {
		let release: () => void = () => {};
		let started = false;
		register({
			key: 'leaf-stop',
			description: 'Leaf',
			group: 'Test',
			once: true,
			processor: async () => {
				started = true;
				await new Promise<void>(resolve => {
					release = resolve;
				});
			},
		});

		const pending = ModuleBE_ActionProcessor.execute({key: 'leaf-stop'});
		try {
			await waitUntil(() => started);
			await ModuleBE_ActionProcessor.stop({key: 'leaf-stop'});
			expect(latestMemoryRun('leaf-stop')?.status).to.equal('stopping');
		} finally {
			release();
		}
		await pending;

		expect(latestMemoryRun('leaf-stop')?.status).to.equal('done');
		try {
			await ModuleBE_ActionProcessor.execute({key: 'leaf-stop'});
			expect.fail('expected the one-off record');
		} catch (e) {
			expect(e).to.be.instanceOf(ApiException);
			expect((e as ApiException).responseCode).to.equal(409);
		}
	});

	it('refuses stop and retry when the action is hidden', async () => {
		register({
			key: 'hidden-action',
			description: 'Hidden',
			group: 'Test',
			visible: () => false,
			processor: async () => {},
		});
		plantMemoryRunForTests({
			_id: 'hidden-running' as DB_ActionRun['_id'],
			_v: '1.0.0',
			__created: 1,
			__updated: Date.now(),
			actionKey: 'hidden-action',
			status: 'running',
			startedAt: 1,
		});

		try {
			await ModuleBE_ActionProcessor.stop({key: 'hidden-action'});
			expect.fail('expected stop to be forbidden');
		} catch (e) {
			expect(e).to.be.instanceOf(ApiException);
			expect((e as ApiException).responseCode).to.equal(403);
		}

		plantMemoryRunForTests({
			_id: 'hidden-failed' as DB_ActionRun['_id'],
			_v: '1.0.0',
			__created: 2,
			__updated: Date.now(),
			actionKey: 'hidden-action',
			status: 'failed',
			startedAt: 2,
			error: 'no',
		});
		try {
			await ModuleBE_ActionProcessor.execute({key: 'hidden-action', retry: true});
			expect.fail('expected retry to be forbidden');
		} catch (e) {
			expect(e).to.be.instanceOf(ApiException);
			expect((e as ApiException).responseCode).to.equal(403);
		}
		expect(latestMemoryRun('hidden-action')?.status).to.equal('failed');
	});

	it('refuses a client write of a run', async () => {
		await new MemStorage().init(async () => {
			try {
				assertActionRunServerWrite();
				expect.fail('expected a client write to be forbidden');
			} catch (e) {
				expect(e).to.be.instanceOf(ApiException);
				expect((e as ApiException).responseCode).to.equal(403);
			}

			await withActionRunServerWrite(async () => {
				assertActionRunServerWrite();
			});
		});
	});
});
