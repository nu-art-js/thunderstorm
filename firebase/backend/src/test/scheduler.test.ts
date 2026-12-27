/*
 * @nu-art/firebase-backend — one scheduler fires each subscriber on its own interval
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {BadImplementationException, Day, Hour, Minute, Module} from '@nu-art/ts-common';
import {ModuleBE_Scheduler_Class} from '../main/functions/ModuleBE_Scheduler.js';

class Clock_Class
	extends ModuleBE_Scheduler_Class {

	at = 0;

	protected now() {
		return this.at;
	}
}

class Job_Class
	extends Module<{scheduleInterval: number}> {

	runs = 0;
	fail = false;

	constructor(interval: number) {
		super();
		this.setDefaultConfig({scheduleInterval: interval});
	}

	scheduleIntervalMs = () => this.config.scheduleInterval;

	work = async () => {
		this.runs++;
		if (this.fail)
			throw new Error('job failed');
	};
}

describe('ModuleBE_Scheduler', () => {
	it('runs a subscriber when its interval has passed and skips it until then', async () => {
		const clock = new Clock_Class();
		const job = new Job_Class(Hour);
		clock.subscribe(job, job.work);

		clock.at = Hour;
		await clock.onScheduledEvent();
		await clock.onScheduledEvent();
		expect(job.runs).to.equal(1);

		clock.at += Hour;
		await clock.onScheduledEvent();
		expect(job.runs).to.equal(2);
	});

	it('runs the next subscriber when one throws, and retries the one that threw', async () => {
		const clock = new Clock_Class();
		const broken = new Job_Class(Hour);
		const healthy = new Job_Class(Hour);
		broken.fail = true;
		clock.subscribe(broken, broken.work);
		clock.subscribe(healthy, healthy.work);

		clock.at = Hour;
		try {
			await clock.onScheduledEvent();
			expect.fail('the failed subscriber should fail the tick');
		} catch (err) {
			expect((err as Error).message).to.equal('job failed');
		}
		expect(broken.runs).to.equal(1);
		expect(healthy.runs).to.equal(1);

		broken.fail = false;
		await clock.onScheduledEvent();
		expect(broken.runs).to.equal(2);
		expect(healthy.runs).to.equal(1);
	});

	it('fires each subscriber on its own interval', async () => {
		const clock = new Clock_Class();
		const often = new Job_Class(Minute);
		const daily = new Job_Class(Day);
		clock.subscribe(often, often.work);
		clock.subscribe(daily, daily.work);

		clock.at = 10 * Day;
		await clock.onScheduledEvent();
		expect(often.runs).to.equal(1);
		expect(daily.runs).to.equal(1);

		clock.at += Minute;
		await clock.onScheduledEvent();
		expect(often.runs).to.equal(2);
		expect(daily.runs).to.equal(1);

		clock.at += Day;
		await clock.onScheduledEvent();
		expect(often.runs).to.equal(3);
		expect(daily.runs).to.equal(2);
	});

	it('reads scheduleInterval when the tick fires', async () => {
		const clock = new Clock_Class();
		const job = new Job_Class(Hour);
		clock.subscribe(job, job.work);

		clock.at = Hour;
		await clock.onScheduledEvent();
		job.setDefaultConfig({scheduleInterval: Minute});
		clock.at += Minute;
		await clock.onScheduledEvent();
		expect(job.runs).to.equal(2);
	});

	it('subscribes the same function once', async () => {
		const clock = new Clock_Class();
		const job = new Job_Class(Hour);
		clock.subscribe(job, job.work);
		clock.subscribe(job, job.work);

		clock.at = Hour;
		await clock.onScheduledEvent();
		expect(job.runs).to.equal(1);
	});

	it('rejects a subscriber whose interval is not a positive number', async () => {
		const clock = new Clock_Class();
		const job = new Job_Class(0);
		clock.subscribe(job, job.work);
		clock.at = Hour;

		try {
			await clock.onScheduledEvent();
			expect.fail('a zero interval should fail the tick');
		} catch (err) {
			expect(err).to.be.instanceOf(BadImplementationException);
		}
		expect(job.runs).to.equal(0);
	});
});
