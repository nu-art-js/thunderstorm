/*
 * @nu-art/firebase-backend - one scheduled function, many subscribers
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {BadImplementationException, currentTimeMillis} from '@nu-art/ts-common';
import {ModuleBE_FirebaseScheduler} from './ModuleBE_FirebaseScheduler.js';

/** A module that owns scheduled work. `scheduleIntervalMs` returns that module's `config.scheduleInterval`. */
export interface ScheduleSubscriber {
	getName(): string

	scheduleIntervalMs(): number
}

type Subscription = {
	module: ScheduleSubscriber
	fn: (this: ScheduleSubscriber) => Promise<void>
	lastFiredAt: number
}

const SchedulerName = 'scheduler';

class ModuleBE_Scheduler_Class
	extends ModuleBE_FirebaseScheduler {

	private readonly subscriptions: Subscription[] = [];

	constructor() {
		super(SchedulerName);
		this.setSchedule('every 1 minutes');
		this.setDefaultConfig({timeoutSeconds: 540, maxInstances: 1});
	}

	/**
	 * `fn` is a method of `module`. The gap between runs is `module.scheduleIntervalMs()`.
	 * The same module and function subscribe once.
	 */
	subscribe<T extends ScheduleSubscriber>(module: T, fn: (this: T) => Promise<void>) {
		if (!fn.name)
			throw new BadImplementationException('subscribe needs a named function');

		const run = fn as (this: ScheduleSubscriber) => Promise<void>;
		if (this.subscriptions.some(existing => existing.module === module && existing.fn === run))
			return;

		this.subscriptions.push({module, fn: run, lastFiredAt: 0});
	}

	protected now(): number {
		return currentTimeMillis();
	}

	onScheduledEvent = async (): Promise<void> => {
		const now = this.now();
		const failures: unknown[] = [];

		for (const subscription of this.subscriptions) {
			const every = subscription.module.scheduleIntervalMs();
			if (typeof every !== 'number' || every <= 0)
				throw new BadImplementationException(`${subscription.module.getName()} scheduleInterval must be a positive number`);

			if (now - subscription.lastFiredAt < every)
				continue;

			const previous = subscription.lastFiredAt;
			subscription.lastFiredAt = now;
			try {
				await subscription.fn.call(subscription.module);
			} catch (err) {
				subscription.lastFiredAt = previous;
				this.logError(`${subscription.module.getName()}.${subscription.fn.name} failed`, err instanceof Error ? err : String(err));
				failures.push(err);
			}
		}

		if (failures.length)
			throw failures[0];
	};
}

export const ModuleBE_Scheduler = new ModuleBE_Scheduler_Class();
export {ModuleBE_Scheduler_Class};
